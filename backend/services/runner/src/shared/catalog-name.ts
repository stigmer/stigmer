/**
 * A prefixed name is the row it names: `google:gemini-4-hydrogen` is the
 * catalog's `gemini-4-hydrogen` row, so its price, its thinking and its
 * limits are that row's, exactly as the bare name's are.
 *
 * The prefix (`<provider>:`) is how a name tells the runner which provider
 * to call when the catalog cannot place it (`llm-proxy.ts`
 * `inferProvider`). Before this rule every catalog lookup matched the name
 * as given, so a prefixed name of a listed model missed its row: its cost cap
 * counted it at `DEFAULT_PRICING`, its thinking was never stated, and its
 * output ceiling fell back to the client's default.
 *
 * The rule reads nothing but the catalog: a name some row lists stays as it
 * is (an id may hold a colon, such as a local `llama3.2:3b`); otherwise the
 * part after the first colon is the name when a row of the prefix's provider
 * lists it, by `id` or `apiModelId`. A prefix no row's provider answers to,
 * or a rest no row lists, leaves the name as given, which the catalog then
 * does not list, as before.
 *
 * The server holds the same rule for its catalog
 * (`backend/services/stigmer-server/src/modelcatalog/catalog-name.ts`), and
 * `__tests__/catalog-name.test.ts` beside this module holds the two equal
 * over one case table. Neither imports anything, so each is loadable by the other's
 * test.
 */

/**
 * The provider of the catalog row that lists `reference` by its `id` or
 * `apiModelId`, `""` for a row that names no provider, or `undefined` when
 * no row lists it.
 */
export type ProviderListing = (reference: string) => string | undefined;

/** The name the catalog lists a model by: `name`, or the rest of a prefixed name its provider's row lists. */
export function catalogName(
  name: string,
  providerListing: ProviderListing,
): string {
  if (providerListing(name) !== undefined) return name;
  const colon = name.indexOf(":");
  if (colon <= 0) return name;
  const rest = name.slice(colon + 1);
  if (rest === "") return name;
  return providerListing(rest) === name.slice(0, colon).toLowerCase()
    ? rest
    : name;
}
