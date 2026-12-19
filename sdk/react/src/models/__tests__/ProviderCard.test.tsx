/**
 * One provider card on its own, for the standings the hub's suite does not
 * reach through a server: a provider this build does not know, missing from
 * a laptop's runner (it says so, with no command to copy); a provider that
 * unlocks no model (no models row); a provider served while the key list
 * cannot be read (it says whose key serves, the parent's unnamed one
 * included); a key on an endpoint that is not a full address (shown as
 * saved); who saved a key, by name, else email, else nobody, never the
 * account id; the check's words for a value newer than this build (none);
 * where to get a key, on every face where the reader adds one and no other;
 * and the card that stands before a run (`prominent`): the key form open,
 * where to get a key beside the closed endpoint link, and no models it
 * unlocks.
 */
import { describe, it, expect, afterEach } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import { ProviderKeyCheck } from "@stigmer/apis/ai/stigmer/billing/providerkey/v1/api_pb";
import { ProviderCard, checkWords, type NamedModelReadiness, type ProviderCardProps } from "../hub/ProviderCard";
import { ORG_ID, fakeClient, readinessWrapper, server, storedKey } from "./readiness-fixture";

afterEach(cleanup);

function renderCard(props: Partial<ProviderCardProps> & Pick<ProviderCardProps, "report">) {
  const calls = fakeClient(server());
  render(
    <ProviderCard org={ORG_ID} orgName="Acme Research" viewer={{ canManage: true, local: false }} models={[]} {...props} />,
    { wrapper: readinessWrapper(calls.client) },
  );
  return screen.getByRole("article");
}

describe("ProviderCard", () => {
  it("says a laptop's runner has no key for a provider this build does not know, with nothing to copy", () => {
    const card = renderCard({
      report: { provider: "mistral", availability: { state: "missing", scope: "runners" } },
      viewer: { canManage: true, local: true },
    });

    expect(within(card).getByRole("heading", { name: "Mistral" })).toBeTruthy();
    expect(within(card).getByText("This machine's runner has no Mistral key.")).toBeTruthy();
    expect(within(card).queryByRole("button", { name: "Copy" })).toBeNull();
  });

  it("names no models when the provider unlocks none", () => {
    const card = renderCard({ report: { provider: "anthropic", availability: { state: "missing", scope: "organization" } } });

    expect(within(card).getByRole("button", { name: "Connect Anthropic" })).toBeTruthy();
    expect(within(card).queryByText("Unlocks")).toBeNull();
    expect(within(card).queryByText("Ready to run")).toBeNull();
  });

  it("says the organization's own key serves when the key list cannot be read", () => {
    const card = renderCard({
      report: { provider: "anthropic", availability: { state: "served", source: "organization", parentOrg: "" } },
    });

    expect(within(card).getByText("Connected")).toBeTruthy();
    expect(within(card).getByText("This organization's own key serves it.")).toBeTruthy();
  });

  it("says the parent organization's key serves, unnamed when the server names no parent", () => {
    const card = renderCard({
      report: { provider: "anthropic", availability: { state: "served", source: "parent", parentOrg: "" } },
    });

    expect(within(card).getByText("Connected through the parent organization")).toBeTruthy();
    expect(within(card).getByText("The parent organization's key serves this organization.")).toBeTruthy();
  });

  it("shows a key's endpoint as saved when it is not a full address", () => {
    const card = renderCard({
      report: { provider: "openai", availability: { state: "served", source: "organization", parentOrg: "" } },
      storedKey: storedKey("openai", { keyHint: "Rt9e", baseUrl: "gateway.acme.example/v1" }),
    });

    expect(within(card).getByText(/^Key ending in Rt9e · on gateway\.acme\.example\/v1 · saved /)).toBeTruthy();
  });

  it("names who saved the key by name, never by their account id", () => {
    const card = renderCard({
      report: { provider: "openai", availability: { state: "served", source: "organization", parentOrg: "" } },
      storedKey: storedKey("openai", { keyHint: "Rt9e" }),
    });

    expect(within(card).getByText(/· saved .+ by Ada Lovelace ·/)).toBeTruthy();
    expect(card.textContent).not.toContain("ia-ada");
  });

  it("names a saver with no name by their email", () => {
    const card = renderCard({
      report: { provider: "openai", availability: { state: "served", source: "organization", parentOrg: "" } },
      storedKey: storedKey("openai", { keyHint: "Rt9e", savedBy: { displayName: "", email: "ada@acme.example" } }),
    });

    expect(within(card).getByText(/· saved .+ by ada@acme\.example ·/)).toBeTruthy();
  });

  it("says only when a key was saved when the server cannot name who saved it", () => {
    const card = renderCard({
      report: { provider: "openai", availability: { state: "served", source: "organization", parentOrg: "" } },
      storedKey: storedKey("openai", { keyHint: "Rt9e", savedBy: { displayName: "", email: "" } }),
    });

    const line = within(card).getByText(/^Key ending in Rt9e · saved /);
    expect(line.textContent).not.toContain(" by ");
    expect(line.textContent).not.toContain("ia-ada");
  });

  it("has no words for a check value newer than this build", () => {
    expect(checkWords(ProviderKeyCheck.checked, "Anthropic")).toBe("Checked with Anthropic");
    expect(checkWords(99 as ProviderKeyCheck, "Anthropic")).toBeNull();
  });

  it("says where to get a key to a laptop's owner, beside the setup command", () => {
    const card = renderCard({
      report: { provider: "anthropic", availability: { state: "missing", scope: "runners" } },
      viewer: { canManage: false, local: true },
    });

    expect(within(card).getByText(/stigmer setup\s+stigmer down && stigmer up/)).toBeTruthy();
    expect(within(card).getByRole("link", { name: /Get a key at console\.anthropic\.com/ }).getAttribute("href")).toBe(
      "https://console.anthropic.com/settings/keys",
    );
  });

  it("before a run, opens on the key alone: where to get one beside the closed endpoint link, and no models it unlocks", async () => {
    const missing = { state: "missing", scope: "organization" } as const;
    const models: NamedModelReadiness[] = [
      { harness: "stigmer", modelId: "claude-sonnet-4.6", provider: "anthropic", availability: missing, displayName: "Claude Sonnet 4.6" },
      { harness: "claude", modelId: "claude-sonnet-5", provider: "anthropic", availability: missing, displayName: "Claude Sonnet 5" },
    ];
    const card = renderCard({ report: { provider: "anthropic", availability: missing }, models, prominent: true, initiallyEditing: true });

    expect(await within(card).findByLabelText("Anthropic API key")).toBeTruthy();
    expect(within(card).getByRole("link", { name: /Get a key at console\.anthropic\.com/ })).toBeTruthy();
    expect(within(card).getAllByRole("link", { name: /Get a key/ })).toHaveLength(1);
    expect(within(card).getByRole("button", { name: "Use your own endpoint" }).getAttribute("aria-expanded")).toBe("false");
    expect(within(card).queryByLabelText("Base URL (optional)")).toBeNull();
    expect(within(card).queryByText("Unlocks")).toBeNull();
    expect(within(card).queryByText("Claude Sonnet 4.6")).toBeNull();
    cleanup();

    // The same provider on Models & providers names what it unlocks.
    const hub = renderCard({ report: { provider: "anthropic", availability: missing }, models });
    expect(within(hub).getByText("Unlocks")).toBeTruthy();
    expect(within(hub).getByText("Claude Sonnet 4.6")).toBeTruthy();
  });

  it("offers no key link to someone who cannot add the key: a member, or a remote server's user", () => {
    const member = renderCard({
      report: { provider: "anthropic", availability: { state: "missing", scope: "organization" } },
      viewer: { canManage: false, local: false },
    });
    expect(within(member).queryByRole("link", { name: /Get a key/ })).toBeNull();
    cleanup();

    const runners = renderCard({
      report: { provider: "anthropic", availability: { state: "missing", scope: "runners" } },
      viewer: { canManage: true, local: false },
    });
    expect(within(runners).queryByRole("link", { name: /Get a key/ })).toBeNull();
  });
});

