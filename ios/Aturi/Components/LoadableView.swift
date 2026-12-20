import SwiftUI
import AturiCore

/// Draws one `Loadable` the same way on every screen: skeleton while
/// loading (and, by default, while idle, which covers the frame before a
/// `.task` fires), the error panel with retry on failure, the caller's
/// content once loaded. The switch between them crossfades.
struct LoadableView<Value, Skeleton: View, Content: View>: View {
    let state: Loadable<Value>
    var retry: (() -> Void)? = nil
    /// Idle also means "not applicable to this input"; pass false where a
    /// section is only ever idle for that reason, so it draws nothing.
    var idleShowsSkeleton: Bool = true
    let skeleton: () -> Skeleton
    let content: (Value) -> Content

    /// With a placeholder shaped like the content.
    init(
        state: Loadable<Value>,
        retry: (() -> Void)? = nil,
        idleShowsSkeleton: Bool = true,
        @ViewBuilder skeleton: @escaping () -> Skeleton,
        @ViewBuilder content: @escaping (Value) -> Content
    ) {
        self.state = state
        self.retry = retry
        self.idleShowsSkeleton = idleShowsSkeleton
        self.skeleton = skeleton
        self.content = content
    }

    var body: some View {
        /* A Group, not a stack: content that returns several views keeps
           laying out in the caller's stack with the caller's spacing. */
        Group {
            switch state {
            case .idle:
                if idleShowsSkeleton {
                    skeleton()
                }
            case .loading:
                skeleton()
            case .loaded(let value):
                content(value)
            case .failed(let message):
                ErrorPanel(message: message, retry: retry)
            }
        }
        .loadingTransition(state.phase)
    }
}

extension LoadableView where Skeleton == SkeletonRows {
    /// With the generic rows, `skeletonRows` of them.
    init(
        state: Loadable<Value>,
        retry: (() -> Void)? = nil,
        idleShowsSkeleton: Bool = true,
        skeletonRows: Int = 3,
        @ViewBuilder content: @escaping (Value) -> Content
    ) {
        self.init(
            state: state,
            retry: retry,
            idleShowsSkeleton: idleShowsSkeleton,
            skeleton: { SkeletonRows(count: skeletonRows) },
            content: content
        )
    }
}
