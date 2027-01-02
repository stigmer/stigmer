/**
 * A skill's name, checked by the server's own rule before anything is
 * uploaded, so the uploader neither refuses a name the server takes nor
 * passes one it then refuses.
 *
 * The rule has two halves, both the server's: `SkillSpec.name`'s pattern
 * (`apis/ai/stigmer/agentic/skill/v1/spec.proto`, field 3: words of
 * lowercase letters and digits joined by single hyphens or dots), and the
 * slug the server derives from it (dots become hyphens) held to
 * `metadata.slug`'s rule (`apis/ai/stigmer/commons/apiresource/metadata.proto`:
 * 2 to 63 characters, starting with a letter). A test reads both protos, so
 * this copy fails the build the day either moves.
 */

/** `SkillSpec.name`'s pattern, as `spec.proto` states it. */
export const SKILL_NAME_PATTERN = /^[a-z0-9]+([.-][a-z0-9]+)*$/;

/** `metadata.slug`'s pattern and length, as `metadata.proto` states them. */
export const SLUG_PATTERN = /^[a-z][a-z0-9-]*[a-z0-9]$/;
export const SLUG_MIN_LENGTH = 2;
export const SLUG_MAX_LENGTH = 63;

/** The rule in words, for a person fixing a SKILL.md header. */
export const SKILL_NAME_RULE =
  "Use lowercase letters and digits, with hyphens between words and dots between parts, 2 to 63 characters, starting with a letter and ending with a letter or digit";

/**
 * The slug a skill's name becomes, as the server derives it (`generateSlug`
 * in the server's `pipeline/steps/slug.ts`): dots become hyphens. For a
 * name that passes {@link skillNameAccepted} that is the whole derivation.
 */
export function skillSlugOf(name: string): string {
  return name.replaceAll(".", "-");
}

/** Whether the server takes `name` as a skill's name and derives a valid slug from it. */
export function skillNameAccepted(name: string): boolean {
  if (!SKILL_NAME_PATTERN.test(name)) return false;
  const slug = skillSlugOf(name);
  return slug.length >= SLUG_MIN_LENGTH && slug.length <= SLUG_MAX_LENGTH && SLUG_PATTERN.test(slug);
}
