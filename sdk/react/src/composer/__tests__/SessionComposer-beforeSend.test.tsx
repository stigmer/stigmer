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
 * - Rewriting (`{ action: "rewrite", message }`) sends the replacement text.
 * - Async handlers defer clearing until resolved, and rejections fail closed
 *   without calling `onSubmit`.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import type { Stigmer } from "@stigmer/client";
import { StigmerContext } from "@stigmer/react-core";
import { noMyVaultClient } from "../../__tests__/helpers/no-my-vault";
import { ModelRegistryContext } from "../../models/ModelRegistryContext";
import type { BeforeSendHandler } from "../before-send";
import { SessionComposer } from "../SessionComposer";

afterEach(cleanup);

function Wrapper({ children }: { children: ReactNode }) {
  const client = {
    vault: noMyVaultClient(),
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

function renderComposer(onBeforeSend: BeforeSendHandler) {
  const onSubmit = vi.fn();
  render(<SessionComposer onSubmit={onSubmit} org="acme" onBeforeSend={onBeforeSend} />, { wrapper: Wrapper });
  const textarea = screen.getByRole("textbox") as HTMLTextAreaElement;
  const send = screen.getByRole("button", { name: "Send message" });
  return { onSubmit, textarea, send };
}

describe("SessionComposer onBeforeSend", () => {
  it("forwards the trimmed message and empty files list when allowed", () => {
    const check = vi.fn<BeforeSendHandler>(() => ({ action: "send" }));
    const { onSubmit, textarea, send } = renderComposer(check);

    fireEvent.change(textarea, { target: { value: "  Hello world  " } });
    fireEvent.click(send);

    expect(check).toHaveBeenCalledWith({ message: "Hello world", files: [] });
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit.mock.calls[0]?.[0]).toBe("Hello world");
    expect(textarea.value).toBe("");
  });

  it("blocks sending, preserves the message, shows the reason, and clears it on edit", () => {
    const reason = "This looks like an API key. Use the secret form instead.";
    const check = vi.fn<BeforeSendHandler>(() => ({ action: "block", reason }));
    const { onSubmit, textarea, send } = renderComposer(check);

    fireEvent.change(textarea, { target: { value: "sk-live-secret" } });
    fireEvent.click(send);

    expect(onSubmit).not.toHaveBeenCalled();
    expect(textarea.value).toBe("sk-live-secret");
    expect(screen.getByRole("alert").textContent).toBe(reason);

    fireEvent.change(textarea, { target: { value: "Please rotate my key" } });
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("sends the rewritten message when the check returns rewrite", () => {
    const check = vi.fn<BeforeSendHandler>(() => ({ action: "rewrite", message: "token: [REDACTED]" }));
    const { onSubmit, textarea, send } = renderComposer(check);

    fireEvent.change(textarea, { target: { value: "token: sk-123" } });
    fireEvent.click(send);

    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit.mock.calls[0]?.[0]).toBe("token: [REDACTED]");
    expect(textarea.value).toBe("");
  });

  it("supports async checks and fails closed when a check rejects", async () => {
    const check = vi.fn<BeforeSendHandler>(async () => {
      throw new Error("scanner offline");
    });
    const { onSubmit, textarea, send } = renderComposer(check);

    fireEvent.change(textarea, { target: { value: "my password is secret" } });
    fireEvent.click(send);

    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toBe("Message could not be checked before sending.");
    });
    expect(onSubmit).not.toHaveBeenCalled();
    expect(textarea.value).toBe("my password is secret");
  });

  it("sends and clears once an async check resolves to rewrite", async () => {
    const check = vi.fn<BeforeSendHandler>(async () => ({ action: "rewrite", message: "redacted" }));
    const { onSubmit, textarea, send } = renderComposer(check);

    fireEvent.change(textarea, { target: { value: "raw secret" } });
    fireEvent.click(send);

    await waitFor(() => {
      expect(onSubmit).toHaveBeenCalledTimes(1);
    });
    expect(onSubmit.mock.calls[0]?.[0]).toBe("redacted");
    expect(textarea.value).toBe("");
  });
});
