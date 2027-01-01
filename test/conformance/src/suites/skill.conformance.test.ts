// Conformance suite for the Skill domain.
// Domain: agentic / skill — the second VERSIONED resource in the suite, and the
// first whose versioning is artifact-based rather than spec-based.
//
// Drives SkillCommandController + SkillQueryController through the raw proto
// stubs. Skill diverges sharply from Agent:
//   - There is no create/apply/update/validateSpec. A skill is *pushed* as a ZIP
//     whose root SKILL.md carries YAML frontmatter; push is an upsert-by-slug.
//   - Identity is server-derived: metadata.name and metadata.slug both come from
//     the frontmatter `name` (the request carries no name). Backend is the single
//     source of truth.
//   - A version is the SHA-256 of the artifact *bytes*. So changing the artifact
//     body yields a new version, and re-pushing identical bytes is a no-op for
//     history. The version-history tests pull exactly that lever.
//   - Historical artifacts are retrieved in two steps: listVersions gives each
//     version's artifact_storage_key, which getArtifact downloads.
//   - listVersions numbers each version by its place in the history, the
//     oldest 1, across pages, and a repoint moves no number.
//   - delete is refused while an agent of the skill's organization names it
//     (STILL_LISTED, naming the agents); agent.listBySkill answers those
//     agents a page at a time, never another organization's, each with its
//     own reference (the newest, a tag, or a held hash).
//
//   - pushFromFile pushes a skill from a File holding its archive: the
//     server reads the bytes, so a File uploaded through the API becomes a
//     skill on every target. It asks can_create_skill first, answers an
//     unknown or another organization's File NotFound, and refuses a File
//     the caller cannot view; the last two refusals need a second person,
//     so they run on the target's enforcing lane and skip visibly without one.
//
// No known deviations are expected: every user-reachable Skill path runs through
// ValidateProtoStep (or, for pushFromFile, equivalent manual checks)
// and returns correct gRPC codes.
import { createHash } from "node:crypto";
import { SkillSchema } from "@stigmer/apis/ai/stigmer/agentic/skill/v1/api_pb";
import { ApiResourceVisibility } from "@stigmer/apis/ai/stigmer/commons/apiresource/enum_pb";
import { Code, ConnectError } from "@connectrpc/connect";
import { ApiResourceKind } from "@stigmer/apis/ai/stigmer/commons/apiresource/apiresourcekind/api_resource_kind_pb";
import type { ApiResourceReference } from "@stigmer/apis/ai/stigmer/commons/apiresource/io_pb";
import { ErrorInfoSchema } from "@stigmer/apis/google/rpc/error_details_pb";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { expectGrpcCode } from "../contract/errors";
import { assertResourceParity } from "../contract/parity";
import type { ConformanceClients } from "../harness/clients";
import { FixtureTracker } from "../harness/fixtures";
import { makeAgent, makeAgentSpec } from "../support/agents";
import { uniqueName } from "../support/naming";
import {
  makeSkillArtifact,
  makeStreamingSkillArtifact,
  zipFiles,
} from "../support/skills";
import { createTarget, enforcingLaneOf, type EnforcingLane, type TargetProfile } from "../targets";

let target: TargetProfile;
let clients: ConformanceClients;
const fixtures = new FixtureTracker();

beforeAll(async () => {
  target = createTarget();
  await target.setup();
  clients = target.clients();
});

afterEach(async () => {
  await fixtures.cleanup();
});

afterAll(async () => {
  await target?.teardown();
});

interface PushOptions {
  tag?: string;
  message?: string;
  // Push targets an existing skill by slug, so a second push of the same name
  // addresses the same resource. Only the first push in a sequence defers
  // cleanup; later pushes pass track=false to avoid re-registering the same id.
  track?: boolean;
  // Push by reference to a staged upload (#675) instead of inline bytes;
  // pass artifact as an empty Uint8Array (the two sources are exclusive).
  viaRef?: string;
}

async function pushSkill(
  org: string,
  artifact: Uint8Array,
  opts: PushOptions = {},
) {
  const skill = await clients.skillCommand.push(
    opts.viaRef !== undefined
      ? {
          org,
          artifactUploadRef: opts.viaRef,
          tag: opts.tag,
          message: opts.message,
        }
      : { org, artifact, tag: opts.tag, message: opts.message },
  );
  if (opts.track ?? true) {
    fixtures.defer(() =>
      clients.skillCommand.delete({ value: skill.metadata!.id }),
    );
  }
  return skill;
}

describe("Skill conformance — push & identity", () => {
  it("[rpc:SkillCommandController.push] push carries the request's labels onto the skill, and a re-push replaces them", async () => {
    const { org } = await target.provisionTenancy();
    const name = uniqueName("skill");
    const artifact = makeSkillArtifact({
      name,
      description: "a labelled skill",
    });

    const first = await clients.skillCommand.push({
      org,
      artifact,
      labels: { team: "platform", tier: "gold" },
    });
    fixtures.defer(() =>
      clients.skillCommand.delete({ value: first.metadata!.id }),
    );
    expect(first.metadata?.labels).toEqual({ team: "platform", tier: "gold" });

    // A push is the skill's definition: the labels it carries are the labels it has.
    const second = await clients.skillCommand.push({
      org,
      artifact,
      labels: { team: "runtime" },
    });
    expect(second.metadata?.id).toBe(first.metadata?.id);
    expect(second.metadata?.labels).toEqual({ team: "runtime" });
    expect(
      (await clients.skillQuery.get({ value: first.metadata!.id })).metadata
        ?.labels,
    ).toEqual({ team: "runtime" });
  });

  it("[rpc:SkillCommandController.push] push assigns a skl_ id, derives name+slug from the artifact frontmatter, and computes a version hash", async () => {
    const { org } = await target.provisionTenancy();
    const name = uniqueName("skill");

    // The request carries no name; the backend extracts it from SKILL.md.
    const pushed = await pushSkill(
      org,
      makeSkillArtifact({ name, description: "a conformance skill" }),
    );

    expect(pushed.metadata?.id, "push should assign a prefixed id").toMatch(
      /^skl_[0-9a-z]+$/,
    );
    expect(pushed.metadata?.name, "name is derived from frontmatter").toBe(
      name,
    );
    expect(pushed.metadata?.slug, "slug equals the frontmatter name").toBe(
      name,
    );
    expect(pushed.metadata?.org).toBe(org);
    expect(
      pushed.status?.versionHash,
      "push computes a SHA-256 content hash",
    ).toMatch(/^[a-f0-9]{64}$/);
    expect(
      pushed.status?.artifactStorageKey,
      "push records a content-addressable storage key",
    ).not.toBe("");
    // Skill is a blueprint kind, so a pushed skill defaults to org visibility
    // (defaults_to_org_visibility); public is an explicit opt-in via updateVisibility.
    expect(
      pushed.metadata?.visibility,
      "visibility defaults to org (blueprint default)",
    ).toBe(ApiResourceVisibility.visibility_org);
  });

  it("[rpc:SkillQueryController.get] get round-trips the pushed skill (ignoring server-set fields)", async () => {
    const { org } = await target.provisionTenancy();
    const pushed = await pushSkill(
      org,
      makeSkillArtifact({ name: uniqueName("skill") }),
    );

    const fetched = await clients.skillQuery.get({
      value: pushed.metadata!.id,
    });

    expect(fetched.metadata?.id).toBe(pushed.metadata?.id);
    assertResourceParity(SkillSchema, pushed, fetched, "push vs get");
  });

  it("[rpc:SkillQueryController.getByReference] getByReference resolves the latest version by org and slug", async () => {
    const { org } = await target.provisionTenancy();
    const name = uniqueName("skill");
    const pushed = await pushSkill(org, makeSkillArtifact({ name }));

    const fetched = await clients.skillQuery.getByReference({
      org,
      slug: name,
    });

    expect(fetched.metadata?.id).toBe(pushed.metadata?.id);
    expect(fetched.status?.versionHash).toBe(pushed.status?.versionHash);
  });

  it("[rpc:SkillCommandController.push] accepts a ZIP with stored streaming entries — Go stdlib zip's default shape (#336)", async () => {
    const { org } = await target.provisionTenancy();
    const name = uniqueName("skill");

    // Stored entries with data descriptors: what Go's archive/zip emits by
    // default, i.e. what a Go SDK integrator pushes unless they hand-tune the
    // writer. A streaming ZIP parser cannot read this shape; a central-directory
    // parser can. Both editions must accept it (#336). fflate's zipSync cannot
    // emit this shape, which is why no other case in this suite covers it.
    const pushed = await pushSkill(
      org,
      makeStreamingSkillArtifact({ name, description: "go-shaped artifact" }),
    );

    expect(
      pushed.metadata?.name,
      "identity derives from frontmatter as for any other shape",
    ).toBe(name);
    expect(pushed.metadata?.slug).toBe(name);
    expect(
      pushed.status?.versionHash,
      "version hash is computed over the raw bytes",
    ).toMatch(/^[a-f0-9]{64}$/);
  });

  it("[rpc:SkillCommandController.push] resolves the root SKILL.md when a stray nested one also exists (#452)", async () => {
    const { org } = await target.provisionTenancy();
    const name = uniqueName("skill");

    // Root-only is the contract: a nested SKILL.md (e.g. vendored from another
    // skill) must neither shadow the root file nor trip the nested-only
    // rejection. The frontmatter name proves which file won.
    const pushed = await pushSkill(
      org,
      zipFiles({
        "SKILL.md": `---\nname: ${name}\n---\n# root skill`,
        "vendor/SKILL.md": "---\nname: vendored-skill\n---\n# vendored",
      }),
    );

    expect(
      pushed.metadata?.name,
      "identity must derive from the ROOT SKILL.md",
    ).toBe(name);
    expect(pushed.metadata?.slug).toBe(name);
  });

  it("[rpc:SkillCommandController.push] isolates skills with the same name across orgs", async () => {
    const a = await target.provisionTenancy();
    const b = await target.provisionTenancy();
    const name = uniqueName("shared");

    // Identical bytes in two orgs: content-addressable storage may dedup the
    // bytes, but the two skills are distinct, independently-addressable resources.
    const artifact = makeSkillArtifact({ name });
    const inA = await pushSkill(a.org, artifact);
    const inB = await pushSkill(b.org, artifact);

    expect(inA.metadata?.slug).toBe(inB.metadata?.slug);
    expect(
      inA.metadata?.id,
      "the same name in different orgs yields distinct skills",
    ).not.toBe(inB.metadata?.id);

    const fromA = await clients.skillQuery.getByReference({
      org: a.org,
      slug: name,
    });
    const fromB = await clients.skillQuery.getByReference({
      org: b.org,
      slug: name,
    });
    expect(fromA.metadata?.id).toBe(inA.metadata?.id);
    expect(fromB.metadata?.id).toBe(inB.metadata?.id);
  });

  it("[rpc:SkillQueryController.get] get rejects an empty id with InvalidArgument", () =>
    expectGrpcCode(
      () => clients.skillQuery.get({ value: "" }),
      Code.InvalidArgument,
      "get empty id",
    ));

  it("[rpc:SkillQueryController.get] get of a missing id returns NotFound", () =>
    expectGrpcCode(
      () => clients.skillQuery.get({ value: "skl_doesnotexist" }),
      Code.NotFound,
      "get missing id",
    ));
});

describe("[rpc:SkillCommandController.push] Skill conformance — push validation negatives", () => {
  it("rejects a push with no org (InvalidArgument)", async () => {
    await expectGrpcCode(
      () =>
        clients.skillCommand.push({
          org: "",
          artifact: makeSkillArtifact({ name: uniqueName("skill") }),
        }),
      Code.InvalidArgument,
      "push without org",
    );
  });

  it("rejects an empty artifact (InvalidArgument)", async () => {
    const { org } = await target.provisionTenancy();
    await expectGrpcCode(
      () => clients.skillCommand.push({ org, artifact: new Uint8Array() }),
      Code.InvalidArgument,
      "push empty artifact",
    );
  });

  it("rejects a non-ZIP artifact (InvalidArgument)", async () => {
    const { org } = await target.provisionTenancy();
    await expectGrpcCode(
      () =>
        clients.skillCommand.push({
          org,
          artifact: new Uint8Array([1, 2, 3, 4]),
        }),
      Code.InvalidArgument,
      "push non-zip bytes",
    );
  });

  it("rejects a ZIP without SKILL.md (InvalidArgument)", async () => {
    const { org } = await target.provisionTenancy();
    await expectGrpcCode(
      () =>
        clients.skillCommand.push({
          org,
          artifact: zipFiles({ "README.md": "# not a skill file" }),
        }),
      Code.InvalidArgument,
      "push zip missing SKILL.md",
    );
  });

  it("rejects a SKILL.md nested under a directory (InvalidArgument, #452)", async () => {
    const { org } = await target.provisionTenancy();
    // "Zipped the folder instead of its contents" — the most common archiving
    // mistake (#452). Runners extract entry paths verbatim, so a nested
    // skill's references/ and scripts/ would never resolve at runtime.
    // Both editions must reject it at push, where the mistake is fixable.
    await expectGrpcCode(
      () =>
        clients.skillCommand.push({
          org,
          artifact: zipFiles({
            "my-skill/SKILL.md": "---\nname: nested-skill\n---\n# body",
            "my-skill/references/api.md": "# api notes",
          }),
        }),
      Code.InvalidArgument,
      "push zip with nested-only SKILL.md",
    );
  });

  it("rejects a SKILL.md with no YAML frontmatter (InvalidArgument)", async () => {
    const { org } = await target.provisionTenancy();
    await expectGrpcCode(
      () =>
        clients.skillCommand.push({
          org,
          artifact: zipFiles({
            "SKILL.md": "# Just a heading, no frontmatter",
          }),
        }),
      Code.InvalidArgument,
      "push SKILL.md without frontmatter",
    );
  });

  it("rejects a frontmatter name that is not kebab-case (InvalidArgument)", async () => {
    const { org } = await target.provisionTenancy();
    // "Not Kebab" violates ^[a-z0-9]+([.-][a-z0-9]+)*$ (uppercase + spaces).
    await expectGrpcCode(
      () =>
        clients.skillCommand.push({
          org,
          artifact: zipFiles({
            "SKILL.md": "---\nname: Not Kebab\n---\n# body",
          }),
        }),
      Code.InvalidArgument,
      "push non-kebab frontmatter name",
    );
  });

  it("accepts a dot-scoped namespace name and derives a hyphenated slug", async () => {
    const { org } = await target.provisionTenancy();
    // Dots namespace the skill (issue #144); the slug renders them as hyphens.
    const name = `platform.${uniqueName("skill")}`;
    const pushed = await pushSkill(
      org,
      makeSkillArtifact({ name, description: "a namespaced skill" }),
    );

    expect(pushed.metadata?.name, "name preserves the dotted namespace").toBe(
      name,
    );
    expect(pushed.metadata?.slug, "slug converts dots to hyphens").toBe(
      name.replace(/\./g, "-"),
    );

    // The hyphenated slug is the reference key.
    const fetched = await clients.skillQuery.getByReference({
      org,
      slug: name.replace(/\./g, "-"),
    });
    expect(fetched.metadata?.id).toBe(pushed.metadata?.id);
  });
});

describe("[rpc:SkillCommandController.push] Skill conformance — version history", () => {
  it("re-pushing identical bytes does not archive a new version", async () => {
    const { org } = await target.provisionTenancy();
    const name = uniqueName("skill");

    // Reusing the exact same buffer guarantees an identical version hash, so the
    // second push is a content no-op and must not add a history entry.
    const artifact = makeSkillArtifact({ name, body: "# v1" });
    const first = await pushSkill(org, artifact);
    await pushSkill(org, artifact, { track: false });

    const history = await clients.skillQuery.listVersions({ org, slug: name });
    expect(
      history.entries,
      "re-pushing the same bytes must not create a version",
    ).toHaveLength(1);
    expect(history.entries).toHaveLength(1);
    expect(history.entries[0]?.versionHash).toBe(first.status?.versionHash);
  });

  it("pushing changed content archives a new version (newest-first, exactly one current)", async () => {
    const { org } = await target.provisionTenancy();
    const name = uniqueName("skill");

    const v1 = await pushSkill(org, makeSkillArtifact({ name, body: "# v1" }));
    const v2 = await pushSkill(
      org,
      makeSkillArtifact({ name, body: "# v2 changed" }),
      { track: false },
    );

    expect(v2.metadata?.id, "a new version updates the same skill").toBe(
      v1.metadata?.id,
    );
    expect(v2.status?.versionHash).not.toBe(v1.status?.versionHash);

    const history = await clients.skillQuery.listVersions({ org, slug: name });
    expect(history.entries).toHaveLength(2);
    expect(history.entries).toHaveLength(2);

    // Newest first; the head is current and matches the live skill's hash.
    expect(history.entries[0]?.isCurrent).toBe(true);
    expect(history.entries[0]?.versionHash).toBe(v2.status?.versionHash);
    expect(history.entries.filter((entry) => entry.isCurrent)).toHaveLength(1);
    for (const entry of history.entries) {
      expect(
        entry.artifactStorageKey,
        "each version carries its artifact storage key",
      ).not.toBe("");
    }
  });
});

describe("[rpc:SkillQueryController.getByReference] Skill conformance — getByReference resolution", () => {
  it("resolves latest, an exact hash, and a push-time tag", async () => {
    const { org } = await target.provisionTenancy();
    const name = uniqueName("skill");

    // v1 carries a push-time tag; v2 (untagged) becomes the head.
    const v1 = await pushSkill(org, makeSkillArtifact({ name, body: "# v1" }), {
      tag: "stable",
    });
    const v2 = await pushSkill(org, makeSkillArtifact({ name, body: "# v2" }), {
      track: false,
    });

    const latest = await clients.skillQuery.getByReference({ org, slug: name });
    expect(
      latest.status?.versionHash,
      "empty version resolves to the head",
    ).toBe(v2.status?.versionHash);

    const explicitLatest = await clients.skillQuery.getByReference({
      org,
      slug: name,
      version: "latest",
    });
    expect(
      explicitLatest.status?.versionHash,
      '"latest" resolves to the head',
    ).toBe(v2.status?.versionHash);

    const byHash = await clients.skillQuery.getByReference({
      org,
      slug: name,
      version: v1.status!.versionHash,
    });
    expect(
      byHash.status?.versionHash,
      "a 64-hex version resolves to the exact archived version",
    ).toBe(v1.status?.versionHash);

    const byTag = await clients.skillQuery.getByReference({
      org,
      slug: name,
      version: "stable",
    });
    expect(
      byTag.status?.versionHash,
      "a push-time tag resolves to the version it tagged",
    ).toBe(v1.status?.versionHash);
  });

  it("treats an uppercase 64-hex version as a tag and returns NotFound", async () => {
    const { org } = await target.provisionTenancy();
    const name = uniqueName("skill");
    const v1 = await pushSkill(org, makeSkillArtifact({ name }));

    // Hash detection is strict lowercase hex; an uppercased hash is interpreted
    // as a tag (which does not exist), not as the version it spells.
    const upper = v1.status!.versionHash.toUpperCase();
    await expectGrpcCode(
      () =>
        clients.skillQuery.getByReference({ org, slug: name, version: upper }),
      Code.NotFound,
      "uppercase hash treated as tag",
    );
  });

  it("returns NotFound for a well-formed but unknown version", async () => {
    const { org } = await target.provisionTenancy();
    const name = uniqueName("skill");
    await pushSkill(org, makeSkillArtifact({ name }));

    await expectGrpcCode(
      () =>
        clients.skillQuery.getByReference({
          org,
          slug: name,
          version: "0".repeat(64),
        }),
      Code.NotFound,
      "getByReference unknown hash",
    );
  });

  it("rejects a reference without a slug (InvalidArgument)", async () => {
    const { org } = await target.provisionTenancy();
    await expectGrpcCode(
      () => clients.skillQuery.getByReference({ org, slug: "" }),
      Code.InvalidArgument,
      "getByReference empty slug",
    );
  });

  it("[rpc:SkillQueryController.getByReference] refuses a reference whose id is longer than 64 characters before anything is read (InvalidArgument), naming the bound and never the id", async () => {
    const { org } = await target.provisionTenancy();
    const id = `skl_${"0".repeat(61)}`;
    const err = await expectGrpcCode(
      () => clients.skillQuery.getByReference({ org, id }),
      Code.InvalidArgument,
      "getByReference with a 65-character id",
    );
    expect(err.rawMessage).toContain("at most 64");
    expect(err.rawMessage).not.toContain(id);
  });

  it("[rpc:SkillQueryController.getByReference] answers a 64-character id no skill holds as missing (NotFound)", async () => {
    const { org } = await target.provisionTenancy();
    await expectGrpcCode(
      () => clients.skillQuery.getByReference({ org, id: `skl_${"0".repeat(60)}` }),
      Code.NotFound,
      "getByReference with a 64-character unknown id",
    );
  });

  it("returns NotFound for an unknown slug", async () => {
    const { org } = await target.provisionTenancy();
    await expectGrpcCode(
      () => clients.skillQuery.getByReference({ org, slug: "does-not-exist" }),
      Code.NotFound,
      "getByReference unknown slug",
    );
  });

  it("getByReference rejects a kind that does not match the service", () =>
    expectGrpcCode(
      () =>
        clients.skillQuery.getByReference({
          org: "acme",
          slug: "web-search",
          kind: ApiResourceKind.agent,
        }),
      Code.InvalidArgument,
      "getByReference kind mismatch",
    ));
});

describe("[rpc:SkillQueryController.getArtifact] Skill conformance — artifact download (getArtifact)", () => {
  it("returns the exact bytes that were pushed", async () => {
    const { org } = await target.provisionTenancy();
    const name = uniqueName("skill");
    const artifact = makeSkillArtifact({ name, body: "# downloadable" });
    const pushed = await pushSkill(org, artifact);

    const res = await clients.skillQuery.getArtifact({
      artifactStorageKey: pushed.status!.artifactStorageKey,
    });

    expect(
      Buffer.from(res.artifact).equals(Buffer.from(artifact)),
      "getArtifact returns the pushed ZIP verbatim",
    ).toBe(true);
  });

  it("downloads a historical version's artifact via its storage key", async () => {
    const { org } = await target.provisionTenancy();
    const name = uniqueName("skill");
    const v1Bytes = makeSkillArtifact({ name, body: "# v1" });
    const v1 = await pushSkill(org, v1Bytes);
    await pushSkill(org, makeSkillArtifact({ name, body: "# v2" }), {
      track: false,
    });

    const history = await clients.skillQuery.listVersions({ org, slug: name });
    const v1Entry = history.entries.find(
      (entry) => entry.versionHash === v1.status!.versionHash,
    );
    expect(
      v1Entry,
      "v1 remains in the version history after v2 is pushed",
    ).toBeDefined();

    const res = await clients.skillQuery.getArtifact({
      artifactStorageKey: v1Entry!.artifactStorageKey,
    });
    expect(
      Buffer.from(res.artifact).equals(Buffer.from(v1Bytes)),
      "the historical artifact is byte-identical to the v1 push",
    ).toBe(true);
  });

  it("rejects an empty storage key (InvalidArgument)", async () => {
    await expectGrpcCode(
      () => clients.skillQuery.getArtifact({ artifactStorageKey: "" }),
      Code.InvalidArgument,
      "getArtifact empty key",
    );
  });

  it("returns NotFound for an unknown storage key", async () => {
    await expectGrpcCode(
      () =>
        clients.skillQuery.getArtifact({
          artifactStorageKey:
            "skills/0000000000000000000000000000000000000000000000000000000000000000.zip",
        }),
      Code.NotFound,
      "getArtifact unknown key",
    );
  });

  it("does not traverse outside the artifact store for a path-traversal key", async () => {
    // The exact code for a malformed key is implementation-defined (NotFound or
    // Internal); the contract is only that it never succeeds and never escapes
    // the store to return foreign content.
    let thrown: ConnectError | undefined;
    try {
      await clients.skillQuery.getArtifact({
        artifactStorageKey: "../../../../etc/passwd",
      });
    } catch (err) {
      thrown = ConnectError.from(err);
    }
    expect(thrown, "a path-traversal key must not succeed").toBeDefined();
    expect([Code.NotFound, Code.Internal]).toContain(thrown!.code);
  });
});

describe("[rpc:SkillQueryController.listVersions] Skill conformance — listVersions", () => {
  it("rejects a missing org (InvalidArgument)", async () => {
    await expectGrpcCode(
      () => clients.skillQuery.listVersions({ org: "", slug: "anything" }),
      Code.InvalidArgument,
      "listVersions missing org",
    );
  });

  it("rejects a missing slug (InvalidArgument)", async () => {
    const { org } = await target.provisionTenancy();
    await expectGrpcCode(
      () => clients.skillQuery.listVersions({ org, slug: "" }),
      Code.InvalidArgument,
      "listVersions missing slug",
    );
  });

  it("returns NotFound for an unknown skill", async () => {
    const { org } = await target.provisionTenancy();
    await expectGrpcCode(
      () => clients.skillQuery.listVersions({ org, slug: "does-not-exist" }),
      Code.NotFound,
      "listVersions unknown skill",
    );
  });

  it("paginates version history newest-first", async () => {
    const { org } = await target.provisionTenancy();
    const name = uniqueName("skill");

    const v1 = await pushSkill(org, makeSkillArtifact({ name, body: "# v1" }));
    const v2 = await pushSkill(org, makeSkillArtifact({ name, body: "# v2" }), {
      track: false,
    });
    const v3 = await pushSkill(org, makeSkillArtifact({ name, body: "# v3" }), {
      track: false,
    });

    const page1 = await clients.skillQuery.listVersions({
      org,
      slug: name,
      pageSize: 2,
    });
    expect(page1.entries).toHaveLength(2);
    expect(
      page1.nextPageToken,
      "a partial page yields a continuation token",
    ).not.toBe("");
    expect(page1.entries[0]?.versionHash).toBe(v3.status?.versionHash);
    expect(page1.entries[1]?.versionHash).toBe(v2.status?.versionHash);

    const page2 = await clients.skillQuery.listVersions({
      org,
      slug: name,
      pageSize: 2,
      pageToken: page1.nextPageToken,
    });
    expect(page2.entries).toHaveLength(1);
    expect(page2.entries[0]?.versionHash).toBe(v1.status?.versionHash);
    expect(
      page2.nextPageToken,
      "the final page has no continuation token",
    ).toBe("");
    expect(
      [...page1.entries, ...page2.entries].map((entry) => entry.number),
      "each version is numbered by its place, the oldest 1, page after page; the newest's is how many there are",
    ).toEqual([3, 2, 1]);
  });

  it("rejects a malformed page token (InvalidArgument)", async () => {
    const { org } = await target.provisionTenancy();
    const name = uniqueName("skill");
    await pushSkill(org, makeSkillArtifact({ name }));

    await expectGrpcCode(
      () =>
        clients.skillQuery.listVersions({
          org,
          slug: name,
          pageToken: "@@@not-a-valid-token@@@",
        }),
      Code.InvalidArgument,
      "listVersions malformed page token",
    );
  });

  it("maps version entry fields (hash, storage key, pushed_at, tag, message)", async () => {
    const { org } = await target.provisionTenancy();
    const name = uniqueName("skill");
    const v1 = await pushSkill(org, makeSkillArtifact({ name }), {
      tag: "stable",
      message: "initial release",
    });

    const history = await clients.skillQuery.listVersions({ org, slug: name });
    const entry = history.entries[0];

    expect(entry?.versionHash).toBe(v1.status?.versionHash);
    expect(entry?.artifactStorageKey).toBe(v1.status?.artifactStorageKey);
    expect(
      entry?.pushedAt,
      "a version records when it was pushed",
    ).toBeDefined();
    expect(entry?.tag).toBe("stable");
    expect(entry?.message).toBe("initial release");
    expect(entry?.isCurrent).toBe(true);
  });
});

// The content-addressed versioning contract (stigmer/stigmer#475, the model
// first pinned in #341): one content is one history row, re-pushing
// archived content repoints the head instead of duplicating it, a tag names
// exactly one version (single-holder, moving on every assignment), and
// is_current follows the live head rather than row recency.
describe("[rpc:SkillCommandController.push] Skill conformance — content-addressed versioning (repoint, single-holder tags)", () => {
  it("A→B→A re-push repoints the head without a duplicate row and the tag follows", async () => {
    const { org } = await target.provisionTenancy();
    const name = uniqueName("skill");

    const vA = await pushSkill(
      org,
      makeSkillArtifact({ name, body: "# body A" }),
      { tag: "stable" },
    );
    const vB = await pushSkill(
      org,
      makeSkillArtifact({ name, body: "# body B" }),
      { tag: "stable", track: false },
    );
    expect(vB.status?.versionHash).not.toBe(vA.status?.versionHash);

    // Re-push A's content: the artifact hash is deterministic, so this is
    // hash A again — the head must repoint, not insert a third row.
    const rolledBack = await pushSkill(
      org,
      makeSkillArtifact({ name, body: "# body A" }),
      {
        tag: "stable",
        track: false,
      },
    );
    expect(
      rolledBack.status?.versionHash,
      "re-pushed prior content keeps its hash",
    ).toBe(vA.status?.versionHash);

    const history = await clients.skillQuery.listVersions({ org, slug: name });
    expect(
      history.entries,
      "one content, one history row — no duplicate for the re-push",
    ).toHaveLength(2);

    // Newest-archived first (B), but currency and the tag sit on the OLDER
    // repointed-to row (A): recency and currency legitimately diverge.
    expect(history.entries[0]?.versionHash).toBe(vB.status?.versionHash);
    expect(history.entries[0]?.isCurrent).toBe(false);
    expect(history.entries[0]?.tag, "the moved-away holder is untagged").toBe(
      "",
    );
    expect(history.entries[1]?.versionHash).toBe(vA.status?.versionHash);
    expect(
      history.entries.map((entry) => entry.number),
      "a repoint moves no number: A stays version 1",
    ).toEqual([2, 1]);
    expect(
      history.entries[1]?.isCurrent,
      "is_current follows the live head, not row recency",
    ).toBe(true);
    expect(history.entries[1]?.tag).toBe("stable");

    const byTag = await clients.skillQuery.getByReference({
      org,
      slug: name,
      version: "stable",
    });
    expect(
      byTag.status?.versionHash,
      "the tag resolves to its sole holder",
    ).toBe(vA.status?.versionHash);
  });

  it("re-pushing identical content under a new tag moves the tag without a new row", async () => {
    const { org } = await target.provisionTenancy();
    const name = uniqueName("skill");

    const v1 = await pushSkill(
      org,
      makeSkillArtifact({ name, body: "# same body" }),
      { tag: "v1" },
    );
    const retagged = await pushSkill(
      org,
      makeSkillArtifact({ name, body: "# same body" }),
      {
        tag: "v2",
        track: false,
      },
    );
    expect(
      retagged.status?.versionHash,
      "identical content keeps its hash",
    ).toBe(v1.status?.versionHash);

    const history = await clients.skillQuery.listVersions({ org, slug: name });
    expect(history.entries, "retagging adds no history row").toHaveLength(1);
    expect(history.entries[0]?.tag, "the tag moved to the new name").toBe(
      "v2",
    );

    const byNewTag = await clients.skillQuery.getByReference({
      org,
      slug: name,
      version: "v2",
    });
    expect(byNewTag.status?.versionHash).toBe(v1.status?.versionHash);

    await expectGrpcCode(
      () =>
        clients.skillQuery.getByReference({ org, slug: name, version: "v1" }),
      Code.NotFound,
      "a moved-away tag stops resolving",
    );
  });

  it('"latest" (the CLI default tag) moves to each new push', async () => {
    const { org } = await target.provisionTenancy();
    const name = uniqueName("skill");

    const vA = await pushSkill(
      org,
      makeSkillArtifact({ name, body: "# first" }),
      { tag: "latest" },
    );
    const vB = await pushSkill(
      org,
      makeSkillArtifact({ name, body: "# second" }),
      { tag: "latest", track: false },
    );

    const history = await clients.skillQuery.listVersions({ org, slug: name });
    expect(history.entries).toHaveLength(2);
    expect(history.entries[0]?.versionHash).toBe(vB.status?.versionHash);
    expect(history.entries[0]?.tag, '"latest" names the newest push').toBe(
      "latest",
    );
    expect(history.entries[0]?.isCurrent).toBe(true);
    expect(history.entries[1]?.versionHash).toBe(vA.status?.versionHash);
    expect(history.entries[1]?.tag, "the prior holder is untagged").toBe("");
  });
});

describe("[rpc:SkillCommandController.updateVisibility] Skill conformance — updateVisibility", () => {
  it("narrows an org-default skill to private and widens it back, without moving the definition's audit slot", async () => {
    const { org } = await target.provisionTenancy();
    const pushed = await pushSkill(
      org,
      makeSkillArtifact({ name: uniqueName("skill") }),
    );
    expect(pushed.metadata?.visibility).toBe(
      ApiResourceVisibility.visibility_org,
    );

    const narrowed = await clients.skillCommand.updateVisibility({
      resourceId: pushed.metadata!.id,
      visibility: ApiResourceVisibility.visibility_private,
    });
    expect(narrowed.metadata?.visibility).toBe(
      ApiResourceVisibility.visibility_private,
    );

    const widened = await clients.skillCommand.updateVisibility({
      resourceId: pushed.metadata!.id,
      visibility: ApiResourceVisibility.visibility_org,
    });
    expect(widened.metadata?.visibility).toBe(
      ApiResourceVisibility.visibility_org,
    );

    // The change is durable and observable via a fresh read.
    const fetched = await clients.skillQuery.get({
      value: pushed.metadata!.id,
    });
    expect(fetched.metadata?.visibility).toBe(
      ApiResourceVisibility.visibility_org,
    );

    // Cross-edition audit-slot contract (stigmer#540): a visibility flip is
    // a lifecycle change, not a definition change, so the live skill's
    // spec_audit.updated_at — what search recency and version history read
    // as "definition changed" — must not move from its post-push value.
    const pushedSpecUpdatedAt = pushed.status?.audit?.specAudit?.updatedAt;
    expect(
      pushedSpecUpdatedAt,
      "push stamps spec_audit.updated_at",
    ).toBeDefined();
    expect(fetched.status?.audit?.specAudit?.updatedAt).toEqual(
      pushedSpecUpdatedAt,
    );
  });

  it("returns NotFound for an unknown skill", async () => {
    await expectGrpcCode(
      () =>
        clients.skillCommand.updateVisibility({
          resourceId: "skl_doesnotexist",
          visibility: ApiResourceVisibility.visibility_private,
        }),
      Code.NotFound,
      "updateVisibility unknown id",
    );
  });
});

describe("[rpc:SkillCommandController.delete] Skill conformance — delete", () => {
  it("delete returns the skill and removes it from get, getByReference, and listVersions", async () => {
    const { org } = await target.provisionTenancy();
    const name = uniqueName("skill");
    // Push without the deferred-cleanup helper: this test deletes the skill
    // itself, so a deferred delete would just no-op against an absent resource.
    const pushed = await clients.skillCommand.push({
      org,
      artifact: makeSkillArtifact({ name }),
    });
    const { id } = pushed.metadata!;

    const deleted = await clients.skillCommand.delete({ value: id });
    expect(deleted.metadata?.id).toBe(id);

    // Note: in OSS the content-addressable artifact ZIP intentionally remains on
    // disk after delete (getArtifact by storage key still works). That is an OSS
    // storage detail, not part of the shared cross-edition contract, so it is
    // documented here but deliberately not asserted.
    await expectGrpcCode(
      () => clients.skillQuery.get({ value: id }),
      Code.NotFound,
      "get after delete",
    );
    await expectGrpcCode(
      () => clients.skillQuery.getByReference({ org, slug: name }),
      Code.NotFound,
      "getByReference after delete",
    );
    await expectGrpcCode(
      () => clients.skillQuery.listVersions({ org, slug: name }),
      Code.NotFound,
      "listVersions after delete",
    );
  });

  it("delete is refused while an agent of the organization names the skill (FailedPrecondition, STILL_LISTED naming it), and goes once none does", async () => {
    const { org } = await target.provisionTenancy();
    const name = uniqueName("skill");
    const pushed = await clients.skillCommand.push({ org, artifact: makeSkillArtifact({ name }) });
    const { id } = pushed.metadata!;
    const agent = await clients.agentCommand.create(makeAgent({ org, name: uniqueName("reader"), skillRefs: [name] }));
    fixtures.defer(() => clients.agentCommand.delete({ value: agent.metadata!.id }));

    const err = await expectGrpcCode(
      () => clients.skillCommand.delete({ value: id }),
      Code.FailedPrecondition,
      "delete a skill an agent names",
    );
    expect(err.rawMessage).toContain(
      `skill '${name}' is still used by agent '${agent.metadata!.slug}'; remove it from their skills first`,
    );
    const [info] = err.findDetails(ErrorInfoSchema);
    expect(info?.reason).toBe("STILL_LISTED");
    expect(info?.metadata).toEqual({ listed_by: `${agent.metadata!.org}/${agent.metadata!.slug}` });
    await clients.skillQuery.get({ value: id });

    const { slug, labels } = agent.metadata!;
    await clients.agentCommand.update({
      resource: { apiVersion: agent.apiVersion, kind: agent.kind, metadata: { id: agent.metadata!.id, name: agent.metadata!.name, slug, org, labels }, spec: makeAgentSpec({}) },
      updateMask: { paths: ["*"] },
    });
    await clients.skillCommand.delete({ value: id });
    await expectGrpcCode(() => clients.skillQuery.get({ value: id }), Code.NotFound, "the skill is gone");
  });

  it("delete of a missing id returns NotFound", () =>
    expectGrpcCode(
      () => clients.skillCommand.delete({ value: "skl_doesnotexist" }),
      Code.NotFound,
      "delete missing id",
    ));

  it("delete rejects an empty id with InvalidArgument", () =>
    expectGrpcCode(
      () => clients.skillCommand.delete({ value: "" }),
      Code.InvalidArgument,
      "delete empty id",
    ));
});

describe("[rpc:AgentQueryController.listBySkill] Skill conformance — the agents that name one", () => {
  /** An agent of `org` naming `refs` among its skills, deleted before them. */
  async function reader(org: string, refs: readonly (ApiResourceReference | string)[], labels: Record<string, string> = {}) {
    const input = makeAgent({ org, name: uniqueName("reader"), labels });
    input.spec = {
      ...makeAgentSpec(),
      skillRefs: refs.map((ref) => (typeof ref === "string" ? { kind: ApiResourceKind.skill, slug: ref } : ref)),
    };
    const agent = await clients.agentCommand.create(input);
    fixtures.defer(() => clients.agentCommand.delete({ value: agent.metadata!.id }));
    return agent;
  }

  /** Every id `listBySkill` answers, one entry a page, following tokens to the end. */
  async function walkReaders(request: { skillId: string; org: string; labels?: Record<string, string> }) {
    const ids: string[] = [];
    let pageToken = "";
    let pages = 0;
    do {
      const page = await clients.agentQuery.listBySkill({ ...request, pageSize: 1, pageToken });
      expect(page.entries.length, "a page never exceeds page_size").toBeLessThanOrEqual(1);
      ids.push(...page.entries.map((entry) => entry.metadata!.id));
      pageToken = page.nextPageToken;
      pages += 1;
      expect(pages, "the walk ends").toBeLessThanOrEqual(50);
    } while (pageToken !== "");
    return ids;
  }

  it("lists the organization's agents that name it, newest first, each with its own reference: the newest, a tag, or a held version", async () => {
    const { org } = await target.provisionTenancy();
    const name = uniqueName("skill");
    const other = uniqueName("other-skill");
    const first = await pushSkill(org, makeSkillArtifact({ name, body: "# v1" }));
    await pushSkill(org, makeSkillArtifact({ name, body: "# v2" }), { tag: "stable", track: false });
    await pushSkill(org, makeSkillArtifact({ name: other }));

    const newest = await reader(org, [name]);
    await reader(org, [other]);
    const tagged = await reader(org, [{ kind: ApiResourceKind.skill, slug: name, version: "stable" } as ApiResourceReference]);
    const held = await reader(org, [
      other,
      { kind: ApiResourceKind.skill, slug: name, version: first.status!.versionHash } as ApiResourceReference,
    ]);

    expect(await walkReaders({ skillId: first.metadata!.id, org }), "the readers, newest first").toEqual([
      held.metadata!.id,
      tagged.metadata!.id,
      newest.metadata!.id,
    ]);
    const page = await clients.agentQuery.listBySkill({ skillId: first.metadata!.id, org });
    const versions = page.entries.map(
      (agent) => agent.spec!.skillRefs.find((ref) => ref.id === first.metadata!.id)?.version,
    );
    expect(versions, "each agent's own reference says how it follows the skill").toEqual([
      first.status!.versionHash,
      "stable",
      "",
    ]);
  });

  it("narrows by every label named, names no agent of another organization, a skill id nobody holds lists nothing, and a token is bound to its request", async () => {
    const { org } = await target.provisionTenancy();
    const { org: otherOrg } = await target.provisionTenancy();
    const name = uniqueName("skill");
    const skill = await pushSkill(org, makeSkillArtifact({ name }));
    const labels = { "reader-walk": uniqueName("walk") };
    await reader(org, [name]);
    const kept = [await reader(org, [name], labels), await reader(org, [name], labels)];
    const skillId = skill.metadata!.id;

    expect(await walkReaders({ skillId, org, labels }), "only the labelled readers").toEqual(
      kept.map((agent) => agent.metadata!.id).reverse(),
    );
    expect(await walkReaders({ skillId, org: otherOrg }), "another organization's scan").toEqual([]);
    expect(await walkReaders({ skillId: "skl_nobody", org }), "an unknown skill lists nothing").toEqual([]);

    const firstPage = await clients.agentQuery.listBySkill({ skillId, org, pageSize: 1 });
    expect(firstPage.nextPageToken).not.toBe("");
    await expectGrpcCode(
      () => clients.agentQuery.listBySkill({ skillId: "skl_other", org, pageSize: 1, pageToken: firstPage.nextPageToken }),
      Code.InvalidArgument,
      "a token reused for another skill's readers",
    );
  });
});

/** Uploads `bytes` as a File named `filename` into `org` through `as`'s clients. */
async function uploadFile(as: ConformanceClients, org: string, filename: string, bytes: Uint8Array) {
  const file = await as.fileCommand.upload({ org, filename, source: { case: "data", value: bytes } });
  const id = file.metadata!.id;
  fixtures.defer(() => as.fileCommand.delete({ value: id }).catch(() => undefined));
  return file;
}

async function laneOrSkip(ctx: { skip: (note?: string) => never }): Promise<EnforcingLane> {
  const enforcing = await enforcingLaneOf(target);
  if (enforcing.lane === undefined) ctx.skip(enforcing.reason);
  return enforcing.lane;
}

describe("[rpc:SkillCommandController.pushFromFile] Skill conformance — pushFromFile", () => {
  it("pushes the skill a File's archive holds, the same version a push of its bytes makes", async () => {
    const { org } = await target.provisionTenancy();
    const name = uniqueName("skill");
    const archive = makeSkillArtifact({ name, description: "a skill saved as a File" });
    const file = await uploadFile(clients, org, `${name}.zip`, archive);

    const pushed = await clients.skillCommand.pushFromFile({ org, fileId: file.metadata!.id, tag: "stable" });
    fixtures.defer(() => clients.skillCommand.delete({ value: pushed.metadata!.id }));

    expect(pushed.metadata?.id).toMatch(/^skl_[0-9a-z]+$/);
    expect(pushed.metadata?.slug, "the slug comes from the archive's SKILL.md").toBe(name);
    expect(pushed.metadata?.org).toBe(org);
    expect(pushed.spec?.tag).toBe("stable");
    // The same bytes pushed inline land on the same version: the File's
    // bytes were the archive, unchanged.
    const again = await pushSkill(org, archive, { track: false });
    expect(again.metadata?.id).toBe(pushed.metadata?.id);
    expect(again.status?.versionHash).toBe(pushed.status?.versionHash);
  });

  it("rejects an empty file_id (InvalidArgument)", async () => {
    const { org } = await target.provisionTenancy();
    await expectGrpcCode(
      () => clients.skillCommand.pushFromFile({ org, fileId: "" }),
      Code.InvalidArgument,
      "pushFromFile empty file_id",
    );
  });

  it("rejects an empty org (InvalidArgument)", () =>
    expectGrpcCode(
      () => clients.skillCommand.pushFromFile({ org: "", fileId: "file_00000000000000000000000000" }),
      Code.InvalidArgument,
      "pushFromFile empty org",
    ));

  it("answers a File that does not exist NotFound", async () => {
    const { org } = await target.provisionTenancy();
    await expectGrpcCode(
      () => clients.skillCommand.pushFromFile({ org, fileId: "file_00000000000000000000000000" }),
      Code.NotFound,
      "pushFromFile unknown file",
    );
  });

  it("answers another organization's File NotFound, as if it did not exist", async () => {
    const { org } = await target.provisionTenancy();
    const { org: other } = await target.provisionTenancy();
    const name = uniqueName("skill");
    const file = await uploadFile(clients, other, `${name}.zip`, makeSkillArtifact({ name }));

    await expectGrpcCode(
      () => clients.skillCommand.pushFromFile({ org, fileId: file.metadata!.id }),
      Code.NotFound,
      "pushFromFile naming another organization's File",
    );
    await expectGrpcCode(
      () => clients.skillQuery.getByReference({ org, slug: name }),
      Code.NotFound,
      "no skill was pushed from another organization's File",
    );
  });

  it("refuses an admin a File they cannot view, and pushes it once it is shared with the organization (on the enforcing lane)", async (ctx) => {
    const lane = await laneOrSkip(ctx);
    const tenancy = await lane.provisionTenancy();
    const { org } = tenancy;
    // An admin may create skills, but a File is private to its uploader:
    // admins get nothing implicit on it.
    const admin = await lane.provisionWithRole(tenancy, "admin");
    const name = uniqueName("skill");
    const file = await uploadFile(lane.clients, org, `${name}.zip`, makeSkillArtifact({ name }));
    const fileId = file.metadata!.id;

    const denied = await expectGrpcCode(
      () => admin.skillCommand.pushFromFile({ org, fileId }),
      Code.PermissionDenied,
      "pushFromFile naming a File the caller cannot view",
    );
    expect(denied.rawMessage, "the refusal is the File's view check").toBe("unauthorized to get file");

    await lane.clients.fileCommand.updateVisibility({
      resourceId: fileId,
      visibility: ApiResourceVisibility.visibility_org,
    });
    const pushed = await admin.skillCommand.pushFromFile({ org, fileId });
    fixtures.defer(() => lane.clients.skillCommand.delete({ value: pushed.metadata!.id }).catch(() => undefined));
    expect(pushed.metadata?.slug).toBe(name);
  });

  it("refuses an outsider the push itself before it asks about the File (on the enforcing lane)", async (ctx) => {
    const lane = await laneOrSkip(ctx);
    const { org } = await lane.provisionTenancy();
    const outsider = await lane.provisionIdentity();
    const name = uniqueName("skill");
    const file = await uploadFile(lane.clients, org, `${name}.zip`, makeSkillArtifact({ name }));

    const denied = await expectGrpcCode(
      () => outsider.skillCommand.pushFromFile({ org, fileId: file.metadata!.id }),
      Code.PermissionDenied,
      "outsider pushFromFile into a foreign organization",
    );
    expect(denied.rawMessage).toBe("unauthorized to push skill in this organization");
  });
});

describe("Skill conformance — artifact transfer lane (#675)", () => {
  // The lane exists so skills above the 10MB gRPC message cap (up to the
  // 100MB skill limit) can be pushed and mounted: bytes ride HTTP via
  // capability URLs, references ride gRPC. Where a target has not
  // implemented the lane (cloud until its R2 sibling lands), the RPCs must
  // answer Unimplemented — that exact code is what clients key their
  // fallback to the unary lane on, so it is pinned as a contract.

  it("[rpc:SkillCommandController.push] push rejects a request with neither inline bytes nor an upload ref", async () => {
    const { org } = await target.provisionTenancy();
    await expectGrpcCode(
      () => clients.skillCommand.push({ org }),
      Code.InvalidArgument,
      "push with no artifact source",
    );
  });

  it("[rpc:SkillCommandController.push] push rejects a request carrying both artifact sources", async () => {
    const { org } = await target.provisionTenancy();
    await expectGrpcCode(
      () =>
        clients.skillCommand.push({
          org,
          artifact: makeSkillArtifact({ name: uniqueName("skill") }),
          artifactUploadRef: "sau_x",
        }),
      Code.InvalidArgument,
      "push with both artifact sources",
    );
  });

  it("[rpc:SkillCommandController.createArtifactUploadUrl] [rpc:SkillCommandController.push] mint → HTTP PUT → push-by-ref round-trips bytes and identity exactly like an inline push", async (ctx) => {
    if (!target.capabilities.skillArtifactTransferLane) return ctx.skip();
    const { org } = await target.provisionTenancy();
    const name = uniqueName("skill");
    const artifact = makeSkillArtifact({
      name,
      description: "transfer-lane skill",
    });

    const minted = await clients.skillCommand.createArtifactUploadUrl({
      org,
      sizeBytes: BigInt(artifact.length),
    });
    expect(minted.url, "mint returns an http(s) URL").toMatch(/^https?:\/\//);
    expect(
      minted.artifactUploadRef,
      "mint returns the ref push consumes",
    ).not.toBe("");

    const put = await fetch(minted.url, {
      method: "PUT",
      body: Buffer.from(artifact),
      headers: { "content-type": "application/zip" },
    });
    // Any 2xx — the contract every lane client enforces (the SDK routed
    // clients). The OSS lane answers 204; presigned R2/S3/
    // MinIO PUTs answer 200, so pinning one exact status would make the pin
    // unsatisfiable by one edition.
    expect(put.ok, `staging PUT succeeds (HTTP ${put.status})`).toBe(true);

    const pushed = await pushSkill(org, new Uint8Array(0), {
      viaRef: minted.artifactUploadRef,
    });

    // Identity derives from the artifact exactly as for an inline push, and
    // content addressing must not care how the bytes traveled: what getArtifact
    // returns is byte-identical to what was staged.
    expect(pushed.metadata?.name).toBe(name);
    expect(pushed.status?.versionHash).toMatch(/^[a-f0-9]{64}$/);
    const stored = await clients.skillQuery.getArtifact({
      artifactStorageKey: pushed.status!.artifactStorageKey,
    });
    expect(stored.artifact, "stored bytes equal the staged bytes").toEqual(
      artifact,
    );
  });

  it("[rpc:SkillCommandController.push] an upload ref is single-use — replaying it after a push is rejected", async (ctx) => {
    if (!target.capabilities.skillArtifactTransferLane) return ctx.skip();
    const { org } = await target.provisionTenancy();
    const artifact = makeSkillArtifact({ name: uniqueName("skill") });

    const minted = await clients.skillCommand.createArtifactUploadUrl({
      org,
      sizeBytes: BigInt(artifact.length),
    });
    await fetch(minted.url, {
      method: "PUT",
      body: Buffer.from(artifact),
      headers: { "content-type": "application/zip" },
    });
    await pushSkill(org, new Uint8Array(0), {
      viaRef: minted.artifactUploadRef,
    });

    await expectGrpcCode(
      () =>
        clients.skillCommand.push({
          org,
          artifactUploadRef: minted.artifactUploadRef,
        }),
      Code.InvalidArgument,
      "replayed upload ref",
    );
  });

  it("[rpc:SkillCommandController.createArtifactUploadUrl] mint refuses an over-limit declaration BEFORE any bytes move, naming the limit", async (ctx) => {
    if (!target.capabilities.skillArtifactTransferLane) return ctx.skip();
    const { org } = await target.provisionTenancy();
    await expectGrpcCode(
      () =>
        clients.skillCommand.createArtifactUploadUrl({
          org,
          sizeBytes: BigInt(101 * 1024 * 1024),
        }),
      Code.InvalidArgument,
      "over-limit upload declaration",
    );
  });

  it("[rpc:SkillQueryController.getArtifactDownloadUrl] getArtifactDownloadUrl serves the exact stored bytes over HTTP", async (ctx) => {
    if (!target.capabilities.skillArtifactTransferLane) return ctx.skip();
    const { org } = await target.provisionTenancy();
    const artifact = makeSkillArtifact({ name: uniqueName("skill") });
    const pushed = await pushSkill(org, artifact);

    const minted = await clients.skillQuery.getArtifactDownloadUrl({
      artifactStorageKey: pushed.status!.artifactStorageKey,
    });
    expect(minted.url).toMatch(/^https?:\/\//);
    expect(minted.sizeBytes, "mint reports the stored size").toBe(
      BigInt(artifact.length),
    );

    const resp = await fetch(minted.url);
    expect(resp.status).toBe(200);
    const got = new Uint8Array(await resp.arrayBuffer());
    expect(got, "HTTP bytes equal the pushed artifact").toEqual(artifact);
  });

  it("answers Unimplemented where the lane is absent — the code clients key their unary fallback on", async (ctx) => {
    if (target.capabilities.skillArtifactTransferLane) return ctx.skip();
    const { org } = await target.provisionTenancy();
    await expectGrpcCode(
      () =>
        clients.skillCommand.createArtifactUploadUrl({ org, sizeBytes: 1024n }),
      Code.Unimplemented,
      "mint on a lane-less target",
    );
    await expectGrpcCode(
      () =>
        clients.skillQuery.getArtifactDownloadUrl({
          artifactStorageKey: "skills/x.zip",
        }),
      Code.Unimplemented,
      "download-url mint on a lane-less target",
    );
  });
});

describe("Skill conformance — one file at a time", () => {
  function skillZip(name: string, extra: Record<string, string>): Uint8Array {
    return zipFiles({ "SKILL.md": `---\nname: ${name}\ndescription: d\n---\nbody of ${name}`, ...extra });
  }

  it("[rpc:SkillQueryController.listFiles] [rpc:SkillQueryController.readFile] lists a version's files and reads one, its bytes matching the listing's SHA-256", async () => {
    const { org } = await target.provisionTenancy();
    const name = uniqueName("skl-files");
    const skill = await pushSkill(org, skillZip(name, { "refs/guide.md": "the guide", "scripts/run.sh": "echo hi" }));
    const id = skill.metadata!.id;
    const version = skill.status!.versionHash;

    const listed = await clients.skillQuery.listFiles({ skillId: id, versionHash: version });
    expect(listed.files.map((file) => [file.path, file.executable])).toEqual([
      ["SKILL.md", false],
      ["refs/guide.md", false],
      ["scripts/run.sh", true],
    ]);
    const guide = listed.files.find((file) => file.path === "refs/guide.md")!;
    expect(guide.sizeBytes).toBe(BigInt("the guide".length));

    const read = await clients.skillQuery.readFile({ skillId: id, versionHash: version, path: "refs/guide.md" });
    expect(new TextDecoder().decode(read.content)).toBe("the guide");
    expect(createHash("sha256").update(read.content).digest("hex")).toBe(guide.sha256);
    expect(new TextDecoder().decode((await clients.skillQuery.readFile({ skillId: id, versionHash: "", path: "refs/guide.md" })).content), "an empty version reads the head").toBe("the guide");
  });

  it("[rpc:SkillQueryController.readFile] reads an earlier version from the skill's own history, and refuses a version that is not the skill's own", async () => {
    const { org } = await target.provisionTenancy();
    const name = uniqueName("skl-files-v");
    const first = await pushSkill(org, skillZip(name, { "a.md": "first" }));
    await pushSkill(org, skillZip(name, { "a.md": "second" }), { track: false });
    const id = first.metadata!.id;
    expect(new TextDecoder().decode((await clients.skillQuery.readFile({ skillId: id, versionHash: first.status!.versionHash, path: "a.md" })).content)).toBe("first");

    const other = await pushSkill(org, skillZip(uniqueName("skl-files-other"), { "secret.md": "s" }));
    await expectGrpcCode(
      () => clients.skillQuery.readFile({ skillId: id, versionHash: other.status!.versionHash, path: "secret.md" }),
      Code.NotFound,
      "a hash another skill holds",
    );
    await expectGrpcCode(
      () => clients.skillQuery.listFiles({ skillId: id, versionHash: other.status!.versionHash }),
      Code.NotFound,
      "listing a hash another skill holds",
    );
  });

  it("[rpc:SkillQueryController.readFile] matches a path exactly, and refuses an unknown skill and a malformed version", async () => {
    const { org } = await target.provisionTenancy();
    const skill = await pushSkill(org, skillZip(uniqueName("skl-files-exact"), { "refs/a.md": "a" }));
    for (const near of ["./refs/a.md", "/refs/a.md", "refs/x/../a.md", "refs"]) {
      await expectGrpcCode(() => clients.skillQuery.readFile({ skillId: skill.metadata!.id, versionHash: "", path: near }), Code.NotFound, near);
    }
    await expectGrpcCode(() => clients.skillQuery.listFiles({ skillId: "skl_missing", versionHash: "" }), Code.NotFound, "an unknown skill");
    await expectGrpcCode(() => clients.skillQuery.listFiles({ skillId: skill.metadata!.id, versionHash: "not-a-hash" }), Code.InvalidArgument, "a malformed version");
  });
});
