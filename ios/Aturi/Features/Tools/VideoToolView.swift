import SwiftUI
import AturiCore

/// `/tools/video`, port of `src/components/tools/VideoDownloader.tsx`: finds
/// the video in a Bluesky post, or in the post it quotes, and saves it as
/// the MP4 stored on the author's PDS, with its captions and thumbnail, or
/// hands over the stream's address for a player or ffmpeg. The logic is
/// `VideoDownload` in AturiCore and the fetching `VideoDownloaderModel`;
/// this draws them. The post travels in the link as `?post=`, which is also
/// how a post's page in the explorer links here.
///
/// The web saves through the browser. Here a file downloads into the app,
/// then Share hands it to the system sheet: Save Video for Photos, Save to
/// Files, or another app. The web's `<video>` player becomes the poster the
/// post cards draw, which opens the stream outside the app, since AVKit is
/// not part of this build.
struct VideoToolView: View {
    let query: [String: String]

    init(query: [String: String]) {
        self.query = query
    }

    @State private var model = VideoDownloaderModel()
    @State private var text = ""

    @Environment(\.aturiTheme) private var theme

    private static let examples: [(label: String, value: String)] = [
        ("A video post", "https://bsky.app/profile/mmatt.net/post/3n4fy7n3twx2k"),
    ]

    var body: some View {
        ToolFrame(slug: "video", shareQuery: model.shareQuery) {
            VStack(alignment: .leading, spacing: 10) {
                ToolInputBar(
                    placeholder: "Post link or at:// URI",
                    text: $text,
                    buttonTitle: "Find video",
                    isRunning: model.isRunning
                ) {
                    model.find(text)
                }
                ToolExamples(examples: Self.examples.map { $0.label }) { label in
                    guard let example = Self.examples.first(where: { $0.label == label }) else { return }
                    text = example.value
                    model.find(example.value)
                }
            }
        } content: {
            results
        }
        .task {
            // Once per page: coming back from a pushed page keeps the result.
            guard model.submitted.isEmpty, let post = query["post"], !post.isEmpty else { return }
            text = post
            model.find(post)
        }
    }

    // MARK: Results

    @ViewBuilder
    private var results: some View {
        if let problem = model.inputProblem {
            RecordToolsError(message: problem)
        }
        if let failure = model.failure {
            RecordToolsError(message: failure.text, retry: failure.retryable ? { _ = model.rerun() } : nil)
        }
        if model.isRunning {
            RecordToolsVerdict(status: .pending, title: "Reading the post", text: "Fetching the post from its repository.")
        }
        if let outcome = model.outcome {
            if let holder = outcome.holder, let video = outcome.video {
                RecordToolsVerdict(
                    status: .pass,
                    title: outcome.fromQuote ? "Video in the quoted post" : "Video found",
                    text: outcome.fromQuote
                        ? "This post quotes a video post. These files are that post\u{2019}s."
                        : "Pick a format to save."
                )
                videoSection(holder, video)
                downloadSection(outcome)
                streamSection(outcome)
            } else {
                RecordToolsVerdict(
                    status: .warn,
                    title: "No video here",
                    text: outcome.quotedUri == nil
                        ? "This post has no video."
                        : "Neither this post nor the post it quotes has a video."
                )
            }
        }
        if model.submitted.isEmpty {
            RecordToolsIntro(title: "What you can save", items: [
                (term: "Video", text: "The MP4 as stored on the author\u{2019}s PDS."),
                (term: "Captions", text: "Each caption track the author added, as WebVTT."),
                (term: "Thumbnail", text: "The still Bluesky made for the video."),
                (term: "Stream", text: "The HLS link Bluesky plays, with every quality it made, for VLC or ffmpeg."),
            ])
        }
    }

    private func videoSection(_ holder: VideoPost, _ video: VideoDownload.PostVideo) -> some View {
        ToolSection("Video", detail: "@\(holder.author)") {
            VStack(alignment: .leading, spacing: 12) {
                PostVideoView(
                    playlist: VideoDownload.playlistUrl(did: holder.identity.did, cid: video.cid),
                    thumbnail: VideoDownload.thumbnailUrl(did: holder.identity.did, cid: video.cid),
                    alt: video.alt.isEmpty ? nil : video.alt,
                    aspectRatio: video.aspectRatio
                )
                VStack(alignment: .leading, spacing: 0) {
                    if !video.alt.isEmpty {
                        ToolFactRow(label: "Alt text", value: video.alt, mono: false)
                    }
                    CopyRow(label: "Post URI", value: holder.uri, lineLimit: 1)
                }
                NavigationLink(value: Route.record(repo: holder.identity.did, collection: PostInspector.postCollection, rkey: holder.rkey)) {
                    Text("Open in the Explorer")
                }
                .buttonStyle(.aturiSecondary)
            }
        }
    }

    private func downloadSection(_ outcome: VideoDownloaderModel.Outcome) -> some View {
        ToolSection("Download") {
            VStack(alignment: .leading, spacing: 0) {
                ForEach(Array(outcome.files.enumerated()), id: \.element.id) { index, file in
                    if index > 0 {
                        Divider().overlay(theme.borderSubtle)
                    }
                    VideoFileRow(file: file, state: model.downloads.state(file.id)) {
                        model.download(file)
                    }
                }
            }
        }
    }

    @ViewBuilder
    private func streamSection(_ outcome: VideoDownloaderModel.Outcome) -> some View {
        if let playlist = outcome.playlistUrl, let command = outcome.ffmpegCommand {
            ToolSection("Stream", detail: "For a player or ffmpeg") {
                VStack(alignment: .leading, spacing: 0) {
                    CopyRow(label: "Stream link", value: playlist)
                    CopyRow(label: "ffmpeg command", value: command)
                }
            }
        }
    }
}

/// One file the video can be saved as: its name and a note, and the button
/// that downloads it, then shares it, or opens it where the host would not
/// hand it over.
struct VideoFileRow: View {
    let file: VideoDownload.File
    let state: VideoFileState
    let start: () -> Void

    @Environment(\.aturiTheme) private var theme

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(alignment: .center, spacing: 12) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(file.label)
                        .font(AturiFont.sans(.subheadline, weight: .semibold))
                        .foregroundStyle(theme.textPrimary)
                    if !file.note.isEmpty {
                        Text(file.note)
                            .font(AturiFont.caption)
                            .foregroundStyle(theme.textTertiary)
                    }
                }
                Spacer(minLength: 0)
                VideoFileButton(url: file.url, state: state, idleTitle: "Download", start: start)
            }
            switch state {
            case .blocked:
                note(VideoFileDownloads.blockedNote, danger: false)
            case .failed(let message):
                note(message, danger: true)
            case .loading:
                if let fraction = state.fraction {
                    ProgressView(value: fraction)
                        .tint(theme.textAccent)
                        .accessibilityHidden(true)
                }
            default:
                EmptyView()
            }
        }
        .padding(.vertical, 10)
    }

    private func note(_ text: String, danger: Bool) -> some View {
        Text(text)
            .font(AturiFont.caption)
            .foregroundStyle(danger ? theme.danger : theme.textSecondary)
            .fixedSize(horizontal: false, vertical: true)
    }
}

/// The button for one file, in each of its states: download, the progress,
/// Share once it is saved, Open where the host would not hand it over, and
/// Try again after a failure. The tool's rows and the record page's Video
/// button both use it.
struct VideoFileButton: View {
    let url: String
    let state: VideoFileState
    let idleTitle: String
    let start: () -> Void

    var body: some View {
        switch state {
        case .idle:
            Button(action: start) {
                Label(idleTitle, systemImage: "arrow.down.circle")
            }
            .buttonStyle(.aturiSecondary)
        case .loading:
            HStack(spacing: 6) {
                ProgressView()
                    .controlSize(.small)
                Text(state.fraction.map { "\(Int(($0 * 100).rounded()))%" } ?? "Saving")
                    .monospacedDigit()
            }
            .font(AturiFont.footnote)
            .accessibilityElement(children: .combine)
            .accessibilityLabel("Downloading")
        case .saved(let file):
            ShareLink(item: file) {
                Label("Share", systemImage: "square.and.arrow.up")
            }
            .buttonStyle(.aturiSecondary)
        case .blocked:
            if let destination = URL(string: url) {
                Link(destination: destination) {
                    Label("Open", systemImage: "arrow.up.right.square")
                }
                .buttonStyle(.aturiSecondary)
            }
        case .failed:
            Button(action: start) {
                Label("Try again", systemImage: "arrow.clockwise")
            }
            .buttonStyle(.aturiSecondary)
        }
    }
}
