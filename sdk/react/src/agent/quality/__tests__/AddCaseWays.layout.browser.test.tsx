/**
 * Pins Add a case's push command at 390 px: a long slug makes
 * `stigmer push eval` scroll sideways, and the keyboard reaches the
 * command with Tab and scrolls it with the arrow keys.
 */
import "../../../../dist/styles.css";

import { cleanup, render, screen } from "@testing-library/react";
import { userEvent } from "@vitest/browser/context";
import { afterEach, expect, it } from "vitest";
import { AddCaseWays } from "../CaseEditDialogs.js";

afterEach(cleanup);

it("lets the keyboard scroll the push command for a long slug at 390 px", async () => {
  const slug = "customer-support-triage-and-incident-escalation";
  render(
    <div style={{ width: 390 }}>
      <AddCaseWays
        agentSlug={slug}
        ownCount={0}
        onWrite={() => {}}
        onUpload={() => {}}
        onDownload={() => {}}
      />
    </div>,
  );

  const command = `stigmer push eval ./evals --agent ${slug}`;
  const code = await screen.findByText((_, element) => element?.textContent === command, { selector: "code" });
  expect(code.scrollWidth).toBeGreaterThan(code.clientWidth);
  expect(code.scrollLeft).toBe(0);

  // Start from the line above the command, so the next Tab lands on it.
  const above = screen.getByText("Or push it from git:");
  above.setAttribute("tabindex", "-1");
  above.focus();
  await userEvent.tab();
  expect(document.activeElement).toBe(code);
  expect(screen.getByRole("region", { name: "Eval push command" })).toBe(code);

  await userEvent.keyboard("{ArrowRight}");
  await expect.poll(() => code.scrollLeft).toBeGreaterThan(0);
});
