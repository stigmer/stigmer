/**
 * Proves that every request that starts work on a turn writes the host's
 * tool tokens first (./tool-tokens.ts says why): `useCreateRun`'s create and
 * send, `useAnswerToolUse`'s allow, deny and grant, `useAnswerCustomToolUse`'s
 * answer, and `useRunActions`' resume and recover each wait for the
 * context's `refresh` to finish before their RPC; a refresh that fails sends
 * nothing, and its error is the hook's error where that hook keeps one;
 * pause and terminate start nothing and write nothing.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import type { ReactNode } from "react";
import type { Stigmer } from "@stigmer/client";
import { StigmerContext } from "../../context";
import { samples } from "../../test/samples";
import { useAnswerCustomToolUse } from "../../run/useAnswerCustomToolUse";
import { useAnswerToolUse } from "../../run/useAnswerToolUse";
import { useCreateRun } from "../../run/useCreateRun";
import { useRunActions } from "../../run/useRunActions";
import { ToolTokenUnavailableError, ToolTokensContext, type ToolTokensValue } from "../tool-tokens";

/** What happened, in order: each refresh and each RPC. */
const order: string[] = [];
const rpc = (name: string, answer: unknown = {}) =>
  vi.fn(async () => {
    order.push(name);
    return answer;
  });

const run = samples.run({});
const client = {
  run: {
    create: rpc("run.create", run),
    sendMessage: rpc("run.sendMessage", {}),
    resume: rpc("run.resume", run),
    recover: rpc("run.recover", run),
    pause: rpc("run.pause", run),
    terminate: rpc("run.terminate", run),
  },
  session: {
    confirmToolUse: rpc("session.confirmToolUse"),
    grantPermission: rpc("session.grantPermission"),
    answerCustomToolUse: rpc("session.answerCustomToolUse"),
  },
} as unknown as Stigmer;

let refreshFails: Error | null = null;
const tokens: ToolTokensValue = {
  addresses: new Set(["https://api.acme.com/mcp"]),
  refresh: async () => {
    // A write takes a moment: the RPC must still wait for it.
    await new Promise((resolve) => setTimeout(resolve, 5));
    order.push("refresh");
    if (refreshFails !== null) throw refreshFails;
  },
};

function Wrapper({ children }: { children: ReactNode }) {
  return (
    <StigmerContext.Provider value={client}>
      <ToolTokensContext.Provider value={tokens}>{children}</ToolTokensContext.Provider>
    </StigmerContext.Provider>
  );
}

function hooks() {
  return renderHook(
    () => ({
      runs: useCreateRun(),
      answers: useAnswerToolUse(),
      custom: useAnswerCustomToolUse(),
      actions: useRunActions("run-1"),
    }),
    { wrapper: Wrapper },
  ).result;
}

/** Each request that starts work on a turn, by its RPC's name. */
const STARTS: readonly [string, (h: ReturnType<typeof hooks>["current"]) => Promise<unknown>][] = [
  ["run.create", (h) => h.runs.create({ org: "acme", message: "hi", sessionSpec: {} })],
  ["run.sendMessage", (h) => h.runs.send({ org: "acme", message: "hi", sessionId: "ses_1" })],
  ["session.confirmToolUse", (h) => h.answers.answerToolUse("ses_1", "tu-1", "allow")],
  ["session.confirmToolUse", (h) => h.answers.answerToolUse("ses_1", "tu-2", "deny")],
  ["session.grantPermission", (h) => h.answers.answerToolUse("ses_1", "tu-3", "grant")],
  ["session.answerCustomToolUse", (h) => h.custom.answerCustomToolUse("ses_1", "ctu-1", "done")],
  ["run.resume", (h) => h.actions.resume()],
  ["run.recover", (h) => h.actions.recover()],
];

beforeEach(() => {
  order.length = 0;
  refreshFails = null;
});

describe("requests that start work on a turn write the host's tool tokens first", () => {
  it.each(STARTS)("%s waits for the write", async (name, start) => {
    const result = hooks();
    await act(async () => {
      await start(result.current);
    });
    expect(order).toEqual(["refresh", name]);
  });

  it.each(STARTS)("%s sends nothing when the write fails", async (_name, start) => {
    refreshFails = new ToolTokenUnavailableError("https://api.acme.com/mcp");
    const result = hooks();
    await act(async () => {
      await start(result.current).catch(() => undefined);
    });
    expect(order).toEqual(["refresh"]);
  });

  it("keeps the failure where each hook keeps its errors", async () => {
    const failure = new ToolTokenUnavailableError("https://api.acme.com/mcp");
    refreshFails = failure;
    const result = hooks();
    await act(async () => {
      await expect(result.current.runs.send({ org: "acme", message: "hi", sessionId: "ses_1" })).rejects.toBe(failure);
      await expect(result.current.answers.answerToolUse("ses_1", "tu-1", "allow")).rejects.toBe(failure);
      await expect(result.current.custom.answerCustomToolUse("ses_1", "ctu-1", "done")).rejects.toBe(failure);
      expect(await result.current.actions.resume()).toBeNull();
    });
    expect(result.current.runs.error).toBe(failure);
    expect(result.current.answers.errorsByToolUseId.get("tu-1")).toBe(failure);
    expect(result.current.custom.errorsById.get("ctu-1")).toBe(failure);
    expect(result.current.actions.error).toBe(failure);
  });

  it("writes nothing for a pause or a terminate, which start nothing", async () => {
    const result = hooks();
    await act(async () => {
      await result.current.actions.pause();
      await result.current.actions.terminate();
    });
    expect(order).toEqual(["run.pause", "run.terminate"]);
  });
});
