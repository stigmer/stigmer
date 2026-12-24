// `eval run` dispatch: resolve what the eval run is about, start it, follow
// it to the end, and print or write the result; and `eval cancel`.
//
// The start, the follow loop, Ctrl+C, the deadlines and the exit on a lost
// eval run are follow.ts's (whose header holds those rules); this module
// reads what the eval run is about and creates it.
//
// The agent is read first, by id or by reference in the organization (the
// group's one rule, resources/agent/resolve.ts), so the eval run is
// created in the agent's own organization and the output names it by
// slug. Its version is not read here: create resolves a tag, refuses a
// version that does not exist, and stamps the hash, which the tables show.
// A plugin named with `--plugin` is read the same way, in the agent's
// organization beside `--agent`, since create takes its id; a plugin named
// with `--cases-from` is sent as written (an id, or a slug in the agent's
// organization, or org/slug), and the server matches it against the
// plugins a try loads. Vault slugs use the subject's organization. Every
// read is part of the start: its refusal exits 1, as create's does.
//
// The agent's own cases (its evals) run by default. Naming no source sends
// none, which runs them beside the default plugins. Naming plugins with
// `--cases-from` would run those alone, so the agent's evals are read
// (getByAgent) and, when it has them, named too. `--evals-version` names
// them at that version. `--without-agent-evals` leaves them out: with no
// `--cases-from` and evals to leave out, the default plugins are named
// instead (the compared plugin, else every plugin the agent's version
// attaches), and none to name is refused, since nothing would run.
//
// The eval run is sent with no name: the server names it by its id, which
// is short and unique, and a person tells eval runs apart by subject and
// start time.
//
// The load findings of the plugin `--plugin` names (a case file that does
// not parse) go to stderr before the eval run starts, each as the server
// relays it, on one line: its message already starts with the file's
// path. Under `--json` they go into Stigmer's `findings` field of the
// result document beside the format's, and a finding fails the exit code.
// `--json` writes the SDK's result document with the subject's slug, and
// `stillRunning: true` when the command could not cancel an eval run it
// stopped following.

import type { Agent } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import type { EvalRun } from "@stigmer/apis/ai/stigmer/agentic/evalrun/v1/api_pb";
import type { Plugin } from "@stigmer/apis/ai/stigmer/agentic/plugin/v1/api_pb";
import type { PluginWarning } from "@stigmer/apis/ai/stigmer/agentic/plugin/v1/status_pb";
import type { ApiResourceReference } from "@stigmer/apis/ai/stigmer/commons/apiresource/io_pb";
import { ApiResourceKind } from "@stigmer/apis/ai/stigmer/commons/apiresource/apiresourcekind/api_resource_kind_pb";
import {
  toResultDocument,
  type EvalRunCaseSourceInput,
  type EvalRunInput,
  type EvalRunResultDocument,
  type Stigmer,
} from "@stigmer/client";
import { requireOrganization } from "../../client/single-org.js";
import { classify, ExitCode, UsageError } from "../../errors/index.js";
import { CommandResult } from "../../output/command-result.js";
import { resolveAgent } from "../agent/resolve.js";
import { idPrefixOf, parseReference } from "../reference.js";
import { getAgentAtVersion } from "../version.js";
import { resolveRunVaults } from "../run/vaults.js";
import { asStartRefusal, runEval, type EvalIo } from "./follow.js";
import type { EvalRunOptions, EvalRunSubjectTarget } from "./options.js";
import { evalExitCode, oneLine, renderEvalReport, type EvalExit } from "./report.js";

export { CALL_DEADLINE_MS, POLL_INTERVAL_MS, POLL_RETRY_BUDGET_MS } from "./follow.js";

/** The commands that set the organization a slug is read in, when none is set. */
const SET_ORG_WITH = ["stigmer config context set --org <org>", "stigmer eval run --org <org> ..."] as const;

/** A problem reading a plugin's suite, as the result document carries it. */
interface ResultFinding {
  /** The finding's kind, such as `eval-case-invalid`. */
  readonly kind: string;
  /** The plugin-relative file it is about; empty for the suite as a whole. */
  readonly path: string;
  /** The sentence, which starts with the path. */
  readonly message: string;
}

/** The result document the command writes: the SDK's, with the named plugin's load findings. */
interface CliResultDocument extends EvalRunResultDocument {
  readonly findings: readonly ResultFinding[];
  /**
   * Present, and true, only when the command stopped following the eval
   * run and could not cancel it: it may still be running and spending.
   */
  readonly stillRunning?: true;
}

/** What the eval run is about, read: the subject and the spec fields that name it. */
interface ResolvedSubject {
  /** The subject's slug, for the output. */
  readonly slug: string;
  /** What the eval run runs on, for `Started <id> on <on>.` */
  readonly on: string;
  /** Where to cancel an eval run whose start went unanswered. */
  readonly cancelElsewhere: string;
  /** The plugin `--plugin` named, whose load findings the command reports. */
  readonly named?: Plugin;
  readonly vaults: readonly ApiResourceReference[];
  /** The create's subject fields. */
  readonly input: Pick<
    EvalRunInput,
    "org" | "agentId" | "agentVersion" | "pluginId" | "pluginDigest" | "comparedPluginId" | "cases"
  >;
}

/** Runs `stigmer eval run` and returns the code to exit with. */
export async function runEvalRun(client: Stigmer, org: string, options: EvalRunOptions, io: EvalIo): Promise<EvalExit> {
  const quiet = options.json.kind !== "none";
  const subject = await resolveSubject(client, org, options).catch(asStartRefusal);
  const findings = subject.named?.status?.evals?.findings ?? [];
  if (!quiet) {
    for (const finding of findings) io.stderr.write(`evals: ${oneLine(finding.message)}\n`);
  }
  return runEval(
    client,
    {
      cancelElsewhere: subject.cancelElsewhere,
      on: subject.on,
      create: () => startEvalRun(client, subject, options),
      report: (evalRun, interrupted, stillRunning) =>
        renderEvalReport(evalRun, {
          subjectSlug: subject.slug,
          interrupted,
          durationSeconds: toResultDocument(evalRun, { interrupted, nowMs: io.now() }).durationSeconds,
          stillRunning,
        }),
      document: (evalRun, interrupted, stillRunning) =>
        documentOf(evalRun, subject.slug, findings, interrupted, io.now(), stillRunning),
      exitCode: (evalRun, interrupted) => evalExitCode(evalRun, { interrupted, loadFindings: findings.length }),
    },
    options,
    io,
  );
}

/** Cancels an eval run and says what happened. */
export async function cancelEvalRun(client: Stigmer, id: string): Promise<CommandResult> {
  const cancelled = await client.evalrun.cancel(id);
  const finished = cancelled.status?.triesFinished ?? 0;
  const total = cancelled.status?.triesTotal ?? 0;
  return CommandResult.success(`Cancelled ${id}: tries in flight stop; ${finished} of ${total} tries had finished.`).withData({
    evalRunId: id,
    triesFinished: finished,
    triesTotal: total,
  });
}

async function resolveSubject(client: Stigmer, org: string, options: EvalRunOptions): Promise<ResolvedSubject> {
  const subject = options.subject;
  if (subject.kind === "plugin") {
    const plugin = await resolvePlugin(client, subject.plugin.ref, org);
    const pluginOrg = plugin.metadata?.org ?? "";
    const slug = plugin.metadata?.slug || plugin.metadata?.name || subject.plugin.ref;
    return {
      slug,
      on: slug,
      cancelElsewhere: "cancel it from the plugin's Evals tab in the console",
      named: plugin,
      vaults: await resolveRunVaults(client, options.vaults, pluginOrg),
      input: { org: pluginOrg, pluginId: plugin.metadata?.id ?? "", pluginDigest: subject.plugin.digest },
    };
  }
  const agent = await resolveAgent(client, subject.agent.ref, org, SET_ORG_WITH);
  const agentOrg = agent.metadata?.org ?? "";
  const slug = agent.metadata?.slug || agent.metadata?.name || subject.agent.ref;
  const compared = subject.compared === "" ? undefined : await resolvePlugin(client, subject.compared, agentOrg);
  const on = subject.agent.version === "" ? slug : `${slug}@${subject.agent.version}`;
  return {
    slug,
    on: compared === undefined ? on : `${on} with and without ${compared.metadata?.slug || subject.compared}`,
    cancelElsewhere: "cancel it from the agent's Quality tab, under Runs, in the console",
    ...(compared !== undefined && { named: compared }),
    vaults: await resolveRunVaults(client, options.vaults, agentOrg),
    input: {
      org: agentOrg,
      agentId: agent.metadata?.id ?? "",
      agentVersion: subject.agent.version,
      comparedPluginId: compared?.metadata?.id ?? "",
      cases: await caseSourcesOf(client, agent, subject, compared),
    },
  };
}

/** The agent subject, as options.ts reads it. */
type AgentSubject = Extract<EvalRunSubjectTarget, { readonly kind: "agent" }>;

/** Whose cases the create names (the module header): none for the server's default, else each source. */
async function caseSourcesOf(
  client: Stigmer,
  agent: Agent,
  subject: AgentSubject,
  compared: Plugin | undefined,
): Promise<EvalRunCaseSourceInput[]> {
  const agentOrg = agent.metadata?.org ?? "";
  const agentId = agent.metadata?.id ?? "";
  const plugins = subject.casesFrom.map((ref) => caseSourceOf(ref, agentOrg));
  const choice = subject.agentEvals;
  if (choice.kind === "version") {
    return [...plugins, { agentEvals: { version: choice.version } }];
  }
  if (choice.kind === "default") {
    if (plugins.length === 0) return [];
    return (await hasAgentEvals(client, agentId)) ? [...plugins, { agentEvals: {} }] : plugins;
  }
  if (plugins.length > 0 || !(await hasAgentEvals(client, agentId))) return plugins;
  const defaults =
    compared !== undefined
      ? [{ plugin: { org: "", slug: "", id: compared.metadata?.id ?? "" } }]
      : (await agentAtVersion(client, agent, subject.agent.version)).spec?.plugins.map((ref) => ({
          plugin: { org: ref.org, slug: ref.slug, id: ref.id },
        })) ?? [];
  if (defaults.length === 0) {
    throw new UsageError(
      "--without-agent-evals leaves nothing to run: the agent attaches no plugin with cases of its own. " +
        "Compare one with --plugin, or drop --without-agent-evals",
    );
  }
  return defaults;
}

/** Whether the agent keeps evals: getByAgent answers NotFound when it has none. */
async function hasAgentEvals(client: Stigmer, agentId: string): Promise<boolean> {
  try {
    await client.eval.getByAgent({ agent: { id: agentId } });
    return true;
  } catch (error) {
    if (classify(error)?.exitCode === ExitCode.NotFound) return false;
    throw error;
  }
}

/** The agent at the eval run's version, whose plugins a try loads; the one read when no version is named. */
async function agentAtVersion(client: Stigmer, agent: Agent, version: string): Promise<Agent> {
  if (version === "") return agent;
  return getAgentAtVersion(client, agent.metadata?.org ?? "", agent.metadata?.slug ?? "", version);
}

async function resolvePlugin(client: Stigmer, ref: string, org: string): Promise<Plugin> {
  const parsed = parseReference(ref, org, idPrefixOf(ApiResourceKind.plugin));
  if (parsed.kind === "id") {
    return client.plugin.get(parsed.id);
  }
  await requireOrganization(client, parsed.org, SET_ORG_WITH);
  return client.plugin.getByReference({ org: parsed.org, slug: parsed.slug });
}

/** A `--cases-from` reference as the create's case source: by id, or by slug in its organization. */
function caseSourceOf(ref: string, agentOrg: string): EvalRunCaseSourceInput {
  const parsed = parseReference(ref, agentOrg, idPrefixOf(ApiResourceKind.plugin));
  return parsed.kind === "id"
    ? { plugin: { org: "", slug: "", id: parsed.id } }
    : { plugin: { org: parsed.org, slug: parsed.slug } };
}

async function startEvalRun(client: Stigmer, subject: ResolvedSubject, options: EvalRunOptions): Promise<EvalRun> {
  try {
    return await client.evalrun.create({
      name: "",
      ...subject.input,
      ...(subject.vaults.length > 0 && {
        vaults: subject.vaults.map(({ org, slug }) => ({ org, slug })),
      }),
      targets: [...options.targets],
      runs: options.runs,
      ablation: options.ablation,
      ...(options.threshold !== undefined && { threshold: options.threshold }),
      caseGlob: options.caseGlob,
      caseTags: [...options.caseTags],
      judgeModel: options.judgeModel,
      maxCostUsd: options.maxCostUsd,
      concurrency: options.concurrency,
      allowTools: [...options.allowTools],
      realMcpServers: options.realMcpServers,
      allowRealServers: options.allowRealServers,
      skipScaffold: options.skipScaffold,
    });
  } catch (error) {
    return asStartRefusal(error);
  }
}

function documentOf(
  evalRun: EvalRun,
  subjectSlug: string,
  findings: readonly PluginWarning[],
  interrupted: boolean,
  nowMs: number,
  stillRunning: boolean,
): CliResultDocument {
  return {
    ...toResultDocument(evalRun, { interrupted, nowMs, subjectSlug }),
    findings: findings.map((finding) => ({ kind: finding.kind, path: finding.path, message: finding.message })),
    ...(stillRunning && { stillRunning: true as const }),
  };
}
