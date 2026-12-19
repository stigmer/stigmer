// The provider-key refusal: read off the refusal's reason, never its copy,
// with what it names; rendered as the console's notice: the organization's
// missing key by its provider's name (the server's copy where the refusal
// names no organization), that the message stays, and Open Models &
// providers, the host's route or the default. Anyone but the console's people
// (an app's user, a chat link's guest, a reviewer) reads that the assistant
// can't answer yet, with no link, and the developer reads the cause once in
// the browser console (stigmer/stigmer#3633).

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { StigmerError } from "@stigmer/client";
import { ProviderKeyNotice, providerKeyRequired } from "../ProviderKeyNotice";
import { refusal } from "./fixtures";

afterEach(cleanup);

const COPY =
  "This organization has no Anthropic key for model 'claude-sonnet-4-6', so the run was not started. An admin can add one in Models & providers.";
const REFUSAL = refusal(COPY, "PROVIDER_KEY_REQUIRED", { org: "acme", provider: "anthropic", model: "claude-sonnet-4-6" });

describe("providerKeyRequired", () => {
  it("reads the org, provider and model from the refusal's reason", () => {
    expect(providerKeyRequired(REFUSAL)).toEqual({ org: "acme", provider: "anthropic", model: "claude-sonnet-4-6" });
    expect(providerKeyRequired(refusal("x", "PROVIDER_KEY_REQUIRED", {}))).toEqual({ org: "", provider: "", model: "" });
  });

  it("is null for any other error, whatever its copy", () => {
    expect(providerKeyRequired(new StigmerError("failed-precondition", COPY, 9))).toBeNull();
    expect(providerKeyRequired(refusal(COPY, "PLAN_UPGRADE_REQUIRED", { feature: "teams" }))).toBeNull();
    expect(providerKeyRequired(null)).toBeNull();
  });
});

describe("ProviderKeyNotice", () => {
  it("says the organization has no key for the provider, by its name, and links to Models & providers", () => {
    render(<ProviderKeyNotice error={REFUSAL} />);
    const notice = screen.getByRole("alert");
    expect(notice.textContent).toContain("This organization has no Anthropic key yet.");
    expect(notice.textContent).toContain("Add one on Models & providers, then send. Your message stays in the box.");
    const act = screen.getByRole("link", { name: "Open Models & providers" });
    expect(act.getAttribute("href")).toBe("/models");
    expect(act.className).toContain("stg:h-7");
  });

  it("keeps the server's own words where the refusal names no organization", () => {
    render(<ProviderKeyNotice error={refusal("Your laptop's runner has no Anthropic key.", "PROVIDER_KEY_REQUIRED", { provider: "anthropic" })} />);
    expect(screen.getByRole("alert").textContent).toContain("Your laptop's runner has no Anthropic key.");
    expect(screen.getByRole("alert").textContent).toContain("Your message stays in the box.");
  });

  it("links to the host's own route when given one", () => {
    render(<ProviderKeyNotice error={REFUSAL} modelsHubHref="#/models" />);
    expect(screen.getByRole("link", { name: "Open Models & providers" }).getAttribute("href")).toBe("#/models");
  });

  it.each(["endUser", "guest", "observer"] as const)(
    "tells %s readers the assistant can't answer yet, with no link to a page their app does not have",
    (audience) => {
      const log = vi.spyOn(console, "error").mockImplementation(() => {});
      render(<ProviderKeyNotice error={REFUSAL} audience={audience} />);
      const notice = screen.getByRole("alert");
      expect(notice.textContent).toBe("This assistant can't answer yet: whoever runs it needs to add a model key.");
      expect(screen.queryByRole("link")).toBeNull();
      log.mockRestore();
    },
  );

  it("writes the developer's words to the browser console once per cause in a page", () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const error = refusal(COPY, "PROVIDER_KEY_REQUIRED", { org: "globex", provider: "openai" });
    render(<ProviderKeyNotice error={error} audience="endUser" />);
    cleanup();
    render(<ProviderKeyNotice error={error} audience="endUser" />);
    const lines = log.mock.calls.map((call) => String(call[0])).filter((line) => line.includes("globex"));
    expect(lines).toEqual([
      "Stigmer: the organization globex has no OpenAI key, so its agents cannot answer; an admin adds one in the console's Models & providers",
    ]);
    log.mockRestore();
  });

  it("writes nothing to the console for the console's own people", () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    render(<ProviderKeyNotice error={refusal(COPY, "PROVIDER_KEY_REQUIRED", { org: "initech", provider: "anthropic" })} />);
    expect(log).not.toHaveBeenCalled();
    log.mockRestore();
  });
});
