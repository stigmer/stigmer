/**
 * Pins Run evals' Keys list (`RunEvalsVaults`) where it has no vault to
 * offer: while the organization's vaults are read, and when it has no
 * shared vault (My vault alone is never offered). The list itself, ticked
 * in order and saying what each vault holds, is pinned through the form
 * in RunEvalsForm.test.tsx.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { RunEvalsVaults } from "../RunEvalsVaults";

const list = vi.hoisted(() => ({ vaults: [] as unknown[], isLoading: false }));

vi.mock("../../vault/useVaultList.js", async (original) => ({
  ...(await original<typeof import("../../vault/useVaultList.js")>()),
  useVaultList: () => list,
}));

afterEach(() => {
  cleanup();
  list.vaults = [];
  list.isLoading = false;
});

describe("RunEvalsVaults with nothing to offer", () => {
  it("says the vaults are being read", () => {
    list.isLoading = true;
    render(<RunEvalsVaults org="org_acme" value={[]} onChange={() => {}} heldOf={() => ""} />);
    expect(screen.getByText("Loading vaults…")).toBeDefined();
  });

  it("says the organization has no shared vault, never offering My vault", () => {
    list.vaults = [{ metadata: { slug: "mine", name: "" }, spec: { owner: { case: "person" }, secrets: {}, connections: {} } }];
    render(<RunEvalsVaults org="org_acme" value={[]} onChange={() => {}} heldOf={() => ""} />);
    expect(screen.getByText("No shared vaults yet.")).toBeDefined();
    expect(screen.queryByRole("checkbox")).toBeNull();
  });
});
