"use client";

import type { ReactNode } from "react";
import { useTheme } from "next-themes";
import { StigmerProvider } from "@stigmer/react-sdk";
import type { ResolvedColorMode } from "@stigmer/react-sdk";
import { useAuth } from "@/auth/use-auth";
import { useDeploymentMode } from "@/domain/_shared/hooks/useDeploymentMode";
import { loadMermaid } from "./load-mermaid";
import { useSessionClient } from "./useSessionClient";

/**
 * Bridges the console's auth system to the Stigmer SDK provider.
 *
 * Hands the provider one client that sends the session's current access
 * token and signs the person out on an UNAUTHENTICATED response. The
 * client is the same object through every token renewal
 * (`useSessionClient` says why), so a renewal changes nothing on screen.
 *
 * Also derives the deployment mode from the API URL hostname and the
 * color mode from `next-themes`, passing both to the SDK provider.
 *
 * Must be rendered as a child of `AuthGuard` (auth must be resolved first).
 */
export function StigmerTransportBridge({ children }: { children: ReactNode }) {
  const { accessToken, logout } = useAuth();
  const { resolvedTheme } = useTheme();
  const colorMode: ResolvedColorMode =
    resolvedTheme === "dark" ? "dark" : "light";

  const client = useSessionClient({ accessToken, onUnauthenticated: logout });

  // The provider tunes itself on the mode and corrects when the server
  // answers; it has nothing to hide meanwhile, so the guess is fine here.
  const { mode: deploymentMode } = useDeploymentMode(client);

  return (
    <StigmerProvider
      client={client}
      deploymentMode={deploymentMode}
      colorMode={colorMode}
      loadMermaid={loadMermaid}
      // The console's failure notes end with the server's help link.
      showHelpLink
    >
      {children}
    </StigmerProvider>
  );
}
