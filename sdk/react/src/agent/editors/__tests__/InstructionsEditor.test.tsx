/**
 * The instructions pop-up. Its edit step lists the draft's "## " sections
 * (or says how to start one), says whether the draft is edited and how
 * long it is, and holds Review change until something changed. Review the
 * change shows the agent's instructions against the draft line by line,
 * counts each way, takes an optional note of what changed, and Save makes
 * a new version with it, closing on success. A
 * stale save opens the review against the version read again, names who
 * saved it, and keeps the draft; a save that kept meeting other writes
 * offers Try again; a refused one says why. Closed, it draws no title,
 * which names the agent. A narrow screen's Sections
 * picker jumps as the list does; Escape closes it unless a save is out.
 * The pure parts: the sections and the line-by-line change.
 */
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import {
  changeLines,
  InstructionsEditor,
  sectionsOf,
  type InstructionsEditorProps,
} from "../InstructionsEditor";

vi.mock("../../brief/BriefEditor.js", () => ({
  BriefEditor: (props: {
    value: string;
    onChange: (value: string) => void;
    reveal?: { line: number };
  }) => (
    <textarea
      aria-label="Instructions draft"
      data-reveal={props.reveal?.line}
      value={props.value}
      onChange={(event) => props.onChange(event.target.value)}
    />
  ),
}));

beforeAll(() => {
  // happy-dom does not implement the native dialog show/close methods.
  HTMLDialogElement.prototype.showModal = function showModal() {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function close() {
    this.removeAttribute("open");
  };
});
afterEach(cleanup);

const STORED = "You review the ledger.\n## Rules\nRound to the cent.";

function renderEditor(props: Partial<InstructionsEditorProps> = {}) {
  const onSave = props.onSave ?? vi.fn(async () => true);
  const onClose = props.onClose ?? vi.fn();
  const view = render(
    <InstructionsEditor
      open
      agentName="Ledger Reviewer"
      stored={STORED}
      savedBy=""
      busy={false}
      onSave={onSave}
      onClose={onClose}
      {...props}
    />,
  );
  return { onSave, onClose, view };
}

const draftBox = () =>
  screen.getByRole("textbox", { name: "Instructions draft" });

describe("InstructionsEditor", () => {
  it("lists the draft's sections, says it is not changed yet, and holds Review change until it is", () => {
    renderEditor();
    expect(screen.getByText("Ledger Reviewer")).toBeTruthy();
    expect(screen.getByText("Edit instructions")).toBeTruthy();
    const nav = screen.getByRole("navigation", { name: "Sections" });
    fireEvent.click(within(nav).getByRole("button", { name: "Rules" }));
    expect(draftBox().getAttribute("data-reveal")).toBe("1");
    expect(
      screen.getByText(`Not changed yet · ${STORED.length} characters`),
    ).toBeTruthy();
    expect(
      (
        screen.getByRole("button", {
          name: "Review change",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);

    fireEvent.change(draftBox(), {
      target: { value: `${STORED}\nNever pay a vendor twice.` },
    });
    expect(screen.getByText(/^Edited, not saved · /)).toBeTruthy();
    expect(
      (
        screen.getByRole("button", {
          name: "Review change",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(false);
  });

  it("draws no title while closed, so the agent's name is not a second heading on its page", () => {
    renderEditor({ open: false });
    expect(screen.queryByText("Ledger Reviewer")).toBeNull();
    expect(document.querySelectorAll("h1, h2")).toHaveLength(0);
  });

  it("jumps to a section from the narrow Sections picker", () => {
    renderEditor();
    fireEvent.change(screen.getByRole("combobox", { name: "Sections" }), {
      target: { value: "1" },
    });
    expect(draftBox().getAttribute("data-reveal")).toBe("1");
  });

  it("closes on Escape while nothing is saving, and stays open while it is", () => {
    const onClose = vi.fn();
    const { view } = renderEditor({ onClose });
    const escape = () =>
      fireEvent(
        screen.getByRole("dialog"),
        new Event("cancel", { cancelable: true }),
      );
    escape();
    expect(onClose).toHaveBeenCalledTimes(1);

    view.rerender(
      <InstructionsEditor
        open
        agentName="Ledger Reviewer"
        stored={STORED}
        savedBy=""
        busy
        onSave={vi.fn(async () => true)}
        onClose={onClose}
      />,
    );
    escape();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("says how to start a section, and how to write it, when the draft has none", () => {
    renderEditor({ stored: "" });
    expect(
      screen.getByText(
        "No sections yet. A line that starts with ## starts one.",
      ),
    ).toBeTruthy();
    expect(
      screen.getByText(
        "Write it as you would brief a new colleague: their job, how they work, the rules, and when to ask first.",
      ),
    ).toBeTruthy();
  });

  it("reviews the change line by line, then saves it as a new version and closes", async () => {
    const { onSave, onClose } = renderEditor();
    fireEvent.change(draftBox(), {
      target: {
        value:
          "You review the ledger.\n## Rules\nRound to the cent.\nNever pay a vendor twice.",
      },
    });
    fireEvent.click(screen.getByRole("button", { name: "Review change" }));

    expect(screen.getByText("Review the change")).toBeTruthy();
    expect(
      screen.getByText(
        "1 line added, 0 lines removed. The current version stays under Versions.",
      ),
    ).toBeTruthy();
    const change = screen.getByRole("list", {
      name: "The change, line by line",
    });
    expect(within(change).getByText("Never pay a vendor twice.")).toBeTruthy();
    fireEvent.click(
      screen.getByRole("button", { name: "Save as a new version" }),
    );

    expect(onSave).toHaveBeenCalledWith(
      "You review the ledger.\n## Rules\nRound to the cent.\nNever pay a vendor twice.",
      "",
    );
    await vi.waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it("names the version the save makes, and the one it changes when that is the newest", () => {
    renderEditor({ versions: { count: 8, currentIsNewest: true } });
    fireEvent.change(draftBox(), { target: { value: `${STORED}\nNever pay a vendor twice.` } });
    fireEvent.click(screen.getByRole("button", { name: "Review change" }));
    expect(screen.getByText("What changes from version 8 to 9:")).toBeTruthy();
    expect(screen.getByText("1 line added, 0 lines removed. Version 8 stays under Versions.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Save as version 9" })).toBeTruthy();
  });

  it("names only the version the save makes when the current one isn't the newest", () => {
    renderEditor({ versions: { count: 8, currentIsNewest: false } });
    fireEvent.change(draftBox(), { target: { value: `${STORED}\nNever pay a vendor twice.` } });
    fireEvent.click(screen.getByRole("button", { name: "Review change" }));
    expect(screen.getByText("What changes:")).toBeTruthy();
    expect(screen.getByText("1 line added, 0 lines removed. The current version stays under Versions.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Save as version 9" })).toBeTruthy();
  });

  it("sends the note of what changed with the save, trimmed, and starts the next opening without it", async () => {
    const { onSave, onClose, view } = renderEditor();
    fireEvent.change(draftBox(), { target: { value: "Changed." } });
    fireEvent.click(screen.getByRole("button", { name: "Review change" }));
    const note = screen.getByRole("textbox", { name: /What did you change\?/ });
    expect(screen.getByText("(optional)")).toBeTruthy();
    fireEvent.change(note, { target: { value: "  Pays no vendor twice.  " } });
    fireEvent.click(
      screen.getByRole("button", { name: "Save as a new version" }),
    );
    expect(onSave).toHaveBeenCalledWith("Changed.", "Pays no vendor twice.");
    await vi.waitFor(() => expect(onClose).toHaveBeenCalled());

    view.rerender(
      <InstructionsEditor
        open={false}
        agentName="Ledger Reviewer"
        stored={STORED}
        savedBy=""
        busy={false}
        onSave={onSave}
        onClose={onClose}
      />,
    );
    view.rerender(
      <InstructionsEditor
        open
        agentName="Ledger Reviewer"
        stored={STORED}
        savedBy=""
        busy={false}
        onSave={onSave}
        onClose={onClose}
      />,
    );
    fireEvent.change(draftBox(), { target: { value: "Changed again." } });
    fireEvent.click(screen.getByRole("button", { name: "Review change" }));
    expect(
      (
        screen.getByRole("textbox", {
          name: /What did you change\?/,
        }) as HTMLInputElement
      ).value,
    ).toBe("");
  });

  it("goes back to editing with the draft kept", () => {
    renderEditor();
    fireEvent.change(draftBox(), { target: { value: "Changed." } });
    fireEvent.click(screen.getByRole("button", { name: "Review change" }));
    fireEvent.click(screen.getByRole("button", { name: "Back to editing" }));
    expect((draftBox() as HTMLTextAreaElement).value).toBe("Changed.");
  });

  it("opens the review against the version saved meanwhile, names who saved it, and keeps the draft", () => {
    const { view, onSave, onClose } = renderEditor();
    fireEvent.change(draftBox(), {
      target: {
        value: "You review the ledger.\n## Rules\nRound to the cent.\nMine.",
      },
    });
    view.rerender(
      <InstructionsEditor
        open
        agentName="Ledger Reviewer"
        stored={"You review the ledger.\n## Rules\nRound to the cent.\nTheirs."}
        savedBy="Grace Hopper"
        busy={false}
        trouble={{ kind: "stale", message: "" }}
        onSave={onSave}
        onClose={onClose}
      />,
    );
    expect(
      screen.getByText(
        "Grace Hopper saved a new version while you were editing.",
      ),
    ).toBeTruthy();
    expect(
      screen.getByText(/Below, your draft against Grace Hopper's version/),
    ).toBeTruthy();
    expect(
      screen.getByText(
        "1 line added, 1 line removed. The current version stays under Versions.",
      ),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Back to editing" }));
    expect((draftBox() as HTMLTextAreaElement).value).toBe(
      "You review the ledger.\n## Rules\nRound to the cent.\nMine.",
    );
  });

  it("offers Try again when the save kept meeting other writes, and says a refusal's reason", () => {
    const { view, onSave, onClose } = renderEditor();
    fireEvent.change(draftBox(), { target: { value: "Changed." } });
    fireEvent.click(screen.getByRole("button", { name: "Review change" }));
    const again = (trouble: InstructionsEditorProps["trouble"]) =>
      view.rerender(
        <InstructionsEditor
          open
          agentName="Ledger Reviewer"
          stored={STORED}
          savedBy=""
          busy={false}
          trouble={trouble}
          onSave={onSave}
          onClose={onClose}
        />,
      );

    again({ kind: "conflict", message: "" });
    expect(
      screen.getByText(
        "Not saved: this agent kept changing while your edit was saved.",
      ),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(onSave).toHaveBeenCalledWith("Changed.", "");

    again({ kind: "refused", message: "instructions are too long" });
    expect(screen.getByText("instructions are too long")).toBeTruthy();
  });
});

describe("sectionsOf", () => {
  it("reads each ## line as a section, with the line it starts on", () => {
    expect(sectionsOf("Intro\n## Job\ntext\n##not one\n## Rules ")).toEqual([
      { title: "Job", line: 1 },
      { title: "Rules", line: 4 },
    ]);
  });
});

describe("changeLines", () => {
  it("holds every line, marked, and counts each way", () => {
    const { lines, added, removed } = changeLines("a\nb\nc", "a\nB\nc");
    expect(lines.map((line) => [line.type, line.content])).toEqual([
      ["context", "a"],
      ["removed", "b"],
      ["added", "B"],
      ["context", "c"],
    ]);
    expect([added, removed]).toEqual([1, 1]);
  });

  it("reads empty instructions as no lines", () => {
    expect(changeLines("", "New.").lines.map((line) => line.type)).toEqual([
      "added",
    ]);
  });
});
