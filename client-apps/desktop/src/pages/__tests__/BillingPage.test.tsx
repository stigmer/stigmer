/**
 * Pins where the desktop billing page sends Stripe back to: the build's web
 * console only while the chosen server is the build's own, which that
 * console fronts. On any other server the page hands the kit `null`, "no
 * address known here", so nobody finishes a card setup on a site that knows
 * nothing of their server. What the kit draws for each is pinned in
 * @stigmer/react-sdk.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import type { BillingRedirect } from "@stigmer/react-sdk";
import { mockTauri } from "../../__test-utils__/tauri";

const server = vi.hoisted(() => ({ origin: "" }));
vi.mock("../../server/ServerProvider", () => ({ useServer: () => ({ origin: server.origin }) }));
vi.mock("../../config", () => ({
  CONSOLE_URL: "https://app.stigmer.ai",
  buildDefaultServer: () => "https://api.stigmer.ai",
}));
const seen = vi.hoisted(() => ({ redirects: [] as unknown[] }));
vi.mock("@stigmer/react-sdk", () => ({
  BillingSection: ({ redirect }: { redirect?: unknown }) => {
    seen.redirects.push(redirect);
    return null;
  },
}));

import BillingPage from "../settings/BillingPage";

function renderBilling(origin: string): BillingRedirect | null | undefined {
  server.origin = origin;
  render(
    <MemoryRouter>
      <BillingPage />
    </MemoryRouter>,
  );
  return seen.redirects.at(-1) as BillingRedirect | null | undefined;
}

beforeEach(() => {
  seen.redirects.length = 0;
});

describe("desktop BillingPage", () => {
  it("on the build's own server, opens Stripe in the system browser and returns to the build's console", async () => {
    const tauri = mockTauri({ open_auth_in_browser: () => undefined });
    const redirect = renderBilling("https://api.stigmer.ai");

    expect(redirect?.returnUrl).toBe("https://app.stigmer.ai/desktop/billing");
    await redirect?.openUrl?.("https://checkout.stripe.com/c/setup_1");
    expect(tauri.callsTo("open_auth_in_browser")).toEqual([{ authUrl: "https://checkout.stripe.com/c/setup_1" }]);
  });

  it("on another server, names no console for Stripe to return to", () => {
    expect(renderBilling("https://stigmer.acme.example")).toBeNull();
  });
});
