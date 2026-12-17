import "../../../dist/styles.css";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { page } from "@vitest/browser/context";
import { afterEach, expect, it } from "vitest";
import { ModelSelector } from "../ModelSelector";
import { ModelRegistryContext } from "../ModelRegistryContext";
import { REGISTRY } from "./readiness-fixture";

afterEach(async () => {
  cleanup();
  await page.viewport(1280, 800);
});

it.each([390, 1440])("keeps the model scroll area inset at %i px", async (width) => {
  await page.viewport(width, 844);
  render(
    <ModelRegistryContext.Provider value={REGISTRY}>
      <ModelSelector value={undefined} onValueChange={() => {}} harness="stigmer" />
    </ModelRegistryContext.Provider>,
  );
  fireEvent.click(screen.getAllByRole("button")[0]!);
  const popup = await screen.findByRole("dialog", { name: "Model selector" });
  const scroll = (await screen.findByRole("listbox", { name: "Available models" })).parentElement!;
  const inset = popup.getBoundingClientRect().bottom - scroll.getBoundingClientRect().bottom - popup.clientTop;
  expect(inset).toBeGreaterThanOrEqual(4);
});
