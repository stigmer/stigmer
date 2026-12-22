/**
 * One plugin server's sign-in cell over the real `usePluginServerSignIn`,
 * with My vault (`useMyVault`) and the popup sign-in (`useVaultSignIn`)
 * stubbed as plain state. Pins: the cell reads "Reading…" while My vault is
 * read and says why when it cannot be; a server that signs in offers Sign
 * in, which clears the last failure, signs in at the server's address into
 * the organization's My vault, then rereads My vault and tells the host; a
 * failed sign-in leaves Sign in with the reason; while it runs the cell
 * says what it waits for in place of the button ("Waiting for you to
 * finish signing in…"), with Cancel beside it, which cancels the sign-in
 * (an owed sign-in and an offered one alike); a login at the address reads Signed in, in the ready
 * colour the theme contract measures as text, with Sign out,
 * which asks once, can be cancelled, removes the login at the address, and
 * shows a refused removal; a login that serves the server from elsewhere
 * (the github.com login) reads Signed in without Sign out; a login made by
 * signing in offers Sign in again, which signs in at the same address
 * (the vault replacing the login) and rereads My vault, while a pasted
 * login and the github.com fallback offer none; a key-taking
 * server names its keys, leaving out a name the runner fills, and on the
 * plugin page points at the Keys below; an open
 * server renders nothing; and the hook held idle (no org or no server)
 * reads as loading and signs in nothing.
 *
 * An agent's own server (`optionalSignIn`): with no Authorization header
 * it offers Sign in quietly, as optional, at its address, and reads Signed
 * in from a login there; one that sends its own Authorization names its
 * key; without the option a bare server stays open.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { create } from "@bufbuild/protobuf";
import { type McpServerEntry, McpServerEntrySchema } from "@stigmer/apis/ai/stigmer/agentic/plugin/v1/status_pb";
import { type Vault, VaultSchema } from "@stigmer/apis/ai/stigmer/agentic/vault/v1/api_pb";
import { VaultConnectionSource } from "@stigmer/apis/ai/stigmer/agentic/vault/v1/spec_pb";
import type { VaultSignInPhase } from "../../vault/useVaultSignIn.js";

const stubs = vi.hoisted(() => ({
  myVault: {
    vault: null as unknown,
    isLoading: false,
    error: null as Error | null,
    refetch: vi.fn(),
    removeConnections: vi.fn(),
  },
  signIn: {
    signIn: vi.fn(),
    phase: "idle" as string,
    isInProgress: false,
    error: null as Error | null,
    clearError: vi.fn(),
  },
}));

vi.mock("../../vault/useMyVault.js", () => ({ useMyVault: () => stubs.myVault }));
vi.mock("../../vault/useVaultSignIn.js", () => ({ useVaultSignIn: () => stubs.signIn }));

import { PluginServerSignIn, phaseLabel, signInLine } from "../PluginServerSignIn.js";
import { usePluginServerSignIn } from "../usePluginServerSignIn.js";

const ORG = "acme";
const LINEAR_URL = "https://mcp.linear.app/mcp";
const GITHUB_URL = "https://api.github.com/mcp";

const LINEAR = create(McpServerEntrySchema, { name: "linear", transport: { case: "http", value: { url: LINEAR_URL } }, signIn: {} });
const GITHUB = create(McpServerEntrySchema, { name: "github", transport: { case: "http", value: { url: GITHUB_URL } }, signIn: {} });
const SEARCH = create(McpServerEntrySchema, {
  name: "search",
  transport: { case: "stdio", value: { command: "npx", args: ["search-mcp"] } },
  env: ["SEARCH_KEY", "SEARCH_REGION"],
});
const OPEN = create(McpServerEntrySchema, { name: "docs", transport: { case: "http", value: { url: "https://docs.example/mcp" } } });

function vaultWithLogins(addresses: readonly string[]): Vault {
  return create(VaultSchema, {
    metadata: { org: ORG, slug: "mine" },
    spec: {
      owner: { case: "person", value: "ida_1" },
      connections: Object.fromEntries(addresses.map((address) => [address, { source: VaultConnectionSource.sign_in }])),
    },
  });
}

beforeEach(() => {
  stubs.myVault.vault = vaultWithLogins([]);
  stubs.myVault.isLoading = false;
  stubs.myVault.error = null;
  stubs.myVault.refetch = vi.fn();
  stubs.myVault.removeConnections = vi.fn(async () => vaultWithLogins([]));
  stubs.signIn.signIn = vi.fn(async () => ({ address: LINEAR_URL, description: "" }));
  stubs.signIn.phase = "idle";
  stubs.signIn.isInProgress = false;
  stubs.signIn.error = null;
  stubs.signIn.clearError = vi.fn();
});

afterEach(cleanup);

function renderCell(server: McpServerEntry, onSignedIn = vi.fn(), optionalSignIn = false) {
  const view = render(
    <PluginServerSignIn org={ORG} server={server} onSignedIn={onSignedIn} optionalSignIn={optionalSignIn} className="host-class" />,
  );
  return { onSignedIn, view };
}

const ZENDESK_URL = "https://acme-co.zendesk.com/mcp";
/** An agent's own server: HTTP, no sign-in record, a key header and no Authorization. */
const ZENDESK = create(McpServerEntrySchema, {
  name: "zendesk",
  transport: { case: "http", value: { url: ZENDESK_URL, headers: { "X-Api-Key": "${ZENDESK_KEY}" } } },
  env: ["ZENDESK_KEY"],
});

describe("PluginServerSignIn: reading My vault", () => {
  it("reads Reading… while My vault is read", () => {
    stubs.myVault.isLoading = true;
    renderCell(LINEAR);
    expect(screen.getByRole("status").textContent).toBe("Reading…");
  });

  it("says why My vault could not be read", () => {
    stubs.myVault.vault = null;
    stubs.myVault.error = new Error("My vault is unavailable");
    renderCell(LINEAR);
    expect(screen.getByRole("status").textContent).toBe("My vault is unavailable");
  });
});

describe("PluginServerSignIn: signing in", () => {
  it("signs in at the server's address into My vault, then rereads it and tells the host", async () => {
    const { onSignedIn } = renderCell(LINEAR);

    expect(screen.getByText("Not signed in")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Sign in to linear" }));

    expect(stubs.signIn.clearError).toHaveBeenCalledTimes(1);
    expect(stubs.signIn.signIn).toHaveBeenCalledWith(LINEAR_URL, { org: ORG });
    await waitFor(() => expect(onSignedIn).toHaveBeenCalledWith(LINEAR_URL));
    expect(stubs.myVault.refetch).toHaveBeenCalledTimes(1);
  });

  it("leaves Sign in with the reason when the sign-in fails", async () => {
    stubs.signIn.signIn = vi.fn(async () => {
      throw new Error("the sign-in window was closed");
    });
    const { onSignedIn, view } = renderCell(LINEAR);

    fireEvent.click(screen.getByRole("button", { name: "Sign in to linear" }));
    await waitFor(() => expect(stubs.signIn.signIn).toHaveBeenCalledTimes(1));
    stubs.signIn.error = new Error("the sign-in window was closed");
    view.rerender(<PluginServerSignIn org={ORG} server={LINEAR} onSignedIn={onSignedIn} />);

    expect(screen.getByRole("alert").textContent).toBe("the sign-in window was closed");
    expect(screen.getByRole("button", { name: "Sign in to linear" })).toBeTruthy();
    expect(onSignedIn).not.toHaveBeenCalled();
    expect(stubs.myVault.refetch).not.toHaveBeenCalled();
  });

  it("says what the sign-in waits for in place of the button, with Cancel", () => {
    stubs.signIn.isInProgress = true;
    stubs.signIn.phase = "awaiting-callback";
    renderCell(LINEAR);

    expect(screen.getByRole("status").textContent).toBe("Waiting for you to finish signing in…");
    expect(screen.queryByRole("button", { name: "Sign in to linear" })).toBeNull();
    expect(screen.getByRole("button", { name: "Cancel the sign-in to linear" })).toBeTruthy();
    expect(screen.queryByText("Not signed in")).toBeNull();
  });

  it("names the sign-in's other phases as it starts and completes", () => {
    stubs.signIn.isInProgress = true;
    stubs.signIn.phase = "completing";
    renderCell(LINEAR);

    expect(screen.getByRole("status").textContent).toBe("Completing sign-in…");
  });

  it("offers Cancel while a sign-in waits, which cancels it", () => {
    renderCell(LINEAR);
    expect(screen.queryByRole("button", { name: "Cancel the sign-in to linear" })).toBeNull();

    stubs.signIn.isInProgress = true;
    stubs.signIn.phase = "awaiting-callback";
    cleanup();
    renderCell(LINEAR);
    fireEvent.click(screen.getByRole("button", { name: "Cancel the sign-in to linear" }));
    expect(stubs.signIn.clearError).toHaveBeenCalledTimes(1);
  });

  it("labels every phase", () => {
    const labels: Record<VaultSignInPhase, string> = {
      idle: "Sign in",
      starting: "Starting sign-in…",
      "awaiting-callback": "Waiting for sign-in…",
      completing: "Completing sign-in…",
      done: "Sign in",
    };
    for (const [phase, label] of Object.entries(labels)) {
      expect(phaseLabel(phase as VaultSignInPhase)).toBe(label);
    }
  });
});

describe("PluginServerSignIn: signed in", () => {
  it("asks once before Sign out, and Cancel keeps the login", () => {
    stubs.myVault.vault = vaultWithLogins([LINEAR_URL]);
    renderCell(LINEAR);

    expect(screen.getByText("Signed in").className.split(" ")).toContain("stg:text-[var(--stgm-status-ready)]");
    fireEvent.click(screen.getByRole("button", { name: "Sign out of linear" }));
    expect(screen.getByText(/Sign out of linear\? Its login is removed from My vault\./)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByText("Signed in")).toBeTruthy();
    expect(stubs.myVault.removeConnections).not.toHaveBeenCalled();
  });

  it("removes the login at the address on Sign out", async () => {
    stubs.myVault.vault = vaultWithLogins([LINEAR_URL]);
    renderCell(LINEAR);

    fireEvent.click(screen.getByRole("button", { name: "Sign out of linear" }));
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));

    await waitFor(() => expect(stubs.myVault.removeConnections).toHaveBeenCalledWith([LINEAR_URL]));
    // The question closes once the login is gone.
    await waitFor(() => expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull());
  });

  it("shows a refused Sign out and keeps asking", async () => {
    stubs.myVault.vault = vaultWithLogins([LINEAR_URL]);
    stubs.myVault.removeConnections = vi.fn(async () => {
      throw new Error("My vault is read-only right now");
    });
    renderCell(LINEAR);

    fireEvent.click(screen.getByRole("button", { name: "Sign out of linear" }));
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));

    expect((await screen.findByRole("alert")).textContent).toBe("My vault is read-only right now");
    expect(screen.getByRole("button", { name: "Cancel" })).toBeTruthy();
  });

  it("reads Signed in without Sign out when the github.com login serves the server", () => {
    stubs.myVault.vault = vaultWithLogins(["github.com"]);
    renderCell(GITHUB);

    expect(screen.getByText("Signed in")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Sign out of github" })).toBeNull();
  });
});

describe("PluginServerSignIn: signing in again", () => {
  it("signs in again at the address of a login made by signing in, then rereads My vault", async () => {
    stubs.myVault.vault = vaultWithLogins([LINEAR_URL]);
    const { onSignedIn } = renderCell(LINEAR);

    fireEvent.click(screen.getByRole("button", { name: "Sign in again to linear" }));

    expect(stubs.signIn.clearError).toHaveBeenCalled();
    expect(stubs.signIn.signIn).toHaveBeenCalledWith(LINEAR_URL, { org: ORG });
    await waitFor(() => expect(stubs.myVault.refetch).toHaveBeenCalled());
    expect(onSignedIn).toHaveBeenCalledWith(LINEAR_URL);
  });

  it("names the phase while it runs, with Cancel and no Sign out", () => {
    stubs.myVault.vault = vaultWithLogins([LINEAR_URL]);
    stubs.signIn.isInProgress = true;
    stubs.signIn.phase = "awaiting-callback";
    renderCell(LINEAR);

    expect(screen.getByText("Waiting for you to finish signing in…")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Sign in again to linear" })).toBeNull();
    expect(screen.getByRole("button", { name: "Cancel the sign-in to linear" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Sign out of linear" })).toBeNull();
  });

  it("offers no Sign in again for a pasted login or the github.com fallback", () => {
    stubs.myVault.vault = create(VaultSchema, {
      metadata: { org: ORG, slug: "mine" },
      spec: {
        owner: { case: "person", value: "ida_1" },
        connections: { [LINEAR_URL]: { source: VaultConnectionSource.pasted } },
      },
    });
    renderCell(LINEAR);
    expect(screen.getByText("Signed in")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Sign in again to linear" })).toBeNull();
    cleanup();

    stubs.myVault.vault = vaultWithLogins(["github.com"]);
    renderCell(GITHUB);
    expect(screen.queryByRole("button", { name: "Sign in again to github" })).toBeNull();
  });
});

describe("PluginServerSignIn: servers that do not sign in", () => {
  it("points a key-taking server at the Keys below on the plugin page", () => {
    render(<PluginServerSignIn org={ORG} server={SEARCH} keysSavedBelow />);
    expect(screen.getByText(/Save it below, or paste it when a conversation that uses it asks\./)).toBeTruthy();
  });

  it("names the keys a key-taking server reads", () => {
    renderCell(SEARCH);
    expect(screen.getByText("SEARCH_KEY, SEARCH_REGION")).toBeTruthy();
    expect(screen.getByText(/asked for when a/)).toBeTruthy();
  });

  it("renders nothing for an open server", () => {
    const { view } = renderCell(OPEN);
    expect(view.container.innerHTML).toBe("");
  });

  it("leaves a name the runner fills out of a key-taking server's keys", () => {
    renderCell(
      create(McpServerEntrySchema, {
        name: "crm",
        transport: { case: "stdio", value: { command: "crm", args: [] } },
        env: ["CRM_KEY", "STIGMER_CALLER_IDENTITY_VALUE"],
      }),
    );
    expect(screen.getByText("CRM_KEY")).toBeTruthy();
  });
});

describe("PluginServerSignIn: an agent's own server", () => {
  it("offers Sign in as optional, at the server's address, and tells the host when it lands", async () => {
    const { onSignedIn } = renderCell(ZENDESK, vi.fn(), true);

    expect(screen.getByText("Sign in only if it asks")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Sign in to zendesk" }));

    await waitFor(() => expect(stubs.signIn.signIn).toHaveBeenCalledWith(ZENDESK_URL, { org: ORG }));
    await waitFor(() => expect(onSignedIn).toHaveBeenCalledWith(ZENDESK_URL));
  });

  it("offers Cancel while the offered sign-in waits, which cancels it", () => {
    stubs.signIn.isInProgress = true;
    stubs.signIn.phase = "awaiting-callback";
    renderCell(ZENDESK, vi.fn(), true);
    fireEvent.click(screen.getByRole("button", { name: "Cancel the sign-in to zendesk" }));
    expect(stubs.signIn.clearError).toHaveBeenCalledTimes(1);
  });

  it("reads Signed in from a login at the server's address", () => {
    stubs.myVault.vault = vaultWithLogins([ZENDESK_URL]);
    renderCell(ZENDESK, vi.fn(), true);
    expect(screen.getByText("Signed in")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Sign out of zendesk" })).toBeTruthy();
  });

  it("names the key of a server that sends its own Authorization, offering no sign-in", () => {
    renderCell(
      create(McpServerEntrySchema, {
        name: "zendesk",
        transport: { case: "http", value: { url: ZENDESK_URL, headers: { authorization: "Bearer ${ZENDESK_TOKEN}" } } },
        env: ["ZENDESK_TOKEN"],
      }),
      vi.fn(),
      true,
    );
    expect(screen.getByText("ZENDESK_TOKEN")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Sign in to zendesk" })).toBeNull();
  });

  it("offers no sign-in to a bare server without the option", () => {
    const { view } = renderCell(create(McpServerEntrySchema, { name: "docs", transport: { case: "http", value: { url: ZENDESK_URL } } }));
    expect(view.container.innerHTML).toBe("");
  });
});

describe("usePluginServerSignIn", () => {
  it("signs in again nowhere while no login made by signing in serves the row", () => {
    const hook = renderHook(() => usePluginServerSignIn(ORG, LINEAR));
    expect(hook.result.current.kind).toBe("sign-in-needed");
    expect(hook.result.current.canSignInAgain).toBe(false);
    act(() => hook.result.current.signInAgain());
    expect(stubs.signIn.signIn).not.toHaveBeenCalled();
  });

  it("leaves a failed sign-in again on the row's reason, without rereading My vault or telling the host", async () => {
    stubs.myVault.vault = vaultWithLogins([LINEAR_URL]);
    stubs.signIn.signIn = vi.fn(async () => {
      throw new Error("the login server refused");
    });
    const onSignedIn = vi.fn();
    const hook = renderHook(() => usePluginServerSignIn(ORG, LINEAR, onSignedIn));
    act(() => hook.result.current.signInAgain());
    await waitFor(() => expect(stubs.signIn.signIn).toHaveBeenCalledWith(LINEAR_URL, { org: ORG }));
    await Promise.resolve();
    expect(stubs.myVault.refetch).not.toHaveBeenCalled();
    expect(onSignedIn).not.toHaveBeenCalled();
  });

  it("reads as loading and signs in nothing while held idle", () => {
    const noOrg = renderHook(() => usePluginServerSignIn(null, LINEAR));
    expect(noOrg.result.current.kind).toBe("loading");
    act(() => noOrg.result.current.signIn());
    expect(stubs.signIn.signIn).not.toHaveBeenCalled();

    const noServer = renderHook(() => usePluginServerSignIn(ORG, null));
    expect(noServer.result.current.kind).toBe("loading");
    expect(noServer.result.current.address).toBeNull();
  });

  it("signs out of nothing when no login is saved at the address", async () => {
    stubs.myVault.vault = vaultWithLogins(["github.com"]);
    const { result } = renderHook(() => usePluginServerSignIn(ORG, GITHUB));

    expect(result.current.kind).toBe("signed-in");
    expect(result.current.connection).toBeNull();
    await act(async () => {
      await result.current.signOut();
    });
    expect(stubs.myVault.removeConnections).not.toHaveBeenCalled();
  });
});

describe("signInLine", () => {
  it("says the line under an agent's own server for each state its cell shows", () => {
    expect(signInLine({ kind: "signed-in", isSigningIn: false }, true)).toBe(
      "Your login is saved in My vault. If it stops working, sign in again: the server says so only when it is used.",
    );
    expect(signInLine({ kind: "signed-in", isSigningIn: true }, true)).toBe("Finish in the window that opened. Cancel ends the wait.");
    expect(signInLine({ kind: "sign-in-needed", isSigningIn: false }, true)).toBe(
      "Asks each person to sign in. You haven't yet, so conversations you start can't use it.",
    );
    expect(signInLine({ kind: "sign-in-available", isSigningIn: false }, true)).toBeNull();
    expect(signInLine({ kind: "sign-in-available", isSigningIn: false }, false)).toBe(
      "Didn't answer when the agent was saved, so whether it wants a sign-in isn't known. Stigmer will ask again at the next save.",
    );
    expect(signInLine({ kind: "loading", isSigningIn: false }, true)).toBeNull();
  });
});
