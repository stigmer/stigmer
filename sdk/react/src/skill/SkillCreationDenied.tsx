"use client";

/**
 * Says who may upload skills, in place of an upload the server would refuse.
 *
 * A member who reaches a skill upload directly (a bookmark, a link) sees who
 * can add skills, what to ask for and what an admin will need, never a form
 * whose submit fails. Hosts render it when `useCanCreateSkill` says no.
 */

import { Lock } from "lucide-react";
import { cn } from "@stigmer/design-tokens";
import { useOrganization } from "../organization/useOrganization.js";
import { cardClasses } from "../internal/surface/Card.js";
import { PackageShape } from "./internal/PackageShape.js";

/** Props for {@link SkillCreationDenied}. */
export interface SkillCreationDeniedProps {
  /** The organization the upload was for, by id, so the words can name it; "this organization" without it. */
  readonly org?: string;
  /** Additional CSS class names for the root container. */
  readonly className?: string;
}

/**
 * What a person who may not upload skills sees where the upload would be:
 * only the organization's admins upload them (`can_create_skill`), what to
 * ask an admin for, and what a package holds. Rendered by a host's
 * upload-skill page for a direct visit; the Skills list never offers the way
 * there to such a person.
 */
export function SkillCreationDenied({ org, className }: SkillCreationDeniedProps) {
  const { organization } = useOrganization(org !== undefined && org !== "" ? org : null);
  const name = organization?.metadata?.name || "this organization";
  return (
    <div className={cn(cardClasses({ flush: true }), "stg:flex stg:flex-col stg:gap-4 stg:p-4", className)}>
      <div className="stg:flex stg:items-start stg:gap-3">
        <Lock className="stg:mt-0.5 stg:size-4 stg:shrink-0 stg:text-muted-foreground" aria-hidden="true" />
        <div className="stg:flex stg:flex-col stg:gap-0.5">
          <h2 className="stg:m-0 stg:text-sm stg:font-medium stg:text-foreground">Only admins of {name} upload skills</h2>
          <p className="stg:m-0 stg:text-sm stg:text-muted-foreground">
            Ask an admin of {name} to upload the know-how your agents need. You&rsquo;ll see it on Skills once it&rsquo;s up; an agent uses it once someone adds it.
          </p>
        </div>
      </div>
      <div className="stg:flex stg:flex-col stg:gap-2">
        <p className="stg:m-0 stg:text-xs stg:font-medium stg:text-muted-foreground">What an admin will need: a .zip that holds</p>
        <PackageShape />
      </div>
    </div>
  );
}
