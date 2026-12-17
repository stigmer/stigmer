// `stigmer get <type> [reference]` — fetch a single resource.
//
// Thin handler: route the three non-registry special cases (runs,
// addressed by `run_` ID; agent version history/retrieval; an agent's
// evals, named by `--agent` and never by a reference of their own) first,
// then the registry-driven standard path. Every path prints through `renderGet`
// (resources/views), the kind's designed view or the generic one. Heavy
// modules (backend client, SDK schemas, the views) are dynamically imported
// inside the action so `--help` stays fast.

import type { Command } from "commander";
import type { Message } from "@bufbuild/protobuf";
import type { Stigmer } from "@stigmer/client";
import { omitsOrganization } from "../client/single-org.js";
import { ensureAuthenticated, resolveOrganization } from "../config/index.js";
import { UsageError } from "../errors/index.js";
import { setActionResourceType } from "../runtime.js";
import type { OutputFlags, OutputFormat } from "../output/index.js";
import { ApiResourceKind } from "@stigmer/apis/ai/stigmer/commons/apiresource/apiresourcekind/api_resource_kind_pb";
import { defaultRegistry, Verb } from "../registry/index.js";
import { addReadFlags, globalOrg, readFormat } from "./shared.js";

interface GetFlags extends OutputFlags {
  version?: string;
  versionHistory?: boolean;
  agent?: string;
}

export function registerGet(program: Command): void {
  const get = program
    .command("get <type> [reference]")
    .description("get a resource by type and reference (slug, org/slug, or ID)")
    .option(
      "--version <hashOrTag>",
      "fetch a specific version by tag, hash, or the short hash --version-history prints (agents); a tag or digest (evals)",
    )
    .option("--version-history", "show the version history timeline (agents)")
    .option("--agent <agent>", "evals: the agent whose evals to get (name, org/name or id)")
    .action((type: string, reference: string | undefined, options: GetFlags, command: Command) =>
      runGet(type, reference, options, command),
    );
  addReadFlags(get);
}

async function runGet(type: string, given: string | undefined, options: GetFlags, command: Command): Promise<void> {
  const { isRunAlias } = await import("../resources/runs.js");
  if (isRunAlias(type)) {
    await runGetRun(referenceOf(given, type, options), options, command);
    return;
  }

  const info = defaultRegistry().getByAlias(type);
  if (info === undefined) {
    throw new UsageError(`unknown resource type: ${type}`);
  }
  if (!info.supportedVerbs.has(Verb.Get)) {
    throw new UsageError(`${info.displayName} does not support 'get'`);
  }
  if (info.kind === ApiResourceKind.eval) {
    await runGetEval(given, options, command);
    return;
  }
  const reference = referenceOf(given, type, options);
  // A missing reference is answered with the list of its type (errors/classify.ts).
  if (info.supportedVerbs.has(Verb.List)) setActionResourceType(info.singular);

  const [{ connectBackend }, { parseReference }, { fetchResource }, { renderGet }] = await Promise.all([
    import("../backend.js"),
    import("../resources/reference.js"),
    import("../resources/get.js"),
    import("../resources/views/index.js"),
  ]);

  const client = connectBackend();
  ensureAuthenticated(client.config);
  const org = resolveOrganization(client.config, globalOrg(command));

  // Agents are the kind an apply versions; for other kinds the flags are
  // ignored and the current resource is returned.
  const wantsVersion = options.versionHistory === true || (options.version ?? "") !== "";
  if (info.kind === ApiResourceKind.agent && wantsVersion) {
    const [refOrg, slug] = parseOrgSlug(reference, org);
    const { renderAgentVersionHistory, getAgentAtVersion } = await import("../resources/version.js");
    if (options.versionHistory === true) {
      process.stdout.write(await renderAgentVersionHistory(client.stigmer, refOrg, slug));
      return;
    }
    const [{ AgentSchema }, agent, hideOrg] = await Promise.all([
      import("@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb"),
      getAgentAtVersion(client.stigmer, refOrg, slug, options.version ?? ""),
      omitsOrganization(client.stigmer),
    ]);
    const format = readFormat(options);
    const orgLabel = await humanOrgLabel(client.stigmer, agent, format, hideOrg);
    process.stdout.write(await renderGet(client.stigmer, info.kind, AgentSchema, agent, format, { hideOrg, orgLabel }));
    return;
  }

  const parsed = parseReference(reference, org, info.idPrefix);
  const [{ schema, message }, hideOrg] = await Promise.all([
    fetchResource(client.stigmer, info.kind, parsed),
    omitsOrganization(client.stigmer),
  ]);
  const format = readFormat(options);
  const orgLabel = await humanOrgLabel(client.stigmer, message, format, hideOrg);
  process.stdout.write(await renderGet(client.stigmer, info.kind, schema, message, format, { hideOrg, orgLabel }));
}

/**
 * `get eval --agent <agent> [--version <tag|digest>]`: the agent's evals at
 * the version (the current one without it), drawn by the eval view, which
 * reads their agent and version history beside them.
 */
async function runGetEval(given: string | undefined, options: GetFlags, command: Command): Promise<void> {
  if (given !== undefined) {
    throw new UsageError(
      `an agent's evals are named by the agent: stigmer get eval --agent ${given}${options.version === undefined ? "" : ` --version ${options.version}`}`,
    );
  }
  if (options.versionHistory === true) {
    throw new UsageError("--version-history shows an agent's history; `get eval --agent <agent>` lists the evals' versions");
  }
  const agentInput = options.agent ?? "";
  if (agentInput.trim() === "") {
    throw new UsageError("get eval needs --agent <agent>: the agent whose evals to get, as in --agent variance-reporter");
  }
  const [{ connectBackend }, { agentReference }, { EvalSchema }, { renderGet }] = await Promise.all([
    import("../backend.js"),
    import("../resources/eval.js"),
    import("@stigmer/apis/ai/stigmer/agentic/eval/v1/api_pb"),
    import("../resources/views/index.js"),
  ]);
  const client = connectBackend();
  ensureAuthenticated(client.config);
  const org = resolveOrganization(client.config, globalOrg(command));
  const agent = await agentReference(client.stigmer, agentInput, org, [
    "stigmer config context set --org <org>",
    "stigmer --org <org> get eval --agent <agent>",
  ]);
  const [evals, hideOrg] = await Promise.all([
    client.stigmer.eval.getByAgent({ agent, version: options.version ?? "" }),
    omitsOrganization(client.stigmer),
  ]);
  const format = readFormat(options);
  const orgLabel = await humanOrgLabel(client.stigmer, evals, format, hideOrg);
  process.stdout.write(await renderGet(client.stigmer, ApiResourceKind.eval, EvalSchema, evals, format, { hideOrg, orgLabel }));
}

// Every other type is named by its reference; --agent names an agent's evals.
function referenceOf(given: string | undefined, type: string, options: GetFlags): string {
  if (options.agent !== undefined) {
    throw new UsageError(`--agent applies to \`get eval\`; get ${type} takes the ${type}'s reference`);
  }
  if (given === undefined || given.trim() === "") {
    throw new UsageError(`get ${type} needs the ${type}'s reference (slug, org/slug, or ID), as in stigmer get ${type} <reference>`);
  }
  return given;
}

async function runGetRun(reference: string, options: GetFlags, command: Command): Promise<void> {
  setActionResourceType("run");
  const [{ connectBackend }, { getRun }, { renderGet }] = await Promise.all([
    import("../backend.js"),
    import("../resources/runs.js"),
    import("../resources/views/index.js"),
  ]);

  const client = connectBackend();
  ensureAuthenticated(client.config);
  // Runs are addressed by ID; org context is irrelevant.
  void globalOrg(command);

  const [{ schema, message }, hideOrg] = await Promise.all([
    getRun(client.stigmer, reference),
    omitsOrganization(client.stigmer),
  ]);
  const format = readFormat(options);
  const orgLabel = await humanOrgLabel(client.stigmer, message, format, hideOrg);
  process.stdout.write(await renderGet(client.stigmer, ApiResourceKind.run, schema, message, format, { hideOrg, orgLabel }));
}

/**
 * The organization's slug for the human field view, which names it in place
 * of the id the resource carries; undefined for json and yaml, which print
 * the resource exactly as the server answered, and when the Org line is
 * hidden.
 */
async function humanOrgLabel(
  stigmer: Stigmer,
  message: Message,
  format: OutputFormat,
  hideOrg: boolean,
): Promise<string | undefined> {
  if (hideOrg || format === "json" || format === "yaml") return undefined;
  const org = (message as { metadata?: { org?: string } }).metadata?.org ?? "";
  if (org === "") return undefined;
  const { organizationLabel } = await import("../client/organizations.js");
  return organizationLabel(stigmer, org);
}

// Splits "org/slug" into its parts; a bare token uses the resolved org context.
function parseOrgSlug(reference: string, org: string): [string, string] {
  const idx = reference.indexOf("/");
  if (idx > 0) return [reference.slice(0, idx), reference.slice(idx + 1)];
  return [org, reference];
}
