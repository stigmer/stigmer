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

/**
 * Whether a top-level argument name is one whose value is redacted (the
 * header). The key is folded to snake_case first (camelCase and `-` become
 * `_`); the pattern then matches the names above (`api_key` via its `_key`
 * ending) and the compound endings, except `primary_key`/`sort_key`, which
 * identify a row rather than carry a secret and stay visible so an approval
 * card still shows which row a tool acts on. One pattern, not tables, so
 * the client's copy of this check stays small in a browser bundle.
 */
export function isSecretArgKey(key: string): boolean {
  const name = key
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .replace(/([A-Z]+)([A-Z][a-z])|-/g, "$1_$2")
    .toLowerCase();
  return (
    !/^(primary|sort)_key$/.test(name) &&
    /(^|_)(token|secret|password|credentials)$|^(apikey|auth(orization)?)$|_key$/.test(name)
  );
}
