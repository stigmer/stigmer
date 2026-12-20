// `get eval --agent <agent>`: an agent's test cases at a version, and the
// versions they have had. The title names whose evals they are (the agent,
// by its name, then where it lives); the summary gives the version shown
// (its short digest, tag and message, the current version's digest when it
// is an older one, how many cases it holds and the MCP servers its mocks
// stand in for); then its cases, each with its directory, its tags and why
// it does not run yet when it does not; what the version could not read;
// and the history, newest first, each version with its short digest, its
// tag, when and by whom it was pushed, and its message
// (apis/ai/stigmer/agentic/eval/v1/status.proto, io.proto).
//
// The agent and the history are read beside the resource (`related`), by
// the agent id the evals carry; one that could not be read is left unsaid,
// never guessed. json and yaml stay the whole resource.

import { AgentSchema } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import { EvalVersionEntrySchema } from "@stigmer/apis/ai/stigmer/agentic/eval/v1/io_pb";
import { protoToJsonValue } from "../../output/index.js";
import { asObject, instant, type JsonObject, obj, str } from "../render.js";
import { shortVersionHash } from "../version.js";
import type { KindView, Related, Section, Title, ViewContext } from "./view.js";
import { located } from "./view.js";
import { objects, strings } from "./words.js";

/** The most versions the view lists: one page of the history, newest first. */
export const EVAL_VERSIONS_SHOWN = 20;

export const evalView: KindView = {
  title: titleOf,
  sections: (json, ctx) => {
    const metadata = obj(json, "metadata");
    const spec = obj(json, "spec");
    const status = obj(json, "status");
    const digest = str(status, "digest");
    const cases = status["case_count"];
    return [
      {
        fields: [
          ["Version", shortVersionHash(digest)],
          ["Tag", str(spec, "tag")],
          ["Message", str(obj(metadata, "version"), "message")],
          ["Current", currentVersion(digest, ctx)],
          ["Cases", typeof cases === "number" ? String(cases) : "0"],
          ["Mocks", strings(status["mock_servers"]).join(", ")],
        ],
      },
      { title: "Cases", rows: objects(status["cases"]).map(caseRow) },
      {
        title: "Findings",
        lines: objects(status["findings"]).map(
          (finding) => `- ${str(finding, "message")}`,
        ),
      },
      {
        title: "Versions",
        rows: (ctx.evalVersions?.entries ?? []).map(versionRow),
        ...(ctx.evalVersions?.more === true && {
          more: `The newest ${EVAL_VERSIONS_SHOWN} versions are shown.`,
        }),
      },
    ] satisfies Section[];
  },
  related: async (client, json) => {
    const agentId = str(obj(json, "spec"), "agent_id");
    if (agentId === "") return {};
    const [agent, versions] = await Promise.allSettled([
      client.agent.get(agentId),
      client.eval.listVersions({
        agent: { id: agentId },
        pageSize: EVAL_VERSIONS_SHOWN,
      }),
    ]);
    const related: { -readonly [K in keyof Related]: Related[K] } = {};
    if (agent.status === "fulfilled")
      related.evalAgent = asObject(protoToJsonValue(AgentSchema, agent.value));
    if (versions.status === "fulfilled") {
      related.evalVersions = {
        entries: versions.value.entries.map((entry) =>
          asObject(protoToJsonValue(EvalVersionEntrySchema, entry)),
        ),
        more: versions.value.nextPageToken !== "",
      };
    }
    return related;
  },
};

/** "<agent>'s evals", then where the agent lives; by the agent id the evals carry when the agent was not read. */
function titleOf(json: JsonObject, ctx: ViewContext): Title {
  const agent = ctx.evalAgent;
  if (agent === undefined) {
    const agentId = str(obj(json, "spec"), "agent_id");
    return { name: agentId === "" ? "Evals" : `${agentId}'s evals`, ref: "" };
  }
  const metadata = obj(agent, "metadata");
  const slug = str(metadata, "slug");
  const name = str(metadata, "name") || slug || str(metadata, "id");
  return { name: `${name}'s evals`, ref: located(metadata, slug, ctx) };
}

/** The current version's short digest, when the version shown is an older one and the history was read. */
function currentVersion(shown: string, ctx: ViewContext): string | undefined {
  const current = (ctx.evalVersions?.entries ?? []).find(
    (entry) => entry["is_current"] === true,
  );
  const digest = current === undefined ? "" : str(current, "digest");
  return digest === "" || digest === shown
    ? undefined
    : shortVersionHash(digest);
}

/** A case: its name, then its directory when that differs, its tags, and why it does not run yet. */
function caseRow(evalCase: JsonObject): string[] {
  const name = str(evalCase, "case_name");
  const path = str(evalCase, "path");
  const tags = strings(evalCase["case_tags"]);
  const unsupported = str(evalCase, "unsupported");
  const detail = [
    path !== "" && path !== name ? path : "",
    tags.length > 0 ? `[${tags.join(", ")}]` : "",
    unsupported !== "" ? `not run yet: ${unsupported}` : "",
  ].filter((part) => part !== "");
  return [name, detail.join("  ")];
}

/** A version: its short digest (marked when current), tag, when and by whom it was pushed, and its message. */
function versionRow(entry: JsonObject): string[] {
  const digest = shortVersionHash(str(entry, "digest"));
  const by = obj(entry, "pushed_by");
  return [
    entry["is_current"] === true ? `${digest} (current)` : digest,
    str(entry, "tag"),
    instant(str(entry, "pushed_at")) ?? "",
    str(by, "display_name") || str(by, "email") || str(by, "id"),
    str(entry, "message"),
  ];
}
