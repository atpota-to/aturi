import Foundation
import Observation

// The video downloader's screen state, port of `investigate` in
// src/components/tools/VideoDownloader.tsx: read the post, take its video,
// or follow the post it quotes when it holds none itself. What a video is
// and what it can be saved as is in Tools/VideoDownload.swift.
//
// Saving a file is `VideoFileDownloads`, shared with the record page's
// Video button: the bytes come straight from the host, counted as they
// arrive, and land in a file the share sheet can hand on (to Files, to
// Photos, to another app). The web saves through the browser instead.

/// A post, with the account it lives in.
public struct VideoPost: Hashable, Sendable {
    public let uri: String
    public let rkey: String
    public let identity: MiniDoc
    public let record: JSONValue

    public init(uri: String, rkey: String, identity: MiniDoc, record: JSONValue) {
        self.uri = uri
        self.rkey = rkey
        self.identity = identity
        self.record = record
    }

    /// The handle, or the DID where there is none: the name files carry.
    public var author: String {
        if let handle = identity.handle, !handle.isEmpty { return handle }
        return identity.did
    }
}

/// Reads one post and its account. The model's seam; tests pass a fake.
public protocol VideoPostReading: Sendable {
    func readPost(authority: String, rkey: String) async -> Result<VideoPost, VideoPostReader.Failure>
}

/// The web's `readPost`: the account first, since the video is served from
/// its PDS, then the record from Slingshot, or from that PDS when the cache
/// misses.
public struct VideoPostReader: VideoPostReading {
    public struct Failure: Error, Hashable, Sendable {
        public let text: String
        /// Whether trying again could help.
        public let retryable: Bool
    }

    private let slingshot: SlingshotClient
    private let pds: PDSClient

    public init(http: HTTPClient = .shared) {
        slingshot = SlingshotClient(http: http)
        pds = PDSClient(http: http)
    }

    public func readPost(authority: String, rkey: String) async -> Result<VideoPost, Failure> {
        guard let identity = await slingshot.resolveMiniDoc(authority), !identity.pds.isEmpty else {
            return .failure(Failure(text: ToolMessages.accountNotFound(authority), retryable: false))
        }
        let uri = "at://\(identity.did)/\(PostInspector.postCollection)/\(rkey)"
        if let cached = await slingshot.getRecordByUri(uri) {
            return .success(VideoPost(uri: uri, rkey: rkey, identity: identity, record: cached.value))
        }
        do {
            let record = try await pds.getRecord(
                pds: identity.pds,
                repo: identity.did,
                collection: PostInspector.postCollection,
                rkey: rkey
            )
            return .success(VideoPost(uri: uri, rkey: rkey, identity: identity, record: record.value))
        } catch let error as HTTPError where error.status == 400 || error.status == 404 {
            return .failure(Failure(text: "There is no post at this address. It may have been deleted.", retryable: false))
        } catch {
            return .failure(Failure(text: "The post could not be read: its PDS did not answer.", retryable: true))
        }
    }
}

/// Where one file stands.
public enum VideoFileState: Hashable, Sendable {
    case idle
    case loading(received: Int, total: Int?)
    /// Saved to this file, ready for the share sheet.
    case saved(URL)
    /// The host sent the file on to somewhere else, which is not followed.
    case blocked
    case failed(String)

    /// How far along the download is, 0 to 1, when its size is known.
    public var fraction: Double? {
        guard case .loading(let received, let total) = self, let total, total > 0 else { return nil }
        return min(1, Double(received) / Double(total))
    }

    public var isLoading: Bool {
        if case .loading = self { return true }
        return false
    }
}

/// The downloads on one screen, by file id. Each file downloads once at a
/// time; asking again while it is on its way does nothing.
@MainActor
@Observable
public final class VideoFileDownloads {
    /// Stop reading past this many bytes, as the web does. Bluesky caps a
    /// video at 100 MB.
    public static let cap = 200 * 1024 * 1024

    public static let blockedNote = "This host won\u{2019}t let the app save it. Open it and save from there."

    public private(set) var states: [String: VideoFileState] = [:]

    @ObservationIgnored private let downloader: CarArchiveDownloading
    @ObservationIgnored private let directory: URL
    @ObservationIgnored private var tasks: [String: Task<Void, Never>] = [:]

    /// - Parameters:
    ///   - downloader: how the bytes are fetched; redirects are refused, as
    ///     for every other read from a PDS. Tests pass a fake.
    ///   - directory: where saved files are written for sharing.
    public init(
        downloader: CarArchiveDownloading = URLSessionCarDownloader(accept: "*/*"),
        directory: URL = FileManager.default.temporaryDirectory.appendingPathComponent("videos", isDirectory: true)
    ) {
        self.downloader = downloader
        self.directory = directory
    }

    public func state(_ id: String) -> VideoFileState {
        states[id] ?? .idle
    }

    /// Download `url` and save it as `fileName`. `expected` is the size the
    /// record declares, for the progress before the bytes are counted.
    @discardableResult
    public func start(id: String, url: String, fileName: String, expected: Int?) -> Task<Void, Never>? {
        guard !state(id).isLoading else { return nil }
        guard let address = URL(string: url) else {
            states[id] = .failed("The file\u{2019}s address is not valid.")
            return nil
        }
        states[id] = .loading(received: 0, total: expected)
        let downloader = self.downloader
        let directory = self.directory
        let task = Task {
            let outcome = await Self.fetch(
                address,
                fileName: fileName,
                into: directory,
                with: downloader
            ) { [weak self] received in
                Task { @MainActor in
                    guard let self, self.state(id).isLoading else { return }
                    self.states[id] = .loading(received: received, total: expected)
                }
            }
            guard !Task.isCancelled else { return }
            self.states[id] = outcome
            self.tasks[id] = nil
        }
        tasks[id] = task
        return task
    }

    /// Stop every download and forget what was saved.
    public func reset() {
        for task in tasks.values { task.cancel() }
        tasks = [:]
        states = [:]
    }

    private nonisolated static func fetch(
        _ url: URL,
        fileName: String,
        into directory: URL,
        with downloader: CarArchiveDownloading,
        report: @escaping @Sendable (Int) -> Void
    ) async -> VideoFileState {
        let response: CarDownloadResponse
        do {
            response = try await downloader.download(url, cap: cap, onProgress: report)
        } catch CarDownloadError.redirected {
            return .blocked
        } catch CarDownloadError.tooLarge {
            return .failed("The file is larger than this tool will save.")
        } catch {
            return .failed("The host did not answer.")
        }
        guard (200..<300).contains(response.status) else {
            return .failed("The host answered \(response.status).")
        }
        do {
            try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
            let file = directory.appendingPathComponent(fileName)
            try Data(response.body).write(to: file, options: .atomic)
            return .saved(file)
        } catch {
            return .failed("The file could not be saved on this device.")
        }
    }
}

@MainActor
@Observable
public final class VideoDownloaderModel {
    /// What a finished run found.
    public struct Outcome: Hashable, Sendable {
        public let post: VideoPost
        /// The post that holds the video: the one asked about, or the one it quotes.
        public let holder: VideoPost?
        public let video: VideoDownload.PostVideo?
        /// Set when the post quotes a post, whether or not that one has a video.
        public let quotedUri: String?

        public var fromQuote: Bool {
            guard let holder else { return false }
            return holder.uri != post.uri
        }

        public var files: [VideoDownload.File] {
            guard let holder, let video else { return [] }
            return VideoDownload.files(
                video,
                pds: holder.identity.pds,
                did: holder.identity.did,
                author: holder.author,
                rkey: holder.rkey
            )
        }

        public var playlistUrl: String? {
            guard let holder, let video else { return nil }
            return VideoDownload.playlistUrl(did: holder.identity.did, cid: video.cid)
        }

        public var ffmpegCommand: String? {
            guard let holder, let playlistUrl else { return nil }
            let name = VideoDownload.fileStem(author: holder.author, rkey: holder.rkey) + ".mp4"
            return VideoDownload.ffmpegCommand(playlistUrl: playlistUrl, fileName: name)
        }
    }

    /// The input as last submitted.
    public private(set) var submitted = ""
    /// Why that input is not a post's address, when it is not.
    public private(set) var inputProblem: String?
    public private(set) var outcome: Outcome?
    public private(set) var failure: VideoPostReader.Failure?
    public private(set) var isRunning = false
    public let downloads: VideoFileDownloads

    @ObservationIgnored private let reader: VideoPostReading
    @ObservationIgnored private var task: Task<Void, Never>?
    @ObservationIgnored private var generation = 0

    public init(reader: VideoPostReading = VideoPostReader(), downloads: VideoFileDownloads? = nil) {
        self.reader = reader
        self.downloads = downloads ?? VideoFileDownloads()
    }

    /// The query a shared link keeps: the input as typed, as the web keeps it.
    public var shareQuery: [String: String] {
        guard !submitted.isEmpty else { return [:] }
        return ["post": submitted]
    }

    /// Read `raw` as a post's address and look for its video.
    @discardableResult
    public func find(_ raw: String) -> Task<Void, Never>? {
        task?.cancel()
        generation += 1
        let gen = generation
        let text = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        submitted = text
        outcome = nil
        failure = nil
        downloads.reset()
        switch PostInspector.parseInput(text) {
        case .problem(let reason):
            inputProblem = reason
            isRunning = false
            return nil
        case .post(let authority, let rkey):
            inputProblem = nil
            isRunning = true
            let next = Task { await self.investigate(authority: authority, rkey: rkey, gen) }
            task = next
            return next
        }
    }

    /// Look again at the last input.
    @discardableResult
    public func rerun() -> Task<Void, Never>? {
        guard !submitted.isEmpty else { return nil }
        return find(submitted)
    }

    /// Download one of the outcome's files.
    @discardableResult
    public func download(_ file: VideoDownload.File) -> Task<Void, Never>? {
        let expected = file.id == "video" ? outcome?.video?.size : nil
        return downloads.start(id: file.id, url: file.url, fileName: file.fileName, expected: expected)
    }

    private func current(_ gen: Int) -> Bool {
        gen == generation && !Task.isCancelled
    }

    private func investigate(authority: String, rkey: String, _ gen: Int) async {
        let read = await reader.readPost(authority: authority, rkey: rkey)
        guard current(gen) else { return }
        let post: VideoPost
        switch read {
        case .failure(let error):
            failure = error
            isRunning = false
            return
        case .success(let value):
            post = value
        }

        let own = VideoDownload.videoOfPost(post.record)
        let quotedUri = VideoDownload.quotedPostUri(post.record)
        guard own == nil, let quotedUri else {
            outcome = Outcome(post: post, holder: own == nil ? nil : post, video: own, quotedUri: quotedUri)
            isRunning = false
            return
        }

        // The post holds no video itself but quotes one that may. A quoted
        // post that cannot be read counts as no video, as on the web.
        let parts = quotedUri.split(separator: "/", omittingEmptySubsequences: false)
        var holder: VideoPost?
        var video: VideoDownload.PostVideo?
        if parts.count > 4, case .success(let quoted) = await reader.readPost(authority: String(parts[2]), rkey: String(parts[4])) {
            video = VideoDownload.videoOfPost(quoted.record)
            holder = video == nil ? nil : quoted
        }
        guard current(gen) else { return }
        outcome = Outcome(post: post, holder: holder, video: video, quotedUri: quotedUri)
        isRunning = false
    }
}
