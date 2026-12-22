import { test, expect } from "../../fixtures";

/**
 * Deleting an agent that other agents hand work to is refused, and the
 * agents list names each of them with a link, against the live OSS stack.
 *
 * The server refuses the delete with its sentence and, beside it, the
 * listing agents as data (reason STILL_LISTED, `listed_by`). The list reads
 * each one's name only after the refusal and says it as the dialog's own
 * answer, with Close as its only act; nothing is deleted.
 *
 * The kit's tests pin the dialog against a scripted server; what only a live
 * one proves is that the reason and its agents arrive as the page reads them.
 */

test.describe("An agent other agents hand work to", () => {
  test("is not deleted, and the refusal names and links each agent that lists it", async ({ page, stigmerClient, freshOrg }) => {
    const matcher = await stigmerClient.agent.create({
      name: "Receipt matcher",
      org: freshOrg.slug,
      instructions: "Match each card transaction to its receipt and flag the ones with none.",
    });
    const close = await stigmerClient.agent.create({
      name: "Month-end close",
      org: freshOrg.slug,
      instructions: "Close the month: hand receipts to the receipt matcher, then post the adjustments.",
      subagents: [{ org: freshOrg.slug, slug: "receipt-matcher" }],
    });
    try {
      await page.goto("/library/agents");
      await page.getByRole("button", { name: "Actions for Receipt matcher", exact: true }).click({ timeout: 15_000 });
      await page.getByRole("menuitem", { name: "Delete", exact: true }).click();
      await page.getByRole("button", { name: "Delete", exact: true }).click();

      const refusal = page.getByRole("dialog").filter({ hasText: "Receipt matcher is still in use." });
      await expect(refusal).toBeVisible();
      await expect(refusal).toContainText("Nothing was deleted.");
      const link = refusal.getByRole("link", { name: "Month-end close" });
      await expect(link).toHaveAttribute("href", new RegExp(`/library/agents/${freshOrg.slug}/month-end-close$`));
      await expect(refusal.getByRole("button", { name: "Delete", exact: true })).toHaveCount(0);

      await refusal.getByRole("button", { name: "Close", exact: true }).first().click();
      await expect(refusal).toBeHidden();
      const after = await stigmerClient.agent.getByReference({ org: freshOrg.slug, slug: "receipt-matcher" });
      expect(after.metadata?.id).toBe(matcher.metadata?.id);
    } finally {
      await stigmerClient.agent.delete(close.metadata!.id).catch(() => {});
      await stigmerClient.agent.delete(matcher.metadata!.id).catch(() => {});
    }
  });
});
