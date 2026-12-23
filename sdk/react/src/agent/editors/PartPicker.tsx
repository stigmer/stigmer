"use client";

/**
 * The search list an agent's Skills, Plugins and Subagents editors open:
 * what the organization has, each with its line, and beside each either
 * Add, or "On this agent" with Remove. Add and Remove each save at once,
 * a new version of the agent each, and Done closes the list. What the
 * agent has from elsewhere that the list doesn't hold (another
 * organization's) leads it, On this agent with Remove, while it matches
 * what is typed.
 *
 * When the organization's list can't be read, one failure row stands in
 * the list's place, saying the agent is unchanged, with Try again; what
 * sits below the list (Upload, Marketplace) still works. A save that
 * fails says so under the list, the list left open: refused in the
 * server's words; changed since the page read it (the page has read it
 * again, so the person picks again); kept changing, with Try again for
 * the same pick.
 *
 * Pinned by `__tests__/PartPicker.test.tsx`.
 */

import { useState, type ReactNode } from "react";
import { Check, Plus, RotateCw } from "lucide-react";
import type { SearchResult } from "@stigmer/apis/ai/stigmer/search/v1/io_pb";
import type { UseResourceSearchReturn } from "@stigmer/react-core";
import { Button } from "../../button/Button.js";
import { FieldError, TextInput } from "../../internal/form/index.js";
import { Notice } from "../../internal/surface/Notice.js";
import { SpinnerIcon } from "../../internal/SpinnerIcon.js";
import { UNSTYLED_LIST } from "../../internal/element-resets.js";
import { cn } from "@stigmer/design-tokens";
import type { SaveTrouble } from "./EditorFoot.js";

/** Props for {@link PartPicker}. */
export interface PartPickerProps {
  /** What the list holds, in the plural: "skills", "plugins", "agents". */
  readonly what: string;
  /** The organization's list, searched as the person types. */
  readonly search: UseResourceSearchReturn;
  /** What the agent has that the list doesn't hold, another organization's: first, each On this agent. */
  readonly elsewhere?: readonly SearchResult[];
  /** Whether the agent already has this one. */
  readonly isOn: (result: SearchResult) => boolean;
  /** One the list never offers (the agent itself, as its own subagent). */
  readonly hide?: (result: SearchResult) => boolean;
  /** Adds it to the agent: one save. Resolves to whether it saved. */
  readonly onAdd: (result: SearchResult) => Promise<boolean>;
  /** Takes it off the agent: one save. */
  readonly onRemove: (result: SearchResult) => Promise<boolean>;
  /** Why nothing more can be added (a limit reached); Add waits while set. */
  readonly full?: string;
  /** A save is running. */
  readonly busy: boolean;
  /** The last save's failure, when it was this list's. */
  readonly trouble?: SaveTrouble | null;
  /** What sits under the list: Upload, Marketplace, a note. */
  readonly children?: ReactNode;
  readonly onDone: () => void;
}

/** The list of what the organization has, to add to the agent or take off it. */
export function PartPicker({
  what,
  search,
  elsewhere = [],
  isOn,
  hide,
  onAdd,
  onRemove,
  full,
  busy,
  trouble,
  children,
  onDone,
}: PartPickerProps) {
  // The last pick, so a save that met another save can be tried again.
  const [last, setLast] = useState<{
    readonly act: "add" | "remove";
    readonly result: SearchResult;
  } | null>(null);
  const [pending, setPending] = useState<string | null>(null);

  const act = async (kind: "add" | "remove", result: SearchResult) => {
    setLast({ act: kind, result });
    setPending(result.id);
    try {
      return await (kind === "add" ? onAdd(result) : onRemove(result));
    } finally {
      setPending(null);
    }
  };

  const typed = search.query.trim().toLowerCase();
  const shown = [
    ...elsewhere.filter(
      (result) =>
        typed === "" ||
        result.name.toLowerCase().includes(typed) ||
        result.slug.toLowerCase().includes(typed),
    ),
    ...search.results.filter((result) => !(hide?.(result) ?? false)),
  ];
  const label = `Search your organization's ${what}`;

  return (
    <div className="stg:flex stg:flex-col stg:gap-3">
      <TextInput
        type="search"
        value={search.query}
        onChange={(event) => search.setQuery(event.target.value)}
        placeholder={label}
        aria-label={label}
        autoFocus
      />
      {search.error !== null ? (
        <Notice
          tone="failed"
          headline={`Couldn't read your organization's ${what}.`}
          act={{
            label: "Try again",
            icon: <RotateCw className="stg:size-3.5" />,
            onClick: search.refetch,
          }}
          actSize="xs"
        >
          <p className="stg:m-0">
            Stigmer didn&apos;t answer. What this agent already has is
            unchanged.
          </p>
        </Notice>
      ) : search.isLoading && shown.length === 0 ? (
        <p
          className="stg:m-0 stg:flex stg:items-center stg:gap-2 stg:text-sm stg:text-muted-foreground"
          role="status"
        >
          <SpinnerIcon size={14} />
          {`Reading your organization's ${what}…`}
        </p>
      ) : shown.length === 0 ? (
        <p className="stg:m-0 stg:text-sm stg:text-muted-foreground">
          {search.query.trim() === ""
            ? `Your organization has no ${what} yet.`
            : `No ${what} match "${search.query.trim()}".`}
        </p>
      ) : (
        <ul
          className={cn(
            UNSTYLED_LIST,
            "stg:flex stg:flex-col stg:divide-y stg:divide-border stg:rounded-lg stg:border stg:border-border",
          )}
          aria-label={`Your organization's ${what}`}
        >
          {shown.map((result) => {
            const name = result.name || result.slug;
            const on = isOn(result);
            const waiting = pending === result.id;
            return (
              <li
                key={result.id || `${result.org}/${result.slug}`}
                className="stg:flex stg:items-center stg:gap-3 stg:px-3 stg:py-2"
              >
                <div className="stg:flex stg:min-w-0 stg:flex-1 stg:flex-col stg:gap-0.5">
                  <span className="stg:truncate stg:text-sm stg:font-medium stg:text-foreground">
                    {name}
                  </span>
                  {result.description !== "" && (
                    <span className="stg:text-xs stg:text-muted-foreground">
                      {result.description}
                    </span>
                  )}
                </div>
                {on ? (
                  <div className="stg:flex stg:shrink-0 stg:items-center stg:gap-2">
                    <span className="stg:inline-flex stg:items-center stg:gap-1 stg:text-xs stg:text-muted-foreground">
                      <Check aria-hidden className="stg:size-3.5" />
                      On this agent
                    </span>
                    <Button
                      variant="ghost"
                      size="xs"
                      onClick={() => void act("remove", result)}
                      disabled={busy}
                      icon={waiting ? <SpinnerIcon size={14} /> : undefined}
                      aria-label={`Remove ${name}`}
                    >
                      Remove
                    </Button>
                  </div>
                ) : (
                  <Button
                    variant="outline"
                    size="xs"
                    onClick={() => void act("add", result)}
                    disabled={busy || full !== undefined}
                    icon={
                      waiting ? (
                        <SpinnerIcon size={14} />
                      ) : (
                        <Plus className="stg:size-3.5" />
                      )
                    }
                    aria-label={`Add ${name}`}
                  >
                    Add
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {full !== undefined && (
        <p className="stg:m-0 stg:text-xs stg:text-muted-foreground">{full}</p>
      )}
      {children}
      <PickTrouble
        trouble={trouble}
        retry={last ? () => void act(last.act, last.result) : undefined}
        busy={busy}
      />
      <div className="stg:flex stg:flex-col stg:items-end stg:gap-1">
        {busy && (
          <p className="stg:m-0 stg:text-xs stg:text-muted-foreground">
            Saving…
          </p>
        )}
        <Button size="sm" onClick={onDone}>
          Done
        </Button>
      </div>
    </div>
  );
}

/** What the last pick's save answered, when it failed. */
function PickTrouble({
  trouble,
  retry,
  busy,
}: {
  readonly trouble?: SaveTrouble | null;
  readonly retry?: () => void;
  readonly busy: boolean;
}) {
  if (!trouble) return null;
  if (trouble.kind === "refused")
    return <FieldError>{trouble.message}</FieldError>;
  if (trouble.kind === "stale")
    return (
      <Notice
        tone="failed"
        headline="Not saved: this agent changed since you opened it."
        actSize="xs"
      >
        <p className="stg:m-0">It has been read again. Pick again.</p>
      </Notice>
    );
  return (
    <Notice
      tone="failed"
      headline="Not saved: this agent kept changing while your edit was saved."
      act={
        retry
          ? {
              label: "Try again",
              icon: <RotateCw className="stg:size-3.5" />,
              onClick: retry,
              busy,
            }
          : undefined
      }
      actSize="xs"
    >
      <p className="stg:m-0">Try again saves the same pick.</p>
    </Notice>
  );
}
