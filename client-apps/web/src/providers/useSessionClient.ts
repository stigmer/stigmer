"use client";

// ---------------------------------------------------------------------------
// The signed-in person's SDK client: one for the life of the page
//
// The SDK reads a new client as a new identity: every hook built on it asks
// again, and a gate draws its loading screen in the page's place meanwhile.
// A client built from the access token therefore took the page down at each
// silent renewal, with whatever was being typed (stigmer#3691). The client
// here is built once and reads the session's current token on every call, as
// the SDK's `getAccessToken` expects and as the desktop app does.
//
// It is still one identity: a renewal is for the same person, and signing in
// as another leaves the page and loads it again.
//
// The session is handed over in a layout effect, which runs before the
// effects components fetch in, so what appears in the same render as the
// token (the chat page's member view) already sends it.
// ---------------------------------------------------------------------------

import { useLayoutEffect, useState } from "react";
import { Stigmer } from "@stigmer/client";
import { getApiBaseUrl } from "@/config/env";

/** What the client takes from the session. */
interface SessionCredentials {
  /** The current access token; `null` sends calls without one. */
  readonly accessToken: string | null;
  /** Called when the server refuses a call as signed out. Left out, the refusal only fails the call. */
  readonly onUnauthenticated?: () => void;
}

/**
 * The {@link Stigmer} client of a page that acts as the signed-in person: the
 * same object for as long as the caller is mounted, sending the access token
 * (and calling the handler) of the caller's latest render.
 */
export function useSessionClient({
  accessToken,
  onUnauthenticated,
}: SessionCredentials): Stigmer {
  const [{ client, renew }] = useState(() =>
    openSession({ accessToken, onUnauthenticated }),
  );
  useLayoutEffect(
    () => renew({ accessToken, onUnauthenticated }),
    [renew, accessToken, onUnauthenticated],
  );
  return client;
}

/** A client over credentials that `renew` replaces. */
function openSession(initial: SessionCredentials) {
  let current = initial;
  const client = new Stigmer({
    baseUrl: getApiBaseUrl(),
    getAccessToken: () => current.accessToken,
    onUnauthenticated: () => current.onUnauthenticated?.(),
  });
  return {
    client,
    renew(next: SessionCredentials): void {
      current = next;
    },
  };
}
