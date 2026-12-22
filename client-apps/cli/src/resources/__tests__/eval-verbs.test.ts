// Pins that an agent's evals have no verbs of their own beside the agent's:
// they are read, pushed and downloaded by the agent they belong to
// (commands/__tests__/eval-command.test.ts), so `stigmer list evals` and
// `stigmer delete eval` are refused before any call, and the generic
// reference read binds no getter for the kind (`get eval` is the
// `--agent` read in commands/get.ts).

import { ApiResourceKind } from "@stigmer/apis/ai/stigmer/commons/apiresource/apiresourcekind/api_resource_kind_pb";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { runCli, type TestHome, useTestHome } from "../../commands/__test-utils__/plugin-backend.js";
import { ExitCode } from "../../errors/index.js";
import { getterFor } from "../get-bindings.js";

// No server listens here: every refusal comes before a call.
const NO_SERVER = 1;

let home: TestHome;

beforeEach(() => {
  home = useTestHome(NO_SERVER);
});

afterEach(() => {
  home.restore();
});

describe("an agent's evals beside the generic verbs", () => {
  it.each([
    [["list", "evals"], "does not support 'list'"],
    [["delete", "eval", "support"], "does not support 'delete'"],
  ])("refuses %j before any call", async (args, message) => {
    const outcome = await runCli(args);
    expect(outcome.exitCode).toBe(ExitCode.Usage);
    expect(outcome.message).toContain(message);
  });

  it("binds no reference getter for the kind", () => {
    expect(getterFor(ApiResourceKind.eval)).toBeUndefined();
  });
});
