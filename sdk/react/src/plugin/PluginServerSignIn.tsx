"use client";

/**
 * One plugin server's sign-in, rendered as a cell: a status dot and a
 * word, a Sign in button when a sign-in is what stands between the server
 * and its first tool call, Sign out beside a login saved at its address,
 * one sentence when a key does. A login made by signing in also offers
 * Sign in again, which replaces it: the way back from a login the server
 * has since expired or revoked.
 *
 * Three surfaces render it and must say the same thing: the plugin's
 * page, beside each MCP server; the session composer, for a server of the
 * agent's plugins nobody has signed in to yet; and the agent's page,
 * beside each MCP server the agent writes itself, where a sign-in is
 * offered quietly rather than owed (`optionalSignIn`). All state lives in
 * `usePluginServerSignIn`; this file only renders it. Signing out asks
 * once inline, as removing any vault entry does, because the login cannot
 * be read back.
 *
 * While a sign-in waits, the cell says so ("Waiting for you to finish
 * signing in…") and offers Cancel beside it: the wait lasts until the
 * server's ten-minute life of a sign-in, so a window closed by mistake must
 * never leave the row stuck. {@link signInLine} is the sentence the agent's
 * page writes under a server's address for the same state, so a row reads
 * the cell and its reason from one sign-in.
 *
 * The owed sign-in's look is {@link SignInNeededCell}, which the
 * composer's row for a run that never reads My vault renders too (it saves
 * into a shared vault instead), so the two never drift apart. The cell is
 * the kit's own and not exported from its barrel.
 */

import { useState } from "react";
import { cn } from "@stigmer/design-tokens";
import type { McpServerEntry } from "@stigmer/apis/ai/stigmer/agentic/plugin/v1/status_pb";
import { Button } from "../button/Button.js";
import { SpinnerIcon } from "../internal/SpinnerIcon.js";
import { StatusBadge } from "../status/StatusBadge.js";
import type { VaultSignInPhase } from "../vault/useVaultSignIn.js";
import { type UsePluginServerSignInReturn, usePluginServerSignIn } from "./usePluginServerSignIn.js";

/** Props for {@link PluginServerSignIn}. */
export interface PluginServerSignInProps {
  /** The organization whose My vault holds the login. */
  readonly org: string;
  /** The server, from the plugin's `status.mcp_servers`. */
  readonly server: McpServerEntry;
  /** Called with the address when a sign-in started from this cell lands. */
  readonly onSignedIn?: (address: string) => void;
  /**
   * Offer a sign-in to a server with no sign-in record that sends no
   * `Authorization` header (an agent's own server); see
   * {@link usePluginServerSignIn}.
   * @default false
   */
  readonly optionalSignIn?: boolean;
  /**
   * Where the page offers to save a key the server reads: the plugin page
   * lists its keys below the servers, each with Save to My vault, so the
   * key-taking row says "Save it below". Elsewhere the row says the key is
   * asked for when a conversation starts.
   * @default false
   */
  readonly keysSavedBelow?: boolean;
  readonly className?: string;
}

/**
 * Renders {@link usePluginServerSignIn} for one server.
 *
 * @example
 * ```tsx
 * import type { Plugin } from "@stigmer/apis/ai/stigmer/agentic/plugin/v1/api_pb";
 *
 * function ServerSignIns({ plugin }: { plugin: Plugin }) {
 *   return plugin.status?.mcpServers.map((server) => <PluginServerSignIn key={server.name} org="acme" server={server} />) ?? null;
 * }
 * ```
 */
export function PluginServerSignIn({
  org,
  server,
  onSignedIn,
  optionalSignIn = false,
  keysSavedBelow = false,
  className,
}: PluginServerSignInProps) {
  const signIn = usePluginServerSignIn(org, server, onSignedIn, { optionalSignIn });
  return <PluginServerSignInCell name={server.name} signIn={signIn} keysSavedBelow={keysSavedBelow} className={className} />;
}

/**
 * The sentence under an agent's own server, for the state its cell shows:
 * why the cell reads as it does, and what to do. `answered` is whether the
 * server answered the sign-in question when the agent was last saved
 * (`status.server_sign_ins` holds a record at its address): one that did
 * not is offered a sign-in because nobody knows yet whether it wants one.
 * `null` when there is nothing to say.
 */
export function signInLine(signIn: Pick<UsePluginServerSignInReturn, "kind" | "isSigningIn">, answered: boolean): string | null {
  if (signIn.isSigningIn) return "Finish in the window that opened. Cancel ends the wait.";
  switch (signIn.kind) {
    case "signed-in":
      return "Your login is saved in My vault. If it stops working, sign in again: the server says so only when it is used.";
    case "sign-in-needed":
      return "Asks each person to sign in. You haven't yet, so conversations you start can't use it.";
    case "sign-in-available":
      return answered ? null : "Didn't answer when the agent was saved, so whether it wants a sign-in isn't known. Stigmer will ask again at the next save.";
    default:
      return null;
  }
}

/** Every state of the cell sits in one right-aligned, wrapping row. */
const CELL = "stg:flex stg:min-w-0 stg:flex-wrap stg:items-center stg:justify-end stg:gap-2 stg:text-xs";

/**
 * The cell for one server's sign-in, from a sign-in its host already holds
 * (`usePluginServerSignIn`), so a row can write {@link signInLine} from the
 * same one. Internal to the kit.
 */
export function PluginServerSignInCell({
  name,
  signIn,
  keysSavedBelow = false,
  className,
}: {
  readonly name: string;
  readonly signIn: UsePluginServerSignInReturn;
  readonly keysSavedBelow?: boolean;
  readonly className?: string;
}) {
  const [confirming, setConfirming] = useState(false);
  const root = cn(CELL, className);
  const failure = signIn.error && (
    <span role="alert" className="stg:text-destructive">
      {signIn.error.message}
    </span>
  );
  switch (signIn.kind) {
    case "loading":
      return (
        <span className={cn(root, "stg:text-muted-foreground")} role="status">
          Reading…
        </span>
      );
    case "unreadable":
      return (
        <span className={cn(root, "stg:text-destructive")} role="status">
          {signIn.error?.message ?? "Your vault could not be read."}
        </span>
      );
    case "signed-in":
      if (confirming) {
        return (
          <span className={root}>
            <span className="stg:text-foreground">Sign out of {name}? Its login is removed from My vault.</span>
            <Button
              variant="destructive"
              size="xs"
              disabled={signIn.isSigningOut}
              onClick={() => {
                void signIn.signOut().then(
                  () => setConfirming(false),
                  () => undefined,
                );
              }}
            >
              {signIn.isSigningOut ? "Signing out…" : "Sign out"}
            </Button>
            <Button variant="ghost" size="xs" disabled={signIn.isSigningOut} onClick={() => setConfirming(false)}>
              Cancel
            </Button>
            {failure}
          </span>
        );
      }
      return (
        <span className={root}>
          <span className="stg:inline-flex" role="status">
            <StatusBadge phase="ready" label="Signed in" />
          </span>
          {signIn.isSigningIn ? (
            <WaitingForSignIn name={name} phase={signIn.phase} onCancel={signIn.cancelSignIn} />
          ) : (
            signIn.canSignInAgain && (
              <Button variant="ghost" size="xs" onClick={signIn.signInAgain} aria-label={`Sign in again to ${name}`}>
                Sign in again
              </Button>
            )
          )}
          {signIn.connection !== null && !signIn.isSigningIn && (
            <Button variant="ghost" size="xs" onClick={() => setConfirming(true)} aria-label={`Sign out of ${name}`}>
              Sign out
            </Button>
          )}
          {failure}
        </span>
      );
    case "sign-in-needed":
      return (
        <SignInNeededCell
          name={name}
          isSigningIn={signIn.isSigningIn}
          phase={signIn.phase}
          error={signIn.error}
          onSignIn={signIn.signIn}
          onCancel={signIn.cancelSignIn}
          className={className}
        />
      );
    case "sign-in-available":
      return (
        <span className={cn(root, "stg:text-muted-foreground")}>
          {failure}
          {signIn.isSigningIn ? (
            <WaitingForSignIn name={name} phase={signIn.phase} onCancel={signIn.cancelSignIn} />
          ) : (
            <>
              <span>Sign in only if it asks</span>
              <Button variant="outline" size="xs" onClick={signIn.signIn} aria-label={`Sign in to ${name}`}>
                Sign in
              </Button>
            </>
          )}
        </span>
      );
    case "api-key":
      return (
        <span className={cn(root, "stg:text-muted-foreground")}>
          Needs <code className="stg:font-mono stg:text-foreground">{signIn.declaredVariables.join(", ")}</code>
          {keysSavedBelow
            ? ". Save it below, or paste it when a conversation that uses it asks."
            : "; asked for when a conversation that uses it starts."}
        </span>
      );
    case "open":
      return null;
    /* v8 ignore next -- @preserve: the exhaustiveness guard over PluginServerSignInKind; the hook answers only the arms above */
    default: {
      const exhaustive: never = signIn.kind;
      return exhaustive;
    }
  }
}

/**
 * A sign-in that is under way: what it waits for, with a spinner, and
 * Cancel, which ends the wait and closes its window.
 */
function WaitingForSignIn({ name, phase, onCancel }: { readonly name: string; readonly phase: VaultSignInPhase; readonly onCancel: () => void }) {
  return (
    <>
      <span className="stg:inline-flex stg:items-center stg:gap-1.5 stg:text-muted-foreground" role="status">
        <SpinnerIcon size={14} />
        {phase === "awaiting-callback" ? "Waiting for you to finish signing in…" : phaseLabel(phase)}
      </span>
      <Button variant="outline" size="xs" onClick={onCancel} aria-label={`Cancel the sign-in to ${name}`}>
        Cancel
      </Button>
    </>
  );
}

/**
 * A sign-in that stands between a server and its first tool call: the
 * failure of the last try, "Not signed in", and Sign in (what it waits for
 * while one runs, with Cancel beside it). The one look for every owed
 * sign-in, wherever it saves.
 */
export function SignInNeededCell({
  name,
  isSigningIn,
  phase,
  error,
  onSignIn,
  onCancel,
  className,
}: {
  /** The server's name, for the button's accessible name. */
  readonly name: string;
  readonly isSigningIn: boolean;
  readonly phase: VaultSignInPhase;
  /** The last sign-in's failure, or `null`. */
  readonly error: Error | null;
  /** Starts the sign-in; called from the click, so a popup may open before any await. */
  readonly onSignIn: () => void;
  /** Cancels a sign-in in progress: the wait ends and its window closes. */
  readonly onCancel: () => void;
  readonly className?: string;
}) {
  return (
    <span className={cn(CELL, className)}>
      {error && (
        <span role="alert" className="stg:text-destructive">
          {error.message}
        </span>
      )}
      {isSigningIn ? (
        <WaitingForSignIn name={name} phase={phase} onCancel={onCancel} />
      ) : (
        <>
          <StatusBadge phase="disabled" label="Not signed in" />
          <Button variant="primary" size="sm" onClick={onSignIn} aria-label={`Sign in to ${name}`}>
            Sign in
          </Button>
        </>
      )}
    </span>
  );
}

/** The busy label for a sign-in's phase. */
export function phaseLabel(phase: VaultSignInPhase): string {
  switch (phase) {
    case "starting":
      return "Starting sign-in…";
    case "awaiting-callback":
      return "Waiting for sign-in…";
    case "completing":
      return "Completing sign-in…";
    case "idle":
    case "done":
      return "Sign in";
    /* v8 ignore next -- @preserve: the exhaustiveness guard over VaultSignInPhase; useVaultSignIn reports only the arms above */
    default: {
      const exhaustive: never = phase;
      return exhaustive;
    }
  }
}
