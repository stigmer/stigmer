// The tool-argument names whose values are secrets (stigmer#1119): the runner
// replaces a top-level argument under one of these names with a marker on
// every tool row's `args`, in its `args_preview` and in an approval message,
// so no reader of a conversation ever sees the value. A top-level key is
// secret when its normalised name (camelCase and `-` folded to `_`,
// lowercased) is one of these names or ends in a secret suffix (`_token`,
// `_secret`, `_key`, `_password`, `_credentials`), so the compound names
// tools actually declare (`api_token`, `accessToken`, `client-secret`) are
// covered too (stigmer#3105); a nested key, or a name that only contains
// one of these words (`auth_method`, `token_count`), is kept.
//
// One table for both sides that act on it: the runner redacts with it
// (`shared/args-preview.ts` in the runner), and the custom-tool check
// (custom-tools.ts) refuses a host tool whose input declares one of these
// names, since its host would read the marker where the agent wrote a value.
// `@stigmer/client` keeps its own copy for rows stored before the runner
// redacted (`isSecretArgKey`), because a client never depends on this
// package; the cross-language contract all three are held to is
// `test/fixtures/tool-view/secret-args.json`.
//
// Proven by __tests__/secret-args.test.ts.

/** Argument names whose top-level values are never shown to any reader (the header). */
export const SECRET_ARG_KEYS: ReadonlySet<string> = new Set([
  "password",
  "token",
  "secret",
  "api_key",
  "apikey",
  "credentials",
  "auth",
  "authorization",
]);

/** Compound-name endings that mark a secret (`api_token`, `client_secret`). */
const SECRET_ARG_SUFFIXES = ["_token", "_secret", "_key", "_password", "_credentials"] as const;

/**
 * `*_key` names that identify a row rather than carry a secret, kept visible
 * so an approval card still shows which row a tool acts on.
 */
const NON_SECRET_KEY_NAMES: ReadonlySet<string> = new Set(["primary_key", "sort_key"]);

/** Fold a key to the snake_case form the tables above are written in. */
function normaliseArgKey(key: string): string {
  return key
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1_$2")
    .replace(/-/g, "_")
    .toLowerCase();
}

/** Whether a top-level argument name is one whose value is redacted (the header). */
export function isSecretArgKey(key: string): boolean {
  const name = normaliseArgKey(key);
  if (NON_SECRET_KEY_NAMES.has(name)) return false;
  return SECRET_ARG_KEYS.has(name) || SECRET_ARG_SUFFIXES.some((suffix) => name.endsWith(suffix));
}
