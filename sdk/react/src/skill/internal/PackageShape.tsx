// What a skill package holds: on the Upload skill page, beside the admins a
// member is sent to, and in an empty Skills list.

import type { ReactNode } from "react";
import { cn } from "@stigmer/design-tokens";
import { MANIFEST } from "../SkillPackageViewer.js";

/**
 * What a skill package holds, and its limits: the folder, SKILL.md and the
 * folders it may keep, then the server's limits (`docs/skills.mdx`, "Size
 * limits") and its name rule. `compact` leaves the limits out, where the
 * upload page that says them is a press away (an empty list).
 */
export function PackageShape({
  className,
  compact = false,
}: {
  readonly className?: string;
  readonly compact?: boolean;
}) {
  const rows: readonly (readonly [string, ReactNode, boolean])[] = [
    ["my-skill/", "the folder; zip what is inside it", true],
    [
      MANIFEST,
      <>
        <span className="stg:font-medium stg:text-foreground">Required.</span>{" "}
        Starts with a header holding its{" "}
        <code className="stg:font-mono">name</code> and{" "}
        <code className="stg:font-mono">description</code>, then what it teaches
      </>,
      false,
    ],
    [
      "references/",
      "Optional. Documents it reads when SKILL.md points to them",
      false,
    ],
    [
      "scripts/",
      "Optional. Code it runs, only for an agent with a computer",
      false,
    ],
    ["assets/", "Optional. Templates and files it hands back", false],
  ];
  return (
    <div
      className={cn(
        "stg:flex stg:flex-col stg:gap-1.5 stg:rounded-lg stg:border stg:border-border stg:px-3 stg:py-2",
        className,
      )}
    >
      {rows.map(([path, note, folder]) => (
        <div
          key={path}
          className="stg:grid stg:grid-cols-[7rem_minmax(0,1fr)] stg:gap-3 stg:text-xs"
        >
          <code
            className={cn(
              "stg:font-mono stg:text-foreground",
              folder && "stg:font-medium",
            )}
          >
            {path}
          </code>
          <span
            className={
              folder || path !== MANIFEST
                ? "stg:text-muted-foreground"
                : "stg:text-foreground"
            }
          >
            {note}
          </span>
        </div>
      ))}
      {!compact && (
        <p className="stg:m-0 stg:mt-1 stg:text-xs stg:text-muted-foreground">
          Up to 100 MB zipped and 500 MB unzipped, 10,000 files; SKILL.md up to
          1 MB. A name of 2 to 63 characters: lowercase letters, digits, hyphens
          and dots, starting with a letter and ending with a letter or digit.
        </p>
      )}
    </div>
  );
}
