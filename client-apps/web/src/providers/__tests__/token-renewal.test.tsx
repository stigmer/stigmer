// ---------------------------------------------------------------------------
// A renewed access token changes nothing on screen (stigmer#3691)
//
// The console renews its access token on its own, 60 seconds before it
// expires. The bundled sign-in sets no lifetime, so its tokens last
// Keycloak's default of 300 seconds and a renewal lands every four minutes.
// This suite holds a console open through an hour of them:
//
//   - the page under the gates is never taken down, so a half-typed message
//     stays, and neither gate asks its question again;
//   - the person stays in their organization, also while another tab works in
//     a different one (the tabs share the remembered organization);
//   - the next call carries the newest token, and that call (saving an
//     organization, which reads the list again) leaves the page standing too.
//
// Real here: the console's OIDC provider with its oidc-client-ts manager, the
// sign-in guard, the SDK client and its transport, the identity gate, and the
// organization provider and gate, nested as Providers.tsx nests them.
// Stubbed: the network (the issuer and the API) and the clock.
// ---------------------------------------------------------------------------

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { create } from "@bufbuild/protobuf";
import { IdentityAccountSchema } from "@stigmer/apis/ai/stigmer/iam/identityaccount/v1/api_pb";
import { OrganizationSchema } from "@stigmer/apis/ai/stigmer/tenancy/organization/v1/api_pb";
import { OrganizationsSchema } from "@stigmer/apis/ai/stigmer/tenancy/organization/v1/io_pb";
import { FetchCacheProvider, OrgProvider, useOrg } from "@stigmer/react-sdk";
import { answer, fakeApi, requestUrl } from "@/__test-utils__/fake-api";
import { AuthGuard } from "@/auth/AuthGuard";
import OidcAuthProvider from "@/auth/oidc/OidcAuthProvider";
import { IdentityAccountGate } from "@/domain/_shared/identity/IdentityAccountGate";
import { OrgGate } from "@/domain/_shared/org/OrgGate";
import { StigmerTransportBridge } from "../StigmerTransportBridge";

vi.mock("@/config/env", () => ({
  getApiBaseUrl: () => "https://api.example.test",
}));
vi.mock("@/config/runtime-config", () => ({
  getRuntimeConfig: () => ({ authMode: "oidc" }),
}));
vi.mock("next/navigation", () => ({ usePathname: () => "/" }));
vi.mock("next-themes", () => ({
  useTheme: () => ({ resolvedTheme: "light" }),
}));

const ISSUER = "https://signin.example.test/realms/stigmer";
const CLIENT_ID = "stigmer-console";
const TOKEN_LIFETIME_S = 300;
const RENEWED_EVERY_S = TOKEN_LIFETIME_S - 60;
const RENEWALS = 3600 / RENEWED_EVERY_S;
const SCOPE = "openid email profile offline_access";
const TYPED = "Please check the invoice from";

const acme = create(OrganizationSchema, {
  metadata: { id: "org_acme", name: "Acme", slug: "acme" },
});
const globex = create(OrganizationSchema, {
  metadata: { id: "org_globex", name: "Globex", slug: "globex" },
});

/** When each renewal reached the issuer, in seconds since the page opened. */
let renewedAt: number[];
let api: ReturnType<typeof fakeApi>;

beforeEach(() => {
  vi.useFakeTimers({
    toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"],
  });
  const openedAt = Date.now();
  renewedAt = [];
  api = fakeApi({
    whoAmI: () =>
      answer(
        IdentityAccountSchema,
        create(IdentityAccountSchema, { metadata: { id: "ida_ana", name: "Ana" } }),
      ),
    listMine: () =>
      answer(
        OrganizationsSchema,
        create(OrganizationsSchema, { entries: [acme, globex] }),
      ),
  });

  /** The issuer's answer, or null for an address that is not one of its own. */
  function issuer(url: string): Response | null {
    if (url === `${ISSUER}/.well-known/openid-configuration`) {
      return Response.json({
        issuer: ISSUER,
        authorization_endpoint: `${ISSUER}/auth`,
        token_endpoint: `${ISSUER}/token`,
      });
    }
    if (url !== `${ISSUER}/token`) return null;
    renewedAt.push(Math.round((Date.now() - openedAt) / 1000));
    return Response.json({
      access_token: `token-${renewedAt.length}`,
      refresh_token: `refresh-${renewedAt.length}`,
      token_type: "Bearer",
      scope: SCOPE,
      expires_in: TOKEN_LIFETIME_S,
    });
  }
  vi.stubGlobal(
    "fetch",
    async (input: RequestInfo | URL, init?: RequestInit) =>
      issuer(requestUrl(input)) ?? api.fetch(input, init),
  );

  // A person who signed in just before: the session oidc-client-ts stores.
  sessionStorage.setItem(
    `oidc.user:${ISSUER}:${CLIENT_ID}`,
    JSON.stringify({
      access_token: "token-0",
      refresh_token: "refresh-0",
      token_type: "Bearer",
      scope: SCOPE,
      profile: { sub: "ana", iss: ISSUER, aud: CLIENT_ID, exp: 0, iat: 0 },
      expires_at: Math.floor(openedAt / 1000) + TOKEN_LIFETIME_S,
    }),
  );
});

afterEach(() => {
  // Unmounted first: the session's timers belong to the clock taken away here.
  cleanup();
  sessionStorage.clear();
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

/** Lets `seconds` pass on the page's clock. */
const pass = (seconds: number): Promise<void> =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(seconds * 1000);
  });

/** Saves the organization the person is in, as far as the provider sees it. */
function SaveOrganization() {
  const { refresh, activeOrg } = useOrg();
  return (
    <button onClick={() => refresh()}>Save {activeOrg?.metadata?.name}</button>
  );
}

/**
 * Opens the console in Acme, types into it, and lets an hour of renewals pass
 * while another tab works in Globex.
 */
async function typeThroughAnHour(): Promise<HTMLTextAreaElement> {
  render(
    <OidcAuthProvider
      config={{
        issuer: ISSUER,
        clientId: CLIENT_ID,
        audience: "https://stigmer.example.test",
      }}
    >
      <AuthGuard>
        <StigmerTransportBridge>
          <IdentityAccountGate>
            <FetchCacheProvider>
              <OrgProvider>
                <OrgGate>
                  <textarea aria-label="Message" />
                  <SaveOrganization />
                </OrgGate>
              </OrgProvider>
            </FetchCacheProvider>
          </IdentityAccountGate>
        </StigmerTransportBridge>
      </AuthGuard>
    </OidcAuthProvider>,
  );
  await pass(1);
  const message = screen.getByLabelText<HTMLTextAreaElement>("Message");
  fireEvent.change(message, { target: { value: TYPED } });
  localStorage.setItem("stigmer:activeOrg", "org_globex");
  // One renewal at a time, so that each is drawn before the next.
  for (let n = 0; n < RENEWALS; n += 1) await pass(RENEWED_EVERY_S);
  expect(renewedAt).toEqual(
    Array.from({ length: RENEWALS }, (_, n) => (n + 1) * RENEWED_EVERY_S),
  );
  return message;
}

/** The very box that was typed into is still there, with its text, in Acme. */
function expectNothingChanged(message: HTMLTextAreaElement): void {
  expect(screen.queryByLabelText("Message"), "the page was taken down").toBe(message);
  expect(message.value).toBe(TYPED);
  expect(screen.queryByRole("button", { name: "Save Acme" })).not.toBeNull();
}

/** The credential of each call to `rpc`, in order. */
const sentTo = (rpc: string) =>
  api.calls.filter((call) => call.rpc === rpc).map((call) => call.authorization);

describe("a console held open through an hour of token renewals", () => {
  it("keeps the page and what is typed on it, and asks who the person is and for their organizations once", async () => {
    const message = await typeThroughAnHour();

    expectNothingChanged(message);
    expect(sentTo("whoAmI")).toEqual(["Bearer token-0"]);
    expect(sentTo("listMine")).toEqual(["Bearer token-0"]);
  });

  it("sends the newest token on the next call, and saving an organization keeps the page too", async () => {
    const message = await typeThroughAnHour();

    fireEvent.click(screen.getByRole("button", { name: "Save Acme" }));
    await pass(1);

    expect(sentTo("listMine")).toEqual([
      "Bearer token-0",
      `Bearer token-${RENEWALS}`,
    ]);
    expectNothingChanged(message);
  });
});
