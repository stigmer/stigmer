/**
 * Proves ToolTokensProvider (../ToolTokensProvider.tsx): `refresh` calls
 * every host function, then saves each token as the signed-in app user's
 * own login at its normalized address in their My vault of the provider's
 * organization; the functions the host rendered last are the ones called,
 * and every refresh writes again (nothing is cached in the page). A
 * function that throws or gives no token rejects with
 * ToolTokenUnavailableError naming its key, never the token, and nothing is
 * written, not even the other servers' tokens; the console names the key.
 * A key the server's address rule refuses, or a second key for one address,
 * is named in the console and never written. For an account that is not an
 * app user nothing is written and the console says so once; an app user's
 * answer is kept for the client, and a "no" (which a failed read gives too)
 * is asked again at the next refresh. Without a client, or without keys, refresh does
 * nothing. The addresses keep their identity while the keys stay the same.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import type { ReactNode } from "react";
import { create } from "@bufbuild/protobuf";
import type { Stigmer } from "@stigmer/client";
import { IdentityAccountSchema } from "@stigmer/apis/ai/stigmer/iam/identityaccount/v1/api_pb";
import { IdentityAccountProvisioningMode } from "@stigmer/apis/ai/stigmer/iam/identityaccount/v1/enum_pb";
import { StigmerContext } from "../../context";
import { ToolTokensProvider } from "../ToolTokensProvider";
import { ToolTokenUnavailableError, useToolTokens, type ToolTokens } from "../tool-tokens";

const ACME = "https://api.acme.com/mcp";
const BILLING = "https://billing.acme.com/mcp";

const setConnection = vi.fn();
const whoAmI = vi.fn();
const client = { vault: { setConnection }, identityAccount: { whoAmI } } as unknown as Stigmer;

function accountOf(mode: IdentityAccountProvisioningMode) {
  return create(IdentityAccountSchema, { spec: { provisioningMode: mode } });
}

/** The provider over `tokens`; `rerender` with new tokens, as a host renders a new object. */
function render(tokens: ToolTokens, stigmer: Stigmer | null = client) {
  let current = tokens;
  const rendered = renderHook(() => useToolTokens(), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <StigmerContext.Provider value={stigmer}>
        <ToolTokensProvider org="acme" tokens={current}>
          {children}
        </ToolTokensProvider>
      </StigmerContext.Provider>
    ),
  });
  return {
    ...rendered,
    rerender: (next: ToolTokens) => {
      current = next;
      rendered.rerender();
    },
  };
}

/** The writes made, as (address, token) pairs, each into the caller's own My vault of `acme`. */
function written(): [string, string][] {
  return setConnection.mock.calls.map(([input]) => {
    expect(input.vault).toEqual({ org: "acme", vault: { case: "mine", value: true } });
    return [input.address, input.token];
  });
}

let errors: ReturnType<typeof vi.spyOn>;
let warnings: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  vi.clearAllMocks();
  setConnection.mockResolvedValue({});
  whoAmI.mockResolvedValue(accountOf(IdentityAccountProvisioningMode.app_user));
  errors = vi.spyOn(console, "error").mockImplementation(() => {});
  warnings = vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  errors.mockRestore();
  warnings.mockRestore();
});

describe("ToolTokensProvider", () => {
  it("saves each server's current token as the app user's own login at its normalized address, on every refresh", async () => {
    let turn = 0;
    const { result } = render({ "HTTPS://API.ACME.COM:443/mcp/": () => `acme-${++turn}`, [BILLING]: async () => "billing-1" });
    expect([...result.current!.addresses]).toEqual([ACME, BILLING]);

    await act(() => result.current!.refresh());
    await act(() => result.current!.refresh());

    expect(written()).toEqual([
      [ACME, "acme-1"],
      [BILLING, "billing-1"],
      [ACME, "acme-2"],
      [BILLING, "billing-1"],
    ]);
    expect(whoAmI).toHaveBeenCalledTimes(1);
  });

  it("calls the functions the host rendered last, and keeps the addresses while the keys stay the same", async () => {
    const { result, rerender } = render({ [ACME]: () => "first" });
    const addresses = result.current!.addresses;
    rerender({ [ACME]: () => "second" });
    expect(result.current!.addresses).toBe(addresses);

    await act(() => result.current!.refresh());
    expect(written()).toEqual([[ACME, "second"]]);
  });

  it("fails a refresh whose function throws or gives no token, naming the key and never the token, and writes nothing", async () => {
    for (const failing of [
      () => {
        throw new Error("signed out");
      },
      () => "",
      () => Promise.resolve("  "),
    ]) {
      setConnection.mockClear();
      const { result, unmount } = render({ [BILLING]: () => "billing-secret", [ACME]: failing });
      const refused = await result.current!.refresh().catch((error: unknown) => error);
      expect(refused).toBeInstanceOf(ToolTokenUnavailableError);
      expect((refused as ToolTokenUnavailableError).address).toBe(ACME);
      expect((refused as Error).message).not.toContain("billing-secret");
      expect(setConnection).not.toHaveBeenCalled();
      unmount();
    }
    expect(errors.mock.calls.map(([line]) => String(line))).toEqual([
      `Stigmer: the toolTokens function for ${ACME} threw, so nothing was sent.`,
      `Stigmer: the toolTokens function for ${ACME} gave no token, so nothing was sent.`,
      `Stigmer: the toolTokens function for ${ACME} gave no token, so nothing was sent.`,
    ]);
  });

  it("names a key that is no tool server's address, or a second key for one address, and never writes it", async () => {
    const { result } = render({
      [ACME]: () => "acme",
      "https://api.acme.com/mcp/": () => "again",
      "github.com": () => "host-only",
      "ftp://files.acme.com": () => "ftp",
    });
    expect([...result.current!.addresses]).toEqual([ACME]);
    await act(() => result.current!.refresh());
    expect(written()).toEqual([[ACME, "acme"]]);
    const lines = errors.mock.calls.map(([line]) => String(line));
    expect(lines).toEqual([
      'Stigmer: toolTokens keys "https://api.acme.com/mcp" and "https://api.acme.com/mcp/" are one address (https://api.acme.com/mcp); only "https://api.acme.com/mcp"\'s token is written.',
      'Stigmer: toolTokens key "github.com" is not a tool server\'s address (its http or https URL, as your agent dials it); its token is never written.',
      'Stigmer: toolTokens key "ftp://files.acme.com" is not a tool server\'s address (its http or https URL, as your agent dials it); its token is never written.',
    ]);
  });

  it("writes nothing for an account that is not an app user, and says so once", async () => {
    whoAmI.mockResolvedValue(accountOf(IdentityAccountProvisioningMode.direct));
    const getter = vi.fn(() => "token");
    const { result } = render({ [ACME]: getter });
    await act(() => result.current!.refresh());
    await act(() => result.current!.refresh());
    expect(setConnection).not.toHaveBeenCalled();
    expect(getter).not.toHaveBeenCalled();
    expect(warnings).toHaveBeenCalledTimes(1);
    expect(String(warnings.mock.calls[0]![0])).toContain("not an app user");
  });

  it("asks again after a failed read, so one failure never stops the writes", async () => {
    whoAmI.mockRejectedValueOnce(new Error("unavailable"));
    const { result } = render({ [ACME]: () => "token" });
    await act(() => result.current!.refresh());
    expect(setConnection).not.toHaveBeenCalled();
    await act(() => result.current!.refresh());
    await act(() => result.current!.refresh());
    expect(written()).toEqual([
      [ACME, "token"],
      [ACME, "token"],
    ]);
    expect(whoAmI).toHaveBeenCalledTimes(2);
  });

  it("does nothing without keys or without a client", async () => {
    const none = render({});
    await act(() => none.result.current!.refresh());
    const unbound = render({ [ACME]: () => "token" }, null);
    await act(() => unbound.result.current!.refresh());
    expect(whoAmI).not.toHaveBeenCalled();
    expect(setConnection).not.toHaveBeenCalled();
  });

  it("passes the server's refusal of a write on as it is", async () => {
    const refusal = new Error("permission denied");
    setConnection.mockRejectedValueOnce(refusal);
    const { result } = render({ [ACME]: () => "token" });
    await expect(result.current!.refresh()).rejects.toBe(refusal);
  });
});
