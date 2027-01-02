// The agents that name a skill, as its page says them: each agent's own
// reference says how it follows the skill (the newest version, a tag, or
// one version held by its hash), and the skill's numbered history says
// which version that is today ("follows the tag stable: on Version 3").
// No component type: the page's Used by, its facts and its Versions marks
// read these, and so can a host drawing its own.

import type { Agent } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import type { VersionEntry } from "../version-history/types.js";
import { agentHasComputer } from "../agent/computer.js";
import { skillVersionName } from "./skill-version-words.js";

/** How an agent follows a skill, as its reference writes it. */
export type SkillFollow =
  | { readonly kind: "newest" }
  | { readonly kind: "tag"; readonly tag: string }
  | { readonly kind: "held"; readonly hash: string };

/** One agent that names the skill, and how it follows it. */
export interface SkillUser {
  readonly id: string;
  readonly org: string;
  readonly slug: string;
  /** Its display name, else its slug. */
  readonly name: string;
  readonly follow: SkillFollow;
  /** Whether its conversations have a computer, so the skill's scripts can run for it. */
  readonly hasComputer: boolean;
}

const HASH = /^[0-9a-f]{64}$/;

/** How a reference's `version` follows: empty or `latest` the newest, 64 hex one version, anything else a tag. */
export function followOf(version: string): SkillFollow {
  if (version === "" || version === "latest") return { kind: "newest" };
  if (HASH.test(version)) return { kind: "held", hash: version };
  return { kind: "tag", tag: version };
}

/** The agents in `agents` that name `skillId`, each with how it follows it, in the order given. */
export function skillUsersOf(agents: readonly Agent[], skillId: string): SkillUser[] {
  const users: SkillUser[] = [];
  for (const agent of agents) {
    const ref = agent.spec?.skillRefs.find((candidate) => candidate.id === skillId);
    if (ref === undefined) continue;
    const meta = agent.metadata;
    users.push({
      id: meta?.id ?? "",
      org: meta?.org ?? "",
      slug: meta?.slug ?? "",
      name: meta?.name || meta?.slug || "",
      follow: followOf(ref.version),
      hasComputer: agentHasComputer(agent.spec),
    });
  }
  return users;
}

/**
 * The version `follow` gets today, among the history read so far (newest
 * first): the current one for "the newest" (the server hands such an agent
 * the live head, which a push of content the skill already had moves back
 * to that older version without adding one), else the newest row; the one
 * holding the tag; the one with the hash. `undefined` when it is not among
 * them.
 */
export function followedVersion(follow: SkillFollow, versions: readonly VersionEntry[]): VersionEntry | undefined {
  switch (follow.kind) {
    case "newest":
      return versions.find((entry) => entry.isCurrent === true) ?? versions[0];
    case "tag":
      return versions.find((entry) => entry.tag === follow.tag);
    case "held":
      return versions.find((entry) => entry.id === follow.hash);
  }
}

/** "follows the newest: on Version 3", "follows the tag stable: on Version 3", "held at Version 1". */
export function followWords(follow: SkillFollow, versions: readonly VersionEntry[]): string {
  const version = followedVersion(follow, versions);
  const on = version !== undefined ? `: on ${skillVersionName(version)}` : "";
  switch (follow.kind) {
    case "newest":
      return `follows the newest${on}`;
    case "tag":
      return `follows the tag ${follow.tag}${on}`;
    case "held":
      return `held at ${version !== undefined ? skillVersionName(version) : `version ${follow.hash.slice(0, 12)}`}`;
  }
}

/** The short mark beside an agent: "newest", "tag stable", "held". */
export function followMark(follow: SkillFollow): string {
  switch (follow.kind) {
    case "newest":
      return "newest";
    case "tag":
      return `tag ${follow.tag}`;
    case "held":
      return "held";
  }
}

/**
 * How an agent got to the version it is on, in a version row's few words:
 * "newest", "by tag", "held here".
 */
export function followShortWords(follow: SkillFollow): string {
  switch (follow.kind) {
    case "newest":
      return "newest";
    case "tag":
      return "by tag";
    case "held":
      return "held here";
  }
}

/**
 * Who gets a new version and who doesn't: "1 follows the newest and gets a
 * new version at its next message; 2 keep the version they're on." One
 * clause when every agent follows one way; empty for no agent.
 */
export function usedBySummary(users: readonly SkillUser[]): string {
  const newest = users.filter((user) => user.follow.kind === "newest").length;
  const keep = users.length - newest;
  const clauses: string[] = [];
  if (newest > 0) {
    clauses.push(
      newest === 1
        ? "1 follows the newest and gets a new version at its next message"
        : `${newest} follow the newest and get a new version at their next message`,
    );
  }
  if (keep > 0) {
    clauses.push(keep === 1 ? "1 keeps the version it's on" : `${keep} keep the version they're on`);
  }
  return clauses.length === 0 ? "" : `${clauses.join("; ")}.`;
}
