/**
 * The reader's warnings a vendored plugin may carry, shared by the sync,
 * which leaves out an entry whose read warns any other way, and by the
 * catalogue suite, which refuses one on disk.
 *
 * Each is a warning a byte-for-byte copy cannot avoid and an install can
 * live with: a sub-agent field or model alias Stigmer does not read, a
 * skill whose frontmatter name differs from its directory, a hook Stigmer
 * does not run (an event, a handler or a field of one), and a variable a
 * vendor's format cannot declare, which the install asks for as a required
 * secret. Anything else is a plugin that would not install as its vendor
 * meant: `mcp-server-auth-ignored` in particular names a server whose
 * declared sign-in Stigmer does not send.
 */

export const VENDORED_WARNINGS_ALLOWED: ReadonlySet<string> = new Set([
  "sub-agent-field-ignored",
  "sub-agent-model-unknown",
  "skill-name-differs-from-directory",
  "hook-event-not-run",
  "hook-handler-not-run",
  "hook-field-ignored",
  "variable-inferred",
]);
