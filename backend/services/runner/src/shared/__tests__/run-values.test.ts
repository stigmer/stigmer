/**
 * Pins how a turn receives its values (run-values.ts): the fetch's answer
 * kept per declarer (a tool's group keyed by its plugin and its server's
 * name there, a plugin's hook values by plugin id), a repository's token matched by its entry's name and
 * URL together, a refusal the person fixes kept apart from every other
 * failure with the Stigmer reason it carries (SIGN_IN_NOT_RENEWED for a
 * sign-in that cannot be renewed), and the turn's credential presented on the fetch with no
 * fallback to a read without one.
 */
import { create } from "@bufbuild/protobuf";
import { Code, ConnectError } from "@connectrpc/connect";
import { ExecutionValuesSchema } from "@stigmer/apis/ai/stigmer/agentic/vault/v1/values_pb";
import { ErrorInfoSchema } from "@stigmer/apis/google/rpc/error_details_pb";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { mockStigmerClient } from "../../__test-utils__/mock-client.js";
import {
  fetchRunValues,
  fetchTurnValues,
  repositoryTokenFor,
  RunValuesRefusedError,
  runValuesOf,
  SIGN_IN_NOT_RENEWED_REASON,
  toolValuesKey,
} from "../run-values.js";

const ANSWER = create(ExecutionValuesSchema, {
  agent: { AGENT_KEY: "agent-secret", LOG_LEVEL: "debug" },
  tools: [
    { pluginId: "plg_linear", server: "api", url: "https://mcp.linear.app/mcp", values: { LINEAR_TOKEN: "lin" } },
    { pluginId: "plg_other", server: "api", url: "", values: { OTHER_TOKEN: "oth" } },
    { agentId: "plg_other", server: "api", url: "https://zd.example.com/mcp", values: { ZD_KEY: "zd" } },
  ],
  plugins: [{ pluginId: "plg_linear", values: { HOOK_KEY: "hook" } }],
  repositories: [{ name: "app", url: "https://github.com/acme/app.git", token: "ghp_app" }],
});

beforeEach(() => {
  vi.spyOn(console, "log").mockImplementation(() => {});
});

describe("runValuesOf", () => {
  it("keeps each declarer's values in its own group", () => {
    const values = runValuesOf(ANSWER);
    expect(values.agent).toEqual({ AGENT_KEY: "agent-secret", LOG_LEVEL: "debug" });
    expect(values.tools.get(toolValuesKey("plugin", "plg_linear", "api"))).toEqual({ url: "https://mcp.linear.app/mcp", values: { LINEAR_TOKEN: "lin" } });
    expect(values.tools.get(toolValuesKey("plugin", "plg_other", "api")), "a same-named server of another plugin is its own group").toEqual({
      url: "",
      values: { OTHER_TOKEN: "oth" },
    });
    expect(values.tools.get(toolValuesKey("agent", "plg_other", "api")), "an agent's own server is its own group, even under a plugin's id").toEqual({
      url: "https://zd.example.com/mcp",
      values: { ZD_KEY: "zd" },
    });
    expect([...values.plugins]).toEqual([["plg_linear", { HOOK_KEY: "hook" }]]);
    expect(values.repositories).toEqual([{ name: "app", url: "https://github.com/acme/app.git", token: "ghp_app" }]);
  });
});

describe("toolValuesKey", () => {
  it("keeps a plugin and a server name apart, whatever either holds", () => {
    expect(toolValuesKey("plugin", "plg_a", "b_c")).not.toBe(toolValuesKey("plugin", "plg_a_b", "c"));
    expect(toolValuesKey("plugin", "x", "s")).not.toBe(toolValuesKey("agent", "x", "s"));
  });
});

describe("repositoryTokenFor", () => {
  it("matches a repository by its name and URL together, never by one alone", () => {
    const repositories = runValuesOf(ANSWER).repositories;
    expect(repositoryTokenFor(repositories, "app", "https://github.com/acme/app.git")).toBe("ghp_app");
    expect(repositoryTokenFor(repositories, "app", "https://github.com/acme/other.git")).toBeUndefined();
    expect(repositoryTokenFor(repositories, "web", "https://github.com/acme/app.git")).toBeUndefined();
  });
});

describe("fetchRunValues", () => {
  it("presents the token it is given and answers the values per declarer", async () => {
    const client = mockStigmerClient({ fetchExecutionValues: vi.fn().mockResolvedValue(ANSWER) });

    const values = await fetchRunValues(client, "run_1", "scoped");

    expect(client.fetchExecutionValues).toHaveBeenCalledWith("run_1", "scoped");
    expect(values.tools.size).toBe(3);
    expect(values.plugins.size).toBe(1);
  });

  it("keeps a refusal the person fixes apart, carrying the server's sentence", async () => {
    const client = mockStigmerClient({
      fetchExecutionValues: vi.fn().mockRejectedValue(
        new ConnectError("LINEAR_TOKEN for Linear is gone from vault 'Support': fix it and recover", Code.FailedPrecondition),
      ),
    });

    const failure = fetchRunValues(client, "run_1");
    await expect(failure).rejects.toBeInstanceOf(RunValuesRefusedError);
    await expect(failure).rejects.toThrow("LINEAR_TOKEN for Linear is gone from vault 'Support': fix it and recover");
  });

  it("keeps the reason a refusal carries, so a sign-in that cannot be renewed is told apart", async () => {
    const refusal = new ConnectError(
      "the sign-in for https://mcp.linear.app/mcp in My vault could not be renewed: it has expired. Sign in again, then list the tools again",
      Code.FailedPrecondition,
      undefined,
      [{ desc: ErrorInfoSchema, value: create(ErrorInfoSchema, { reason: SIGN_IN_NOT_RENEWED_REASON, domain: "stigmer.ai" }) }],
    );
    const client = mockStigmerClient({ fetchExecutionValues: vi.fn().mockRejectedValue(refusal) });

    const failure = await fetchRunValues(client, "run_1").catch((err: unknown) => err);
    expect(failure).toBeInstanceOf(RunValuesRefusedError);
    expect((failure as RunValuesRefusedError).reason).toBe("SIGN_IN_NOT_RENEWED");
    expect((failure as RunValuesRefusedError).message).toContain("could not be renewed");
  });

  it("keeps no reason from a refusal that carries none, or another domain's", async () => {
    const foreign = new ConnectError("refused", Code.FailedPrecondition, undefined, [
      { desc: ErrorInfoSchema, value: create(ErrorInfoSchema, { reason: SIGN_IN_NOT_RENEWED_REASON, domain: "example.com" }) },
    ]);
    for (const refusal of [new ConnectError("refused", Code.FailedPrecondition), foreign]) {
      const client = mockStigmerClient({ fetchExecutionValues: vi.fn().mockRejectedValue(refusal) });
      const failure = await fetchRunValues(client, "run_1").catch((err: unknown) => err);
      expect((failure as RunValuesRefusedError).reason).toBeUndefined();
    }
  });

  it("propagates every other failure as it is: a refused credential is the platform's", async () => {
    const denied = new ConnectError("not bound to this execution", Code.PermissionDenied);
    const client = mockStigmerClient({ fetchExecutionValues: vi.fn().mockRejectedValue(denied) });

    await expect(fetchRunValues(client, "run_1")).rejects.toBe(denied);
  });
});

describe("fetchTurnValues", () => {
  it("presents the turn's own credential on the fetch", async () => {
    const client = mockStigmerClient({
      acquireScopedRunnerToken: vi.fn().mockResolvedValue("run-credential"),
      fetchExecutionValues: vi.fn().mockResolvedValue(ANSWER),
    });

    await fetchTurnValues(client, "run_1");

    expect(client.acquireScopedRunnerToken).toHaveBeenCalledWith({ agentExecutionId: "run_1" });
    expect(client.fetchExecutionValues).toHaveBeenCalledWith("run_1", "run-credential");
  });

  it("fetches nothing when no credential can be had: there is no read without one", async () => {
    const client = mockStigmerClient({
      acquireScopedRunnerToken: vi.fn().mockRejectedValue(new Error("Server minted no scoped runner token")),
    });

    await expect(fetchTurnValues(client, "run_1")).rejects.toThrow("Server minted no scoped runner token");
    expect(client.fetchExecutionValues).not.toHaveBeenCalled();
  });
});
