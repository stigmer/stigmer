// The tool-argument names whose values are secrets (stigmer#1119): the runner
// replaces a top-level argument under one of these names with a marker on
// every tool row's `args`, in its `args_preview` and in an approval message,
// so no reader of a conversation ever sees the value. A top-level key is
// secret when it is one of these names in any casing, or its normalised
// name (camelCase and `-` folded to `_`, lowercased) ends in a secret
// suffix (`_token`, `_secret`, `_key`, `_password`, `_credentials`), so
// the compound names tools actually declare (`api_token`, `accessToken`,
// `client-secret`) are covered too (stigmer#3105). Identifier names that
// only name what a tool acts on stay visible (`primary_key`, `sort_key`, `page_token`,
// `next_page_token`, `idempotency_key`, `issue_key`, `project_key`,
// `object_key`, `public_key`); a nested key, or a name that only contains
// one of these words (`auth_method`, `token_count`), is kept too.
//
// One table for both sides that act on it: the runner redacts with it
// (`shared/args-preview.ts` in the runner), and the custom-tool check
// (custom-tools.ts) refuses a host tool whose input declares a secret
// name, since its host would read the marker where the agent wrote a value.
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
 * header): an exact name above in any casing, or a compound ending after
 * folding to snake_case (camelCase and `-` become `_`), except the
 * identifier names in the header, which name what a tool acts on rather
 * than carry a secret and stay visible so an approval card still shows
 * it. Patterns, not tables, so the client's copy of this check stays
 * small in a browser bundle.
 */
export function isSecretArgKey(key: string): boolean {
  const name = key.replace(/(?<=[\da-z])(?=[A-Z])|(?<=[A-Z])(?=[A-Z][a-z])|-/g, "_");
  // The exact names in any casing first: folding alone would split
  // `passWord`/`APIkey` into names that match nothing.
  return (
    /^(apikey|auth(orization)?|credentials|password|secret|token)$/i.test(key) ||
    (!/^((idempotency|issue|object|primary|project|public|sort)_key|(next_)?page_token)$/i.test(name) &&
      /_(credentials|key|password|secret|token)$/i.test(name))
  );
}
