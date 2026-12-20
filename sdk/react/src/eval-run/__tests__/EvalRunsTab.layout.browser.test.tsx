// A long slug makes the first-eval command scroll horizontally at 390 px.
// This test verifies that Tab reaches the command and the arrow keys scroll it.
import "../../../dist/styles.css";

import { create } from "@bufbuild/protobuf";
import { AgentSchema } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import { StigmerError, type Stigmer } from "@stigmer/client";
import { cleanup, render, screen } from "@testing-library/react";
import { page, userEvent } from "@vitest/browser/context";
import { afterEach, expect, it } from "vitest";
import { StigmerProvider } from "../../provider.js";
import { EvalRunsTab } from "../EvalRunsTab.js";

import { agentEvalRunWith } from "./eval-fixture.agent.js";

afterEach(async () => {
  cleanup();
  await page.viewport(1280, 800);
});

it("lets the keyboard scroll the first-eval command for a long slug at 390 px", async () => {
  const slug = "customer-support-triage-and-incident-escalation";
  const agent = create(AgentSchema, {
    metadata: { id: "agt_support", org: "org_acme", slug },
  });
  const emptyPage = async () => ({ entries: [], nextPageToken: "" });
  const client = {
    baseUrl: "https://example.test",
    getAuthCredential: async () => null,
    eval: {
      getByAgent: async () => {
        throw new StigmerError("not-found", "the agent has no evals", 5);
      },
    },
    evalrun: { listByAgent: emptyPage },
    agent: { listVersions: emptyPage },
    grant: { checkMyPermission: async () => ({ isAuthorized: false }) },
  } as unknown as Stigmer;

  render(
    <div style={{ width: 390 }}>
      <StigmerProvider client={client}>
        <EvalRunsTab agent={agent} onOpenPlugins={() => {}} />
      </StigmerProvider>
    </div>,
  );

  const command = `stigmer push eval evals --agent ${slug}`;
  const code = await screen.findByText((_, element) => element?.textContent === command, { selector: "code" });
  expect(code.scrollWidth).toBeGreaterThan(code.clientWidth);
  expect(code.scrollLeft).toBe(0);

  screen.getByRole("button", { name: "The agent's plugins" }).focus();
  await userEvent.tab();
  expect(document.activeElement).toBe(code);
  expect(screen.getByRole("region", { name: "Eval push command" })).toBe(code);

  await userEvent.keyboard("{ArrowRight}");
  await expect.poll(() => code.scrollLeft).toBeGreaterThan(0);
});

it("leaves room below the selected past run", async () => {
  const width = 1440;
  await page.viewport(width, 844);
  const run = agentEvalRunWith([{ slug: "ledger", cases: [{ name: "never-wrote-the-report", score: 0 }] }]);
  const agent = create(AgentSchema, {
    metadata: { id: "agt_support", org: "org_acme", slug: "variance-reporter" },
  });
  const emptyPage = async () => ({ entries: [], nextPageToken: "" });
  const client = {
    baseUrl: "https://example.test",
    getAuthCredential: async () => null,
    eval: { list: emptyPage },
    evalrun: { listByAgent: async () => ({ entries: [run], nextPageToken: "" }), get: async () => run },
    agent: { listVersions: emptyPage },
    grant: { checkMyPermission: async () => ({ isAuthorized: false }) },
  } as unknown as Stigmer;

  render(
    <div style={{ width: width - 32 }}>
      <StigmerProvider client={client}>
        <EvalRunsTab agent={agent} onOpenPlugins={() => {}} />
      </StigmerProvider>
    </div>,
  );

  const list = await screen.findByRole("list", { name: "Past eval runs" });
  const selected = list.querySelector("button[aria-current=true]")!;
  const card = list.closest("section")!;
  expect(card.getBoundingClientRect().bottom - selected.getBoundingClientRect().bottom).toBeGreaterThan(4);
});
