"use client";

/**
 * Which version the handed-over chat asks for: the agent's current
 * version, or one of its tags. The answer isn't stored anywhere: it changes
 * the chat's code (`buildAppHandover`'s `agentVersion`), which the person
 * copies into their app. A tag is offered only when the agent has one.
 *
 * @internal Not part of the public `@stigmer/react-sdk` API.
 */

import { useId } from "react";
import { ChoiceGroup } from "../internal/form/ChoiceGroup.js";
import { Select } from "../internal/form/controls.js";
import type { NamedVersions } from "../agent/where/useNamedVersions.js";
import { versionPhrase } from "../agent/where/WhereParts.js";

/** Props for {@link ChatVersionRow}. */
export interface ChatVersionRowProps {
  readonly named: NamedVersions;
  /** The tag asked for; empty for the current version. */
  readonly value: string;
  readonly onChange: (value: string) => void;
}

/** The version row under the chat's code (the module header). */
export function ChatVersionRow({ named, value, onChange }: ChatVersionRowProps) {
  const labelId = useId();
  const tags = named.tags;
  const tag = value !== "" ? value : (tags[0]?.tag ?? "");
  const holder = tag !== "" ? named.holderOf(tag) : null;
  return (
    <div className="stg:flex stg:flex-col stg:gap-2">
      <p id={labelId} className="stg:m-0 stg:text-sm stg:font-medium stg:text-foreground">
        Which version your app&apos;s code asks for
      </p>
      <div className="stg:flex stg:flex-wrap stg:items-center stg:gap-2">
        <ChoiceGroup<"current" | "tag">
          aria-labelledby={labelId}
          size="xs"
          value={value === "" ? "current" : "tag"}
          onChange={(way) => onChange(way === "current" ? "" : tag)}
          options={[
            { value: "current", label: "The current version" },
            { value: "tag", label: tags.length === 1 ? `A tag: ${tags[0]?.tag}` : "A tag", disabled: tags.length === 0 },
          ]}
        />
        {value !== "" && tags.length > 1 && (
          <Select aria-label="Tag" size="xs" value={value} onChange={(event) => onChange(event.target.value)}>
            {tags.map((entry) => (
              <option key={entry.tag} value={entry.tag}>
                {entry.tag}
              </option>
            ))}
          </Select>
        )}
      </div>
      <p className="stg:m-0 stg:text-xs stg:text-muted-foreground">
        {value === "" ? (
          <>
            Each conversation your app starts gets the current version
            {named.current !== "" ? `, ${versionPhrase(named, named.current)},` : ""} and moves with every save.
          </>
        ) : (
          <>
            Each conversation your app starts gets the version tagged {value}
            {holder ? `, ${versionPhrase(named, holder)},` : ""} until someone moves the tag. The chat&apos;s code names it:{" "}
            <code className="stg:font-mono">version: &quot;{value}&quot;</code>.
          </>
        )}
        {tags.length === 0 && " Tag a version on Versions to have your app ask for that one."}
      </p>
    </div>
  );
}
