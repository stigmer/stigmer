// Whether a person's name says anything their email does not. An account
// with no name of its own is often named by its email: Auth0 sets a
// database user's `name` claim to the address, and a hosted Stigmer account
// is named the same way. Shown beside the email, that name repeats it, so
// every place that draws a person as a name and an email asks this first
// and shows the address once (stigmer#3629).

/**
 * The name to show beside an email: `name`, trimmed, when it is non-empty
 * and is not the email itself (compared trimmed and case-insensitively);
 * otherwise `undefined`, and the email stands alone.
 *
 * @internal
 */
export function distinctName(name: string | undefined, email: string | undefined): string | undefined {
  const shown = name?.trim() ?? "";
  if (shown === "") return undefined;
  return shown.toLowerCase() === (email?.trim() ?? "").toLowerCase() ? undefined : shown;
}
