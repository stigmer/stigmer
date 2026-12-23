/**
 * Each engine's default model, in Models & providers. Pins that a row saves
 * the moment it changes, naming only its own preference path on the
 * account's id and etag (so the harness choice and every other preference
 * keep their stored values), that a second change made before the account is
 * read again carries the tag the first save returned, that each row says whether its model can run
 * here ("Ready" or "Needs an Anthropic key", the platform default judged
 * when none is chosen), that a saved model the registry no longer lists
 * stays legible as an unavailable option, that a refused save says why and
 * puts the row back to what is saved, and that nothing is saved while there
 * is no account to save to.
 */
import { describe, it, expect, afterEach } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { create } from "@bufbuild/protobuf";
import { IdentityAccountSchema, type IdentityAccount } from "@stigmer/apis/ai/stigmer/iam/identityaccount/v1/api_pb";
import { ModelDefaults } from "../hub/ModelDefaults";
import type { ModelReadinessLookup } from "../readiness";
import { ACCOUNT, OPENAI_ONLY, fakeClient, readinessWrapper, server } from "./readiness-fixture";

afterEach(cleanup);

/** Anthropic missing, OpenAI served: the shape of `OPENAI_ONLY`. */
const readinessOf: ModelReadinessLookup = (harness, modelId) => {
  const judged = OPENAI_ONLY.models.find((model) => model.model === modelId);
  if (judged === undefined) return undefined;
  return {
    harness,
    modelId,
    provider: judged.provider,
    availability:
      judged.provider === "anthropic"
        ? { state: "missing", scope: "organization" }
        : { state: "served", source: "organization", parentOrg: "" },
  };
};

function renderDefaults(account: IdentityAccount | null = ACCOUNT) {
  const calls = fakeClient(server(account === null ? {} : { account }));
  if (account === null) calls.whoAmI.mockResolvedValue(null as unknown as IdentityAccount);
  render(<ModelDefaults readinessOf={readinessOf} />, { wrapper: readinessWrapper(calls.client) });
  return calls;
}

/** The words a control's `aria-describedby` points at, joined. */
function describedBy(element: HTMLElement): string {
  return (element.getAttribute("aria-describedby") ?? "")
    .split(" ")
    .map((id) => document.getElementById(id)?.textContent ?? "")
    .join(" ");
}

describe("ModelDefaults", () => {
  it("says each engine's default model can run or what it needs, judging the platform default when none is chosen", async () => {
    renderDefaults();

    const stigmer = await screen.findByRole("combobox", { name: "Stigmer" });
    await waitFor(() => expect(stigmer).toHaveProperty("disabled", false));
    expect(stigmer.getAttribute("aria-describedby")).toBeTruthy();
    // Both engines' platform defaults are Anthropic models here.
    expect(describedBy(stigmer)).toContain("Needs an Anthropic key");
    expect(describedBy(screen.getByRole("combobox", { name: "Claude Agent" }))).toContain("Needs an Anthropic key");

    fireEvent.change(stigmer, { target: { value: "gpt-5" } });
    await waitFor(() => expect(describedBy(stigmer)).toContain("Ready"));
  });

  it("says the status twice, once beside the select and once under the engine's line for a phone, and describes the select with the first only", async () => {
    renderDefaults();
    const stigmer = await screen.findByRole("combobox", { name: "Stigmer" });
    await waitFor(() => expect(stigmer).toHaveProperty("disabled", false));

    const copies = screen.getAllByText("Needs an Anthropic key");
    // Two engines, each with its trailing status and its narrow copy.
    expect(copies).toHaveLength(4);
    const narrow = copies.filter((copy) => copy.className.includes("stg:sm:hidden"));
    expect(narrow).toHaveLength(2);
    const ids = (stigmer.getAttribute("aria-describedby") ?? "").split(" ");
    expect(narrow.some((copy) => ids.includes(copy.id))).toBe(false);
  });

  it("saves a row the moment it changes, naming only that engine's path on the account's id and etag", async () => {
    const calls = renderDefaults();
    const claude = await screen.findByRole("combobox", { name: "Claude Agent" });
    await waitFor(() => expect(claude).toHaveProperty("disabled", false));

    fireEvent.change(claude, { target: { value: "claude-sonnet-5" } });

    await waitFor(() => expect(calls.update).toHaveBeenCalledTimes(1));
    const [resource, paths] = calls.update.mock.calls[0] as unknown as [IdentityAccount, string[]];
    expect(paths).toEqual(["spec.preferences.default_claude_model"]);
    expect(resource.metadata).toMatchObject({ id: "ia-1", etag: "e1" });
    expect(resource.spec?.preferences?.defaultClaudeModel).toBe("claude-sonnet-5");
  });

  it("saves a second engine's change with the tag the first save returned, while the refetch is still pending", async () => {
    const calls = renderDefaults();
    const stigmer = (await screen.findByRole("combobox", { name: "Stigmer" })) as HTMLSelectElement;
    await waitFor(() => expect(stigmer.disabled).toBe(false));
    calls.whoAmI.mockImplementation(() => new Promise(() => {}));

    fireEvent.change(stigmer, { target: { value: "gpt-5" } });
    await waitFor(() => expect(calls.update).toHaveBeenCalledTimes(1));
    const saved = await calls.update.mock.results[0]!.value;
    const claude = screen.getByRole("combobox", { name: "Claude Agent" }) as HTMLSelectElement;
    await waitFor(() => expect(claude.disabled).toBe(false));

    fireEvent.change(claude, { target: { value: "claude-sonnet-5" } });

    await waitFor(() => expect(calls.update).toHaveBeenCalledTimes(2));
    const [resource] = calls.update.mock.calls[1] as unknown as [IdentityAccount, string[]];
    expect(saved.metadata?.etag).not.toBe("e1");
    expect(resource.metadata?.etag).toBe(saved.metadata?.etag);
  });

  it("keeps a saved model the registry no longer lists legible as an unavailable option", async () => {
    const stale = create(IdentityAccountSchema, {
      metadata: { id: "ia-1", etag: "e1" },
      spec: { preferences: { defaultStigmerModel: "retired-model" } },
    });
    renderDefaults(stale);

    await waitFor(() => {
      const select = screen.getByRole("combobox", { name: "Stigmer" }) as HTMLSelectElement;
      expect(select.value).toBe("retired-model");
      expect(Array.from(select.options).some((option) => option.text === "retired-model (unavailable)")).toBe(true);
    });
  });

  it("says why a save was refused, and puts the row back to what is saved", async () => {
    const calls = renderDefaults();
    calls.update.mockRejectedValueOnce(new Error("The account service is unavailable."));
    const stigmer = (await screen.findByRole("combobox", { name: "Stigmer" })) as HTMLSelectElement;
    await waitFor(() => expect(stigmer.disabled).toBe(false));

    fireEvent.change(stigmer, { target: { value: "gpt-5" } });

    expect((await screen.findByRole("alert")).textContent).toBe("The account service is unavailable.");
    await waitFor(() => expect(stigmer.value).toBe(""));
    expect(screen.queryByText("Saving…")).toBeNull();
  });

  it("saves nothing while there is no account to save to", async () => {
    const calls = renderDefaults(null);
    const stigmer = await screen.findByRole("combobox", { name: "Stigmer" });
    await waitFor(() => expect(calls.whoAmI).toHaveBeenCalled());
    expect(stigmer).toHaveProperty("disabled", true);

    fireEvent.change(stigmer, { target: { value: "gpt-5" } });

    expect(screen.queryByText("Saving…")).toBeNull();
    expect(calls.update).not.toHaveBeenCalled();
  });
});
