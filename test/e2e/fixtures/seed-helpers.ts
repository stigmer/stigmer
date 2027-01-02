import { Buffer } from "node:buffer";
import { crc32 } from "node:zlib";
import { create } from "@bufbuild/protobuf";
import { isNotFound, type Stigmer } from "@stigmer/client";
import { Computer } from "@stigmer/apis/ai/stigmer/agentic/session/v1/enum_pb";

const DEFAULT_ORG = "default";

/**
 * Ensures the `default` organization exists on a freshly-booted stack.
 *
 * The stack boots the library entry (fixtures/server-manager.ts), which holds
 * any number of organizations and starts with none, and the web's `OrgGate`
 * blocks every authenticated route until one exists. Without this, every
 * seeded resource lives under `default` while the browser is stuck on the
 * "Create an organization" onboarding screen. Idempotent — a no-op when the
 * org already exists (e.g. a reused stack).
 */
export async function ensureDefaultOrg(client: Stigmer): Promise<void> {
  await ensureOrg(client, DEFAULT_ORG, "Default");
}

/**
 * Ensures an organization with `slug` exists, for a spec that seeds into an
 * organization of its own, and answers its id (the console's active
 * organization is stored by id). Idempotent, and tolerant of parallel
 * workers racing the same check-then-create: a loser sees ALREADY_EXISTS,
 * which is the desired end state, and reads the winner's id.
 */
export async function ensureOrg(client: Stigmer, slug: string, name: string): Promise<string> {
  const idOf = async () => {
    // Every organization the caller is in, page after page.
    for await (const org of client.organization.listMineAll({})) {
      if (org.metadata?.slug === slug) return org.metadata.id;
    }
    return undefined;
  };
  const existing = await idOf();
  if (existing !== undefined) return existing;

  try {
    return (await client.organization.create({ name, slug })).metadata!.id;
  } catch (err) {
    if (!String(err).includes("already exists")) throw err;
  }
  const raced = await idOf();
  if (raced === undefined) throw new Error(`organization '${slug}' exists but is not one of the caller's`);
  return raced;
}

export interface TestOrgResult {
  slug: string;
  id: string;
  cleanup: () => Promise<void>;
}

/**
 * An organization of the test's own, so a spec can assert an empty list or
 * an exact set of resources without the other specs' seeds in view. The
 * slug is unique per call; the cleanup deletes the organization (and fails
 * quietly if a spec left resources in it, since the stack is torn down
 * after the run anyway).
 */
export async function createTestOrg(client: Stigmer): Promise<TestOrgResult> {
  const slug = `e2e-org-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const org = await client.organization.create({ name: slug, slug });
  const id = org.metadata!.id;
  return {
    slug,
    id,
    cleanup: async () => {
      await client.organization.delete(id).catch(() => {});
    },
  };
}

export interface TestAgentResult {
  id: string;
  slug: string;
  /** The organization as the spec named it: its slug, for console URLs. */
  org: string;
  cleanup: () => Promise<void>;
}

export interface CreateTestAgentOpts {
  name?: string;
  instructions?: string;
  org?: string;
}

export async function createTestAgent(
  client: Stigmer,
  opts?: CreateTestAgentOpts,
): Promise<TestAgentResult> {
  const name = opts?.name ?? `e2e-agent-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const org = opts?.org ?? DEFAULT_ORG;

  // With a computer, as every console journey on it expects: its
  // conversations run commands, attach files and folders, and its page sets
  // an Environment, which an agent that names nothing needing a computer
  // would start without.
  const agent = await client.agent.create({
    name,
    org,
    instructions: opts?.instructions ?? "You are a helpful test assistant. Keep responses under 20 words.",
    computer: Computer.REQUIRED,
  });

  const id = agent.metadata!.id;
  const slug = agent.metadata!.name;

  return {
    id,
    slug,
    org,
    cleanup: async () => {
      await client.agent.delete(id).catch(() => {});
    },
  };
}

// ---------------------------------------------------------------------------
// Environment seeding
// ---------------------------------------------------------------------------

export interface TestEnvironmentResult {
  id: string;
  slug: string;
  org: string;
  cleanup: () => Promise<void>;
}

export interface CreateTestEnvironmentOpts {
  name?: string;
  org?: string;
  description?: string;
}

/**
 * Seeds an unrestricted Environment with no packages: the one every server
 * accepts, a stack that starts no sandboxes included (it refuses limited
 * networking and packages at save). Cleanup tolerates an Environment a case
 * already deleted, or one something still names.
 */
export async function createTestEnvironment(
  client: Stigmer,
  opts?: CreateTestEnvironmentOpts,
): Promise<TestEnvironmentResult> {
  const name = opts?.name ?? `e2e-env-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const org = opts?.org ?? DEFAULT_ORG;

  const environment = await client.environment.create({
    name,
    org,
    ...(opts?.description !== undefined ? { description: opts.description } : {}),
  });

  const id = environment.metadata!.id;
  const slug = environment.metadata!.slug;

  return {
    id,
    slug,
    org,
    cleanup: async () => {
      await client.environment.delete(id).catch(() => {});
    },
  };
}

// ---------------------------------------------------------------------------
// Skill seeding (content-addressed version history)
// ---------------------------------------------------------------------------

export interface TestSkillResult {
  id: string;
  slug: string;
  org: string;
  /** Push an updated artifact (changed body → new version). Returns the new hash. */
  pushUpdate: (body: string) => Promise<string>;
  cleanup: () => Promise<void>;
}

export interface CreateTestSkillOpts {
  name?: string;
  org?: string;
  body?: string;
}

/**
 * Seeds a skill by building a minimal stored ZIP containing a SKILL.md and
 * pushing it. Returns a handle that can push further versions, exercising the
 * content-addressed version history end to end.
 */
export async function createTestSkill(
  client: Stigmer,
  opts?: CreateTestSkillOpts,
): Promise<TestSkillResult> {
  const name = opts?.name ?? `e2e-skill-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const org = opts?.org ?? DEFAULT_ORG;

  const push = async (body: string) => {
    const artifact = testSkillZip(name, body);
    return client.skill.push({
      org,
      artifact,
      tag: "latest",
      message: `e2e push ${new Date().toISOString()}`,
    } as never);
  };

  const created = await push(opts?.body ?? "Initial version body.");
  const id = created.metadata!.id;
  const slug = created.metadata!.slug;

  return {
    id,
    slug,
    org,
    pushUpdate: async (body: string) => {
      const updated = await push(body);
      return updated.status?.versionHash ?? "";
    },
    // Only a skill already gone is ignored: a delete refused because an
    // agent still names the skill must fail the spec, not leak the skill.
    cleanup: async () => {
      await client.skill.delete(id).catch((err: unknown) => {
        if (!isNotFound(err)) throw err;
      });
    },
  };
}

/**
 * A seeded skill's package as a .zip: one SKILL.md naming `name`, with
 * `body` under its heading. The browser specs hand it to the uploader as a
 * file a person would choose.
 */
export function testSkillZip(name: string, body: string): Uint8Array {
  return buildStoredZip("SKILL.md", `---\nname: ${name}\ndescription: E2E seeded skill for version history\n---\n\n# ${name}\n\n${body}\n`);
}

/**
 * Builds a single-entry ZIP archive using the STORED (uncompressed) method.
 * Self-contained (no third-party zip dependency) — relies only on Node's
 * built-in CRC-32 (Node >= 22). The backend extracts SKILL.md from this archive.
 */
function buildStoredZip(fileName: string, content: string): Uint8Array {
  const nameBytes = Buffer.from(fileName, "utf8");
  const data = Buffer.from(content, "utf8");
  const crc = crc32(data) >>> 0;
  const size = data.length;

  const localHeader = Buffer.alloc(30);
  localHeader.writeUInt32LE(0x04034b50, 0); // local file header signature
  localHeader.writeUInt16LE(20, 4); // version needed
  localHeader.writeUInt16LE(0, 6); // flags
  localHeader.writeUInt16LE(0, 8); // method: stored
  localHeader.writeUInt16LE(0, 10); // mod time
  localHeader.writeUInt16LE(0, 12); // mod date
  localHeader.writeUInt32LE(crc, 14);
  localHeader.writeUInt32LE(size, 18); // compressed size
  localHeader.writeUInt32LE(size, 22); // uncompressed size
  localHeader.writeUInt16LE(nameBytes.length, 26);
  localHeader.writeUInt16LE(0, 28); // extra length

  const centralHeader = Buffer.alloc(46);
  centralHeader.writeUInt32LE(0x02014b50, 0); // central dir signature
  centralHeader.writeUInt16LE(20, 4); // version made by
  centralHeader.writeUInt16LE(20, 6); // version needed
  centralHeader.writeUInt16LE(0, 8); // flags
  centralHeader.writeUInt16LE(0, 10); // method: stored
  centralHeader.writeUInt16LE(0, 12); // mod time
  centralHeader.writeUInt16LE(0, 14); // mod date
  centralHeader.writeUInt32LE(crc, 16);
  centralHeader.writeUInt32LE(size, 20); // compressed size
  centralHeader.writeUInt32LE(size, 24); // uncompressed size
  centralHeader.writeUInt16LE(nameBytes.length, 28);
  centralHeader.writeUInt16LE(0, 30); // extra length
  centralHeader.writeUInt16LE(0, 32); // comment length
  centralHeader.writeUInt16LE(0, 34); // disk number start
  centralHeader.writeUInt16LE(0, 36); // internal attrs
  centralHeader.writeUInt32LE(0, 38); // external attrs
  centralHeader.writeUInt32LE(0, 42); // local header offset

  const localBlock = Buffer.concat([localHeader, nameBytes, data]);
  const centralBlock = Buffer.concat([centralHeader, nameBytes]);

  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0); // end of central dir signature
  eocd.writeUInt16LE(0, 4); // disk number
  eocd.writeUInt16LE(0, 6); // disk with CD
  eocd.writeUInt16LE(1, 8); // entries this disk
  eocd.writeUInt16LE(1, 10); // total entries
  eocd.writeUInt32LE(centralBlock.length, 12); // CD size
  eocd.writeUInt32LE(localBlock.length, 16); // CD offset
  eocd.writeUInt16LE(0, 20); // comment length

  return new Uint8Array(Buffer.concat([localBlock, centralBlock, eocd]));
}
