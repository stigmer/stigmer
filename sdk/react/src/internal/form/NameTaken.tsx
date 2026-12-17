"use client";

// What a New page says when the organization already has something of that
// name, under the field that names it: one sentence, the same on every New
// page, and the way to the one that has the name. The server's own sentence
// is for a terminal (it carries the holder's id); the form knows what it is
// making, so the kit says it in the form's words.
//
// Name is often the first field of a long form and Create its last act, so
// the sentence alone could sit off the screen and the press look as if it did
// nothing. Appearing therefore takes the person to the field: focus scrolls
// it into view. Render this only once the field can take focus, after the
// form is enabled again.

import { useEffect, type ReactNode, type RefObject } from "react";
import { getErrorReason } from "@stigmer/client";
import { LinkButton, type RenderLink } from "../../button/LinkButton.js";
import { FieldError } from "./Field.js";

/** What a New page makes. */
export type NameTakenKind = "agent" | "routine" | "environment";

const ONE: Record<NameTakenKind, string> = {
  agent: "an agent",
  routine: "a routine",
  environment: "an environment",
};

/** The server's reason for a name that was another resource's until it was renamed. */
const SLUG_RESERVED = "SLUG_RESERVED";

/** Props for {@link NameTaken}. */
export interface NameTakenProps {
  /** The sentence's id, for the field's `aria-describedby`. */
  readonly id: string;
  readonly kind: NameTakenKind;
  /** The organization as a person reads it: its slug. */
  readonly org: string;
  /** The name that is taken, as the server made it from what was typed. */
  readonly slug: string;
  /** The refusal: it says whether the name is in use, or was until a recent rename. */
  readonly error: Error;
  /** The field to take the person to. */
  readonly field: RefObject<HTMLInputElement | null>;
  /** The address of the one that has the name; no link without it. */
  readonly href?: string;
  readonly renderLink?: RenderLink;
}

/** Says under a New page's name that it is taken, takes the person there, and links to the one that has it. */
export function NameTaken({ id, kind, org, slug, error, field, href, renderLink }: NameTakenProps): ReactNode {
  // A later refusal is a new one to act on, so it takes the person back too.
  useEffect(() => {
    field.current?.focus();
  }, [field, error]);

  const sentence =
    getErrorReason(error)?.reason === SLUG_RESERVED
      ? `${slug} was another ${kind}'s name until recently, and still opens it.`
      : `${org} already has ${ONE[kind]} named ${slug}.`;

  return (
    <div className="stg:flex stg:flex-col stg:items-start stg:gap-2">
      <FieldError id={id}>{sentence}</FieldError>
      {href !== undefined && (
        <LinkButton href={href} variant="outline" size="xs" renderLink={renderLink}>
          Open it
        </LinkButton>
      )}
    </div>
  );
}
