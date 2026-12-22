// Tests for NewAgentTaken, the answer when a new agent's name is taken by
// one the person can see: it says who made that agent only as far as the
// server knows it, never a blank "made it", and offers the next free name.

import { describe, it, expect, afterEach } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { create } from "@bufbuild/protobuf";
import { AgentSchema } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import { NewAgentTaken } from "../NewAgentTaken";

afterEach(cleanup);

function holder(createdBy?: { displayName?: string; email?: string }) {
  return create(AgentSchema, {
    metadata: {
      org: "org_acme",
      slug: "ledger-reviewer",
      name: "Ledger reviewer",
    },
    status: { audit: { specAudit: { createdBy } } },
  });
}

function panelText(agent: ReturnType<typeof holder>): string {
  render(
    <NewAgentTaken
      orgName="Acme"
      agent={agent}
      nextName="Ledger reviewer 2"
      onUseNext={() => undefined}
    />,
  );
  return screen.getByRole("alert").textContent ?? "";
}

describe("NewAgentTaken — a maker with no date", () => {
  it("names the maker without a when", () => {
    expect(panelText(holder({ displayName: "Ada Lovelace" }))).toContain(
      "Acme already has Ledger reviewer. Ada Lovelace made it. Nothing about it changed.",
    );
  });

  it("names the maker by email when it has no name", () => {
    expect(panelText(holder({ email: "ada@example.com" }))).toContain(
      "ada@example.com made it.",
    );
  });

  it("says nothing about who made it when the server doesn't know", () => {
    const text = panelText(holder());
    expect(text).toContain(
      "Acme already has Ledger reviewer. Nothing about it changed.",
    );
    expect(text).not.toContain("made it");
  });
});
