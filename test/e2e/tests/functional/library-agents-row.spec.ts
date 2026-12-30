import { test, expect } from "../../fixtures";
import { sidePanel } from "../../helpers/side-panel";

/**
 * A row of the agents list against the live OSS stack: it says who made the
 * agent and when, as the server stamped it, and keeps saying it while a
 * search finds the agent (the search result's own `created_by`); its Start
 * session opens the agent in the side panel beside the list, without
 * opening the agent first.
 *
 * The kit's tests pin the row against a scripted server; what only a live
 * one proves is that the maker the server stamps reaches the row through
 * both the list and search, and that the row's Start session opens the
 * panel the agent page's own opens.
 */

/** "Made by Ada Lovelace, …" for a named maker, "Made …" for a gone account, as the row writes it. */
function madePrefix(maker: { displayName?: string; email?: string } | undefined): string {
  const by = maker?.displayName || maker?.email || "";
  return by === "" ? "Made " : `Made by ${by}, `;
}

test.describe("A row of the agents list", () => {
  test("names its maker while browsing and searching, and starts a session with its agent", async ({ page, stigmerClient, freshOrg }) => {
    const name = `Refund checker ${Date.now()}`;
    const agent = await stigmerClient.agent.create({
      name,
      org: freshOrg.slug,
      instructions: "Check each refund against the policy and draft the reply.",
    });
    const prefix = madePrefix(agent.status?.audit?.specAudit?.createdBy);
    try {
      await page.goto("/library/agents");
      const rows = page.getByRole("list", { name: "Resource list" }).getByRole("listitem");
      const row = rows.filter({ hasText: name });
      await expect(row).toContainText(`${prefix}just now`, { timeout: 15_000 });

      await page.getByRole("textbox", { name: "Search agents" }).fill("refund checker");
      await expect(rows).toHaveCount(1, { timeout: 15_000 });
      await expect(row).toContainText(`${prefix}just now`);

      await row.hover();
      await page.getByRole("button", { name: `Start session with ${name}`, exact: true }).click();
      // The panel is headed by the agent it opened, beside the list, which stays where it was.
      await expect(sidePanel(page).getByRole("heading", { name, exact: true })).toBeVisible({ timeout: 15_000 });
      await expect(page).toHaveURL(/\/library\/agents$/);
      await expect(row).toBeVisible();
    } finally {
      await stigmerClient.agent.delete(agent.metadata!.id).catch(() => {});
    }
  });
});
