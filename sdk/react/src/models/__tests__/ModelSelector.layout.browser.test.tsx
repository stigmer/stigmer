// Layout contract for the model selector's popup, in a real Chromium via
// `vitest.a11y.config.ts`: the model list's scroll area ends an inset above
// the popup's bottom border instead of running into it (stigmer#3728), at a
// phone's width and a desktop's. The popup owns the bottom padding because a
// scroll box's own padding scrolls out of view with its rows. Rendered
// against the SHIPPED stylesheet (`dist/styles.css`), like the other layout
// suites.

import "../../../dist/styles.css";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { page } from "@vitest/browser/context";
import { afterEach, expect, it } from "vitest";
import { ModelSelector } from "../ModelSelector";
import { ModelRegistryContext } from "../ModelRegistryContext";
import { REGISTRY } from "./readiness-fixture";

const overflowingRegistry = {
  ...REGISTRY,
  models: Array.from({ length: 16 }, (_, index) => ({
    ...REGISTRY.models[0]!,
    modelId: `model-${index}`,
    displayName: `Model ${index + 1}`,
  })),
};

afterEach(async () => {
  cleanup();
  await page.viewport(1280, 800);
});

it.each([390, 1440])("keeps the model scroll area inset at %i px", async (width) => {
  await page.viewport(width, 844);
  render(
    <ModelRegistryContext.Provider value={overflowingRegistry}>
      <ModelSelector value={undefined} onValueChange={() => {}} harness="stigmer" />
    </ModelRegistryContext.Provider>,
  );
  fireEvent.click(screen.getAllByRole("button")[0]!);
  const popup = await screen.findByRole("dialog", { name: "Model selector" });
  const scroll = (await screen.findByRole("listbox", { name: "Available models" })).parentElement!;
  scroll.scrollTop = scroll.scrollHeight;
  expect(scroll.scrollTop).toBeGreaterThan(0);
  const inset = popup.getBoundingClientRect().bottom - scroll.getBoundingClientRect().bottom - popup.clientTop;
  expect(inset).toBeGreaterThanOrEqual(8);
});
