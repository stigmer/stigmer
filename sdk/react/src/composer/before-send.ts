/**
 * Pre-send check contract for a composer message: lets an embedding app
 * inspect a message (and its attached files) before it leaves the composer,
 * and either send it as typed, block it with a short reason shown under the
 * box, or rewrite the text.
 *
 * Kept as its own module so `SessionComposer`, `NewSessionViewer`,
 * `SessionViewer`, and `AgentChat` share one contract without importing each
 * other.
 */

/** Attachment metadata and file handle passed to a {@link BeforeSendHandler}. */
export interface BeforeSendAttachment {
  /** The attached file's name. */
  readonly name: string;
  /** The attached file's size in bytes. */
  readonly size: number;
  /** The attached file's MIME type, when known. */
  readonly contentType?: string;
  /** The underlying `File` handle so callers can inspect file contents. */
  readonly file: File;
}

/** What a pre-send check inspects before a message is sent. */
export interface BeforeSendMessage {
  /** The trimmed message text about to be sent. */
  readonly message: string;
  /** Files attached to this message (empty when none are attached). */
  readonly files: readonly BeforeSendAttachment[];
}

/**
 * The decision returned by a {@link BeforeSendHandler}:
 * - `{ action: "send" }` sends the message as typed.
 * - `{ action: "block", reason }` keeps the message in the box without sending
 *   it and shows `reason` beneath the composer.
 * - `{ action: "rewrite", message }` sends `message` instead of what was typed.
 */
export type BeforeSendResult =
  | { readonly action: "send" }
  | { readonly action: "block"; readonly reason: string }
  | { readonly action: "rewrite"; readonly message: string };

/**
 * Optional callback invoked before a composer message is sent.
 * Returning `undefined` (or resolving to `undefined`) allows the send.
 */
export type BeforeSendHandler = (
  input: BeforeSendMessage,
) => BeforeSendResult | void | Promise<BeforeSendResult | void>;

/**
 * Error passed to `onError` when a {@link BeforeSendHandler} throws or
 * rejects. The composer already shows the failure beneath the box, so
 * `AgentChat` forwards it to the host without repeating it in the launcher
 * footer.
 */
export class BeforeSendCheckError extends Error {
  constructor(message: string, cause: unknown) {
    super(message, { cause });
    this.name = "BeforeSendCheckError";
  }
}
