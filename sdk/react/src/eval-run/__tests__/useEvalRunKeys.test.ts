/**
 * Pins what Run evals' Keys row says of a setup state (`owedBy`): the keys
 * and sign-ins no picked vault holds (an optional key never), that a run
 * the picked vaults serve still declares keys, that an agent needing none
 * doesn't, and that nothing is said while it is judged; and its sentence
 * (`missingKeysWords`) for one, two and three things owed.
 */
import { describe, expect, it } from "vitest";
import type { AgentSetupState } from "../../agent/useAgentSetup.js";
import { missingKeysWords, owedBy } from "../useEvalRunKeys.js";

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
    expect(owedBy(state)).toEqual({ declares: true, missing: ["LEDGER_API_TOKEN", "a sign-in to erp"] });
  });

  it("says a run the picked vaults serve still declares keys, and one needing none doesn't", () => {
    const saved = { status: "ready", agentRef: REF, agentName: "", resolution: { mode: "saved" }, error: null } as AgentSetupState;
    const direct = { status: "ready", agentRef: REF, agentName: "", resolution: { mode: "direct" }, error: null } as AgentSetupState;
    expect(owedBy(saved)).toEqual({ declares: true, missing: [] });
    expect(owedBy(direct)).toEqual({ declares: false, missing: [] });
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
