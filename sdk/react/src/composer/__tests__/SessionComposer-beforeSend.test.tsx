/**
 * SessionComposer's pre-send hook (`onBeforeSend`): lets an embedding app
 * inspect the trimmed message and attached file metadata before `onSubmit`
 * runs, so pasted secrets can be caught before they enter a conversation.
 *
 * Tests pin:
 * - Allowing (`void` or `{ action: "send" }`) forwards the message as typed.
 * - Blocking (`{ action: "block", reason }`) keeps the message in the box,
 *   calls `onSubmit` zero times, shows the reason as an alert under the box,
 *   and clears the alert once the person edits the message.
 * - Rewriting (`{ action: "rewrite", message }`) sends the replacement text,
 *   and rewriting to empty/whitespace-only text fails closed as a block.
 * - Attached files are passed as `{ name, size, contentType, file }` so callers
 *   can read the underlying `File`.
 * - Synchronous throws and async rejections both fail closed without calling
 *   `onSubmit`, and forward the error to the host's `onError` callback.
 * - While an async check is pending, the composer is locked (textarea and
 *   attach button disabled), a second Enter does not invoke `onBeforeSend`
 *   again, and imperative `submit` preserves the user's draft in the box.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createRef, type ReactNode } from "react";
import type { Stigmer } from "@stigmer/client";
import { StigmerContext } from "@stigmer/react-core";
import { noMyVaultClient } from "../../__tests__/helpers/no-my-vault";
import { ModelRegistryContext } from "../../models/ModelRegistryContext";
import { BeforeSendCheckError, type BeforeSendHandler, type BeforeSendResult } from "../before-send";
import { SessionComposer, type SessionComposerHandle } from "../SessionComposer";

afterEach(cleanup);

function Wrapper({ children }: { children: ReactNode }) {
  const client = {
    file: {
      uploadFile: vi.fn().mockResolvedValue({ metadata: { id: "file_1" }, status: { sessionId: "" } }),
      delete: vi.fn().mockResolvedValue({}),
    },
    vault: noMyVaultClient(),
    baseUrl: "http://localhost:8080",
    getAuthCredential: vi.fn().mockResolvedValue("test-token"),
    config: { baseUrl: "http://localhost:8080", getAccessToken: vi.fn().mockResolvedValue("") },
  } as unknown as Stigmer;
  return (
    <StigmerContext.Provider value={client}>
      <ModelRegistryContext.Provider value={{ models: [], isLoading: false, error: null, refetch: vi.fn() }}>
        {children}
      </ModelRegistryContext.Provider>
    </StigmerContext.Provider>
  );
}

function renderComposer(
  onBeforeSend: BeforeSendHandler,
  options?: {
    ref?: React.Ref<SessionComposerHandle>;
    onError?: (message: string, error: Error) => void;
  },
) {
  const onSubmit = vi.fn();
  const result = render(
    <SessionComposer
      ref={options?.ref}
      onSubmit={onSubmit}
      org="acme"
      onBeforeSend={onBeforeSend}
      onError={options?.onError}
    />,
    { wrapper: Wrapper },
  );
  const textarea = screen.getByRole("textbox") as HTMLTextAreaElement;
  return { ...result, onSubmit, textarea };
}

function typeAndSend(textarea: HTMLTextAreaElement, text: string) {
  fireEvent.change(textarea, { target: { value: text } });
  const send = screen.getByRole("button", { name: "Send message" });
  fireEvent.click(send);
}

describe("SessionComposer onBeforeSend", () => {
  it("forwards the trimmed message and empty files list when allowed", () => {
    const check = vi.fn<BeforeSendHandler>(() => ({ action: "send" }));
    const { onSubmit, textarea } = renderComposer(check);

    typeAndSend(textarea, "  Hello world  ");

    expect(check).toHaveBeenCalledWith({ message: "Hello world", files: [] });
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit.mock.calls[0]?.[0]).toBe("Hello world");
    expect(textarea.value).toBe("");
  });

  it("maps attached files to name, size, contentType, and the readable File handle", async () => {
    const check = vi.fn<BeforeSendHandler>(() => ({ action: "send" }));
    const { container, onSubmit, textarea } = renderComposer(check);
    const input = container.querySelector('input[type="file"]');
    expect(input).not.toBeNull();

    const file = new File(["secret"], "notes.txt", { type: "text/plain" });
    await act(async () => {
      fireEvent.change(input!, { target: { files: [file] } });
    });

    await waitFor(() => {
      expect(screen.getByText("notes.txt")).toBeTruthy();
    });

    typeAndSend(textarea, "Check this file");

    expect(check).toHaveBeenCalledWith({
      message: "Check this file",
      files: [{ name: "notes.txt", size: file.size, contentType: "text/plain", file }],
    });
    const passedAttachment = check.mock.calls[0]?.[0].files[0];
    expect(passedAttachment?.file).toBe(file);
    expect(await passedAttachment?.file.text()).toBe("secret");
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it("blocks sending, preserves the message, shows the reason, and clears it on edit", () => {
    const reason = "This looks like an API key. Use the secret form instead.";
    const check = vi.fn<BeforeSendHandler>(() => ({ action: "block", reason }));
    const { onSubmit, textarea } = renderComposer(check);

    typeAndSend(textarea, "sk-live-secret");

    expect(onSubmit).not.toHaveBeenCalled();
    expect(textarea.value).toBe("sk-live-secret");
    expect(screen.getByRole("alert").textContent).toBe(reason);

    fireEvent.change(textarea, { target: { value: "Please rotate my key" } });
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("sends the trimmed rewritten message when the check returns rewrite", () => {
    const check = vi.fn<BeforeSendHandler>(() => ({ action: "rewrite", message: "  token: [REDACTED]  " }));
    const { onSubmit, textarea } = renderComposer(check);

    typeAndSend(textarea, "token: sk-123");

    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit.mock.calls[0]?.[0]).toBe("token: [REDACTED]");
    expect(textarea.value).toBe("");
  });

  it("treats a rewrite to empty or whitespace-only text as a block", () => {
    const check = vi.fn<BeforeSendHandler>(() => ({ action: "rewrite", message: "   " }));
    const { onSubmit, textarea } = renderComposer(check);

    typeAndSend(textarea, "only whitespace left");

    expect(onSubmit).not.toHaveBeenCalled();
    expect(textarea.value).toBe("only whitespace left");
    expect(screen.getByRole("alert").textContent).toBe("Message could not be sent because the rewritten message was empty.");
  });

  it("fails closed and forwards the error to onError when the handler throws synchronously", () => {
    const boom = new Error("boom");
    const onError = vi.fn();
    const check = vi.fn<BeforeSendHandler>(() => {
      throw boom;
    });
    const { onSubmit, textarea } = renderComposer(check, { onError });

    typeAndSend(textarea, "keep this draft");

    expect(onSubmit).not.toHaveBeenCalled();
    expect(textarea.value).toBe("keep this draft");
    expect(screen.getByRole("alert").textContent).toBe("Message could not be checked before sending.");
    expect(onError).toHaveBeenCalledTimes(1);
    const [message, error] = onError.mock.calls[0] as [string, BeforeSendCheckError];
    expect(message).toBe("Message could not be checked before sending.");
    expect(error).toBeInstanceOf(BeforeSendCheckError);
    expect(error.cause).toBe(boom);
  });

  it("supports async checks, fails closed, and forwards the error to onError when a check rejects", async () => {
    const failure = new Error("scanner offline");
    const onError = vi.fn();
    const check = vi.fn<BeforeSendHandler>(async () => {
      throw failure;
    });
    const { onSubmit, textarea } = renderComposer(check, { onError });

    typeAndSend(textarea, "my password is secret");

    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toBe("Message could not be checked before sending.");
    });
    expect(onSubmit).not.toHaveBeenCalled();
    expect(textarea.value).toBe("my password is secret");
    expect(onError).toHaveBeenCalledTimes(1);
    const [message, error] = onError.mock.calls[0] as [string, BeforeSendCheckError];
    expect(message).toBe("Message could not be checked before sending.");
    expect(error).toBeInstanceOf(BeforeSendCheckError);
    expect(error.cause).toBe(failure);
  });

  it("sends and clears once an async check resolves to rewrite", async () => {
    const check = vi.fn<BeforeSendHandler>(async () => ({ action: "rewrite", message: "redacted" }));
    const { onSubmit, textarea } = renderComposer(check);

    typeAndSend(textarea, "raw secret");

    await waitFor(() => {
      expect(onSubmit).toHaveBeenCalledTimes(1);
    });
    expect(onSubmit.mock.calls[0]?.[0]).toBe("redacted");
    expect(textarea.value).toBe("");
  });

  it("locks the composer and ignores duplicate Enter presses while an async check is pending", async () => {
    let resolveCheck!: (value: BeforeSendResult) => void;
    const check = vi.fn<BeforeSendHandler>(
      () => new Promise<BeforeSendResult>((resolve) => { resolveCheck = resolve; }),
    );
    const { onSubmit, textarea } = renderComposer(check);

    fireEvent.change(textarea, { target: { value: "first message" } });
    fireEvent.keyDown(textarea, { key: "Enter" });

    expect(check).toHaveBeenCalledTimes(1);
    expect(textarea.disabled).toBe(true);
    expect(screen.getByRole("button", { name: "Attach files" }).hasAttribute("disabled")).toBe(true);

    fireEvent.keyDown(textarea, { key: "Enter" });
    expect(check).toHaveBeenCalledTimes(1);
    expect(onSubmit).not.toHaveBeenCalled();

    await act(async () => {
      resolveCheck({ action: "send" });
    });

    await waitFor(() => {
      expect(onSubmit).toHaveBeenCalledTimes(1);
    });
    expect(textarea.disabled).toBe(false);
    expect(textarea.value).toBe("");
  });

  it("preserves the composer draft when an imperative submit resolves asynchronously", async () => {
    let resolveCheck!: (value: BeforeSendResult) => void;
    const check = vi.fn<BeforeSendHandler>(
      () => new Promise<BeforeSendResult>((resolve) => { resolveCheck = resolve; }),
    );
    const composerRef = createRef<SessionComposerHandle>();
    const { onSubmit, textarea } = renderComposer(check, { ref: composerRef });

    fireEvent.change(textarea, { target: { value: "my draft" } });
    act(() => {
      composerRef.current?.submit("Implement the plan", { buildFromPlan: true });
    });

    expect(check).toHaveBeenCalledWith({ message: "Implement the plan", files: [] });
    expect(textarea.disabled).toBe(true);

    await act(async () => {
      resolveCheck({ action: "send" });
    });

    await waitFor(() => {
      expect(onSubmit).toHaveBeenCalledTimes(1);
    });
    expect(onSubmit.mock.calls[0]?.[0]).toBe("Implement the plan");
    expect(textarea.disabled).toBe(false);
    expect(textarea.value).toBe("my draft");
  });
});
