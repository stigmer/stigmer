// ---------------------------------------------------------------------------
// useSessionClient — one client for the page, always on the newest session
//
// The SDK reads a new client as a new identity, so the page's client must be
// the same object through every token renewal, while each call still carries
// the token of that moment (stigmer#3691). Proven through the real SDK
// transport over a stubbed fetch:
//
//   - the client survives a new token, no token and a new handler, and the
//     next call carries the newest token;
//   - a component that appears in the same render as the token (the hosted
//     chat page draws nothing until the stored session is read) sends it on
//     the call it makes as it mounts;
//   - a call refused as signed out reaches the latest handler, and without a
//     handler it only fails.
// ---------------------------------------------------------------------------

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, renderHook, waitFor } from "@testing-library/react";
import { useEffect } from "react";
import { Code } from "@connectrpc/connect";
import type { Stigmer } from "@stigmer/client";
import { fakeApi, refusal } from "@/__test-utils__/fake-api";
import { useSessionClient } from "../useSessionClient";

vi.mock("@/config/env", () => ({
  getApiBaseUrl: () => "https://api.example.test",
}));

let api: ReturnType<typeof fakeApi>;
const sentTokens = () => api.calls.map((call) => call.authorization);

/** Any call will do; every one here is refused. */
const call = (client: Stigmer): Promise<void> =>
  client.platform.getServerInfo().then(
    () => {},
    () => {},
  );

beforeEach(() => {
  api = fakeApi({ getServerInfo: () => refusal(Code.NotFound) });
  vi.stubGlobal("fetch", api.fetch);
});

afterEach(() => vi.unstubAllGlobals());

type Session = Parameters<typeof useSessionClient>[0];

const renderSession = (initialProps: Session) =>
  renderHook((session: Session) => useSessionClient(session), { initialProps });

describe("useSessionClient", () => {
  it("is the same client through every session, and sends the token of the latest", async () => {
    const { result, rerender } = renderSession({ accessToken: "token-1" });
    const client = result.current;
    await call(client);

    rerender({ accessToken: "token-2", onUnauthenticated: () => {} });
    expect(result.current).toBe(client);
    await call(client);

    rerender({ accessToken: null });
    expect(result.current).toBe(client);
    await call(client);

    expect(sentTokens()).toEqual(["Bearer token-1", "Bearer token-2", null]);
  });

  it("already sends the token on a call made by what appears with it", async () => {
    function CallsAsItMounts({ client }: { client: Stigmer }) {
      useEffect(() => void call(client), [client]);
      return null;
    }
    function Page({ accessToken }: { accessToken: string | null }) {
      const client = useSessionClient({ accessToken });
      return accessToken === null ? null : <CallsAsItMounts client={client} />;
    }
    const { rerender } = render(<Page accessToken={null} />);

    rerender(<Page accessToken="token-1" />);

    await waitFor(() => expect(sentTokens()).toHaveLength(1));
    expect(sentTokens()).toEqual(["Bearer token-1"]);
  });

  describe("when the server refuses the session", () => {
    beforeEach(() => {
      api = fakeApi({ getServerInfo: () => refusal(Code.Unauthenticated) });
      vi.stubGlobal("fetch", api.fetch);
    });

    it("calls the latest handler", async () => {
      const former = vi.fn();
      const latest = vi.fn();
      const { result, rerender } = renderSession({
        accessToken: "token-1",
        onUnauthenticated: former,
      });
      rerender({ accessToken: "token-1", onUnauthenticated: latest });

      await call(result.current);

      expect(latest).toHaveBeenCalledTimes(1);
      expect(former).not.toHaveBeenCalled();
    });

    it("only fails the call when there is no handler", async () => {
      const { result } = renderSession({ accessToken: "token-1" });

      await expect(result.current.platform.getServerInfo()).rejects.toMatchObject(
        { code: "unauthenticated" },
      );
    });
  });
});
