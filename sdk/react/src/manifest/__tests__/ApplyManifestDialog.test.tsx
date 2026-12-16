// Tests for ApplyManifestDialog's onApplied contract — the refresh
// signal every Library list page wires to appear-without-reload. It must
// fire on full success AND when the operator dismisses the dialog after a
// partial apply (some documents applied, a later one failed), and must
// never fire when nothing applied. Historically onApplied's predecessor
// had zero coverage and stayed unwired at every call site; this locks the
// contract the list pages now depend on. And the preview badge names a
// rename for a document that keeps its id under a new slug, and the row
// says, before Apply, when a kind keeps a declared slug or visibility.

import { describe, it, expect, vi, beforeAll, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent, waitFor } from "@testing-library/react";
import { ApplyManifestDialog } from "../ApplyManifestDialog";
import type {
  ManifestPreviewEntry,
  UseApplyManifestReturn,
} from "../useApplyManifest";

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function showModal() {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function close() {
    this.open = false;
  };
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

// A preview entry in a chosen terminal status; the document shape is only
// what the dialog's preview row and apply flow read.
function entry(
  slug: string,
  status: ManifestPreviewEntry["status"],
): ManifestPreviewEntry {
  return {
    document: {
      handler: { yamlKind: "Routine", displayName: "Routine" },
      name: slug,
      slug,
      org: "acme",
    },
    action: "create",
    slugKept: false,
    visibilityKept: false,
    status,
  } as ManifestPreviewEntry;
}

// The mock's mutable knobs: the entries the hook exposes and the terminal
// entries applyAll resolves to. Set per test before rendering.
let mockEntries: readonly ManifestPreviewEntry[] | null;
let applyAllResult: readonly ManifestPreviewEntry[];
const applyAllMock = vi.fn(async () => applyAllResult);

vi.mock("../useApplyManifest", () => ({
  useApplyManifest: (): UseApplyManifestReturn =>
    ({
      content: "kind: Routine",
      setContent: vi.fn(),
      readFile: vi.fn(),
      entries: mockEntries,
      validationError: null,
      isValidating: false,
      hasRedactedSecrets: false,
      applyAll: applyAllMock,
      isApplying: false,
      reset: vi.fn(),
    }) as UseApplyManifestReturn,
}));

// CodeMirror stays out of the test environment.
vi.mock("../YamlEditor", () => ({
  YamlEditor: () => <div data-testid="yaml-editor" />,
}));

describe("ApplyManifestDialog — onApplied", () => {
  it("fires with the applied entries on full success and closes", async () => {
    mockEntries = [entry("a", "pending"), entry("b", "pending")];
    applyAllResult = [entry("a", "applied"), entry("b", "applied")];
    const onApplied = vi.fn();
    const onOpenChange = vi.fn();

    render(
      <ApplyManifestDialog
        open
        onOpenChange={onOpenChange}
        org="acme"
        onApplied={onApplied}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /apply/i }));

    await waitFor(() => expect(onApplied).toHaveBeenCalledTimes(1));
    expect(
      onApplied.mock.calls[0][0].map((e: ManifestPreviewEntry) => e.document.slug),
    ).toEqual(["a", "b"]);
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("fires with only the applied subset when a partial apply is dismissed", async () => {
    // Applied one, failed the next — the dialog stays open on failure.
    mockEntries = [entry("a", "applied"), entry("b", "failed")];
    applyAllResult = [entry("a", "applied"), entry("b", "failed")];
    const onApplied = vi.fn();
    const onOpenChange = vi.fn();

    render(
      <ApplyManifestDialog
        open
        onOpenChange={onOpenChange}
        org="acme"
        onApplied={onApplied}
      />,
    );

    // Apply first: full success did not happen, so onApplied has not fired.
    fireEvent.click(screen.getByRole("button", { name: /apply/i }));
    await waitFor(() => expect(applyAllMock).toHaveBeenCalled());
    expect(onApplied).not.toHaveBeenCalled();

    // Dismiss with an applied entry present → refresh the list.
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onApplied).toHaveBeenCalledTimes(1);
    expect(
      onApplied.mock.calls[0][0].map((e: ManifestPreviewEntry) => e.document.slug),
    ).toEqual(["a"]);
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("does not fire when the dialog is dismissed with nothing applied", () => {
    mockEntries = [entry("a", "pending")];
    const onApplied = vi.fn();

    render(
      <ApplyManifestDialog
        open
        onOpenChange={vi.fn()}
        org="acme"
        onApplied={onApplied}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onApplied).not.toHaveBeenCalled();
  });
});

describe("ApplyManifestDialog — preview badge", () => {
  it("names a rename for a document the apply will rename", () => {
    mockEntries = [{ ...entry("support-bot", "pending"), action: "rename" }];
    render(<ApplyManifestDialog open onOpenChange={vi.fn()} org="acme" />);
    expect(screen.getByText("Will rename")).toBeTruthy();
  });
});

describe("ApplyManifestDialog — a slug the resource was renamed away from", () => {
  it("badges the row Renamed, says the current slug, and keeps Apply enabled", () => {
    mockEntries = [
      { ...entry("test-bot", "pending"), action: "renamed", currentSlug: "support-bot" },
    ];
    render(<ApplyManifestDialog open onOpenChange={vi.fn()} org="acme" />);
    expect(screen.getByText("Renamed")).toBeTruthy();
    expect(
      screen.getByText(
        "test-bot was renamed to support-bot. Set metadata.slug to support-bot to apply.",
      ),
    ).toBeTruthy();
    // The server has the last word, so the preview does not block Apply.
    const apply = screen.getByRole("button", { name: "Apply" }) as HTMLButtonElement;
    expect(apply.disabled).toBe(false);
  });

  it("drops the sentence once the row is no longer waiting to be applied", () => {
    mockEntries = [
      {
        ...entry("test-bot", "failed"),
        action: "renamed",
        currentSlug: "support-bot",
        errorMessage: "refused",
      },
    ];
    render(<ApplyManifestDialog open onOpenChange={vi.fn()} org="acme" />);
    expect(screen.queryByText(/was renamed to support-bot/)).toBeNull();
  });
});

describe("ApplyManifestDialog — a declared change the kind keeps", () => {
  it("says, before Apply, that a kind keeps a visibility it cannot change", () => {
    mockEntries = [{ ...entry("nightly", "pending"), action: "update", visibilityKept: true }];
    render(<ApplyManifestDialog open onOpenChange={vi.fn()} org="acme" />);
    expect(screen.getByText("Routine visibility does not change, so it keeps its visibility.")).toBeTruthy();
  });

  it("says, before Apply, that a kind keeps a slug it cannot change", () => {
    mockEntries = [{ ...entry("nightly", "pending"), action: "update", slugKept: true }];
    render(<ApplyManifestDialog open onOpenChange={vi.fn()} org="acme" />);
    expect(screen.getByText("Routine slugs do not change, so it keeps this slug.")).toBeTruthy();
  });

  it("adds no line when the apply makes every declared change", () => {
    mockEntries = [{ ...entry("nightly", "pending"), action: "update" }];
    render(<ApplyManifestDialog open onOpenChange={vi.fn()} org="acme" />);
    expect(screen.queryByText(/does not change|do not change/)).toBeNull();
  });
});
