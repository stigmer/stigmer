// ---------------------------------------------------------------------------
// OidcAuthProvider — callback single-flight regression tests
//
// The /auth/callback code exchange redeems a one-time authorization code.
// React StrictMode (on by default in Next.js dev) runs mount effects twice,
// so without single-flighting the provider would redeem the code twice —
// the identity provider rejects the second attempt with `invalid_grant`
// ("Invalid authorization code") — and the second run would consume an
// already-deleted redirect path, clobbering the post-login destination
// with "/".
//
// The single-flight memo is module state, so each test re-imports the
// provider via vi.resetModules() + dynamic import instead of a test-only
// reset hook — production code stays free of test scaffolding.
//
// Sign-out: the provider speaks only the OIDC standard. When the issuer
// publishes `end_session_endpoint` it uses RP-initiated logout; when it does
// not (Dex, and any issuer with no logout endpoint) it clears the local
// session and lands on /login. It never builds a vendor URL — the Auth0
// `/v2/logout` fallback is gone.
//
// A failed code exchange: the provider says the sign-in didn't finish, with
// the exchange's reason, instead of looping back into the issuer, and its
// "Sign in again" starts a fresh sign-in redirect that lands home.
// ---------------------------------------------------------------------------

import { describe, it, expect, vi, beforeEach } from "vitest";
import { StrictMode, useEffect } from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { User } from "oidc-client-ts";
import type { OidcConfig } from "../types";

const REDIRECT_PATH_KEY = "stigmer:auth:redirect_path";
const SAVED_PATH = "/agents?tab=all";

const CONFIG: OidcConfig = {
  issuer: "https://auth.example.com",
  clientId: "test-client",
  audience: "https://api.example.com/",
};

const mocks = vi.hoisted(() => {
  const user = {
    access_token: "token-123",
    expired: false,
    profile: { email: "user@example.com" },
  } as unknown as User;

  const manager = {
    signinRedirectCallback: vi.fn(async () => user),
    getUser: vi.fn(async (): Promise<User | null> => null),
    signinRedirect: vi.fn(async () => {}),
    signoutRedirect: vi.fn(async () => {}),
    removeUser: vi.fn(async () => {}),
    metadataService: {
      getEndSessionEndpoint: vi.fn(
        async (): Promise<string | undefined> => undefined,
      ),
    },
    events: {
      addUserLoaded: vi.fn(),
      addUserUnloaded: vi.fn(),
      addAccessTokenExpired: vi.fn(),
      removeUserLoaded: vi.fn(),
      removeUserUnloaded: vi.fn(),
      removeAccessTokenExpired: vi.fn(),
    },
  };

  return { user, manager };
});

vi.mock("../oidc-manager", () => ({
  createUserManager: vi.fn(() => mocks.manager),
}));

// The failed sign-in's screen is the kit's SignInReturnView. Each test
// re-imports the provider (vi.resetModules), so the whole kit would be
// re-imported cold per test; a plain stand-in draws the failure's headline,
// its reason and Sign in again, pressed by the failed-sign-in test.
vi.mock("@stigmer/react-sdk/console", () => ({
  SignInReturnView: ({ error, onSignInAgain }: { error: Error | null; onSignInAgain: () => void }) =>
    error === null ? null : (
      <div>
        <p>The sign-in didn&apos;t finish.</p>
        <p>{error.message}</p>
        <button type="button" onClick={onSignInAgain}>
          Sign in again
        </button>
      </div>
    ),
}));

/** Re-import the provider so its module-scoped single-flight memo is fresh. */
async function importProvider() {
  const { default: OidcAuthProvider } = await import("../OidcAuthProvider");
  return OidcAuthProvider;
}

/** Render the provider at /auth/callback under StrictMode (double effects). */
async function renderAtCallback() {
  const OidcAuthProvider = await importProvider();
  return render(
    <StrictMode>
      <OidcAuthProvider config={CONFIG}>
        <div>app</div>
      </OidcAuthProvider>
    </StrictMode>,
  );
}

describe("OidcAuthProvider callback single-flight", () => {
  let replaceSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    sessionStorage.clear();
    sessionStorage.setItem(REDIRECT_PATH_KEY, SAVED_PATH);

    // happy-dom exposes URL control on window.happyDOM (not in DOM types).
    const happyDom = (
      window as unknown as { happyDOM: { setURL(url: string): void } }
    ).happyDOM;
    happyDom.setURL("http://localhost:3000/auth/callback");
    replaceSpy = vi.fn();
    vi.spyOn(window.location, "replace").mockImplementation(replaceSpy);
  });

  it("redeems the authorization code exactly once under StrictMode", async () => {
    await renderAtCallback();

    await waitFor(() => expect(replaceSpy).toHaveBeenCalled());
    // Guard against a vacuous pass: prove StrictMode actually ran the
    // mount effect twice (each run registers the userLoaded listener).
    expect(
      mocks.manager.events.addUserLoaded.mock.calls.length,
    ).toBeGreaterThanOrEqual(2);
    expect(mocks.manager.signinRedirectCallback).toHaveBeenCalledTimes(1);
  });

  it("navigates every effect run to the saved redirect path, never '/'", async () => {
    await renderAtCallback();

    await waitFor(() => expect(replaceSpy).toHaveBeenCalled());
    for (const call of replaceSpy.mock.calls) {
      expect(call[0]).toBe(SAVED_PATH);
    }
    expect(sessionStorage.getItem(REDIRECT_PATH_KEY)).toBeNull();
  });
});

/**
 * Render the provider on an ordinary page with a restored session, then
 * sign out from a child. The child's `useAuth` is imported AFTER
 * vi.resetModules(), from the same fresh module graph as the provider —
 * a statically imported hook would read the stale AuthContext instance.
 */
async function renderAndLogout() {
  mocks.manager.getUser.mockResolvedValueOnce(mocks.user);
  const OidcAuthProvider = await importProvider();
  const { useAuth } = await import("../../use-auth");

  function LogoutOnceAuthenticated() {
    const { isAuthenticated, logout } = useAuth();
    useEffect(() => {
      if (isAuthenticated) logout();
    }, [isAuthenticated, logout]);
    return null;
  }

  render(
    <OidcAuthProvider config={CONFIG}>
      <LogoutOnceAuthenticated />
    </OidcAuthProvider>,
  );
}

describe("OidcAuthProvider sign-out speaks only the standard", () => {
  let replaceSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    sessionStorage.clear();
    const happyDom = (
      window as unknown as { happyDOM: { setURL(url: string): void } }
    ).happyDOM;
    happyDom.setURL("http://localhost:3000/sessions");
    replaceSpy = vi.fn();
    vi.spyOn(window.location, "replace").mockImplementation(replaceSpy);
  });

  it("uses RP-initiated logout when the issuer publishes end_session_endpoint", async () => {
    mocks.manager.metadataService.getEndSessionEndpoint.mockResolvedValue(
      "https://auth.example.com/protocol/openid-connect/logout",
    );
    await renderAndLogout();

    await waitFor(() =>
      expect(mocks.manager.signoutRedirect).toHaveBeenCalledTimes(1),
    );
    expect(replaceSpy).not.toHaveBeenCalled();
  });

  it("clears the local session and lands on /login when the issuer has no end_session_endpoint", async () => {
    mocks.manager.metadataService.getEndSessionEndpoint.mockResolvedValue(
      undefined,
    );
    await renderAndLogout();

    await waitFor(() => expect(replaceSpy).toHaveBeenCalledWith("/login"));
    expect(mocks.manager.removeUser).toHaveBeenCalledTimes(1);
    expect(mocks.manager.signoutRedirect).not.toHaveBeenCalled();
    expect(sessionStorage.getItem("stigmer:auth:prompt_login")).toBe("1");
  });

  it("never builds a vendor logout URL", async () => {
    mocks.manager.metadataService.getEndSessionEndpoint.mockResolvedValue(
      undefined,
    );
    await renderAndLogout();

    await waitFor(() => expect(replaceSpy).toHaveBeenCalled());
    for (const call of replaceSpy.mock.calls) {
      expect(String(call[0])).not.toContain("/v2/logout");
      expect(String(call[0])).not.toContain(CONFIG.issuer);
    }
  });
});

describe("OidcAuthProvider sign-in prompt after a local sign-out", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    sessionStorage.clear();
    const happyDom = (
      window as unknown as { happyDOM: { setURL(url: string): void } }
    ).happyDOM;
    happyDom.setURL("http://localhost:3000/login");
    vi.spyOn(window.location, "replace").mockImplementation(vi.fn());
  });

  it("sends prompt=login on the next login only", async () => {
    const { requestLoginPrompt } = await import("../prompt-login");
    const OidcAuthProvider = await importProvider();
    const { useAuth } = await import("../../use-auth");

    function LoginButton() {
      const { login } = useAuth();
      return (
        <button type="button" onClick={login}>
          login
        </button>
      );
    }

    mocks.manager.getUser.mockResolvedValueOnce(null);
    render(
      <OidcAuthProvider config={CONFIG}>
        <LoginButton />
      </OidcAuthProvider>,
    );

    requestLoginPrompt();
    fireEvent.click(screen.getByRole("button", { name: "login" }));
    expect(mocks.manager.signinRedirect).toHaveBeenCalledWith({ prompt: "login" });

    fireEvent.click(screen.getByRole("button", { name: "login" }));
    expect(mocks.manager.signinRedirect).toHaveBeenLastCalledWith(undefined);
    expect(sessionStorage.getItem("stigmer:auth:prompt_login")).toBeNull();
  });
});

describe("OidcAuthProvider failed callback", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    sessionStorage.clear();
    const happyDom = (
      window as unknown as { happyDOM: { setURL(url: string): void } }
    ).happyDOM;
    happyDom.setURL("http://localhost:3000/auth/callback");
    vi.spyOn(window.location, "replace").mockImplementation(() => undefined);
    // The provider logs the failed exchange; keep the run's output quiet.
    vi.spyOn(console, "error").mockImplementation(() => undefined);
  });

  it("shows the exchange's reason and starts a fresh sign-in, landing home, on Sign in again", async () => {
    mocks.manager.signinRedirectCallback.mockRejectedValueOnce(
      new Error("Invalid authorization code"),
    );
    const OidcAuthProvider = await importProvider();
    render(
      <OidcAuthProvider config={CONFIG}>
        <div>app</div>
      </OidcAuthProvider>,
    );

    expect(await screen.findByText("The sign-in didn't finish.")).toBeTruthy();
    expect(screen.getByText("Invalid authorization code")).toBeTruthy();
    expect(screen.queryByText("app")).toBeNull();
    expect(mocks.manager.signinRedirect).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Sign in again" }));

    expect(mocks.manager.signinRedirect).toHaveBeenCalledTimes(1);
    expect(sessionStorage.getItem(REDIRECT_PATH_KEY)).toBe("/");
  });

  it("says why when signing in again can't start either", async () => {
    mocks.manager.signinRedirectCallback.mockRejectedValueOnce(
      new Error("Invalid authorization code"),
    );
    mocks.manager.signinRedirect.mockRejectedValueOnce(new Error("issuer unreachable"));
    const OidcAuthProvider = await importProvider();
    render(
      <OidcAuthProvider config={CONFIG}>
        <div>app</div>
      </OidcAuthProvider>,
    );

    fireEvent.click(await screen.findByRole("button", { name: "Sign in again" }));

    expect(await screen.findByText("issuer unreachable")).toBeTruthy();
  });
});
