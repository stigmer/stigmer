/**
 * The model picker while its placeholder names the selection ("Platform
 * default"): no row of the list is checked, since the registry's default
 * is not what the person picked (stigmer/stigmer#3673); a picked model is
 * checked as before.
 */
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { ModelSelector } from "../ModelSelector";
import { ModelRegistryContext } from "../ModelRegistryContext";
import { REGISTRY } from "./readiness-fixture";

beforeAll(() => {
  if (!("ResizeObserver" in globalThis)) {
    (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
  }
});

afterEach(cleanup);

function renderSelector(value: string | undefined) {
  render(
    <ModelRegistryContext.Provider value={REGISTRY}>
      <ModelSelector value={value} onValueChange={vi.fn()} harness="stigmer" placeholderLabel="Platform default" />
    </ModelRegistryContext.Provider>,
  );
}

async function checkedRows(): Promise<string[]> {
  fireEvent.click(screen.getAllByRole("button")[0]!);
  await screen.findByPlaceholderText("Search models…");
  return Array.from(document.querySelectorAll<HTMLElement>("[data-model-option]"))
    .filter((row) => row.getAttribute("aria-selected") === "true")
    .map((row) => row.textContent ?? "");
}

describe("ModelSelector with a placeholder", () => {
  it("checks no row while the placeholder names the selection", async () => {
    renderSelector(undefined);
    expect(screen.getAllByRole("button")[0]!.textContent).toContain("Platform default");
    expect(await checkedRows()).toEqual([]);
  });

  it("checks the picked model's row", async () => {
    renderSelector("gpt-5");
    const checked = await checkedRows();
    expect(checked).toHaveLength(1);
    expect(checked[0]).toContain("GPT-5");
  });
});
