// KIT-15's half for a vault's entries, in a real layout engine: each part
// of the Secrets and Logins sections keeps its section's 8px step from the
// next. The line saying how entries are matched stands clear of the first
// saved entry, or of the line saying none is saved, and the last saved
// entry stands clear of the row that adds one. The sections stacked their parts
// with a margin the line's and the list's own resets swallowed, so these
// met at 0px (stigmer/stigmer#3581). Only a real browser lays them out, so
// only one can pin it.

import "../../../dist/styles.css";

import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import { create } from "@bufbuild/protobuf";
import { VaultSchema } from "@stigmer/apis/ai/stigmer/agentic/vault/v1/api_pb";
import { VaultEntriesEditor } from "../VaultEntriesEditor.js";

/** The step between a section's parts: `gap-2`. */
const STEP = 8;

/** Two saved secrets and no logins, so both a list and an empty line are drawn. */
const VAULT = create(VaultSchema, {
  metadata: { id: "vlt_team", name: "Production" },
  spec: {
    secrets: {
      STRIPE_KEY: { value: "", description: "Charges and refunds" },
      LEDGER_TOKEN: { value: "" },
    },
  },
});

/** Renders the editor in a light kit pane 720px wide. */
function renderPane(): void {
  const pane = document.createElement("div");
  pane.className = "stgm";
  pane.dataset["stgmColorMode"] = "light";
  pane.style.width = "720px";
  document.body.appendChild(pane);
  const nothing = async () => undefined;
  render(
    <VaultEntriesEditor
      vault={VAULT}
      onSetSecrets={nothing}
      onRemoveSecrets={nothing}
      onSetConnection={nothing}
      onRemoveConnections={nothing}
    />,
    { container: pane },
  );
}

/** The part of `section` that holds `element`: the section's own child it sits in. */
function part(section: HTMLElement, element: Element): Element {
  let node: Element = element;
  while (node.parentElement !== null && node.parentElement !== section) node = node.parentElement;
  return node;
}

/** The room from `above`'s bottom edge to `below`'s top edge, in CSS pixels. */
function room(above: Element, below: Element): number {
  return Math.round(below.getBoundingClientRect().top - above.getBoundingClientRect().bottom);
}

afterEach(() => {
  cleanup();
  document.querySelectorAll(".stgm").forEach((node) => node.remove());
});

describe("KIT-15 a vault's entries keep their section's step apart", () => {
  it("keeps the matching line, the saved secrets and the add row apart", () => {
    renderPane();
    const secrets = screen.getByRole("region", { name: "Secrets" });
    const matching = within(secrets).getByText(/^Matched by name/);
    const saved = within(secrets).getAllByRole("listitem");
    const add = within(secrets).getByRole("form", { name: "Add a secret" });
    expect.soft(room(matching, saved[0]!), "the matching line to the first saved secret").toBeGreaterThanOrEqual(STEP);
    expect.soft(room(saved[saved.length - 1]!, add), "the last saved secret to the add row").toBeGreaterThanOrEqual(STEP);
  });

  it("keeps the matching line, the empty list's line and the add row apart", () => {
    renderPane();
    const logins = screen.getByRole("region", { name: "Logins" });
    const matching = within(logins).getByText(/^Matched by the address/);
    const empty = part(logins, within(logins).getByText("No logins saved."));
    const add = within(logins).getByRole("form", { name: "Add a login" });
    expect.soft(room(matching, empty), "the matching line to No logins saved.").toBeGreaterThanOrEqual(STEP);
    expect.soft(room(empty, add), "No logins saved. to the add row").toBeGreaterThanOrEqual(STEP);
  });
});
