import Foundation

// Port of src/utils/postVideo.ts: the video downloader's logic, finding the
// video in a Bluesky post and naming the files it can be saved as.
//
// A video post keeps its video as a blob, `app.bsky.embed.video#video`, on
// the author's PDS, where `com.atproto.sync.getBlob` serves it as the MP4
// that was stored. Bluesky also serves each video as an HLS stream from its
// video CDN, in a few qualities, and a thumbnail beside it. Captions, when
// the author added any, are WebVTT blobs on the same PDS.
//
// So the formats offered are the ones that can be saved as they are: the
// stored MP4, each caption track, and the thumbnail. A chosen quality as an
// MP4 would mean joining the stream's segments into one file, which the web
// cannot do without a new dependency; the stream's address is offered
// instead, for a player or ffmpeg, as on the web.
//
// A post holds its video in one of two places: as its own embed, or as the
// media half of a quote (`recordWithMedia`). A post that quotes a video post
// holds none itself; `quotedPostUri` names that post, for the model to read.
//
// Everything here is pure. `VideoDownloaderModel` and the record page's
// button fetch the records and the bytes.

public enum VideoDownload {
    public static let videoEmbed = "app.bsky.embed.video"

    /// Bluesky's video CDN. It serves a video's stream and thumbnail under
    /// the author's DID and the blob's CID, whatever PDS the author is on.
    public static let bskyVideoCDN = "https://video.bsky.app"

    public struct Caption: Hashable, Sendable {
        public let lang: String
        public let cid: String
        public let mimeType: String

        public init(lang: String, cid: String, mimeType: String) {
            self.lang = lang
            self.cid = cid
            self.mimeType = mimeType
        }
    }

    public struct PostVideo: Hashable, Sendable {
        /// The CID of the video blob.
        public let cid: String
        public let mimeType: String
        /// Bytes, as the record declares them.
        public let size: Int?
        public let alt: String
        public let aspectRatio: EmbedAspectRatio?
        public let captions: [Caption]

        public init(cid: String, mimeType: String, size: Int?, alt: String, aspectRatio: EmbedAspectRatio?, captions: [Caption]) {
            self.cid = cid
            self.mimeType = mimeType
            self.size = size
            self.alt = alt
            self.aspectRatio = aspectRatio
            self.captions = captions
        }
    }

    public struct File: Hashable, Sendable, Identifiable {
        /// A stable key for the list.
        public let id: String
        /// What the button says.
        public let label: String
        /// A short note beside it: size, language, where it comes from.
        public let note: String
        public let url: String
        public let fileName: String
        public let mimeType: String
    }

    // MARK: - Reading the post

    private static func typeName(_ value: JSONValue?) -> String? {
        value?["$type"]?.stringValue
    }

    /// A blob's CID, from the current shape (`ref.$link`) or the legacy one (`cid`).
    private static func blobCid(_ blob: JSONValue?) -> String? {
        guard let blob, blob.objectValue != nil else { return nil }
        if let link = blob["ref"]?["$link"]?.stringValue, !link.isEmpty { return link }
        if let cid = blob["cid"]?.stringValue, !cid.isEmpty { return cid }
        return nil
    }

    private static func readVideoEmbed(_ embed: JSONValue?) -> PostVideo? {
        guard typeName(embed) == videoEmbed, let embed, let cid = blobCid(embed["video"]) else { return nil }
        let width = embed["aspectRatio"]?["width"]?.doubleValue ?? 0
        let height = embed["aspectRatio"]?["height"]?.doubleValue ?? 0
        let captions: [Caption] = (embed["captions"]?.arrayValue ?? []).compactMap { entry in
            guard let captionCid = blobCid(entry["file"]) else { return nil }
            let lang = entry["lang"]?.stringValue ?? ""
            return Caption(
                lang: lang.isEmpty ? "und" : lang,
                cid: captionCid,
                mimeType: entry["file"]?["mimeType"]?.stringValue ?? "text/vtt"
            )
        }
        let mimeType = embed["video"]?["mimeType"]?.stringValue ?? ""
        let size = embed["video"]?["size"]?.doubleValue.flatMap { $0 > 0 ? Int(exactly: $0) : nil }
        return PostVideo(
            cid: cid,
            mimeType: mimeType.isEmpty ? "video/mp4" : mimeType,
            size: size,
            alt: (embed["alt"]?.stringValue ?? "").trimmingCharacters(in: .whitespacesAndNewlines),
            aspectRatio: width > 0 && height > 0 ? EmbedAspectRatio(width: width, height: height) : nil,
            captions: captions
        )
    }

    /// The video a post record holds itself: its own embed, or a quote's
    /// media. Nil when it has none.
    public static func videoOfPost(_ record: JSONValue?) -> PostVideo? {
        let embed = record?["embed"]
        if typeName(embed) == "app.bsky.embed.recordWithMedia" {
            return readVideoEmbed(embed?["media"])
        }
        return readVideoEmbed(embed)
    }

    /// The post a record quotes, when it quotes a post. Nil otherwise.
    public static func quotedPostUri(_ record: JSONValue?) -> String? {
        let embed = record?["embed"]
        var ref: JSONValue?
        switch typeName(embed) {
        case "app.bsky.embed.record": ref = embed?["record"]
        case "app.bsky.embed.recordWithMedia": ref = embed?["record"]?["record"]
        default: ref = nil
        }
        guard let uri = ref?["uri"]?.stringValue, uri.hasPrefix("at://") else { return nil }
        let parts = uri.split(separator: "/", omittingEmptySubsequences: false)
        return parts.count > 3 && parts[3] == Substring(PostInspector.postCollection) ? uri : nil
    }

    // MARK: - Addresses

    /// The stored file, straight from the author's PDS.
    public static func videoFileUrl(pds: String, did: String, cid: String) -> String {
        RecordImages.getBlobUrl(pds: pds, did: did, cid: cid)
    }

    private static func cdnBase(did: String, cid: String) -> String {
        "\(bskyVideoCDN)/watch/\(URIEncoding.encodeComponent(did))/\(URIEncoding.encodeComponent(cid))"
    }

    /// The HLS stream's master playlist, with every quality Bluesky made.
    public static func playlistUrl(did: String, cid: String) -> String {
        cdnBase(did: did, cid: cid) + "/playlist.m3u8"
    }

    public static func thumbnailUrl(did: String, cid: String) -> String {
        cdnBase(did: did, cid: cid) + "/thumbnail.jpg"
    }

    /// The command that saves the stream as one MP4, for whoever has
    /// ffmpeg. ffmpeg picks the highest quality in the playlist and copies
    /// it without re-encoding.
    public static func ffmpegCommand(playlistUrl: String, fileName: String) -> String {
        "ffmpeg -i \"\(playlistUrl)\" -c copy \"\(fileName)\""
    }

    // MARK: - File names

    private static let extensions: [String: String] = [
        "video/mp4": "mp4",
        "video/quicktime": "mov",
        "video/webm": "webm",
        "video/mpeg": "mpeg",
        "text/vtt": "vtt",
        "image/jpeg": "jpg",
    ]

    /// A file extension for a MIME type, falling back to `fallback`.
    public static func extensionFor(_ mimeType: String, fallback: String) -> String {
        let bare = mimeType.split(separator: ";", maxSplits: 1, omittingEmptySubsequences: false).first ?? ""
        return extensions[bare.trimmingCharacters(in: .whitespaces).lowercased()] ?? fallback
    }

    private static func isSafe(_ scalar: Unicode.Scalar) -> Bool {
        switch scalar {
        case "A"..."Z", "a"..."z", "0"..."9", ".", "_", "-": return true
        default: return false
        }
    }

    /// The web's `fileSafe`: only characters every file system accepts,
    /// runs of anything else as one hyphen, no leading or trailing dot or
    /// hyphen.
    static func fileSafe(_ part: String) -> String {
        var text = Substring(part)
        if text.hasPrefix("@") { text = text.dropFirst() }
        var out = ""
        var lastWasHyphen = false
        for scalar in text.unicodeScalars {
            if isSafe(scalar) && scalar != "-" {
                out.unicodeScalars.append(scalar)
                lastWasHyphen = false
            } else if !lastWasHyphen {
                out += "-"
                lastWasHyphen = true
            }
        }
        while let first = out.first, first == "-" || first == "." { out.removeFirst() }
        while let last = out.last, last == "-" || last == "." { out.removeLast() }
        return out
    }

    /// The start of every file name for one post: the author's handle (or
    /// DID) and the post's record key.
    public static func fileStem(author: String, rkey: String) -> String {
        let joined = [fileSafe(author), fileSafe(rkey)].filter { !$0.isEmpty }.joined(separator: "-")
        return joined.isEmpty ? "video" : joined
    }

    /// Bytes as a short size, in the units a file browser shows.
    public static func formatBytes(_ bytes: Int?) -> String {
        guard let bytes else { return "" }
        if bytes < 1000 { return "\(bytes) B" }
        if bytes < 1_000_000 { return "\(Int((Double(bytes) / 1000).rounded())) KB" }
        return String(format: "%.1f MB", Double(bytes) / 1_000_000)
    }

    /// Every file one video can be saved as, in the order the page lists
    /// them: the stored video first, then each caption track, then the
    /// thumbnail.
    public static func files(_ video: PostVideo, pds: String, did: String, author: String, rkey: String) -> [File] {
        let stem = fileStem(author: author, rkey: rkey)
        let ext = extensionFor(video.mimeType, fallback: "mp4")
        var files = [
            File(
                id: "video",
                label: "Video (\(ext.uppercased()))",
                note: formatBytes(video.size),
                url: videoFileUrl(pds: pds, did: did, cid: video.cid),
                fileName: "\(stem).\(ext)",
                mimeType: video.mimeType
            ),
        ]
        for (index, caption) in video.captions.enumerated() {
            let lang = fileSafe(caption.lang)
            files.append(File(
                id: "caption-\(index)",
                label: "Captions (VTT)",
                note: caption.lang,
                url: videoFileUrl(pds: pds, did: did, cid: caption.cid),
                fileName: "\(stem).\(lang.isEmpty ? "und" : lang).\(extensionFor(caption.mimeType, fallback: "vtt"))",
                mimeType: caption.mimeType
            ))
        }
        files.append(File(
            id: "thumbnail",
            label: "Thumbnail (JPG)",
            note: "From Bluesky",
            url: thumbnailUrl(did: did, cid: video.cid),
            fileName: "\(stem).jpg",
            mimeType: "image/jpeg"
        ))
        return files
    }
}
