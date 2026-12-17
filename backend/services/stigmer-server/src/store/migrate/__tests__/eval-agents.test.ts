/**
 * Pins the matcher that links evals pushed before `EvalSpec.agent_id`
 * existed to their agent (../eval-agents.ts), over rows built with the live
 * types: who each eval belongs to (by name, by its eval runs, none when the
 * runs split or the agent is gone, one set per agent with name matches
 * first, an accepted deletion left to the purge), how eval runs count (a
 * plugin's run splits an eval, a stamp with no eval id counts nothing, a
 * run row that does not decode is left out and named), that a linked row keeps
 * every other field it held, that a second run links nothing, that a row
 * which does not decode is reported and left, and that the release before
 * the field reads a linked row and writes it back with the link intact.
 * The chains' own tests run the same scenario through SQL.
 */
import {
  clone,
  create,
  createFileRegistry,
  fromBinary,
  toBinary,
} from "@bufbuild/protobuf";
import type { DescMessage } from "@bufbuild/protobuf";
import { FileDescriptorProtoSchema } from "@bufbuild/protobuf/wkt";
import { describe, expect, it, vi } from "vitest";

import {
  EvalSchema,
  file_ai_stigmer_agentic_eval_v1_api,
} from "@stigmer/apis/ai/stigmer/agentic/eval/v1/api_pb";
import { file_ai_stigmer_agentic_eval_v1_spec } from "@stigmer/apis/ai/stigmer/agentic/eval/v1/spec_pb";

import type { StoreLogger } from "../../logger.js";
import { matchEvalAgents, reportEvalAgents } from "../eval-agents.js";
import type { EvalAgentRows, StoredRow } from "../eval-agents.js";

import {
  LINKED,
  REVIEWER,
  SCENARIO,
  UNLINKED,
  WRITER,
  evalRow,
  evalRunRow,
  liveAgentNames,
  pluginEvalRunRow,
} from "./eval-agents-fixtures.js";

function scenarioRows(
  evals: ReadonlyArray<StoredRow> = SCENARIO.evals,
): EvalAgentRows {
  return {
    evals,
    agentNames: liveAgentNames(),
    evalRuns: SCENARIO.evalRuns,
    purging: new Set(
      SCENARIO.deletions
        .filter((row) => row.phase === "accepted")
        .map((row) => row.org),
    ),
  };
}

/** The evals as stored after the match's links are written. */
function afterLinks(rows: EvalAgentRows): StoredRow[] {
  const { links } = matchEvalAgents(rows);
  const written = new Map(links.map((link) => [link.eval.id, link.write]));
  return rows.evals.map((row) => ({
    id: row.id,
    data: written.get(row.id) ?? row.data,
  }));
}

describe("matchEvalAgents", () => {
  it("links each eval to the agent it belongs to, and leaves the rest", () => {
    const match = matchEvalAgents(scenarioRows());
    const linked = Object.fromEntries(
      match.links.map((link) => [link.eval.id, link.agentId]),
    );
    expect(linked).toEqual(
      Object.fromEntries(
        Object.entries(LINKED).filter(([, agentId]) => agentId !== ""),
      ),
    );
    expect(match.unlinked).toEqual(UNLINKED);
  });

  it("keeps every other field a linked row held", () => {
    for (const row of afterLinks(scenarioRows())) {
      const before = fromBinary(
        EvalSchema,
        SCENARIO.evals.find((e) => e.id === row.id)!.data,
      );
      const after = fromBinary(EvalSchema, row.data);
      expect(after.spec?.agentId).toBe(LINKED[row.id]);
      after.spec!.agentId = "";
      expect(after).toEqual(before);
    }
  });

  it("links nothing on a second run, and names the same evals", () => {
    const rerun = matchEvalAgents(scenarioRows(afterLinks(scenarioRows())));
    expect(rerun.links).toEqual([]);
    expect(rerun.unlinked).toEqual(UNLINKED);
  });

  it("leaves an agent its evals already linked, whatever the order of creation", () => {
    // The linked eval is created after the one named for the same agent.
    const rows = scenarioRows([
      evalRow("evs_00aa", "acme", "reviewer-evals"),
      evalRow("evs_99zz", "acme", "anything", { agentId: REVIEWER }),
    ]);
    const match = matchEvalAgents(rows);
    expect(match.links).toEqual([]);
    expect(match.unlinked.map((row) => [row.id, row.reason])).toEqual([
      ["evs_00aa", "its agent has evals"],
    ]);
  });

  it("gives an agent the first eval in creation order when two match by the same arm", () => {
    const rows: EvalAgentRows = {
      ...scenarioRows([
        evalRow("evs_02bb", "acme", "later"),
        evalRow("evs_02aa", "acme", "earlier"),
      ]),
      evalRuns: [
        evalRunRow("evr_09", "acme", WRITER, ["evs_02aa", "evs_02bb"]),
      ],
    };
    const match = matchEvalAgents(rows);
    expect(match.links.map((link) => link.eval.id)).toEqual(["evs_02aa"]);
    expect(match.unlinked.map((row) => row.id)).toEqual(["evs_02bb"]);
  });

  it("does not link by runs to an agent of another organization", () => {
    const rows: EvalAgentRows = {
      ...scenarioRows([evalRow("evs_03aa", "other", "nightly")]),
      evalRuns: [evalRunRow("evr_03", "other", WRITER, ["evs_03aa"])],
    };
    expect(matchEvalAgents(rows).links).toEqual([]);
  });

  it("counts a plugin's run, so an eval also run by a plugin is no agent's alone", () => {
    const rows: EvalAgentRows = {
      ...scenarioRows([evalRow("evs_06aa", "acme", "mixed")]),
      evalRuns: [
        evalRunRow("evr_06aa", "acme", WRITER, ["evs_06aa"]),
        pluginEvalRunRow("evr_06bb", "acme", "plg_01jf", ["evs_06aa"]),
      ],
    };
    const match = matchEvalAgents(rows);
    expect(match.links).toEqual([]);
    expect(match.unlinked.map((row) => [row.id, row.reason])).toEqual([
      ["evs_06aa", "no agent found"],
    ]);
  });

  it("counts nothing for a stamp that names no eval", () => {
    const rows: EvalAgentRows = {
      ...scenarioRows([evalRow("", "acme", "blank")]),
      evalRuns: [evalRunRow("evr_07aa", "acme", WRITER, [""])],
    };
    const match = matchEvalAgents(rows);
    expect(match.links).toEqual([]);
    expect(match.unlinked.map((row) => row.reason)).toEqual(["no agent found"]);
  });

  it("leaves out an eval run row that does not decode, and names it", () => {
    const rows: EvalAgentRows = {
      ...scenarioRows([evalRow("evs_08aa", "acme", "nightly")]),
      evalRuns: [
        evalRunRow("evr_08aa", "acme", WRITER, ["evs_08aa"]),
        { id: "evr_08bb", data: new Uint8Array([0xff, 0xff, 0xff]) },
      ],
    };
    const match = matchEvalAgents(rows);
    expect(match.links.map((link) => [link.eval.id, link.agentId])).toEqual([
      ["evs_08aa", WRITER],
    ]);
    expect(match.unreadableEvalRuns).toEqual(["evr_08bb"]);
  });

  it("reports a row that does not decode and leaves it", () => {
    const broken: StoredRow = {
      id: "evs_04aa",
      data: new Uint8Array([0xff, 0xff, 0xff]),
    };
    const match = matchEvalAgents(scenarioRows([broken]));
    expect(match.links).toEqual([]);
    expect(match.unlinked).toEqual([
      { org: "", slug: "", id: "evs_04aa", digest: "", reason: "unreadable" },
    ]);
  });

  it("writes a row the release before the field reads and writes back with the link intact", () => {
    const previous = previousReleaseEvalSchema();
    const specField = previous.fields.find((field) => field.name === "spec");
    expect(
      specField?.fieldKind === "message"
        ? specField.message.fields.map((field) => field.name)
        : [],
    ).toEqual(["tag"]);
    const [linked] = afterLinks(
      scenarioRows([evalRow("evs_05aa", "acme", "reviewer-evals")]),
    );
    const read = fromBinary(previous, linked!.data);
    const rewritten = fromBinary(EvalSchema, toBinary(previous, read));
    expect(rewritten.spec?.agentId).toBe(REVIEWER);
    expect(rewritten.spec?.tag).toBe("stable");
  });
});

describe("reportEvalAgents", () => {
  it("logs the linked count and one capped warning with each unlinked eval's digest", () => {
    const logger = {
      debug: vi.fn(),
      info: vi.fn(),
      warn: vi.fn(),
    } satisfies StoreLogger;
    const many = Array.from({ length: 12 }, (_, index) => ({
      ...UNLINKED[0],
      id: `evs_${index}`,
    }));
    reportEvalAgents(logger, 3, many);
    expect(logger.info).toHaveBeenCalledWith("evals linked to their agent", {
      count: 3,
    });
    expect(logger.warn).toHaveBeenCalledTimes(1);
    const [, fields] = logger.warn.mock.calls[0]!;
    expect(fields).toMatchObject({ count: 12 });
    expect((fields as { sample: unknown[] }).sample).toHaveLength(10);
  });

  it("names the eval run rows it could not read in a warning of their own", () => {
    const logger = {
      debug: vi.fn(),
      info: vi.fn(),
      warn: vi.fn(),
    } satisfies StoreLogger;
    reportEvalAgents(logger, 1, [], ["evr_08bb"]);
    expect(logger.warn).toHaveBeenCalledTimes(1);
    expect(logger.warn).toHaveBeenCalledWith(
      "eval runs that could not be read were left out of linking evals by their runs",
      { count: 1, sample: ["evr_08bb"] },
    );
  });

  it("logs nothing when there was nothing to link", () => {
    const logger = {
      debug: vi.fn(),
      info: vi.fn(),
      warn: vi.fn(),
    } satisfies StoreLogger;
    reportEvalAgents(logger, 0, []);
    expect(logger.info).not.toHaveBeenCalled();
    expect(logger.warn).not.toHaveBeenCalled();
  });
});

/**
 * The Eval message as the release before `EvalSpec.agent_id` compiled it:
 * the live file descriptors with the field taken out of EvalSpec.
 */
function previousReleaseEvalSchema(): DescMessage {
  const spec = file_ai_stigmer_agentic_eval_v1_spec;
  const specProto = clone(FileDescriptorProtoSchema, spec.proto);
  for (const message of specProto.messageType) {
    if (message.name === "EvalSpec") {
      message.field = message.field.filter(
        (field) => field.name !== "agent_id",
      );
    }
  }
  const api = file_ai_stigmer_agentic_eval_v1_api;
  const live = new Map(
    [...api.dependencies, ...spec.dependencies].map((file) => [
      `${file.name}.proto`,
      file,
    ]),
  );
  const registry = createFileRegistry(api.proto, (name) =>
    name === `${spec.name}.proto` ? specProto : live.get(name),
  );
  const message = registry.getMessage(EvalSchema.typeName);
  if (message === undefined) {
    throw new Error("the previous release's Eval did not build");
  }
  return message;
}
