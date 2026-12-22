/**
 * Pins who may push, mint for, read and download an agent's evals, on a
 * real boot under the BUILT-IN posture (require-authentication, the
 * built-in evaluator over the compiled model), with two people of one
 * organization: Carol, who founded it (an admin), and Dave, a member. The
 * evals are reached through the agent, and the model reads both questions
 * from it:
 *
 *   - Dave makes and versions the evals of his own agent, a written case
 *     included; a push onto the evals of Carol's organization-wide agent,
 *     which he only views, is refused, and so are a written case, a removal
 *     and an upload URL naming it, with the one copy either
 *     question refuses with, whether her agent has evals yet or not; Carol,
 *     an admin, changes the evals of his agent as she edits the agent;
 *   - Dave reads and downloads the evals of Carol's organization-wide
 *     agent; once she makes the agent private, he can read no version of
 *     them, neither the head nor an older digest he once read, inline or by
 *     URL, nor their history, nor the evals by id, nor remove a case;
 *   - a private agent's lack of evals is told only to who may view it:
 *     its viewer hears NotFound, anyone else the refusal.
 */
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { Code, ConnectError, createClient } from "@connectrpc/connect";
import type { Transport } from "@connectrpc/connect";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { AgentCommandController } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/command_pb";
import { EvalCommandController } from "@stigmer/apis/ai/stigmer/agentic/eval/v1/command_pb";
import { EvalQueryController } from "@stigmer/apis/ai/stigmer/agentic/eval/v1/query_pb";
import { ApiResourceKind } from "@stigmer/apis/ai/stigmer/commons/apiresource/apiresourcekind/api_resource_kind_pb";
import { ApiResourceVisibility } from "@stigmer/apis/ai/stigmer/commons/apiresource/enum_pb";
import { IdentityAccountCommandController } from "@stigmer/apis/ai/stigmer/iam/identityaccount/v1/command_pb";
import { OrganizationCommandController } from "@stigmer/apis/ai/stigmer/tenancy/organization/v1/command_pb";

import { writeArchive } from "../../../archive/write.js";
import { loadConfig } from "../../../boot/config.js";
import { composeServer } from "../../../boot/compose.js";
import type { ComposedServer } from "../../../boot/compose.js";
import type { ServerExtension } from "../../../extensions/registry.js";
import {
  baseConfig,
  fakeJwt,
  fakeVerifier,
  silentLogger,
  transportFor,
} from "../../../extensions/__tests__/composed-support.js";
import { EVAL_PUSH_DENIED, EVAL_VIEW_DENIED, agentHasNoEvalsMessage } from "../constants.js";

const CAROL = "fake|carol";
const DAVE = "fake|dave";
const ORG = "eval-authorization-org";

const encoder = new TextEncoder();
const JUDGE = "---\ntype: llm\n---\n\nPASS if the reply answers.\n";

function folder(prompt: string): Uint8Array {
  return writeArchive([
    { path: "c/prompt.md", bytes: encoder.encode(prompt) },
    { path: "c/graders/judge.md", bytes: encoder.encode(JUDGE) },
  ]);
}

function digestOf(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

async function failureOf(promise: Promise<unknown>): Promise<ConnectError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(ConnectError);
    return error as ConnectError;
  }
  throw new Error("expected the call to fail");
}

describe("who may push, mint for, read and download an agent's evals (built-in posture, composed server)", () => {
  let dir: string;
  let server: ComposedServer;
  let port: number;
  let orgId: string;

  const asCarol = (): Transport => transportFor(port, fakeJwt(CAROL, "carol@example.com"));
  const asDave = (): Transport => transportFor(port, fakeJwt(DAVE, "dave@example.com"));

  /** An agent `as` creates in the organization, at `visibility`; its id. */
  async function agentOf(as: Transport, slug: string, visibility: ApiResourceVisibility): Promise<string> {
    const created = await createClient(AgentCommandController, as).create({
      apiVersion: "agentic.stigmer.ai/v1",
      kind: "Agent",
      metadata: { name: slug, org: ORG, slug, visibility },
      spec: { instructions: "an agent whose evals the test pushes" },
    });
    return created.metadata!.id;
  }

  const ref = (id: string): { kind: ApiResourceKind; id: string } => ({ kind: ApiResourceKind.agent, id });

  beforeAll(async () => {
    dir = mkdtempSync(path.join(tmpdir(), "eval-authorization-"));
    const unit: ServerExtension = {
      name: "fake-oidc-only",
      requireAuthentication: true,
      identityVerifiers: [fakeVerifier],
    };
    server = await composeServer({
      config: loadConfig(baseConfig(dir)),
      logger: silentLogger,
      extensions: [unit],
      portOverride: 0,
      host: "127.0.0.1",
    });
    port = await server.start();
    await createClient(IdentityAccountCommandController, asCarol()).provisionMyAccount({});
    const org = await createClient(OrganizationCommandController, asCarol()).create({
      apiVersion: "tenancy.stigmer.ai/v1",
      kind: "Organization",
      metadata: { name: ORG, slug: ORG, org: "" },
      spec: { description: ORG },
    });
    orgId = org.metadata!.id;
    await createClient(IdentityAccountCommandController, asDave()).provisionMyAccount({});
  });

  afterAll(async () => {
    await server.shutdown();
    rmSync(dir, { recursive: true, force: true });
  });

  it("lets a member version his own agent's evals, refuses his push or mint onto another's, and lets an admin change his", async () => {
    const carol = createClient(EvalCommandController, asCarol());
    const dave = createClient(EvalCommandController, asDave());
    const carolsAgent = await agentOf(asCarol(), "carols-agent", ApiResourceVisibility.visibility_org);
    const davesAgent = await agentOf(asDave(), "daves-agent", ApiResourceVisibility.visibility_org);

    // Before Carol's agent has evals, the question is asked of the agent.
    const firstOnto = await failureOf(dave.push({ agent: ref(carolsAgent), artifact: folder("Taken over.") }));
    expect(firstOnto.code).toBe(Code.PermissionDenied);
    expect(firstOnto.rawMessage).toBe(EVAL_PUSH_DENIED);
    const written = { prompt: "Taken over?", passWhen: "says no" };
    const firstWrittenOnto = await failureOf(dave.addCase({ agent: ref(carolsAgent), ...written }));
    expect(firstWrittenOnto.code).toBe(Code.PermissionDenied);
    expect(firstWrittenOnto.rawMessage).toBe(EVAL_PUSH_DENIED);
    const carols = await carol.push({ agent: ref(carolsAgent), artifact: folder("Carol's.") });

    const daves = await dave.push({ agent: ref(davesAgent), artifact: folder("Dave's.") });
    expect(daves.metadata?.org).toBe(orgId);
    const next = await dave.push({ agent: ref(davesAgent), artifact: folder("Dave's, again."), replaces: daves.status!.digest });
    expect(next.metadata?.id).toBe(daves.metadata?.id);

    // Once it has them, of the evals.
    const pushOnto = await failureOf(
      dave.push({ agent: ref(carolsAgent), artifact: folder("Taken over."), replaces: carols.status!.digest }),
    );
    expect(pushOnto.code).toBe(Code.PermissionDenied);
    expect(pushOnto.rawMessage).toBe(EVAL_PUSH_DENIED);
    const mintOnto = await failureOf(dave.createArtifactUploadUrl({ agent: ref(carolsAgent), sizeBytes: 10n }));
    expect(mintOnto.code).toBe(Code.PermissionDenied);
    expect(mintOnto.rawMessage).toBe(EVAL_PUSH_DENIED);
    const writtenOnto = await failureOf(dave.addCase({ agent: ref(carolsAgent), ...written }));
    expect(writtenOnto.code).toBe(Code.PermissionDenied);
    expect(writtenOnto.rawMessage).toBe(EVAL_PUSH_DENIED);
    const ownWritten = await dave.addCase({ agent: ref(davesAgent), ...written });
    expect(ownWritten.status?.cases.map((c) => c.caseName)).toContain("taken-over");
    const removeOnto = await failureOf(dave.removeCase({ agent: ref(carolsAgent), caseName: "c" }));
    expect(removeOnto.code).toBe(Code.PermissionDenied);
    expect(removeOnto.rawMessage).toBe(EVAL_PUSH_DENIED);
    const minted = await dave.createArtifactUploadUrl({ agent: ref(davesAgent), sizeBytes: 10n });
    expect(minted.artifactUploadRef).toMatch(/^sau_/);

    const byAdmin = await carol.push({ agent: ref(davesAgent), artifact: folder("An admin's."), force: true });
    expect(byAdmin.metadata?.id).toBe(daves.metadata?.id);
  });

  it("refuses every version of an agent's evals to a member once the agent is private, whatever digest he holds", async () => {
    const carol = createClient(EvalCommandController, asCarol());
    const daveQuery = createClient(EvalQueryController, asDave());
    const agentId = await agentOf(asCarol(), "carols-shared", ApiResourceVisibility.visibility_org);
    const v1 = folder("First.");
    const shared = await carol.push({ agent: ref(agentId), artifact: v1 });
    await carol.push({ agent: ref(agentId), artifact: folder("Second."), replaces: digestOf(v1) });

    const before = await daveQuery.download({ agent: ref(agentId), version: digestOf(v1) });
    expect(new Uint8Array(before.artifact)).toEqual(v1);
    expect((await daveQuery.get({ value: shared.metadata!.id })).spec?.agentId).toBe(agentId);
    expect((await daveQuery.listVersions({ agent: ref(agentId) })).entries).toHaveLength(2);

    await createClient(AgentCommandController, asCarol()).updateVisibility({
      resourceId: agentId,
      visibility: ApiResourceVisibility.visibility_private,
    });
    for (const call of [
      () => daveQuery.download({ agent: ref(agentId) }),
      () => daveQuery.download({ agent: ref(agentId), version: digestOf(v1) }),
      () => daveQuery.getDownloadUrl({ agent: ref(agentId), version: digestOf(v1) }),
      () => daveQuery.getByAgent({ agent: ref(agentId), version: digestOf(v1) }),
      () => daveQuery.listVersions({ agent: ref(agentId) }),
    ]) {
      const refused = await failureOf(call());
      expect(refused.code).toBe(Code.PermissionDenied);
      expect(refused.rawMessage).toBe(EVAL_VIEW_DENIED);
    }
    expect((await failureOf(daveQuery.get({ value: shared.metadata!.id }))).code).toBe(Code.PermissionDenied);
    const carolsCopy = await createClient(EvalQueryController, asCarol()).download({ agent: ref(agentId), version: digestOf(v1) });
    expect(new Uint8Array(carolsCopy.artifact)).toEqual(v1);
  });

  it("tells that an agent has no evals only to who may view the agent", async () => {
    const privateAgent = await agentOf(asCarol(), "carols-private", ApiResourceVisibility.visibility_private);
    const toCarol = await failureOf(createClient(EvalQueryController, asCarol()).getByAgent({ agent: ref(privateAgent) }));
    expect(toCarol.code).toBe(Code.NotFound);
    expect(toCarol.rawMessage).toContain(agentHasNoEvalsMessage("carols-private"));
    const toDave = await failureOf(createClient(EvalQueryController, asDave()).getByAgent({ agent: ref(privateAgent) }));
    expect(toDave.code).toBe(Code.PermissionDenied);
    expect(toDave.rawMessage).toBe(EVAL_VIEW_DENIED);
  });
});
