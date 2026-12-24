"use client";

/**
 * Which version of an agent a channel or routine runs: follow the current
 * version, follow a tag, or stay on one version. One part wherever the
 * version is asked (Change version, the chat link's create, Connect Slack,
 * Connect WhatsApp, the routine form), so each asks it the same way. The
 * value is the reference's `version` as the server stores it: empty for
 * the current version, a tag, or a version's content hash.
 *
 * The picker reads the agent's whole history when it opens, for its tag
 * and version lists; the first page already names the current version.
 * `AgentVersionField` reads the history itself, for a form whose agent is
 * picked inside it.
 *
 * Pinned by `__tests__/AgentVersionPicker.test.tsx`.
 *
 * @internal Not part of the public `@stigmer/react-sdk` API.
 */

import { useEffect, useId } from "react";
import { ChoiceGroup } from "../../internal/form/ChoiceGroup.js";
import { Select } from "../../internal/form/controls.js";
import { pickOf } from "./places.js";
import { useNamedVersions, type NamedVersions } from "./useNamedVersions.js";
import { versionPhrase } from "./WhereParts.js";

type Way = "current" | "tag" | "hold";

const NONE = { tags: [], hashes: [] } as const;

/** Props for {@link AgentVersionPicker}. */
export interface AgentVersionPickerProps {
  /** The agent's versions ({@link useNamedVersions}). */
  readonly named: NamedVersions;
  /** The reference's version: empty for the current one, a tag, or a hash. */
  readonly value: string;
  readonly onChange: (value: string) => void;
  /** The group's name for a screen reader. @default "Version" */
  readonly label?: string;
  readonly disabled?: boolean;
}

function wayOf(value: string): Way {
  const pick = pickOf(value);
  return pick.how === "tag" ? "tag" : pick.how === "hold" ? "hold" : "current";
}

/** The three ways to pick a version (the module header). */
export function AgentVersionPicker({ named, value, onChange, label = "Version", disabled }: AgentVersionPickerProps) {
  const id = useId();
  const { hasMore, loadMore, isLoading, error, versions } = named;
  // The tag and version lists name every version: read the rest while open,
  // asked again after every page, and not after a page fails.
  useEffect(() => {
    if (hasMore && !isLoading && error === null) loadMore();
  }, [hasMore, isLoading, error, loadMore, versions]);

  const way = wayOf(value);
  const current = named.current;
  const tags = named.tags;
  // "No tags" is known only once the whole history is read; until then a tag
  // or the version to stay on would be picked from nothing.
  const readWhole = !hasMore && !isLoading && error === null;
  const firstTag = tags[0]?.tag ?? "";
  const holdHash = way === "hold" ? value : current;

  const pickWay = (next: Way) => {
    if (next === way) return;
    if (next === "current") onChange("");
    else if (next === "tag") onChange(firstTag);
    else onChange(current);
  };

  return (
    <div className="stg:flex stg:flex-col stg:gap-2">
      <ChoiceGroup<Way>
        variant="list"
        aria-label={label}
        value={way}
        onChange={pickWay}
        disabled={disabled}
        options={[
          {
            value: "current",
            label: "Follow the current version",
            description:
              current !== ""
                ? `${named.nameOf(current)} today. Moves with every save of the agent.`
                : "Moves with every save of the agent.",
          },
          {
            value: "tag",
            label: "Follow a tag",
            description:
              tags.length === 0 && readWhole
                ? "This agent has no tags yet. Tag a version on Versions first."
                : "Moves when someone moves the tag.",
            disabled: tags.length === 0 && way !== "tag",
          },
          {
            value: "hold",
            label: "Stay on one version",
            description: "Stays until someone changes it here, whatever is saved.",
            disabled: current === "" && way !== "hold",
          },
        ]}
      />
      {way === "tag" && (
        <Select
          id={`${id}-tag`}
          aria-label="Tag"
          value={value}
          disabled={disabled}
          onChange={(event) => onChange(event.target.value)}
        >
          {/* A tag no version holds stays shown, so the choice says what is stored. */}
          {!tags.some((entry) => entry.tag === value) && value !== "" && <option value={value}>{value}, on no version</option>}
          {tags.map((entry) => (
            <option key={entry.tag} value={entry.tag}>
              {entry.tag}, on {versionPhrase(named, entry.hash)}
            </option>
          ))}
        </Select>
      )}
      {way === "hold" && (
        <Select
          id={`${id}-version`}
          aria-label="Version to stay on"
          value={holdHash}
          disabled={disabled}
          onChange={(event) => onChange(event.target.value)}
        >
          {!named.versions.some((version) => version.id === holdHash) && holdHash !== "" && (
            <option value={holdHash}>{named.nameOf(holdHash)}</option>
          )}
          {named.versions.map((version) => (
            <option key={version.id} value={version.id}>
              {named.nameOf(version.id)}
              {version.id === current ? " (current)" : ""}
              {version.tag !== undefined ? ` · ${version.tag}` : ""}
            </option>
          ))}
        </Select>
      )}
    </div>
  );
}

/** Props for {@link AgentVersionField}. */
export interface AgentVersionFieldProps extends Omit<AgentVersionPickerProps, "named"> {
  /** The picked agent's organization; `null` while none is picked. */
  readonly agentOrg: string | null;
  /** The picked agent's slug; `null` while none is picked. */
  readonly agentSlug: string | null;
}

/** {@link AgentVersionPicker} over the agent's own history, for a form whose agent is picked inside it. */
export function AgentVersionField({ agentOrg, agentSlug, ...picker }: AgentVersionFieldProps) {
  const named = useNamedVersions(agentOrg, agentSlug, "", NONE);
  return <AgentVersionPicker named={named} {...picker} />;
}
