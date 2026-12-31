import Foundation
import XCTest
@testable import AturiCore

/// Port of src/lib/tools/__tests__/video.test.ts, plus the screen model and
/// the downloads, which the web tests through its pages instead.
final class VideoDownloadTests: XCTestCase {
    private typealias V = VideoDownload

    private static let did = "did:plc:z72i7hdynmk6r22z27h6tvur"
    private static let cid = "bafkreivideo"
    private static let pds = "https://pds.example.com"

    private static let videoEmbed: JSONValue = [
        "$type": "app.bsky.embed.video",
        "video": ["$type": "blob", "ref": ["$link": .string(VideoDownloadTests.cid)], "mimeType": "video/mp4", "size": 26296064],
        "aspectRatio": ["width": 1280, "height": 720],
        "alt": "  a cat  ",
        "captions": [
            ["lang": "en", "file": ["$type": "blob", "ref": ["$link": "bafkreicaptions"], "mimeType": "text/vtt", "size": 900]],
        ],
    ]

    private static func quote(_ uri: String) -> JSONValue {
        ["$type": "app.bsky.embed.record", "record": ["uri": .string(uri), "cid": "x"]]
    }

    // MARK: - Reading the post

    func testAPostsOwnVideoIsReadWithItsSizeAltTextShapeAndCaptions() {
        let video = V.videoOfPost(["text": "", "embed": Self.videoEmbed])
        XCTAssertEqual(video, V.PostVideo(
            cid: Self.cid,
            mimeType: "video/mp4",
            size: 26296064,
            alt: "a cat",
            aspectRatio: EmbedAspectRatio(width: 1280, height: 720),
            captions: [V.Caption(lang: "en", cid: "bafkreicaptions", mimeType: "text/vtt")]
        ))
    }

    func testAQuotesMediaCountsAsThePostsOwnVideo() {
        let record: JSONValue = [
            "embed": [
                "$type": "app.bsky.embed.recordWithMedia",
                "record": Self.quote("at://\(Self.did)/app.bsky.feed.post/3k"),
                "media": Self.videoEmbed,
            ],
        ]
        XCTAssertEqual(V.videoOfPost(record)?.cid, Self.cid)
        XCTAssertEqual(V.quotedPostUri(record), "at://\(Self.did)/app.bsky.feed.post/3k")
    }

    func testAPostWithoutAVideoHasNoneAndNamesThePostItQuotes() {
        XCTAssertNil(V.videoOfPost(["text": "hi"]))
        XCTAssertNil(V.videoOfPost(["embed": ["$type": "app.bsky.embed.images", "images": []]]))
        XCTAssertNil(V.videoOfPost(["embed": ["$type": "app.bsky.embed.video"]]), "a video embed with no blob")
        let quote: JSONValue = ["embed": Self.quote("at://\(Self.did)/app.bsky.feed.post/3q")]
        XCTAssertNil(V.videoOfPost(quote))
        XCTAssertEqual(V.quotedPostUri(quote), "at://\(Self.did)/app.bsky.feed.post/3q")
        let feed: JSONValue = ["embed": Self.quote("at://\(Self.did)/app.bsky.feed.generator/f")]
        XCTAssertNil(V.quotedPostUri(feed), "only a quoted post can hold a video")
    }

    func testTheLegacyBlobShapeAndMissingFieldsFallBackSensibly() {
        let video = V.videoOfPost(["embed": ["$type": "app.bsky.embed.video", "video": ["cid": .string(Self.cid)]]])
        XCTAssertEqual(video, V.PostVideo(cid: Self.cid, mimeType: "video/mp4", size: nil, alt: "", aspectRatio: nil, captions: []))
    }

    // MARK: - Addresses and names

    func testStreamAndThumbnailAddressesCarryTheDidEncoded() {
        XCTAssertEqual(
            V.playlistUrl(did: Self.did, cid: Self.cid),
            "https://video.bsky.app/watch/did%3Aplc%3Az72i7hdynmk6r22z27h6tvur/bafkreivideo/playlist.m3u8"
        )
        XCTAssertEqual(
            V.thumbnailUrl(did: Self.did, cid: Self.cid),
            "https://video.bsky.app/watch/did%3Aplc%3Az72i7hdynmk6r22z27h6tvur/bafkreivideo/thumbnail.jpg"
        )
        XCTAssertEqual(
            V.ffmpegCommand(playlistUrl: "https://v/p.m3u8", fileName: "a.mp4"),
            #"ffmpeg -i "https://v/p.m3u8" -c copy "a.mp4""#
        )
    }

    func testFileNamesAreSafeAndSayWhosePostTheyCameFrom() {
        XCTAssertEqual(V.fileStem(author: "alice.bsky.social", rkey: "3n4fy7n3twx2k"), "alice.bsky.social-3n4fy7n3twx2k")
        XCTAssertEqual(V.fileStem(author: "@alice.test", rkey: "k"), "alice.test-k")
        XCTAssertEqual(V.fileStem(author: Self.did, rkey: "k"), "did-plc-z72i7hdynmk6r22z27h6tvur-k")
        XCTAssertEqual(V.fileStem(author: "", rkey: ""), "video")
        XCTAssertEqual(V.extensionFor("video/quicktime", fallback: "mp4"), "mov")
        XCTAssertEqual(V.extensionFor("video/x-unknown", fallback: "mp4"), "mp4")
        XCTAssertEqual(V.formatBytes(26296064), "26.3 MB")
        XCTAssertEqual(V.formatBytes(nil), "")
    }

    func testEveryFormatIsListedTheVideoFirstAndTheThumbnailLast() throws {
        let video = try XCTUnwrap(V.videoOfPost(["embed": Self.videoEmbed]))
        let files = V.files(video, pds: "\(Self.pds)/", did: Self.did, author: "alice.test", rkey: "3k")
        XCTAssertEqual(files.map(\.id), ["video", "caption-0", "thumbnail"])
        XCTAssertEqual(files.map(\.fileName), ["alice.test-3k.mp4", "alice.test-3k.en.vtt", "alice.test-3k.jpg"])
        XCTAssertEqual(files[0].url, "\(Self.pds)/xrpc/com.atproto.sync.getBlob?did=did%3Aplc%3Az72i7hdynmk6r22z27h6tvur&cid=\(Self.cid)")
        XCTAssertEqual(files[0].label, "Video (MP4)")
        XCTAssertEqual(files[0].note, "26.3 MB")
    }

    func testACaptionsLanguageCannotLeaveItsFileName() throws {
        let embed: JSONValue = [
            "$type": "app.bsky.embed.video",
            "video": ["ref": ["$link": .string(Self.cid)]],
            "captions": [["lang": "../x", "file": ["ref": ["$link": "c"]]]],
        ]
        let video = try XCTUnwrap(V.videoOfPost(["embed": embed]))
        let files = V.files(video, pds: Self.pds, did: Self.did, author: "a.test", rkey: "k")
        XCTAssertEqual(files[1].fileName, "a.test-k.x.vtt")
    }

    // MARK: - The screen model

    private static func post(_ rkey: String, embed: JSONValue?, handle: String = "alice.test") -> VideoPost {
        var record: [String: JSONValue] = ["text": ""]
        if let embed { record["embed"] = embed }
        return VideoPost(
            uri: "at://\(did)/app.bsky.feed.post/\(rkey)",
            rkey: rkey,
            identity: MiniDoc(did: did, handle: handle, pds: pds),
            record: .object(record)
        )
    }

    @MainActor
    func testTheModelFindsAPostsOwnVideo() async {
        let reader = FakeVideoReader(["3k": .success(Self.post("3k", embed: Self.videoEmbed))])
        let model = VideoDownloaderModel(reader: reader, downloads: VideoFileDownloads(downloader: FakeVideoDownloader(body: [])))
        await model.find("at://\(Self.did)/app.bsky.feed.post/3k")?.value
        XCTAssertFalse(model.isRunning)
        XCTAssertEqual(model.outcome?.video?.cid, Self.cid)
        XCTAssertEqual(model.outcome?.fromQuote, false)
        XCTAssertEqual(model.outcome?.files.first?.fileName, "alice.test-3k.mp4")
        XCTAssertEqual(model.outcome?.ffmpegCommand?.hasSuffix(#"-c copy "alice.test-3k.mp4""#), true)
        XCTAssertEqual(model.shareQuery, ["post": "at://\(Self.did)/app.bsky.feed.post/3k"])
    }

    @MainActor
    func testTheModelFollowsAQuoteToItsVideo() async {
        let reader = FakeVideoReader([
            "3q": .success(Self.post("3q", embed: Self.quote("at://\(Self.did)/app.bsky.feed.post/3v"))),
            "3v": .success(Self.post("3v", embed: Self.videoEmbed)),
        ])
        let model = VideoDownloaderModel(reader: reader, downloads: VideoFileDownloads(downloader: FakeVideoDownloader(body: [])))
        await model.find("at://\(Self.did)/app.bsky.feed.post/3q")?.value
        XCTAssertEqual(model.outcome?.fromQuote, true)
        XCTAssertEqual(model.outcome?.holder?.rkey, "3v")
        XCTAssertEqual(model.outcome?.files.first?.fileName, "alice.test-3v.mp4")
    }

    @MainActor
    func testAQuotedPostThatCannotBeReadCountsAsNoVideo() async {
        let reader = FakeVideoReader([
            "3q": .success(Self.post("3q", embed: Self.quote("at://\(Self.did)/app.bsky.feed.post/gone"))),
        ])
        let model = VideoDownloaderModel(reader: reader, downloads: VideoFileDownloads(downloader: FakeVideoDownloader(body: [])))
        await model.find("at://\(Self.did)/app.bsky.feed.post/3q")?.value
        XCTAssertNil(model.failure)
        XCTAssertNil(model.outcome?.video)
        XCTAssertNotNil(model.outcome?.quotedUri)
    }

    @MainActor
    func testTheModelSaysWhyItCouldNotLook() async {
        let failure = VideoPostReader.Failure(text: "There is no post at this address. It may have been deleted.", retryable: false)
        let model = VideoDownloaderModel(reader: FakeVideoReader(["3k": .failure(failure)]))
        await model.find("at://\(Self.did)/app.bsky.feed.post/3k")?.value
        XCTAssertEqual(model.failure, failure)
        XCTAssertNil(model.outcome)

        XCTAssertNil(model.find("not a post"))
        XCTAssertNotNil(model.inputProblem)
    }

    // MARK: - Downloads

    private static func directory() -> URL {
        FileManager.default.temporaryDirectory.appendingPathComponent("video-tests-\(UUID().uuidString)", isDirectory: true)
    }

    @MainActor
    func testADownloadIsSavedUnderItsName() async throws {
        let downloads = VideoFileDownloads(downloader: FakeVideoDownloader(body: [1, 2, 3]), directory: Self.directory())
        await downloads.start(id: "video", url: "https://pds.example.com/x", fileName: "a.mp4", expected: 3)?.value
        guard case .saved(let file) = downloads.state("video") else {
            return XCTFail("saved, not \(downloads.state("video"))")
        }
        XCTAssertEqual(file.lastPathComponent, "a.mp4")
        XCTAssertEqual(try Data(contentsOf: file), Data([1, 2, 3]))
        try? FileManager.default.removeItem(at: file.deletingLastPathComponent())
    }

    @MainActor
    func testARedirectIsOfferedToOpenAndAnErrorSaysWhat() async {
        let blocked = VideoFileDownloads(downloader: FakeVideoDownloader(error: CarDownloadError.redirected), directory: Self.directory())
        await blocked.start(id: "video", url: "https://pds.example.com/x", fileName: "a.mp4", expected: nil)?.value
        XCTAssertEqual(blocked.state("video"), .blocked)

        let missing = VideoFileDownloads(downloader: FakeVideoDownloader(status: 404, body: []), directory: Self.directory())
        await missing.start(id: "video", url: "https://pds.example.com/x", fileName: "a.mp4", expected: nil)?.value
        XCTAssertEqual(missing.state("video"), .failed("The host answered 404."))
    }

    func testProgressIsAFractionOnlyWhenTheSizeIsKnown() {
        XCTAssertEqual(VideoFileState.loading(received: 50, total: 200).fraction, 0.25)
        XCTAssertNil(VideoFileState.loading(received: 50, total: nil).fraction)
        XCTAssertNil(VideoFileState.idle.fraction)
    }
}

/// Answers each post by its record key.
private struct FakeVideoReader: VideoPostReading {
    let posts: [String: Result<VideoPost, VideoPostReader.Failure>]

    init(_ posts: [String: Result<VideoPost, VideoPostReader.Failure>]) {
        self.posts = posts
    }

    func readPost(authority: String, rkey: String) async -> Result<VideoPost, VideoPostReader.Failure> {
        posts[rkey] ?? .failure(VideoPostReader.Failure(text: "not found", retryable: false))
    }
}

/// A downloader that answers from memory.
private struct FakeVideoDownloader: CarArchiveDownloading {
    var status = 200
    var body: [UInt8] = []
    var error: CarDownloadError?

    init(status: Int = 200, body: [UInt8]) {
        self.status = status
        self.body = body
    }

    init(error: CarDownloadError) {
        self.error = error
    }

    func download(_ url: URL, cap: Int, onProgress: @escaping @Sendable (Int) -> Void) async throws -> CarDownloadResponse {
        if let error { throw error }
        onProgress(body.count)
        return CarDownloadResponse(status: status, body: body)
    }
}
