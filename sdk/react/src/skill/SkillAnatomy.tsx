"use client";

/**
 * A skill's page, drawn as the skill's anatomy: a facts row under the
 * header, then one card whose parts say, in order, what every agent sees
 * of the skill (its one line), which agents of its organization use it and
 * how each gets a new version, what it teaches (SKILL.md and its files),
 * and this version. Each part is a row: its name and what it is for on the
 * left, the part on the right; one column on a phone.
 *
 * Pinned by `__tests__/SkillDetailView.anatomy.test.tsx`.
 *
 * @internal Not part of the public `@stigmer/react-sdk` API.
 */

import type { ReactNode } from "react";
import { Bot } from "lucide-react";
import { cn } from "@stigmer/design-tokens";
import type { ResourceRef } from "@stigmer/client";
import type { Skill } from "@stigmer/apis/ai/stigmer/agentic/skill/v1/api_pb";
import type { GitProvenance } from "@stigmer/apis/ai/stigmer/agentic/skill/v1/status_pb";
import { versionAuthorName } from "@stigmer/react-core";
import type { RenderLink } from "../button/LinkButton.js";
import { cardClasses } from "../internal/surface/Card.js";
import { Tag } from "../internal/surface/Tag.js";
import { normalizeGitUrl } from "../version-history/VersionTimeline.js";
import { formatDate } from "../internal/format-date.js";
import { useSectionHeadingLevel } from "../resource-detail/headingLevel.js";
import type { VersionEntry } from "../version-history/types.js";
import { LoadingRows, RoomUnread } from "../agent/where/WhereParts.js";
import { followMark, followWords, usedBySummary, type SkillUser } from "./skill-users.js";
import { skillVersionName, skillVersionShortHash } from "./skill-version-words.js";
import type { SkillUsers } from "./useSkillUsers.js";
import type { SkillFileCount } from "./useSkillFileCount.js";

/** What the page says when the server can't list a skill's agents. */
export const SKILL_USERS_UNSUPPORTED = "This Stigmer can\u2019t list the agents that use a skill yet; it needs an update.";

// ---------------------------------------------------------------------------
// The facts row
// ---------------------------------------------------------------------------

/** Props for {@link SkillFacts}. */
export interface SkillFactsProps {
  readonly skillMd: string;
  readonly files: SkillFileCount;
  readonly users: SkillUsers;
  readonly current: VersionEntry | undefined;
}

function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

/** SKILL.md's lines, a trailing newline not counted. */
export function lineCount(text: string): number {
  if (text === "") return 0;
  return text.replace(/\n$/, "").split("\n").length;
}

/** "1 file", "4 in 2 folders". */
export function filesWords(files: number, folders: number): string {
  if (folders === 0) return plural(files, "file", "files");
  return `${files} in ${plural(folders, "folder", "folders")}`;
}

/** The five facts under the header: what every agent sees, what it teaches, its files, who uses it, this version. */
export function SkillFacts({ skillMd, files, users, current }: SkillFactsProps) {
  const lines = lineCount(skillMd);
  const facts: readonly { label: string; value: string; muted?: boolean }[] = [
    { label: "Every agent sees", value: "its one line" },
    { label: "Teaches", value: lines > 0 ? `SKILL.md \u00B7 ${plural(lines, "line", "lines")}` : "SKILL.md" },
    files.count !== null
      ? { label: "Files", value: filesWords(files.count.files, files.count.folders) }
      : { label: "Files", value: files.isLoading ? "Reading\u2026" : "Couldn\u2019t read", muted: true },
    users.users !== null
      ? users.users.length > 0
        ? { label: "Used by", value: plural(users.users.length, "agent", "agents") }
        : { label: "Used by", value: "no agent yet", muted: true }
      : { label: "Used by", value: users.isLoading ? "Reading\u2026" : users.unsupported ? "Can\u2019t tell" : "Couldn\u2019t read", muted: true },
    {
      label: "This version",
      value: current !== undefined ? `${skillVersionName(current)}${current.tag ? ` \u00B7 ${current.tag}` : ""}` : "\u2014",
      muted: current === undefined,
    },
  ];
  return (
    <dl
      aria-label="What it is"
      className="stg:m-0 stg:grid stg:grid-cols-2 stg:overflow-hidden stg:rounded-xl stg:border stg:border-border stg:bg-card stg:@min-[37rem]/detail:grid-cols-5"
    >
      {facts.map((fact, index) => (
        <div
          key={fact.label}
          className={cn(
            "stg:flex stg:min-w-0 stg:flex-col stg:gap-0.5 stg:border-border stg:px-3 stg:py-2.5",
            index >= 2 && "stg:border-t stg:@min-[37rem]/detail:border-t-0",
            index % 2 === 1 && "stg:border-l",
            index > 0 && "stg:@min-[37rem]/detail:border-l",
          )}
        >
          <dt className="stg:text-xs stg:text-muted-foreground">{fact.label}</dt>
          <dd className={cn("stg:m-0 stg:break-words stg:text-sm stg:font-medium", fact.muted ? "stg:text-muted-foreground" : "stg:text-foreground")}>
            {fact.value}
          </dd>
        </div>
      ))}
    </dl>
  );
}

// ---------------------------------------------------------------------------
// The anatomy card
// ---------------------------------------------------------------------------

/** One part of the card: its name and what it is for on the left, the part on the right. */
function SkillPart({ id, name, purpose, children }: { readonly id: string; readonly name: string; readonly purpose?: string; readonly children: ReactNode }) {
  const level = useSectionHeadingLevel();
  const Heading = level === 2 ? "h2" : "h3";
  const headingId = `skill-${id}-title`;
  return (
    <section
      aria-labelledby={headingId}
      data-scroll-target={`skill-${id}`}
      className="stg:grid stg:grid-cols-1 stg:gap-x-6 stg:gap-y-2 stg:border-t stg:border-border stg:p-4 stg:first:border-t-0 stg:@min-[37rem]/detail:grid-cols-[12.5rem_minmax(0,1fr)] stg:@min-[37rem]/detail:p-5"
    >
      <div className="stg:flex stg:flex-col stg:gap-0.5">
        <Heading id={headingId} className="stg:m-0 stg:text-sm stg:font-medium stg:text-foreground">
          {name}
        </Heading>
        {purpose !== undefined && <p className="stg:m-0 stg:text-xs stg:text-muted-foreground">{purpose}</p>}
      </div>
      <div className="stg:min-w-0">{children}</div>
    </section>
  );
}

/** Props for {@link SkillAnatomy}. */
export interface SkillAnatomyProps {
  readonly skill: Skill;
  /** The organization's name where the viewer can name it, for "No agent in Acme Corp uses…". */
  readonly orgLabel: string | undefined;
  readonly users: SkillUsers;
  /** The skill's history read so far, newest first. */
  readonly versions: readonly VersionEntry[];
  /** The version the page shows. */
  readonly current: VersionEntry | undefined;
  /** Whether the viewer may upload a new version: the one line's note then says where to change it. */
  readonly canUpload: boolean;
  /** What it teaches: SKILL.md and its files. */
  readonly teaches: ReactNode;
  readonly agentHref?: (ref: ResourceRef) => string;
  readonly renderLink?: RenderLink;
}

/** The skill's anatomy card. */
export function SkillAnatomy(props: SkillAnatomyProps) {
  const { skill, canUpload, teaches } = props;
  const description = skill.spec?.description ?? "";
  return (
    <div className={cardClasses({ flush: true })}>
      <SkillPart id="sees" name="What every agent sees" purpose="The one line from SKILL.md's header">
        <blockquote className="stg:m-0 stg:border-l-2 stg:border-foreground stg:py-0.5 stg:pl-3 stg:text-base stg:text-foreground">
          {description !== "" ? description : <span className="stg:text-muted-foreground">SKILL.md's header gives no description.</span>}
        </blockquote>
        <p className="stg:mt-2 stg:mb-0 stg:text-xs stg:text-muted-foreground">
          Every agent that names this skill always has this line; it reads the rest when a task matches.
          {canUpload ? " Change it in SKILL.md and upload a new version." : ""}
        </p>
      </SkillPart>
      <SkillPart id="used-by" name="Used by" purpose="Who gets a new version, and when">
        <UsedBy {...props} />
      </SkillPart>
      <SkillPart id="teaches" name="What it teaches" purpose="SKILL.md and the files it points to">
        {teaches}
      </SkillPart>
      <SkillPart id="version" name="This version" purpose="Numbered by the server">
        <ThisVersion current={props.current} provenance={skill.status?.gitProvenance} hash={skill.status?.versionHash ?? ""} />
      </SkillPart>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Used by
// ---------------------------------------------------------------------------

function UsedBy({ users: read, versions, orgLabel, agentHref, renderLink }: SkillAnatomyProps) {
  const org = orgLabel ?? "its organization";
  if (read.users === null) {
    if (read.isLoading) return <LoadingRows rows={2} label="Reading which agents use it" />;
    return (
      <RoomUnread
        what="which agents use it"
        others="The rest of the page is as it is."
        onRetry={read.refetch}
        {...(read.unsupported ? { unsupported: SKILL_USERS_UNSUPPORTED } : {})}
      />
    );
  }
  if (read.users.length === 0) {
    return (
      <>
        <p className="stg:m-0 stg:text-sm stg:text-muted-foreground">No agent in {org} uses this skill yet. Add it from an agent&apos;s Skills.</p>
        <p className="stg:mt-1.5 stg:mb-0 stg:text-xs stg:text-muted-foreground">Agents in other organizations are never named here.</p>
      </>
    );
  }
  const summary = usedBySummary(read.users);
  return (
    <>
      <ul aria-label="Agents that use it" className="stg:m-0 stg:flex stg:list-none stg:flex-col stg:p-0">
        {read.users.map((user) => (
          <UserRow key={user.id} user={user} versions={versions} agentHref={agentHref} renderLink={renderLink} />
        ))}
      </ul>
      {summary !== "" && (
        <p className="stg:mt-2 stg:mb-0 stg:text-xs stg:text-muted-foreground">
          {summary} A tag or a held version is written in the agent&apos;s own definition, so it changes on the agent&apos;s page.
        </p>
      )}
      <p className="stg:mt-1.5 stg:mb-0 stg:text-xs stg:text-muted-foreground">
        Agents in {org} that name this skill; another organization&apos;s agents are never named here.
      </p>
    </>
  );
}

function UserRow({
  user,
  versions,
  agentHref,
  renderLink,
}: {
  readonly user: SkillUser;
  readonly versions: readonly VersionEntry[];
  readonly agentHref?: (ref: ResourceRef) => string;
  readonly renderLink?: RenderLink;
}) {
  const href = agentHref?.({ org: user.org, slug: user.slug });
  const nameClasses = "stg:truncate stg:text-sm stg:font-medium stg:text-foreground";
  const link = href !== undefined ? { href, className: cn(nameClasses, "stg:underline stg:underline-offset-2"), children: user.name } : null;
  return (
    <li className="stg:flex stg:items-center stg:gap-3 stg:border-t stg:border-border stg:py-2.5 stg:first:border-t-0 stg:first:pt-0">
      <Bot className="stg:size-4 stg:shrink-0 stg:text-muted-foreground" aria-hidden="true" />
      <span className="stg:flex stg:min-w-0 stg:flex-1 stg:flex-col">
        {link === null ? <span className={nameClasses}>{user.name}</span> : renderLink ? renderLink(link) : <a {...link} />}
        <span className="stg:text-xs stg:text-muted-foreground">{followWords(user.follow, versions)}</span>
      </span>
      <span className="stg:shrink-0 stg:whitespace-nowrap stg:rounded stg:border stg:border-border stg:px-2 stg:py-0.5 stg:text-xs stg:text-foreground">
        {followMark(user.follow)}
      </span>
    </li>
  );
}

// ---------------------------------------------------------------------------
// This version
// ---------------------------------------------------------------------------

/** "github.com/acme/finance-skills" from a remote URL, https or ssh; the URL itself when neither. */
export function repositoryName(remoteUrl: string): string {
  const cleaned = remoteUrl.replace(/\.git$/, "");
  const ssh = cleaned.match(/^(?:git@|ssh:\/\/(?:[^@]+@)?)([^:/]+)[:/](.+)$/);
  if (ssh) return `${ssh[1]}/${ssh[2]}`;
  return cleaned.replace(/^https?:\/\//, "");
}

function ThisVersion({
  current,
  provenance,
  hash,
}: {
  readonly current: VersionEntry | undefined;
  readonly provenance: GitProvenance | undefined;
  readonly hash: string;
}) {
  const by = current !== undefined ? versionAuthorName(current) : undefined;
  const shortHash = current !== undefined ? skillVersionShortHash(current) : hash.slice(0, 12);
  const pushed = provenance !== undefined && provenance.remoteUrl !== "";
  const repoUrl = pushed ? normalizeGitUrl(provenance.remoteUrl) : null;
  const at = pushed ? [provenance.ref, provenance.commit.slice(0, 7)].filter((part) => part !== "").join(" \u00B7 ") : "";
  // Two lines: the version and what it changed; then its facts, quiet.
  return (
    <div className="stg:flex stg:min-w-0 stg:flex-col stg:gap-2.5">
      {current !== undefined && (
        <p className="stg:m-0 stg:flex stg:flex-wrap stg:items-center stg:gap-x-2 stg:gap-y-1 stg:text-sm">
          <span className="stg:font-medium stg:text-foreground">{skillVersionName(current)}</span>
          {current.tag && <Tag mono>{current.tag}</Tag>}
          {current.sublabel !== undefined ? (
            <span className="stg:text-foreground">{current.sublabel}</span>
          ) : (
            <span className="stg:text-muted-foreground">Nothing said about what changed</span>
          )}
        </p>
      )}
      <p className="stg:m-0 stg:flex stg:flex-wrap stg:items-center stg:gap-x-4.5 stg:gap-y-1 stg:text-xs stg:text-muted-foreground">
        {current !== undefined && <span>{`${formatDate(current.timestamp)}${by !== undefined ? ` by ${by}` : ""}`}</span>}
        {pushed ? (
          <span>
            {"From "}
            {repoUrl !== null ? (
              <a href={repoUrl} target="_blank" rel="noopener noreferrer" className="stg:text-foreground stg:underline-offset-2 stg:hover:underline">
                {repositoryPath(provenance.remoteUrl)}
              </a>
            ) : (
              <span className="stg:text-foreground">{repositoryPath(provenance.remoteUrl)}</span>
            )}
            {at !== "" && <span className="stg:ml-1.5 stg:font-mono">{at}</span>}
          </span>
        ) : (
          current !== undefined && <span>Uploaded as a .zip</span>
        )}
        {shortHash !== "" && (
          <span>
            {"Hash "}
            <code className="stg:font-mono">{shortHash}</code>
          </span>
        )}
      </p>
    </div>
  );
}

/** "acme/finance-skills" from a remote URL: its path on the host, else the whole name. */
export function repositoryPath(remoteUrl: string): string {
  const name = repositoryName(remoteUrl);
  const slash = name.indexOf("/");
  return slash > 0 ? name.slice(slash + 1) : name;
}
