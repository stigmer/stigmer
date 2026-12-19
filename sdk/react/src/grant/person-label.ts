/**
 * How a person reads in the kit's people lists: one rule shared by the
 * resource access list (AccessRow) and the organization's Members page
 * (OrgMembersPanel), so the two cannot drift apart again
 * (stigmer/stigmer#3585).
 *
 * The first line is the person's name, else their email, else their id,
 * so a row always says something. The second line is the email only when
 * the name says something it does not (`distinctName`, the kit's rule for
 * every name drawn beside an email): someone who signed up with only an
 * email is named by that email, and showing it again beneath says nothing.
 */
import { distinctName } from "../user/distinct-name.js";

/** The fields of a principal view the label reads. */
export interface PersonLabelSource {
  readonly id?: string;
  readonly name?: string;
  readonly email?: string;
}

/** A person's two lines: the name to show, and the email beneath it when it adds anything. */
export interface PersonLabel {
  readonly name: string;
  readonly description: string | undefined;
}

/** Name a person by name, then email, then id; the email beneath only when it differs. */
export function personLabel(person: PersonLabelSource | undefined): PersonLabel {
  const email = person?.email?.trim() ?? "";
  const name = distinctName(person?.name, email);
  if (name !== undefined) return { name, description: email !== "" ? email : undefined };
  return { name: email || person?.name?.trim() || person?.id || "", description: undefined };
}
