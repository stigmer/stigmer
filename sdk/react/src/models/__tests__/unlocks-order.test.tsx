/**
 * A provider card names the models a person adding a key came for
 * (stigmer#3631): the registry lists models alphabetically by id, so its
 * first five on Anthropic were the oldest. The card puts the registry's
 * featured models first and each family's newest first, held here on the
 * registry's Anthropic rows as they stand, and drawn so on the card.
 */

import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import { ProviderCard, unlocksOrder, type NamedModelReadiness } from "../hub/ProviderCard";
import { ORG_ID, fakeClient, readinessWrapper, server } from "./readiness-fixture";

afterEach(cleanup);

const missing = { state: "missing", scope: "organization" } as const;

/** The registry's Anthropic rows on one engine, in its own order, with its featured flags. */
const ANTHROPIC: NamedModelReadiness[] = [
  ["claude-fable-5", "Claude Fable 5", false],
  ["claude-fable-5.1", "Claude Fable 5.1", false],
  ["claude-fable-5.2", "Claude Fable 5.2", false],
  ["claude-haiku-4.5", "Claude Haiku 4.5", true],
  ["claude-opus-4.5", "Claude Opus 4.5", false],
  ["claude-opus-4.6", "Claude Opus 4.6", true],
  ["claude-opus-4.7", "Claude Opus 4.7", false],
  ["claude-opus-4.8", "Claude Opus 4.8", true],
  ["claude-opus-5", "Claude Opus 5", false],
  ["claude-opus-5.5", "Claude Opus 5.5", true],
  ["claude-sonnet-4.6", "Claude Sonnet 4.6", true],
  ["claude-sonnet-5", "Claude Sonnet 5", true],
  ["claude-sonnet-5.5", "Claude Sonnet 5.5", true],
].map(([modelId, displayName, featured]) => ({
  harness: "claude",
  modelId: modelId as string,
  provider: "anthropic",
  availability: missing,
  displayName: displayName as string,
  featured: featured as boolean,
}));

describe("unlocksOrder", () => {
  it("puts featured models first, each family's newest leading", () => {
    expect(unlocksOrder(ANTHROPIC).map((m) => m.displayName)).toEqual([
      "Claude Sonnet 5.5",
      "Claude Sonnet 5",
      "Claude Sonnet 4.6",
      "Claude Opus 5.5",
      "Claude Opus 4.8",
      "Claude Opus 4.6",
      "Claude Haiku 4.5",
      "Claude Opus 5",
      "Claude Opus 4.7",
      "Claude Opus 4.5",
      "Claude Fable 5.2",
      "Claude Fable 5.1",
      "Claude Fable 5",
    ]);
  });

  it("compares versions as numbers, and keeps a model with no featured flag after the featured ones", () => {
    const named = (displayName: string, featured?: boolean): NamedModelReadiness => ({
      harness: "stigmer",
      modelId: displayName,
      provider: "openai",
      availability: missing,
      displayName,
      ...(featured === undefined ? {} : { featured }),
    });
    expect(unlocksOrder([named("Model 4.9"), named("Model 4.10"), named("Other 1", true)]).map((m) => m.displayName)).toEqual([
      "Other 1",
      "Model 4.10",
      "Model 4.9",
    ]);
  });
});

describe("the card's Unlocks row", () => {
  it("names the newest five and counts the rest", () => {
    render(
      <ProviderCard org={ORG_ID} orgName="Acme Research" viewer={{ canManage: true, local: false }} report={{ provider: "anthropic", availability: missing }} models={ANTHROPIC} />,
      { wrapper: readinessWrapper(fakeClient(server()).client) },
    );
    const row = screen.getByText("Unlocks").parentElement as HTMLElement;
    expect(within(row).getAllByRole("listitem").map((item) => item.textContent)).toEqual([
      "Claude Sonnet 5.5",
      "Claude Sonnet 5",
      "Claude Sonnet 4.6",
      "Claude Opus 5.5",
      "Claude Opus 4.8",
      "and 8 more",
    ]);
  });
});
