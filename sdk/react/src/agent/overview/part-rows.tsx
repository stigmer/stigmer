"use client";

// The rows an agent's overview draws for a part that is not there for
// everyone: deleted since it was listed, out of the viewer's sight, or
// seen by fewer people than the agent. Each says what that does to a
// conversation, in the words of `anatomy-words.ts`, and offers its
// remove to whoever may edit the agent. Which state a listed part is in
// is read here too, from its own read (`useAgentParts`) and the agent's
// visibility, so every group decides it the same way.

import type { ReactNode } from "react";
import { EyeOff, Trash2 } from "lucide-react";
import { ApiResourceVisibility } from "@stigmer/apis/ai/stigmer/commons/apiresource/enum_pb";
import type { ApiResourceReference } from "@stigmer/apis/ai/stigmer/commons/apiresource/io_pb";
import { isDeletedReference } from "@stigmer/client";
import { Button } from "../../button/Button.js";
import {
  goneWords,
  hiddenWords,
  isNarrower,
  narrowerWords,
  type PartKind,
  type VisibilityRank,
} from "./anatomy-words.js";
import type { PartRead } from "./useAgentParts.js";

/** A visibility as a rank, widest last; 0 when it says nothing. */
export function visibilityRank(
  visibility: ApiResourceVisibility | undefined,
): VisibilityRank {
  switch (visibility) {
    case ApiResourceVisibility.visibility_private:
      return 1;
    case ApiResourceVisibility.visibility_org:
      return 3;
    case ApiResourceVisibility.visibility_child_orgs:
      return 4;
    default:
      return 0;
  }
}

/**
 * The read of `ref` among `reads`, matched by the reference itself, never by
 * place. A deleted reference needs no read: it is deleted from the first
 * draw, so its row never offers the part while the other reads are out.
 */
export function readOf<T>(
  reads: readonly PartRead<T>[],
  ref: ApiResourceReference,
): PartRead<T> | undefined {
  if (isDeletedReference(ref)) return { state: "deleted", ref };
  return reads.find(
    (read) =>
      read.ref.org === ref.org &&
      read.ref.slug === ref.slug &&
      read.ref.id === ref.id,
  );
}

/** What a listed part's row says about who has it. */
export type PartStanding =
  | { readonly kind: "fine" }
  | { readonly kind: "deleted" }
  | { readonly kind: "hidden" }
  | { readonly kind: "narrower"; readonly part: 1 | 3; readonly agent: 3 | 4 };

/**
 * A listed part's standing: deleted, hidden from the viewer, seen by fewer
 * people than the agent (said only to an editor, who can change it), or
 * fine. A read still in flight, or one that failed, is fine: the row shows
 * the reference alone.
 */
export function standingOf<
  T extends {
    readonly metadata?: { readonly visibility: ApiResourceVisibility };
  },
>(
  read: PartRead<T> | undefined,
  agentVisibility: ApiResourceVisibility | undefined,
  editor: boolean,
): PartStanding {
  if (read === undefined) return { kind: "fine" };
  if (read.state === "deleted") return { kind: "deleted" };
  if (read.state === "hidden") return { kind: "hidden" };
  if (read.state !== "read" || !editor) return { kind: "fine" };
  const part = visibilityRank(read.resource.metadata?.visibility);
  const agent = visibilityRank(agentVisibility);
  if (!isNarrower(part, agent) || (agent !== 3 && agent !== 4))
    return { kind: "fine" };
  return { kind: "narrower", part, agent };
}

/** Whether a standing makes conversations fail or leave the part out, for the index's count. */
export function standingWarns(standing: PartStanding): boolean {
  return standing.kind === "hidden" || standing.kind === "narrower";
}

function Row({
  icon,
  name,
  children,
  onRemove,
}: {
  readonly icon: ReactNode;
  readonly name: string;
  readonly children: ReactNode;
  readonly onRemove?: () => void;
}) {
  return (
    <li className="stg:flex stg:items-start stg:gap-2">
      <span className="stg:mt-0.5 stg:shrink-0 stg:text-muted-foreground stg:[&_svg]:size-4">
        {icon}
      </span>
      <div className="stg:flex stg:min-w-0 stg:flex-1 stg:flex-col stg:gap-0.5">
        <span className="stg:text-sm stg:font-medium stg:text-foreground">
          {name}
        </span>
        {children}
      </div>
      {onRemove && (
        <Button
          variant="outline"
          size="xs"
          icon={<Trash2 className="stg:size-3.5" />}
          onClick={onRemove}
          aria-label={`Remove ${name}`}
        >
          Remove
        </Button>
      )}
    </li>
  );
}

/**
 * The row for a part that is not there for everyone, or nothing for a fine
 * one. `onRemove` is given only to whoever may edit the agent.
 */
export function PartStandingRow({
  kind,
  standing,
  icon,
  name,
  fromOtherOrg = false,
  onRemove,
}: {
  readonly kind: PartKind;
  readonly standing: PartStanding;
  readonly icon: ReactNode;
  /** The reference's name as its row shows it. */
  readonly name: string;
  /** The reference names another organization's part. */
  readonly fromOtherOrg?: boolean;
  readonly onRemove?: () => void;
}) {
  switch (standing.kind) {
    case "fine":
      return null;
    case "deleted": {
      const words = goneWords(kind, fromOtherOrg);
      return (
        <Row icon={icon} name={words.name} onRemove={onRemove}>
          <span className="stg:text-xs stg:text-muted-foreground">
            {words.line}
          </span>
        </Row>
      );
    }
    case "hidden": {
      const words = hiddenWords(kind);
      return (
        <Row icon={<EyeOff />} name={name} onRemove={onRemove}>
          <span className="stg:text-xs">
            <span className="stg:font-medium stg:text-status-failed">
              {words.lead}
            </span>{" "}
            <span className="stg:text-muted-foreground">{words.line}</span>
          </span>
        </Row>
      );
    }
    case "narrower": {
      const words = narrowerWords(kind, standing.part, standing.agent);
      return (
        <Row icon={icon} name={name} onRemove={onRemove}>
          <span className="stg:text-xs">
            <span className="stg:font-medium stg:text-status-failed">
              {words.lead}
            </span>{" "}
            <span className="stg:text-muted-foreground">{words.line}</span>
          </span>
        </Row>
      );
    }
  }
}
