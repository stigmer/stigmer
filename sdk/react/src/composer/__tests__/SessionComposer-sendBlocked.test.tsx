/**
 * SessionComposer's held Send: while the launcher says the chosen model
 * cannot run here (`sendBlockedReason`), the message can still be written,
 * but Send stays disabled, carries the reason as its accessible description,
 * and Enter sends nothing. The reason is a line anyone can read under the
 * box, the very element Send's description names, printed once, or kept for
 * screen readers alone where the host shows it above the box. Without a
 * reason, the same message sends. The
 * suite's title holds CON-03 on the UX bar (test/ux-bar.json): the launcher
 * says a provider is missing before a run fails.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import type { Stigmer } from "@stigmer/client";
import { StigmerContext } from "@stigmer/react-core";
import { noMyVaultClient } from "../../__tests__/helpers/no-my-vault";
import { ModelRegistryContext } from "../../models/ModelRegistryContext";
import { SessionComposer } from "../SessionComposer";

afterEach(cleanup);

const REASON = "Connect Anthropic to run Claude Sonnet 4.6.";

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

function renderComposer(sendBlockedReason?: string, sendBlockedReasonShown?: boolean) {
  const onSubmit = vi.fn();
  render(<SessionComposer onSubmit={onSubmit} org="acme" sendBlockedReason={sendBlockedReason} sendBlockedReasonShown={sendBlockedReasonShown} />, { wrapper: Wrapper });
  const textarea = screen.getByRole("textbox");
  fireEvent.change(textarea, { target: { value: "Summarise the open issues" } });
  return { onSubmit, textarea, send: screen.getByRole("button", { name: "Send message" }) };
}

describe("CON-03 Send is held, with its reason, while the chosen model cannot run", () => {
  it("disables Send and describes it with the reason, and Enter sends nothing", () => {
    const { onSubmit, textarea, send } = renderComposer(REASON);

    expect(send).toHaveProperty("disabled", true);
    const describedBy = send.getAttribute("aria-describedby");
    expect(describedBy).toBeTruthy();
    expect(document.getElementById(describedBy ?? "")?.textContent).toBe(REASON);

    fireEvent.keyDown(textarea, { key: "Enter" });
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("prints the reason once, as a line under the box that Send's description names", () => {
    const { send } = renderComposer(REASON);

    const lines = screen.getAllByText(REASON);
    expect(lines).toHaveLength(1);
    const line = lines[0]!;
    expect(line.className).not.toContain("stg:sr-only");
    expect(send.getAttribute("aria-describedby")).toBe(line.id);
    // Under the box, not inside its toolbar row: in the composer, outside its
    // bordered box (the form's first child).
    const form = screen.getByRole("form");
    expect(form.contains(line)).toBe(true);
    expect(form.firstElementChild?.contains(line)).toBe(false);
  });

  it("keeps the reason for screen readers alone where the host already shows it above the box", () => {
    const { send } = renderComposer(REASON, true);

    expect(send).toHaveProperty("disabled", true);
    const line = document.getElementById(send.getAttribute("aria-describedby") ?? "");
    expect(line?.textContent).toBe(REASON);
    expect(line?.closest(".stg\\:sr-only")).not.toBeNull();
  });

  it("sends the same message when nothing holds it", () => {
    const { onSubmit, send } = renderComposer();

    expect(send).toHaveProperty("disabled", false);
    expect(send.getAttribute("aria-describedby")).toBeNull();
    fireEvent.click(send);
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit.mock.calls[0][0]).toBe("Summarise the open issues");
  });
});
