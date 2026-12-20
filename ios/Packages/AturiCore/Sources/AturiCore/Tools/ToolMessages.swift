import Foundation

/// Wording more than one tool uses, so the same situation reads the same
/// way wherever it comes up. Port of src/lib/tools/messages.ts.
public enum ToolMessages {
    /// Input echoed back in a message, in the quotes every tool sets it in.
    public static func quoted(_ input: String) -> String {
        "\u{201C}\(input)\u{201D}"
    }

    /// Input that cannot name an account at all.
    public static func notAHandleOrDid(_ input: String) -> String {
        "\(quoted(input)) is not a handle or a DID."
    }

    /// A handle or DID that names no account. The advice differs, since a
    /// DID cannot be misspelled into another one's place the way a handle can.
    public static func accountNotFound(_ actor: String) -> String {
        actor.hasPrefix("did:")
            ? "\(quoted(actor)) does not resolve to an account. Check that the DID is complete."
            : "\(quoted(actor)) does not resolve to an account. Check the spelling, or use its DID."
    }
}
