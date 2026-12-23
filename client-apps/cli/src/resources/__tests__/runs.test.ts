// Unit tests for the run helpers behind `get run`, `list runs` and the `runs`
// group: the run-ID check (reference.ts, over the run kind's prefix), the
// single-run read, the cursor-paged list read
// with the organization it scopes to, one agent's runs read by the agent's
// id once its reference resolves, the list table (friendly phase label, a
// dash for an unset field), and the human phase labels. Reads run against a
// client double that records what it was asked.

import { create, isMessage, type Message } from "@bufbuild/protobuf";
import { RunSchema } from "@stigmer/apis/ai/stigmer/agentic/run/v1/api_pb";
import { RunPhase } from "@stigmer/apis/ai/stigmer/agentic/run/v1/enum_pb";
import { RunListSchema } from "@stigmer/apis/ai/stigmer/agentic/run/v1/io_pb";
import type { ListRunsByAgentRequest, ListRunsRequest } from "@stigmer/apis/ai/stigmer/agentic/run/v1/io_pb";
import { AgentSchema } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import type { Stigmer } from "@stigmer/client";
import { describe, expect, it } from "vitest";
import { isRunId } from "../reference.js";
import { renderListMessage } from "../render.js";
import {
  formatAgentPhase,
  getRun,
  isRunAlias,
  isTerminalAgentPhase,
  listOrgRuns,
  listRunsOfAgent,
  renderRunList,
} from "../runs.js";

describe("isRunId", () => {
  it.each([
    ["run_01ARZ3NDEKTSV4RRFFQ69G5FAV", true],
    // A run id is "run_…"; "run-…" is an agent slug.
    ["run-01ARZ3NDEKTSV4RRFFQ69G5FAV", false],
    ["run-nightly-report", false],
    ["run_", true],
    ["RUN_run", false], // case-sensitive
    ["agt_abc", false], // different kind
    ["runner", false], // a word that starts with the prefix is no id
  ])("%j -> %s", (ref, expected) => {
    expect(isRunId(ref)).toBe(expected);
  });
});

describe("isRunAlias", () => {
  it.each([
    ["run", true],
    ["runs", true],
    ["  Runs  ", true],
    ["execution", false],
    ["executions", false],
    ["exec", false],
    ["agent", false],
    ["session", false],
  ])("%j -> %s", (type, expected) => {
    expect(isRunAlias(type)).toBe(expected);
  });
});

describe("renderRunList", () => {
  const list = create(RunListSchema, {
    entries: [
      create(RunSchema, {
        metadata: { id: "run_1" },
        status: {
          agentId: "agt_1",
          phase: RunPhase.RUN_IN_PROGRESS,
          startedAt: "2026-03-01T10:00:00Z",
        },
      }),
      // Nothing recorded yet: every unset column is a dash.
      create(RunSchema, { metadata: { id: "run_2" } }),
    ],
  });
  const result = { schema: RunListSchema, message: list };

  it("renders the full list envelope as protojson for json", () => {
    const json = JSON.parse(renderRunList(result, "json"));
    expect(json.entries[0].metadata.id).toBe("run_1");
  });

  it("renders a table with a friendly phase label", () => {
    const table = renderRunList(result, "table");
    expect(table).toContain("AGENT");
    // The agent column is the agent the turn ran, as the server recorded it.
    expect(table).toMatch(/run_1\s+agt_1\s+in-progress\s+2026-03-01T10:00:00Z/);
  });

  it("renders a dash for an unset agent, phase and start", () => {
    expect(renderRunList(result, "table")).toMatch(/run_2\s+-\s+-\s+-/);
  });

  it("explains that an empty list may hide private user runs", () => {
    const empty = { schema: RunListSchema, message: create(RunListSchema, { entries: [] }) };
    expect(renderRunList(empty, "table")).toBe(
      "\nNo runs found that you can see (nothing may have run, and an app's users' runs are private to them).\n\n",
    );
  });

  it("keeps the default empty message for tables without emptyMessage", () => {
    const empty = create(RunListSchema, { entries: [] });
    const otherTable = { resourceName: "items", headers: ["ID"], row: () => [] };
    expect(renderListMessage(RunListSchema, empty, "table", otherTable)).toBe("\nNo items found\n\n");
  });
});

/** Two list pages, recording each request. */
function listingClient(): {
  client: Stigmer;
  agentRequests: ListRunsRequest[];
} {
  const agentRequests: ListRunsRequest[] = [];
  const page = <T>(entries: T[], token: string) => ({ entries, nextPageToken: token });
  const client = {
    run: {
      list: async (req: ListRunsRequest) => {
        agentRequests.push(req);
        return req.pageToken === ""
          ? page([create(RunSchema, { metadata: { id: "run_1" } })], "p2")
          : page([create(RunSchema, { metadata: { id: "run_2" } })], "");
      },
      get: async (id: string) => create(RunSchema, { metadata: { id } }),
    },
  } as unknown as Stigmer;
  return { client, agentRequests };
}

/** The run ids a run read or list result holds, in order. */
function runIds(message: Message): string[] {
  if (isMessage(message, RunListSchema)) return message.entries.map((e) => e.metadata?.id ?? "");
  if (isMessage(message, RunSchema)) return [message.metadata?.id ?? ""];
  throw new Error(`not a run message: ${message.$typeName}`);
}

describe("getRun", () => {
  it("reads a run through the run controller, with its schema", async () => {
    const { client } = listingClient();
    const result = await getRun(client, "run_9");
    expect(result.schema).toBe(RunSchema);
    expect(runIds(result.message)).toEqual(["run_9"]);
  });
});

describe("listOrgRuns", () => {
  it("reads run pages until the limit, scoped to the organization", async () => {
    const { client, agentRequests } = listingClient();
    const result = await listOrgRuns(client, 2, "acme");
    expect(result.schema).toBe(RunListSchema);
    expect(runIds(result.message)).toEqual(["run_1", "run_2"]);
    expect(agentRequests.map((r) => [r.pageSize, r.pageToken, r.org])).toEqual([
      [2, "", "acme"],
      [1, "p2", "acme"],
    ]);
  });

  it("stops at the limit and names no organization by default", async () => {
    const { client, agentRequests } = listingClient();
    const result = await listOrgRuns(client, 1);
    expect(runIds(result.message)).toEqual(["run_1"]);
    expect(agentRequests.map((r) => r.org)).toEqual([""]);
  });
});

describe("listRunsOfAgent", () => {
  it("resolves the agent in the organization and pages its runs by its id, with the labels", async () => {
    const lookups: Array<{ org: string; slug: string }> = [];
    const requests: ListRunsByAgentRequest[] = [];
    const client = {
      agent: {
        getByReference: async (ref: { org: string; slug: string }) => {
          lookups.push(ref);
          return create(AgentSchema, { metadata: { id: "agt_inv", org: "org_acme", slug: ref.slug } });
        },
      },
      run: {
        listByAgent: async (req: ListRunsByAgentRequest) => {
          requests.push(req);
          return req.pageToken === ""
            ? { entries: [create(RunSchema, { metadata: { id: "run_new" } })], nextPageToken: "p2" }
            : { entries: [create(RunSchema, { metadata: { id: "run_old" } })], nextPageToken: "" };
        },
      },
    } as unknown as Stigmer;

    const result = await listRunsOfAgent(client, 5, "invoice-checker", "acme", { team: "ops" });
    expect(lookups).toEqual([{ org: "acme", slug: "invoice-checker" }]);
    expect(requests.map((r) => [r.agentId, r.pageSize, r.pageToken, r.labels])).toEqual([
      ["agt_inv", 5, "", { team: "ops" }],
      ["agt_inv", 4, "p2", { team: "ops" }],
    ]);
    expect(runIds(result.message)).toEqual(["run_new", "run_old"]);
  });
});

describe("formatAgentPhase", () => {
  it.each([
    [RunPhase.RUN_PENDING, "pending"],
    [RunPhase.RUN_IN_PROGRESS, "running"],
    [RunPhase.RUN_WAITING_FOR_APPROVAL, "awaiting-approval"],
    [RunPhase.RUN_PAUSED, "paused"],
    [RunPhase.RUN_COMPLETED, "completed"],
    [RunPhase.RUN_FAILED, "failed"],
    [RunPhase.RUN_CANCELLED, "cancelled"],
    [RunPhase.RUN_TERMINATED, "terminated"],
    [RunPhase.RUN_PHASE_UNSPECIFIED, "unknown"],
  ])("%s -> %s", (phase, expected) => {
    expect(formatAgentPhase(phase)).toBe(expected);
  });
});

describe("isTerminalAgentPhase", () => {
  it.each([
    [RunPhase.RUN_COMPLETED, true],
    [RunPhase.RUN_FAILED, true],
    [RunPhase.RUN_CANCELLED, true],
    [RunPhase.RUN_TERMINATED, true],
    [RunPhase.RUN_IN_PROGRESS, false],
    [RunPhase.RUN_PAUSED, false],
    [RunPhase.RUN_WAITING_FOR_APPROVAL, false],
  ])("%s -> %s", (phase, expected) => {
    expect(isTerminalAgentPhase(phase)).toBe(expected);
  });
});
