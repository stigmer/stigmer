// `stigmer auth login` — sign in where the server says, then the account.
//
// The auth module's login() signs in through the server's announced native
// client, persists the tokens into the backend's entry and makes it active.
// This command then runs the SDK's ensureMyIdentityAccount — the console's
// first-sign-in flow — so a person who signs in from the CLI alone is
// provisioned, not left for the server's authorizer to lock out as an unknown
// principal.
//
// The result names who signed in when the provider said (the ID token's
// email). The order matters for the result: the tokens are already saved when the
// account step runs, so its failure is a WARNING that says the login stood
// and how to finish (`auth whoami` runs the same flow), never an error that
// sends the person back to the browser. One failure does send them back: an
// email that already has an account, made by signing in another way, where
// `whoami` would only repeat the refusal, so the hint is the refusal's own
// (../../errors/classify.ts). Either way the result ends saying
// that Stigmer is in Beta (../../beta.ts), on every sign-in: a person who
// signed up in the console meets the CLI as a newcomer too.
//
// `--standalone` ignores the config file, so there is nowhere to keep a sign-in:
// the command refuses first, with the same refusal the `stigmer config` writes
// give (../config/write.ts), before it contacts the server or opens a browser.

import { ensureMyIdentityAccount, getExistingAccount } from "@stigmer/client";
import type { LoginOptions, LoginOutcome } from "../../auth/index.js";
import { BETA_HINT } from "../../beta.js";
import { refuseStandaloneWrite } from "../config/write.js";
import { DEFAULT_CLOUD_ENDPOINT } from "../../config/resolve.js";
import { classify } from "../../errors/index.js";
import { CommandResult } from "../../output/index.js";

/** How the account step went, after the tokens were persisted. */
export type AccountSetup =
  | { readonly status: "ensured"; readonly created: boolean }
  | {
      readonly status: "failed";
      readonly message: string;
      /** What to do about it, when finishing with `whoami` can't work. */
      readonly hints?: readonly string[];
    };

/** Where the sign-in landed, as the result names it. */
export type SignedIn = Pick<LoginOutcome, "backendName" | "type" | "address" | "email">;

/** "Stigmer Cloud" for Cloud's own address, else the server's host. */
export function serverLabel(signedIn: SignedIn): string {
  if (signedIn.type === "cloud" && signedIn.address === DEFAULT_CLOUD_ENDPOINT) return "Stigmer Cloud";
  return signedIn.address.replace(/:443$/, "");
}

/** Render the login outcome. Pure: the command layer supplies `setup`. */
export function loginResult(signedIn: SignedIn, setup: AccountSetup): CommandResult {
  // The email is the provider's word, printed to a terminal: its control characters are dropped.
  const email = signedIn.email?.replace(/[\u0000-\u001f\u007f-\u009f]/g, "");
  const label = `${serverLabel(signedIn)}${email === undefined ? "" : ` as ${email}`}`;
  switch (setup.status) {
    case "ensured":
      return CommandResult.success(
        setup.created
          ? `Authenticated with ${label} — your account was created on this first sign-in`
          : `Authenticated with ${label}`,
      )
        .hint(`Run commands against backend "${signedIn.backendName}", e.g.:`)
        .hint("  stigmer list agents")
        .hint(BETA_HINT);
    case "failed": {
      const result = CommandResult.warning(
        `Authenticated with ${label}, but your account could not be set up: ${setup.message}`,
      );
      for (const hint of setup.hints ?? ["Run 'stigmer auth whoami' to finish setting up your account."]) {
        result.hint(hint);
      }
      return result.hint(BETA_HINT);
    }
    default: {
      const _exhaustive: never = setup;
      throw new Error(`unknown account setup: ${String(_exhaustive)}`);
    }
  }
}

export async function runLogin(options: LoginOptions = {}): Promise<CommandResult> {
  refuseStandaloneWrite();
  const { login } = await import("../../auth/index.js");
  const outcome = await login(options);
  return loginResult(outcome, await ensureAccount());
}

/** How a failed account step reads: the refusal's own hints only when `whoami` can't finish it. */
export function setupFailure(err: unknown): AccountSetup {
  const classified = classify(err);
  return {
    status: "failed",
    message: classified?.message ?? String(err),
    ...(getExistingAccount(err) === null ? {} : { hints: classified?.hints }),
  };
}

// The tokens are on disk by now; connectBackend() reads them fresh.
async function ensureAccount(): Promise<AccountSetup> {
  const { connectBackend } = await import("../../backend.js");
  const client = connectBackend();
  try {
    const { created } = await ensureMyIdentityAccount(client.stigmer, {
      onProvisioning: () =>
        process.stderr.write("Setting up your account...\n"),
    });
    return { status: "ensured", created };
  } catch (err: unknown) {
    return setupFailure(err);
  }
}
