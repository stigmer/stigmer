import { test, expect } from "@playwright/test";
import { OIDC_ISSUER, OIDC_STACK } from "../../fixtures/oidc";
import { openLauncherForChat } from "../../helpers/session";

/**
 * A console left open while its access token renews (stigmer#3691).
 *
 * The console renews the token by itself, 60 seconds before it runs out.
 * A person who is typing meanwhile must not notice: the page stays, with
 * the half-written message in it, and the next call sends a renewed token.
 *
 * The browser's clock is moved on to each renewal, so nothing waits four
 * minutes. The tokens are real: the issuer mints each one, and the server
 * verifies the one it is sent. Two renewals, because the second starts only
 * once the page holds the token of the first.
 *
 * Stack shape: `STIGMER_E2E_OIDC=1`; without it the arm SKIPS with the reason.
 */

const API_PORT = process.env.STIGMER_E2E_API_PORT ?? "7234";
/** The issuer's tokens live five minutes; the console renews one a minute early. */
const RENEWAL_AFTER_MS = 4 * 60 * 1000;
const TYPED = "Please check the invoice from";

test.describe("a console open while its access token renews", () => {
  test.skip(
    !OIDC_STACK,
    "needs the OIDC stack shape — run with STIGMER_E2E_OIDC=1",
  );

  test("keeps a half-written message, and sends a renewed token on the next call", async ({
    page,
  }) => {
    await page.clock.install();
    const message = await openLauncherForChat(page);
    await message.fill(TYPED);

    const renewed: string[] = [];
    for (let renewal = 1; renewal <= 2; renewal += 1) {
      const answer = page.waitForResponse(`${OIDC_ISSUER}/token`, {
        timeout: 15_000,
      });
      await page.clock.fastForward(RENEWAL_AFTER_MS);
      const { access_token } = (await (await answer).json()) as {
        access_token: string;
      };
      renewed.push(`Bearer ${access_token}`);
    }
    await expect(message).toHaveValue(TYPED);

    const nextCall = page.waitForRequest(
      (request) =>
        new URL(request.url()).port === API_PORT && request.method() === "POST",
    );
    await page.getByRole("link", { name: "Dashboard", exact: true }).click();
    expect(renewed).toContain((await nextCall).headers()["authorization"]);
    // A token the server refused would have signed the person out instead.
    await expect(
      page.getByRole("region", { name: "From first agent to your users" }),
    ).toBeVisible({ timeout: 15_000 });
  });
});
