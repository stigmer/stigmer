/**
 * EditorFoot, how every editor on the agent's page ends: Cancel and its act;
 * while a save runs, the act waits and one line says the page stays usable;
 * a refused save's sentence under the acts; a save refused because the agent
 * changed says it was read again; one that met another save says so and
 * offers Try again in place of the act.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { EditorFoot, SAVING_LINE } from "../EditorFoot";

afterEach(cleanup);

function renderFoot(props: Partial<Parameters<typeof EditorFoot>[0]> = {}) {
  const onSubmit = vi.fn();
  const onCancel = vi.fn();
  render(
    <EditorFoot
      submitLabel="Save"
      onSubmit={onSubmit}
      onCancel={onCancel}
      {...props}
    />,
  );
  return { onSubmit, onCancel };
}

describe("EditorFoot", () => {
  it("ends with Cancel and the act, and a note while nothing runs", () => {
    const { onSubmit, onCancel } = renderFoot({
      note: "A command written here is kept on the agent.",
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(
      screen.getByText("A command written here is kept on the agent."),
    ).toBeTruthy();
  });

  it("waits while the save runs, saying the rest of the page stays usable", () => {
    renderFoot({ busy: true, note: "hidden while saving" });
    expect(screen.getByText(SAVING_LINE)).toBeTruthy();
    expect(screen.queryByText("hidden while saving")).toBeNull();
    expect(
      (screen.getByRole("button", { name: "Save" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    expect(
      (screen.getByRole("button", { name: "Cancel" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
  });

  it("keeps a refused save's sentence under the acts", () => {
    renderFoot({
      trouble: { kind: "refused", message: "The cost cap must be positive." },
    });
    expect(screen.getByText("The cost cap must be positive.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Save" })).toBeTruthy();
  });

  it("says the agent was read again when it changed since it was opened", () => {
    renderFoot({ trouble: { kind: "stale", message: "ignored" } });
    expect(
      screen.getByText("Not saved: this agent changed since you opened it."),
    ).toBeTruthy();
    expect(
      screen.getByText("It has been read again. Pick again, then save."),
    ).toBeTruthy();
  });

  it("offers Try again in place of the act when the agent kept changing", () => {
    const { onSubmit } = renderFoot({
      trouble: { kind: "conflict", message: "ignored" },
    });
    expect(
      screen.getByText(
        "Not saved: this agent kept changing while your edit was saved.",
      ),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });
});
