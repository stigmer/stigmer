// Contract for the model key step `stigmer up` runs (stigmer#3036): which key
// it checks and where, when it asks, what it says, and what it saves.
//
//   - It checks the key the runner will send: the saved one, or an exported
//     ANTHROPIC_API_KEY, which wins; on the key route against Anthropic, and
//     through a gateway against the gateway. A gateway with no key, a cloud
//     backend or the proxy is not checked.
//   - On a terminal it asks when no key is set (and one would serve), or when
//     the saved key is rejected; it says why and where to get a key first,
//     asks again after a rejection, and saves an accepted or unanswered key.
//   - When the shell already holds an OpenAI or Google key, it says so, and
//     that Enter goes on without an Anthropic one, before it asks.
//   - It never prompts over an exported key, and never off a terminal.
//
// The config, the prompt and the check are replaced; nothing is written to
// disk and nothing is dialled.

import { describe, expect, it } from "vitest";
import type { Config } from "../../config/config.js";
import { readLlm, setLlm } from "../llm-config.js";
import type { KeyCheck } from "../key-check.js";
import {
  anthropicKeyTarget,
  ENV_KEY_REJECTED,
  KEY_CHECKING_SAVED,
  KEY_QUESTION,
  KEY_REASON_LINES,
  STANDALONE_NO_MODEL_KEY,
  type KeyStepDeps,
  modelKeyStep,
} from "../model-key-step.js";

interface Harness {
  readonly deps: KeyStepDeps;
  readonly said: () => string;
  readonly asked: string[];
  readonly checked: Array<{ key: string; baseUrl: string }>;
  readonly saved: Config[];
}

function harness(options: {
  env?: NodeJS.ProcessEnv;
  interactive?: boolean;
  standalone?: boolean;
  savedKey?: string;
  answers?: string[];
  checks?: Record<string, KeyCheck>;
}): Harness {
  let config: Config = { backend: { local: {} } };
  if (options.savedKey !== undefined) config = setLlm(config, { provider: "anthropic", api_key: options.savedKey });
  const answers = [...(options.answers ?? [])];
  let said = "";
  const asked: string[] = [];
  const checked: Array<{ key: string; baseUrl: string }> = [];
  const saved: Config[] = [];
  return {
    deps: {
      env: options.env ?? {},
      interactive: options.interactive ?? false,
      standalone: options.standalone ?? false,
      loadConfig: () => config,
      saveConfig: (next) => {
        saved.push(next);
        config = next;
      },
      promptSecret: async (question) => {
        asked.push(question);
        return answers.shift() ?? "";
      },
      write: (text) => {
        said += text;
      },
      check: async (key, baseUrl) => {
        checked.push({ key, baseUrl });
        return options.checks?.[key] ?? "accepted";
      },
    },
    said: () => said,
    asked,
    checked,
    saved,
  };
}

const GATEWAY = "http://127.0.0.1:4100";

describe("anthropicKeyTarget", () => {
  it("is Anthropic's own API for a key, and the gateway for a gateway with a key", () => {
    expect(anthropicKeyTarget({ ANTHROPIC_API_KEY: "k" })).toEqual({ baseUrl: "" });
    expect(anthropicKeyTarget({ ANTHROPIC_API_KEY: "k", ANTHROPIC_BASE_URL: GATEWAY })).toEqual({ baseUrl: GATEWAY });
  });

  it("is nothing Stigmer can judge for no key, a keyless gateway, a cloud backend or the proxy", () => {
    expect(anthropicKeyTarget({})).toBeNull();
    expect(anthropicKeyTarget({ ANTHROPIC_BASE_URL: GATEWAY })).toBeNull();
    expect(anthropicKeyTarget({ ANTHROPIC_API_KEY: "k", STIGMER_ANTHROPIC_BACKEND: "vertex", CLOUD_ML_REGION: "us" })).toBeNull();
    expect(anthropicKeyTarget({ ANTHROPIC_API_KEY: "k", STIGMER_PROXY_ENDPOINT: "http://proxy" })).toBeNull();
  });
});

describe("modelKeyStep — off a terminal", () => {
  it("checks the saved key and reports the answer, asking nothing", async () => {
    const h = harness({ savedKey: "sk-ant-saved", checks: { "sk-ant-saved": "rejected" } });
    expect(await modelKeyStep(h.deps)).toEqual({ check: "rejected", fromEnvironment: false });
    expect(h.checked).toEqual([{ key: "sk-ant-saved", baseUrl: "" }]);
    expect(h.asked).toEqual([]);
    expect(h.said()).toBe("");
  });

  it("checks an exported key, which wins over the saved one, against the gateway it goes to", async () => {
    const h = harness({
      env: { ANTHROPIC_API_KEY: "sk-ant-exported", ANTHROPIC_BASE_URL: GATEWAY },
      savedKey: "sk-ant-saved",
      checks: { "sk-ant-exported": "unchecked" },
    });
    expect(await modelKeyStep(h.deps)).toEqual({ check: "unchecked", fromEnvironment: true });
    expect(h.checked).toEqual([{ key: "sk-ant-exported", baseUrl: GATEWAY }]);
  });

  it("checks nothing and asks nothing when there is no key", async () => {
    const h = harness({});
    expect(await modelKeyStep(h.deps)).toBeUndefined();
    expect(h.checked).toEqual([]);
    expect(h.asked).toEqual([]);
  });
});

describe("CLI-17 stigmer up checks the model key before calling it ready, and on a terminal asks again when it is rejected", () => {
  it("asks a person with no key why first, checks the answer and saves it", async () => {
    const h = harness({ interactive: true, answers: ["sk-ant-new"] });
    expect(await modelKeyStep(h.deps)).toEqual({ check: "accepted", fromEnvironment: false });
    expect(h.said()).toContain(KEY_REASON_LINES.join("\n"));
    expect(h.said()).toContain("https://console.anthropic.com/settings/keys");
    expect(h.said()).toContain("Checking with Anthropic… ✓ accepted");
    expect(h.said()).toContain("Saved for this computer's agents.");
    expect(h.asked).toEqual([KEY_QUESTION]);
    expect(readLlm(h.saved[0]!)).toEqual({ provider: "anthropic", api_key: "sk-ant-new" });
  });

  it("says a saved key was rejected, asks again after each rejection, and saves the key Anthropic takes", async () => {
    const h = harness({
      interactive: true,
      savedKey: "sk-ant-old",
      answers: ["sk-ant-typo", "sk-ant-right"],
      checks: { "sk-ant-old": "rejected", "sk-ant-typo": "rejected" },
    });
    expect(await modelKeyStep(h.deps)).toEqual({ check: "accepted", fromEnvironment: false });
    expect(h.said()).toContain("Anthropic rejected the saved key.");
    expect(h.said()).toContain(
      "✗ Anthropic rejected this key. Check that it is a valid, active API key, then paste it again, or press Enter to skip.",
    );
    expect(h.asked).toHaveLength(2);
    expect(h.saved).toHaveLength(1);
    expect(readLlm(h.saved[0]!)?.api_key).toBe("sk-ant-right");
  });

  it("saves a key Anthropic did not answer for, and says so", async () => {
    const h = harness({ interactive: true, answers: ["sk-ant-quiet"], checks: { "sk-ant-quiet": "unchecked" } });
    expect(await modelKeyStep(h.deps)).toEqual({ check: "unchecked", fromEnvironment: false });
    expect(h.said()).toContain("Anthropic didn't answer, so the key is saved but not checked.");
    expect(readLlm(h.saved[0]!)?.api_key).toBe("sk-ant-quiet");
  });

  it("keeps a rejected saved key when the person presses Enter, and reports it rejected", async () => {
    const h = harness({ interactive: true, savedKey: "sk-ant-old", answers: [""], checks: { "sk-ant-old": "rejected" } });
    expect(await modelKeyStep(h.deps)).toEqual({ check: "rejected", fromEnvironment: false });
    expect(h.saved).toEqual([]);
  });

  it("skips on Enter with no key, saving and checking nothing", async () => {
    const h = harness({ interactive: true, answers: [""] });
    expect(await modelKeyStep(h.deps)).toBeUndefined();
    expect(h.saved).toEqual([]);
    expect(h.checked).toEqual([]);
  });

  it("says first which other provider's key the shell holds and what it runs, then still asks", async () => {
    const google = harness({ interactive: true, env: { GEMINI_API_KEY: "g-key" }, answers: [""] });
    expect(await modelKeyStep(google.deps)).toBeUndefined();
    const found =
      "Your Google key is set, so agents that name a Gemini model can run.\n" +
      "Agents that name no model use Claude: add an Anthropic key, or press Enter to go on without one.\n";
    expect(google.said()).toBe(`\n${found}\n${KEY_REASON_LINES.join("\n")}\n\n`);
    expect(google.said()).not.toContain("g-key");
    expect(google.asked).toEqual([KEY_QUESTION]);

    const both = harness({ interactive: true, env: { GEMINI_API_KEY: "g-key", OPENAI_API_KEY: "o-key" }, answers: [""] });
    await modelKeyStep(both.deps);
    expect(both.said()).toContain("Your OpenAI and Google keys are set, so agents that name an OpenAI or Gemini model can run.");

    const none = harness({ interactive: true, answers: [""] });
    await modelKeyStep(none.deps);
    expect(none.said()).not.toContain("Agents that name no model");
  });

  it("never prompts over an exported key Anthropic rejects: one line says what to do", async () => {
    const h = harness({ interactive: true, env: { ANTHROPIC_API_KEY: "sk-ant-bad" }, checks: { "sk-ant-bad": "rejected" } });
    expect(await modelKeyStep(h.deps)).toEqual({ check: "rejected", fromEnvironment: true });
    expect(h.asked).toEqual([]);
    expect(h.said()).toBe(`${KEY_CHECKING_SAVED}${ENV_KEY_REJECTED}\n`);
  });

  it("asks nothing where a key would not serve: a cloud backend or the proxy", async () => {
    const vertex = harness({ interactive: true, env: { STIGMER_ANTHROPIC_BACKEND: "vertex", CLOUD_ML_REGION: "us" } });
    expect(await modelKeyStep(vertex.deps)).toBeUndefined();
    const proxy = harness({ interactive: true, env: { STIGMER_PROXY_ENDPOINT: "http://proxy" } });
    expect(await modelKeyStep(proxy.deps)).toBeUndefined();
    expect([...vertex.asked, ...proxy.asked]).toEqual([]);
  });

  it("asks nothing behind a keyless gateway, which already reaches Anthropic", async () => {
    const h = harness({ interactive: true, env: { ANTHROPIC_BASE_URL: GATEWAY } });
    expect(await modelKeyStep(h.deps)).toBeUndefined();
    expect(h.asked).toEqual([]);
    expect(h.checked).toEqual([]);
  });

  it("checks a pasted key against the gateway the shell set", async () => {
    const h = harness({
      interactive: true,
      env: { ANTHROPIC_BASE_URL: GATEWAY },
      savedKey: "sk-ant-old",
      answers: ["sk-ant-new"],
      checks: { "sk-ant-old": "rejected" },
    });
    await modelKeyStep(h.deps);
    expect(h.checked).toEqual([
      { key: "sk-ant-old", baseUrl: GATEWAY },
      { key: "sk-ant-new", baseUrl: GATEWAY },
    ]);
  });

  it("says on a terminal that it is checking a key already set, before the wait", async () => {
    const h = harness({ interactive: true, savedKey: "sk-ant-saved" });
    expect(await modelKeyStep(h.deps)).toEqual({ check: "accepted", fromEnvironment: false });
    expect(h.said()).toBe(KEY_CHECKING_SAVED);
  });
});

describe("modelKeyStep — under --standalone", () => {
  it("asks nothing and saves nothing where it would ask, and says to export ANTHROPIC_API_KEY", async () => {
    const h = harness({ interactive: true, standalone: true, answers: ["sk-ant-new"] });
    expect(await modelKeyStep(h.deps)).toBeUndefined();
    expect(h.asked).toEqual([]);
    expect(h.saved).toEqual([]);
    expect(h.checked).toEqual([]);
    expect(h.said()).toBe(`${STANDALONE_NO_MODEL_KEY}\n`);
  });

  it("still checks an exported key and reports it, asking and saving nothing", async () => {
    const h = harness({
      interactive: true,
      standalone: true,
      env: { ANTHROPIC_API_KEY: "sk-ant-exported" },
      checks: { "sk-ant-exported": "accepted" },
    });
    expect(await modelKeyStep(h.deps)).toEqual({ check: "accepted", fromEnvironment: true });
    expect(h.checked).toEqual([{ key: "sk-ant-exported", baseUrl: "" }]);
    expect(h.asked).toEqual([]);
    expect(h.saved).toEqual([]);
    expect(h.said()).toBe(KEY_CHECKING_SAVED);
  });
});
