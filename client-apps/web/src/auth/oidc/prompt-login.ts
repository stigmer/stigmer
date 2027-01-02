// The one-shot "ask the issuer again" mark for sign-in after a local sign-out.
// Domain: auth (OIDC).

const PROMPT_LOGIN_KEY = "stigmer:auth:prompt_login";

/**
 * Records that the next sign-in must ask the issuer to prompt for credentials
 * (`prompt=login`).
 *
 * When an issuer publishes no `end_session_endpoint`, signing out can only
 * clear this console's own session: the provider still remembers the person,
 * so the next sign-in would bring the same identity straight back (and a
 * person who chose "Sign in another way" would meet the same screen again).
 * Marking the sign-in that follows asks the issuer for a fresh one instead
 * (stigmer/stigmer#4131).
 */
export function requestLoginPrompt(): void {
  sessionStorage.setItem(PROMPT_LOGIN_KEY, "1");
}

/** Takes the mark, once: true when this sign-in should carry `prompt=login`. */
export function takeLoginPrompt(): boolean {
  const asked = sessionStorage.getItem(PROMPT_LOGIN_KEY) !== null;
  sessionStorage.removeItem(PROMPT_LOGIN_KEY);
  return asked;
}
