/**
 * Pins which version an agent naming a skill is on, the way the server
 * resolves its reference: an empty version follows the skill's live head,
 * which a push of content the skill already had moves back to that older
 * version without adding one, so "the newest" is the current version, not
 * the newest row; a tag is the version holding it; a hash is that version.
 */
import { describe, it, expect } from "vitest";
import type { VersionEntry } from "@stigmer/react-core";
import { create } from "@bufbuild/protobuf";
import { AgentSchema } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import { ApiResourceKind } from "@stigmer/apis/ai/stigmer/commons/apiresource/apiresourcekind/api_resource_kind_pb";
import { followedVersion, followOf, followWords, skillUsersOf } from "../skill-users.js";

const H1 = "1".repeat(64);
const H2 = "2".repeat(64);

function entry(id: string, number: number, extra: Partial<VersionEntry> = {}): VersionEntry {
  return { id, number, label: `Version ${number}`, timestamp: new Date("2026-12-28T10:00:00Z"), ...extra };
}

describe("followedVersion", () => {
  it("follows the newest onto the current version after a push of older content made Version 1 current again", () => {
    const versions = [entry(H2, 2), entry(H1, 1, { isCurrent: true })];

    expect(followedVersion(followOf(""), versions)?.id).toBe(H1);
    expect(followWords(followOf("latest"), versions)).toBe("follows the newest: on Version 1");
  });

  it("follows the newest onto the newest row when no version is marked current", () => {
    expect(followedVersion(followOf(""), [entry(H2, 2), entry(H1, 1)])?.id).toBe(H2);
  });

  it("finds a tag's version and a held hash's version", () => {
    const versions = [entry(H2, 2, { isCurrent: true }), entry(H1, 1, { tag: "stable" })];

    expect(followWords(followOf("stable"), versions)).toBe("follows the tag stable: on Version 1");
    expect(followWords(followOf(H1), versions)).toBe("held at Version 1");
  });
});

describe("skillUsersOf", () => {
  it("keeps only the agents whose skills name this one, each with how it follows", () => {
    const agent = (slug: string, skillId: string, version: string) =>
      create(AgentSchema, {
        metadata: { id: `agt_${slug}`, org: "org_acme", slug, name: slug },
        spec: { skillRefs: [{ kind: ApiResourceKind.skill, org: "org_acme", id: skillId, version }] },
      });

    const users = skillUsersOf([agent("ledger", "skl_coa", ""), agent("tax", "skl_other", ""), agent("close", "skl_coa", H1)], "skl_coa");
    expect(users.map((user) => [user.slug, user.follow.kind])).toEqual([
      ["ledger", "newest"],
      ["close", "held"],
    ]);
  });
});
