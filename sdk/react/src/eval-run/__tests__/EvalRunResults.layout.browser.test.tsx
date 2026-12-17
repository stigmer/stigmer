import "../../../dist/styles.css";

import { create } from "@bufbuild/protobuf";
import { AgentSchema } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import type { Stigmer } from "@stigmer/client";
import { cleanup, render, screen } from "@testing-library/react";
import { page, userEvent } from "@vitest/browser/context";
import { afterEach, expect, it, vi } from "vitest";
import { StigmerProvider } from "../../provider.js";
import { EvalRunsTab } from "../EvalRunsTab.js";

import { agentEvalRunWith } from "./eval-fixture.agent.js";

afterEach(async () => {
  cleanup();
  await page.viewport(1280, 800);
});

it("keeps the eval title above the actions and each case name on one line", async () => {
  const width = 390;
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

  const { container } = render(
    <div style={{ width: width - 32 }}>
      <StigmerProvider client={client}>
        <EvalRunsTab agent={agent} onOpenPlugins={() => {}} />
      </StigmerProvider>
    </div>,
  );

  const action = await screen.findByRole("button", { name: "Download results" });
  const heading = action.closest("section")!.querySelector("h2, h3, h4")!;
  expect(heading.getBoundingClientRect().bottom).toBeLessThanOrEqual(action.getBoundingClientRect().top);
  const name = screen.getByRole("button", { name: "never-wrote-the-report" });
  await userEvent.hover(name);
  await vi.waitFor(() => {
    const outside = Array.from(document.body.children).filter((node) => node !== container);
    expect(outside.some((node) => node.textContent?.includes("never-wrote-the-report"))).toBe(true);
  }, { timeout: 3000 });
  await userEvent.unhover(name);
  expect(name.offsetHeight).toBeLessThanOrEqual(parseFloat(getComputedStyle(name).lineHeight) + 1);
});
