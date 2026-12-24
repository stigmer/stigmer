/**
 * The first-sign-in flow, once: make sure the authenticated caller has an
 * identity account, creating it if this is the first time they arrive.
 *
 * Every edition serves `IdentityAccount` from one controller,
 * and every surface that greets a signed-in person runs the same two-step
 * flow — the console's `useIdentityAccountGate` (`@stigmer/react-sdk`), the
 * CLI's `auth login` and `auth whoami`, and any platform builder's own
 * gate. This module is that flow's one home, so the surfaces cannot drift
 * on the question "what does a missing account mean?".
 *
 * Three facts it is built on:
 *
 * - `whoAmI` answers NOT_FOUND for an authenticated caller who has no
 *   account yet (the server's byte-pinned copy: "Identity account not found
 *   for the authenticated user"). That code, and ONLY that code, means
 *   "provision me". UNAUTHENTICATED, UNAVAILABLE, a transport fault — each
 *   is the caller's to handle and is rethrown as the same object.
 * - `provisionMyAccount` creates the account and is idempotent by the
 *   caller's subject: two racing first sign-ins resolve
 *   to one row. Its failures are also rethrown untouched (the issuer's
 *   userinfo being down is UNAVAILABLE, the documented arm).
 * - One of those failures is a question, not a fault: the person's email
 *   already has an account, made by signing in another way. It is rethrown
 *   like the rest; {@link getExistingAccount} recognizes it, and a surface
 *   that can ask offers signing in that way or `provisionMySeparateAccount`.
 * - Whether THIS call created the account is part of the answer. A first
 *   sign-in should be visible ("your account was created"), not silent.
 *
 * The client parameter is structural: the full `Stigmer` client satisfies
 * it, and a test can hand in two functions.
 */
import type { IdentityAccount } from "@stigmer/apis/ai/stigmer/iam/identityaccount/v1/api_pb";
import { getErrorReason, isNotFound } from "./errors.js";

/** The reason `provisionMyAccount` documents for a person whose email already has an account. */
const EMAIL_HAS_ACCOUNT = "EMAIL_HAS_ACCOUNT";

/** The account a person's email already has, as {@link getExistingAccount} reads it. */
export interface ExistingAccount {
  /** When that account was made; absent when the server did not say. */
  readonly createdAt?: Date;
}

/**
 * Reads the account a person already has from the error their first sign-in
 * was refused with, or `null` when the error is anything else.
 *
 * Someone who signed up with Google and later signs in with a password, or
 * the other way round, is asked before a second, empty account is made.
 * Offer them signing in the first way, or
 * `stigmer.identityAccount.provisionMySeparateAccount()`.
 *
 * @example
 * ```ts
 * try {
 *   await ensureMyIdentityAccount(stigmer);
 * } catch (err) {
 *   const existing = getExistingAccount(err);
 *   if (existing === null) throw err;
 *   console.log("You already have an account", existing.createdAt?.toLocaleDateString());
 * }
 * ```
 */
export function getExistingAccount(error: unknown): ExistingAccount | null {
  const refusal = getErrorReason(error);
  if (refusal?.reason !== EMAIL_HAS_ACCOUNT) return null;
  const createdAt = new Date(refusal.metadata.created_at ?? "");
  return Number.isNaN(createdAt.getTime()) ? {} : { createdAt };
}

/**
 * The slice of the identity-account client this flow needs. Errors are the
 * SDK client's `StigmerError`s; `isNotFound` is the one classifier read.
 */
export interface IdentityAccountLane {
  whoAmI(): Promise<IdentityAccount>;
  provisionMyAccount(): Promise<IdentityAccount>;
}

/** Options for {@link ensureMyIdentityAccount}. */
export interface EnsureMyIdentityAccountOptions {
  /**
   * Called once, before `provisionMyAccount` is issued, when `whoAmI` found
   * no account — the moment a surface shows "Setting up your account…".
   * Not called when the account already exists.
   */
  readonly onProvisioning?: () => void;
}

/** What {@link ensureMyIdentityAccount} learned. */
export interface EnsuredIdentityAccount {
  /** The caller's account, existing or just created. */
  readonly account: IdentityAccount;
  /** `true` when this call created the account (a first sign-in). */
  readonly created: boolean;
}

/**
 * Resolve the caller's identity account, provisioning it on a first sign-in.
 *
 * `whoAmI` first; on NOT_FOUND — and only NOT_FOUND — `onProvisioning` fires
 * and `provisionMyAccount` runs. Every other error, from either RPC, is
 * rethrown as the same object so the caller's error UX owns it.
 *
 * @example
 * ```ts
 * const { account, created } = await ensureMyIdentityAccount(stigmer, {
 *   onProvisioning: () => console.log("Setting up your account…"),
 * });
 * ```
 */
export async function ensureMyIdentityAccount(
  client: { readonly identityAccount: IdentityAccountLane },
  options?: EnsureMyIdentityAccountOptions,
): Promise<EnsuredIdentityAccount> {
  try {
    const account = await client.identityAccount.whoAmI();
    return { account, created: false };
  } catch (err: unknown) {
    if (!isNotFound(err)) throw err;
  }
  options?.onProvisioning?.();
  const account = await client.identityAccount.provisionMyAccount();
  return { account, created: true };
}
