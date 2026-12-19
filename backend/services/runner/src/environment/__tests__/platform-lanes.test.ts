/**
 * Pins the server's copy of the hosts the runner itself reaches
 * (`stigmer-server/src/sandbox/runner-lanes.ts`) to the runner's own: a
 * sandbox whose Environment limits networking keeps those hosts open beside
 * its listed ones, so a copy that drifts from the runner's lanes closes a
 * host a turn needs: `ANTHROPIC_DEFAULT_ROOT` equals the root the runner's
 * terminate-mode Anthropic lane falls back to (`agent-proxy/lanes.ts`, read
 * from the file's text), `OPENAI_DEFAULT_ROOT` the runner's OpenAI default
 * (`shared/llm-backend.ts`, which every OpenAI caller in the runner reads),
 * and `GEMINI_DEFAULT_ROOT` the runner's Google endpoint
 * (`shared/google-transport.ts`, which has no base-URL override).
 *
 * The server module is loaded by URL, as `attach/__tests__/push.test.ts`
 * loads the server's naming module, so the runner's typecheck never follows
 * the server's imports.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";

import { GEMINI_API_ENDPOINT } from "../../shared/google-transport.js";
import { OPENAI_DEFAULT_BASE_URL } from "../../shared/llm-backend.js";

interface ServerRunnerLanes {
  readonly ANTHROPIC_DEFAULT_ROOT: string;
  readonly OPENAI_DEFAULT_ROOT: string;
  readonly GEMINI_DEFAULT_ROOT: string;
}

async function serverRunnerLanes(): Promise<ServerRunnerLanes> {
  const path = resolve(import.meta.dirname, "../../../../stigmer-server/src/sandbox/runner-lanes.ts");
  return (await import(pathToFileURL(path).href)) as ServerRunnerLanes;
}

function runnerSource(relative: string): string {
  return readFileSync(resolve(import.meta.dirname, "..", "..", relative), "utf8");
}

/** The literal a function in `agent-proxy/lanes.ts` falls back to. */
function laneDefault(fn: string, fallback: RegExp): string {
  const source = runnerSource("agent-proxy/lanes.ts");
  const start = source.indexOf(`function ${fn}(`);
  expect(start, `lanes.ts declares ${fn}`).toBeGreaterThanOrEqual(0);
  const body = source.slice(start, source.indexOf("\n}\n", start));
  const match = fallback.exec(body);
  expect(match, `${fn} falls back to a string literal`).not.toBeNull();
  return match![1]!;
}

describe("the server's copy of the runner's platform lanes", () => {
  it("names the runner's default Anthropic root", async () => {
    const { ANTHROPIC_DEFAULT_ROOT } = await serverRunnerLanes();
    expect(ANTHROPIC_DEFAULT_ROOT).toBe(laneDefault("anthropicBase", /\?\? "([^"]+)"/));
    expect(ANTHROPIC_DEFAULT_ROOT).toBe("https://api.anthropic.com");
  });

  it("names the runner's default OpenAI root", async () => {
    const { OPENAI_DEFAULT_ROOT } = await serverRunnerLanes();
    expect(OPENAI_DEFAULT_ROOT).toBe(OPENAI_DEFAULT_BASE_URL);
  });

  it("names the runner's Google root", async () => {
    const { GEMINI_DEFAULT_ROOT } = await serverRunnerLanes();
    expect(GEMINI_DEFAULT_ROOT).toBe(GEMINI_API_ENDPOINT);
  });
});
