/**
 * Pins what Run evals' Keys row says of a setup state (`owedBy`): the keys
 * and sign-ins no picked vault holds (an optional key never), that a run
 * the picked vaults serve still declares keys, that an agent needing none
 * doesn't, and that nothing is said while it is judged; and its sentence
 * (`missingKeysWords`) for one, two and three things owed; and what a
 * vault's row says it holds of what the agent needs (`heldWordsOf`): its
 * keys by name, a sign-in by the login saved at the server's address,
 * "no key this agent needs", and nothing for an agent needing none; and
 * that the hook keeps everything the agent needs, judged with no vault
 * picked, while a pick changes what is still missing.
 */
import { describe, expect, it, vi } from "vitest";
import { renderHook } from "@testing-library/react";
import type { AgentSetupState } from "../../agent/useAgentSetup.js";
import type { Vault } from "@stigmer/apis/ai/stigmer/agentic/vault/v1/api_pb";
import { heldWordsOf, missingKeysWords, owedBy, useEvalRunKeys } from "../useEvalRunKeys.js";

// The composer's rule, as the test sets it: what the agent owes over the vaults picked.
const setup = vi.hoisted(() => ({ state: { status: "idle", error: null } as unknown, resolveAgent: async () => {} }));
vi.mock("../../agent/useAgentSetup.js", () => ({ useAgentSetup: () => setup }));

const REF = { org: "org_acme", slug: "ledger-reviewer" };

describe("owedBy", () => {
  it("names the keys no picked vault holds, and the sign-ins, never an optional key", () => {
    const state = {
      status: "needsEnvVars",
      agentRef: REF,
      agentName: "Ledger reviewer",
      missingVariables: [
        { key: "LEDGER_API_TOKEN", isSecret: true },
        { key: "LEDGER_REGION", isSecret: false, optional: true },
      ],
      pendingSignIns: [{ name: "erp", address: "https://erp.example", home: {}, server: {} }],
      signInVaults: { kind: "nowhere", listed: [] },
      error: null,
    } as unknown as AgentSetupState;
    expect(owedBy(state)).toEqual({
      declares: true,
      missing: ["LEDGER_API_TOKEN", "a sign-in to erp"],
      owed: [{ words: "LEDGER_API_TOKEN", key: "LEDGER_API_TOKEN" }, { words: "a sign-in to erp", server: {} }],
    });
  });

  it("says a run the picked vaults serve still declares keys, and one needing none doesn't", () => {
    const saved = { status: "ready", agentRef: REF, agentName: "", resolution: { mode: "saved" }, error: null } as AgentSetupState;
    const direct = { status: "ready", agentRef: REF, agentName: "", resolution: { mode: "direct" }, error: null } as AgentSetupState;
    expect(owedBy(saved)).toEqual({ declares: true, missing: [], owed: [] });
    expect(owedBy(direct)).toEqual({ declares: false, missing: [], owed: [] });
  });

  it("says nothing while the agent and its vaults are read", () => {
    expect(owedBy({ status: "resolving", agentRef: REF, error: null } as AgentSetupState)).toBeUndefined();
    expect(owedBy({ status: "idle", error: null } as AgentSetupState)).toBeUndefined();
  });
});

describe("missingKeysWords", () => {
  it("names what is owed, and whether no picked vault holds it or them", () => {
    expect(missingKeysWords([])).toBe("");
    expect(missingKeysWords(["LEDGER_API_TOKEN"])).toBe("Needs LEDGER_API_TOKEN: no vault you picked holds it.");
    expect(missingKeysWords(["A", "B"])).toBe("Needs A and B: no vault you picked holds them.");
    expect(missingKeysWords(["A", "B", "a sign-in to erp"])).toBe("Needs A, B and a sign-in to erp: no vault you picked holds them.");
  });
});

describe("heldWordsOf", () => {
  const erp = { transport: { case: "http", value: { url: "https://erp.example/mcp" } } };
  const needs = [
    { words: "LEDGER_API_TOKEN", key: "LEDGER_API_TOKEN" },
    { words: "BANK_CLIENT_SECRET", key: "BANK_CLIENT_SECRET" },
    { words: "a sign-in to erp", server: erp as never },
  ];
  const vault = (secrets: readonly string[], connections: readonly string[] = []) =>
    ({
      spec: {
        secrets: Object.fromEntries(secrets.map((name) => [name, {}])),
        connections: Object.fromEntries(connections.map((address) => [address, {}])),
      },
    }) as unknown as Vault;

  it("says which of the agent's keys and sign-ins a vault holds, and when it holds none", () => {
    expect(heldWordsOf(vault(["LEDGER_API_TOKEN", "BANK_CLIENT_SECRET", "OTHER"], ["https://erp.example/mcp"]), needs)).toBe(
      "Holds LEDGER_API_TOKEN, BANK_CLIENT_SECRET and a sign-in to erp",
    );
    expect(heldWordsOf(vault(["LEDGER_API_TOKEN"]), needs)).toBe("Holds LEDGER_API_TOKEN");
    expect(heldWordsOf(vault(["OTHER"]), needs)).toBe("Holds no key this agent needs");
  });

  it("says nothing of a vault when the agent needs no key", () => {
    expect(heldWordsOf(vault(["LEDGER_API_TOKEN"]), [])).toBe("");
  });
});

describe("useEvalRunKeys", () => {
  const owing = (keys: readonly string[]) =>
    ({
      status: "needsEnvVars",
      agentRef: REF,
      agentName: "Ledger reviewer",
      missingVariables: keys.map((key) => ({ key, isSecret: true })),
      pendingSignIns: [],
      signInVaults: { kind: "nowhere", listed: [] },
      error: null,
    }) as unknown as AgentSetupState;

  it("knows nothing of what the agent needs before it is judged, and says why when it can't be read", () => {
    setup.state = { status: "resolving", agentRef: REF, error: null } as unknown as AgentSetupState;
    const { result, rerender } = renderHook(() => useEvalRunKeys(REF, []));
    expect([result.current.known, result.current.judging, result.current.declares, result.current.unread]).toEqual([false, true, false, null]);
    const down = new Error("the agent couldn't be read");
    setup.state = { status: "resolving", agentRef: REF, error: down } as unknown as AgentSetupState;
    rerender();
    expect([result.current.known, result.current.judging, result.current.unread]).toEqual([false, false, down]);
  });

  it("keeps what the agent needs, judged with no vault picked, while a pick changes what is missing", () => {
    setup.state = owing(["LEDGER_API_TOKEN", "BANK_CLIENT_SECRET"]);
    const { result, rerender } = renderHook(({ vaults }) => useEvalRunKeys(REF, vaults), { initialProps: { vaults: [] as { org: string; slug: string }[] } });
    expect(result.current.needs.map((need) => need.words)).toEqual(["LEDGER_API_TOKEN", "BANK_CLIENT_SECRET"]);
    setup.state = owing(["BANK_CLIENT_SECRET"]);
    rerender({ vaults: [{ org: "org_acme", slug: "ledger-keys" }] });
    expect(result.current.missing).toEqual(["BANK_CLIENT_SECRET"]);
    expect(result.current.needs.map((need) => need.words)).toEqual(["LEDGER_API_TOKEN", "BANK_CLIENT_SECRET"]);
    expect(result.current.declares).toBe(true);
    expect(result.current.known).toBe(true);
  });
});
