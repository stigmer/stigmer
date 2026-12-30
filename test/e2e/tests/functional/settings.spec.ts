import { test, expect } from "@playwright/test";

/**
 * Settings pages structural tests.
 *
 * Verifies that the settings routes render their section heading, do not
 * crash with an error boundary, and, for the sections whose behaviour
 * depends on the edition, show exactly the open-source posture: either the
 * section works (its primary control is there), or its notice
 * (role="status") says where the feature is available.
 */

// Sections are located through the accessibility tree: each settings
// section is a <section aria-labelledby={headingId}> whose heading gives it
// an accessible name, i.e. role=region. The heading ids themselves are
// minted per mount with useId() (oss#619) and carry no stable value to
// anchor on — the accessible name is the contract.
/** What an edition-dependent section shows on the open-source server. */
type OssPosture =
  | { readonly notice: string }
  | { readonly works: { readonly role: "button" | "list" | "textbox"; readonly name: string } };

const SETTINGS_SECTIONS: readonly {
  readonly path: string;
  readonly headingText: string;
  readonly oss?: OssPosture;
}[] = [
  {
    path: "/settings/api-keys",
    headingText: "API keys",
    oss: { works: { role: "button", name: "New API key" } },
  },
  {
    path: "/settings/vaults",
    headingText: "Vaults",
  },
  {
    path: "/settings/members",
    headingText: "Members",
    oss: { works: { role: "list", name: "Organization members" } },
  },
  {
    path: "/settings/teams",
    headingText: "Teams",
    oss: { notice: "Teams come with Stigmer Enterprise and Cloud." },
  },
  {
    path: "/settings/access-history",
    headingText: "Access history",
    oss: { notice: "The access history comes with Stigmer Enterprise and Cloud." },
  },
  {
    path: "/settings/invitations",
    headingText: "Invitations",
    oss: { notice: "Invitations come with Stigmer Enterprise and Cloud." },
  },
  {
    path: "/settings/federation-issuers",
    headingText: "Federation issuers",
    oss: { notice: "Federation issuers come with Stigmer Enterprise and Cloud." },
  },
  {
    path: "/settings/oauth-apps",
    headingText: "OAuth apps",
    oss: { works: { role: "button", name: "New OAuth app" } },
  },
  {
    path: "/settings/org-profile",
    headingText: "Organization profile",
  },
  {
    path: "/settings/org-preferences",
    headingText: "Organization preferences",
  },
  {
    path: "/settings/account-preferences",
    headingText: "Account preferences",
    oss: { works: { role: "textbox", name: "Standing context" } },
  },
  {
    path: "/settings/memory",
    headingText: "Memory",
  },
  {
    path: "/settings/billing",
    headingText: "Billing",
    oss: { notice: "Plans and invoices come with Stigmer Cloud." },
  },
  {
    path: "/settings/usage",
    headingText: "Usage",
  },
];

test.describe("Settings index", () => {
  test("renders sr-only heading, the overview's heading and all group sections", async ({ page }) => {
    await page.goto("/settings");

    const heading = page.locator("h1");
    await expect(heading).toHaveText("Settings", { timeout: 15_000 });
    // Two visible "Settings" headings at a desk's width: the area's list beside
    // the page heads itself, and the landing heads its own overview of the pages.
    const list = page.getByRole("navigation", { name: "Settings", exact: true });
    await expect(list.getByRole("heading", { level: 2, name: "Settings" })).toBeVisible();
    await expect(page.getByRole("heading", { level: 2, name: "Settings" })).toHaveCount(2);

    await expect(
      page.getByRole("heading", { name: "Organization" }),
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Configuration" }),
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Billing and usage" }),
    ).toBeVisible();
  });

  test("the Settings area lists its pages beside the page, under the top bar's Settings", async ({
    page,
  }) => {
    await page.goto("/settings");

    const list = page.getByRole("navigation", { name: "Settings", exact: true });
    await expect(list).toBeVisible({ timeout: 15_000 });

    await expect(list.getByRole("link", { name: "API keys" })).toBeVisible();
    await expect(
      list.getByRole("link", { name: "Vaults" }),
    ).toBeVisible();
    await expect(list.getByRole("link", { name: "Members" })).toBeVisible();

    // The way out is the bar's areas: Settings is lit there.
    await expect(
      page
        .getByRole("navigation", { name: "Main navigation" })
        .getByRole("link", { name: "Settings", exact: true }),
    ).toHaveAttribute("aria-current", "page");
  });

  test("settings error boundary does not render", async ({ page }) => {
    await page.goto("/settings");

    const heading = page.locator("h1");
    await expect(heading).toBeVisible({ timeout: 15_000 });

    await expect(page.getByText("Something went wrong")).toHaveCount(0);
  });
});

test.describe("Settings sections", () => {
  for (const section of SETTINGS_SECTIONS) {
    test(`${section.headingText} (${section.path}) renders section heading`, async ({
      page,
    }) => {
      await page.goto(section.path);

      // The region only has this accessible name if the heading↔section
      // aria-labelledby association is intact — the same wiring the old
      // literal-id selectors asserted, now checked through semantics.
      const region = page.getByRole("region", { name: section.headingText, exact: true });
      await expect(region).toBeVisible({ timeout: 15_000 });
      await expect(
        region.getByRole("heading", { name: section.headingText, exact: true }),
      ).toBeVisible();

      await expect(page.getByText("Something went wrong")).toHaveCount(0);
    });
  }

  test("Organization preferences carries the memory consent toggle", async ({
    page,
  }) => {
    await page.goto("/settings/org-preferences");

    const region = page.getByRole("region", { name: "Organization preferences" });
    await expect(region).toBeVisible({ timeout: 15_000 });

    // The org half of the double opt-in (oss#293). In OSS
    // local mode this is the ONLY memory switch (the account scope
    // collapses), so its presence here is load-bearing. Read-only
    // assertion — flipping would mutate the shared local org.
    const memorySwitch = region.getByRole("switch", { name: "Agents may remember confirmed facts" });
    await expect(memorySwitch).toBeVisible();
    await expect(memorySwitch).toHaveAttribute("aria-checked", /true|false/);
    // The transparency helper copy is the switch's accessible description,
    // and on a server that trusts every request it says this switch alone
    // decides (stigmer/stigmer#1439): no member consent sits behind it.
    await expect(memorySwitch).toHaveAttribute("aria-describedby", /.+/);
    await expect(memorySwitch).toHaveAccessibleDescription(/this switch alone decides memory/);
  });

  test("Account preferences says memory follows the organization and offers no switch of its own", async ({
    page,
  }) => {
    await page.goto("/settings/account-preferences");

    const region = page.getByRole("region", { name: "Account preferences" });
    await expect(region).toBeVisible({ timeout: 15_000 });

    // A laptop server has one person, so the account's memory switch would
    // decide nothing (stigmer/stigmer#1439): the row states that the
    // organization's setting rules instead. The statement is awaited first —
    // while the server's posture loads the row renders nothing, so a bare
    // "no switch" would pass before the row exists.
    await expect(region.getByText(/memory follows your organization's setting/)).toBeVisible();
    // Named as the account's switch is, so a rename can't make this pass on its own.
    await expect(region.getByRole("switch", { name: "Agents may remember confirmed facts about me" })).toHaveCount(0);
  });

  for (const section of SETTINGS_SECTIONS) {
    const posture = section.oss;
    if (!posture) continue;
    test(`${section.headingText} shows its open-source posture`, async ({ page }) => {
      await page.goto(section.path);

      const region = page.getByRole("region", { name: section.headingText, exact: true });
      await expect(region).toBeVisible({ timeout: 15_000 });

      if ("notice" in posture) {
        await expect(region.getByRole("status")).toContainText(posture.notice);
      } else {
        // No edition notice. A status is not the test: an empty list's
        // "nothing here yet" is a status too, and a page that works shows it.
        await expect(region.getByText(/with Stigmer (Enterprise|Cloud)/)).toHaveCount(0);
        // An empty list repeats its page's create act in the empty panel, so
        // the first is the header's.
        await expect(
          region.getByRole(posture.works.role, { name: posture.works.name }).first(),
        ).toBeVisible();
      }
    });
  }
});
