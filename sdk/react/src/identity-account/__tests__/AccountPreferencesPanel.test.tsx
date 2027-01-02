import { describe, it, expect, vi, afterEach } from "vitest";
import { Code, ConnectError } from "@connectrpc/connect";
import { sentUpdate } from "../../internal/__tests__/sent-update";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { create } from "@bufbuild/protobuf";
import {
  IdentityAccountSchema,
  type IdentityAccount,
} from "@stigmer/apis/ai/stigmer/iam/identityaccount/v1/api_pb";
import type { DeploymentMode } from "@stigmer/client";
import { StigmerContext } from "@stigmer/react-core";
import { DeploymentModeContext } from "@stigmer/react-core";
import { ModelRegistryContext, type ModelRegistryState } from "../../models/ModelRegistryContext";
import { parseRegistryJson } from "@stigmer/react-core";
import type { UseServerInfoReturn } from "../../server-info";
import { AccountPreferencesPanel } from "../AccountPreferencesPanel";

// The panel asks the server's posture for its memory row. The mock clients
// below have no `platform`, so the hook is stubbed file-wide; every case not
// about posture runs against a server that authenticates its callers.
function answering(authenticationRequired: boolean | undefined): UseServerInfoReturn {
  return {
    serverInfo: {
      deploymentMode: "cloud",
      edition: 1,
      version: "dev",
      authenticationRequired,
      singleOrg: undefined,
      environments: undefined,
      nativeSignIn: undefined,
      help: undefined,
    },
    isLoading: false,
    error: null,
    refetch: () => {},
  };
}

const SIGN_IN_SERVER = answering(true);

let serverInfo: UseServerInfoReturn = SIGN_IN_SERVER;

vi.mock("../../server-info.js", () => ({
  useServerInfo: () => serverInfo,
}));

const ACCOUNT: IdentityAccount = create(IdentityAccountSchema, {
  metadata: { id: "ia-1", name: "Ada Lovelace", slug: "ada", org: "acme" },
  spec: {
    idpId: "auth0|abc",
    email: "ada@acme.example",
    preferences: { standingContext: "Keep answers terse." },
  },
});

const TEST_MODELS = parseRegistryJson({
  models: [
    { id: "claude-sonnet-4.6", displayName: "Claude Sonnet 4.6", shortDescription: "", speedTier: "fast", provider: "anthropic", harness: "stigmer", costTier: "standard", featured: true, pricing: { inputPricePerMillion: 3, outputPricePerMillion: 15, cacheWritePricePerMillion: 3.75, cacheReadPricePerMillion: 0.3 } },
    { id: "claude-sonnet-5", displayName: "Claude Sonnet 5", shortDescription: "", speedTier: "fast", provider: "anthropic", harness: "claude", costTier: "standard", featured: true, pricing: { inputPricePerMillion: 2, outputPricePerMillion: 10, cacheWritePricePerMillion: 2.5, cacheReadPricePerMillion: 0.2 } },
  ],
});

const REGISTRY_STATE: ModelRegistryState = {
  models: TEST_MODELS,
  isLoading: false,
  error: null,
  refetch: () => {},
};

function createMockStigmer(overrides?: {
  whoAmI?: ReturnType<typeof vi.fn>;
  update?: ReturnType<typeof vi.fn>;
}) {
  return {
    identityAccount: {
      whoAmI: overrides?.whoAmI ?? vi.fn(async () => ACCOUNT),
      update: overrides?.update ?? vi.fn(async () => ACCOUNT),
    },
  } as never;
}

function renderPanel(client: unknown, mode: DeploymentMode = "cloud", modelsHubHref?: string) {
  return render(
    <StigmerContext.Provider value={client as never}>
      <DeploymentModeContext.Provider value={mode}>
        <ModelRegistryContext.Provider value={REGISTRY_STATE}>
          <AccountPreferencesPanel modelsHubHref={modelsHubHref} />
        </ModelRegistryContext.Provider>
      </DeploymentModeContext.Provider>
    </StigmerContext.Provider>,
  );
}

afterEach(() => {
  cleanup();
  serverInfo = SIGN_IN_SERVER;
});

/**
 * Waits until the form has synced from server data (the panel copies the
 * fetched value into local state in a passive effect, one flush after the
 * field first renders) — interacting earlier races the sync.
 */
async function findSyncedField(value: string) {
  const field = await screen.findByLabelText("Standing context");
  await waitFor(() => expect(field).toHaveProperty("value", value));
  return field;
}

describe("AccountPreferencesPanel", () => {
  it("renders the form in local mode and reads the account once — the open-source server serves identity accounts", async () => {
    // Before the tier flip the panel showed a "requires Stigmer Cloud"
    // notice here. The operator account exists on every self-host since
    // the domain moved into @stigmer/server, so the editor is the truth in
    // every edition and the panel asks no edition question.
    const whoAmI = vi.fn(async () => ACCOUNT);
    renderPanel(createMockStigmer({ whoAmI }), "local");

    await findSyncedField("Keep answers terse.");
    expect(screen.queryByRole("status")).toBeNull();
    expect(whoAmI).toHaveBeenCalledTimes(1);
  });

  it("loads and displays the caller's declared standing context", async () => {
    renderPanel(createMockStigmer());

    await findSyncedField("Keep answers terse.");
  });

  it("saves the preferences it owns by their paths, on the account's id — identity fields are not named", async () => {
    const update = vi.fn(async (_resource: IdentityAccount, _paths: string[]) => ACCOUNT);
    renderPanel(createMockStigmer({ update }));

    const field = await findSyncedField("Keep answers terse.");
    fireEvent.change(field, { target: { value: "Prefer bullet points." } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    const sent = sentUpdate<IdentityAccount>(update);

    expect(sent.resource.spec?.preferences?.standingContext).toBe("Prefer bullet points.");
    // The form's preferences, each by its own path: fields this form never
    // renders (the subject, the email, each engine's default model, which
    // Models & providers saves) are not named, so they keep their stored
    // values.
    expect(sent.paths).toEqual([
      "spec.preferences.standing_context",
      "spec.preferences.default_harness",
      "spec.preferences.default_auto_approve",
    ]);
    // An update names its account by id.
    expect(sent.id).toBe("ia-1");
  });

  it("saves the auto-approve default when the toggle is flipped on", async () => {
    const update = vi.fn(async (_resource: IdentityAccount, _paths: string[]) => ACCOUNT);
    renderPanel(createMockStigmer({ update }));

    await findSyncedField("Keep answers terse.");
    const toggle = screen.getByRole("switch", { name: "Auto-approve tool calls" });
    expect(toggle.getAttribute("aria-checked")).toBe("false");

    fireEvent.click(toggle);
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    expect(sentUpdate<IdentityAccount>(update).resource.spec?.preferences?.defaultAutoApprove).toBe(true);
  });

  it("reflects a declared auto-approve default and clears it when turned off", async () => {
    const armedAccount = create(IdentityAccountSchema, {
      metadata: { id: "ia-1", name: "Ada Lovelace", slug: "ada", org: "acme" },
      spec: {
        idpId: "auth0|abc",
        email: "ada@acme.example",
        preferences: { defaultAutoApprove: true },
      },
    });
    const update = vi.fn(async (_resource: IdentityAccount, _paths: string[]) => armedAccount);
    renderPanel(
      createMockStigmer({ whoAmI: vi.fn(async () => armedAccount), update }),
    );

    const toggle = await screen.findByRole("switch", {
      name: "Auto-approve tool calls",
    });
    await waitFor(() =>
      expect(toggle.getAttribute("aria-checked")).toBe("true"),
    );

    fireEvent.click(toggle);
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    // Off is the zero value at the named path, which clears it.
    const sent = sentUpdate<IdentityAccount>(update);
    expect(sent.paths).toContain("spec.preferences.default_auto_approve");
    expect(sent.resource.spec?.preferences?.defaultAutoApprove).toBe(false);
  });

  it("refetches the account after a successful save", async () => {
    const whoAmI = vi.fn(async () => ACCOUNT);
    renderPanel(createMockStigmer({ whoAmI }));

    const field = await findSyncedField("Keep answers terse.");
    fireEvent.change(field, { target: { value: "New context" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    // Initial load + post-save refetch.
    await waitFor(() => expect(whoAmI).toHaveBeenCalledTimes(2));
  });

  it("shows the fetch error with a retry action when whoAmI fails", async () => {
    const whoAmI = vi.fn(async () => {
      // A read that may succeed again: the shared error offers Try again.
      throw new ConnectError("boom", Code.Unavailable);
    });
    renderPanel(createMockStigmer({ whoAmI }));

    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
  });

  describe("memory consent", () => {
    it("memory toggle applies instantly, naming the flag alone", async () => {
      const update = vi.fn(async (_resource: IdentityAccount, _paths: string[]) => ACCOUNT);
      renderPanel(createMockStigmer({ update }));
      await findSyncedField("Keep answers terse.");

      // No Save click: consent applies the moment it is flipped (the
      // UX-checkpoint decision).
      fireEvent.click(screen.getByRole("switch", { name: "Agents may remember confirmed facts about me" }));

      await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
      const sent = sentUpdate<IdentityAccount>(update);
      expect(sent.resource.spec?.preferences?.memoryEnabled).toBe(true);
      // The flag alone: every sibling preference and the identity fields
      // keep their stored values without being sent back.
      expect(sent.paths).toEqual(["spec.preferences.memory_enabled"]);
      expect(sent.id).toBe("ia-1");
    });

    it("memory toggle keeps what the form has not saved yet, through the read that follows it", async () => {
      let stored = ACCOUNT;
      const whoAmI = vi.fn(async () => stored);
      const update = vi.fn(async () => {
        stored = create(IdentityAccountSchema, {
          metadata: { id: "ia-1", name: "Ada Lovelace", slug: "ada", org: "acme" },
          spec: { preferences: { standingContext: "Keep answers terse.", memoryEnabled: true } },
        });
        return stored;
      });
      renderPanel(createMockStigmer({ whoAmI, update }));
      const field = await findSyncedField("Keep answers terse.");
      const memory = screen.getByRole("switch", { name: "Agents may remember confirmed facts about me" });
      const approve = screen.getAllByRole("switch").find((control) => control !== memory)!;
      fireEvent.change(field, { target: { value: "A long note, not saved yet." } });
      fireEvent.click(approve);

      fireEvent.click(memory);

      await waitFor(() => expect(memory.getAttribute("aria-checked")).toBe("true"));
      expect(whoAmI).toHaveBeenCalledTimes(2);
      expect(field).toHaveProperty("value", "A long note, not saved yet.");
      expect(approve.getAttribute("aria-checked")).toBe("true");
    });

    it("saving the form does not name memory_enabled, so the consent stays (the wipe-hazard regression)", async () => {
      const accountWithMemoryOn = create(IdentityAccountSchema, {
        metadata: { id: "ia-1", name: "Ada Lovelace", slug: "ada", org: "acme" },
        spec: {
          idpId: "auth0|abc",
          email: "ada@acme.example",
          preferences: {
            standingContext: "Keep answers terse.",
            memoryEnabled: true,
          },
        },
      });
      const update = vi.fn(async (_resource: IdentityAccount, _paths: string[]) => accountWithMemoryOn);
      renderPanel(
        createMockStigmer({ whoAmI: vi.fn(async () => accountWithMemoryOn), update }),
      );

      const field = await findSyncedField("Keep answers terse.");
      fireEvent.change(field, { target: { value: "Terser still." } });
      fireEvent.click(screen.getByRole("button", { name: "Save" }));

      await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
      // The form names its own preferences only: the memory consent is not
      // among them, so the save can never revoke it.
      expect(sentUpdate<IdentityAccount>(update).paths).not.toContain("spec.preferences.memory_enabled");
    });

    it("reflects the stored flag as the switch state", async () => {
      const accountWithMemoryOn = create(IdentityAccountSchema, {
        metadata: { id: "ia-1", name: "Ada", slug: "ada", org: "acme" },
        spec: {
          idpId: "auth0|abc",
          preferences: { memoryEnabled: true },
        },
      });
      renderPanel(createMockStigmer({ whoAmI: vi.fn(async () => accountWithMemoryOn) }));
      await findSyncedField("");

      await waitFor(() =>
        expect(
          screen.getByRole("switch", { name: "Agents may remember confirmed facts about me" }).getAttribute("aria-checked"),
        ).toBe("true"),
      );
    });
  });

  describe("memory row by server posture (stigmer/stigmer#1404)", () => {
    // The server honours the person's own switch only where it authenticates
    // its callers; on a server that trusts every request, the organization's
    // switch alone decides, so the panel states that instead.
    const ORGANIZATION_DECIDES = /memory follows your organization's setting/;

    it("offers the switch on a server that authenticates its callers", async () => {
      renderPanel(createMockStigmer());
      await findSyncedField("Keep answers terse.");

      expect(screen.getByRole("switch", { name: "Agents may remember confirmed facts about me" })).toBeTruthy();
      expect(screen.queryByText(ORGANIZATION_DECIDES)).toBeNull();
    });

    it("states the organization decides, with no switch, on a server that trusts every request", async () => {
      serverInfo = answering(false);
      renderPanel(createMockStigmer(), "local");
      await findSyncedField("Keep answers terse.");

      expect(screen.getByText(ORGANIZATION_DECIDES)).toBeTruthy();
      expect(screen.queryByRole("switch", { name: "Agents may remember confirmed facts about me" })).toBeNull();
    });

    it("offers the switch on a server too old to report its posture", async () => {
      serverInfo = answering(undefined);
      renderPanel(createMockStigmer(), "local");
      await findSyncedField("Keep answers terse.");

      expect(screen.getByRole("switch", { name: "Agents may remember confirmed facts about me" })).toBeTruthy();
    });

    it("offers the switch when the posture could not be read: an unknown posture lets the server decide", async () => {
      serverInfo = { serverInfo: null, isLoading: false, error: new Error("unreachable"), refetch: () => {} };
      renderPanel(createMockStigmer(), "local");
      await findSyncedField("Keep answers terse.");

      expect(screen.getByRole("switch", { name: "Agents may remember confirmed facts about me" })).toBeTruthy();
    });

    it("renders neither while the server's answer is loading, so no switch flashes and disappears", async () => {
      serverInfo = { serverInfo: null, isLoading: true, error: null, refetch: () => {} };
      renderPanel(createMockStigmer(), "local");
      await findSyncedField("Keep answers terse.");

      expect(screen.queryByRole("switch", { name: "Agents may remember confirmed facts about me" })).toBeNull();
      expect(screen.queryByText(ORGANIZATION_DECIDES)).toBeNull();
    });
  });

  describe("execution defaults", () => {
    const ACCOUNT_WITH_DEFAULTS: IdentityAccount = create(IdentityAccountSchema, {
      metadata: { id: "ia-1", name: "Ada Lovelace", slug: "ada", org: "acme" },
      spec: {
        idpId: "auth0|abc",
        email: "ada@acme.example",
        preferences: {
          standingContext: "Keep answers terse.",
          defaultHarness: "claude",
          defaultStigmerModel: "claude-sonnet-4.6",
          defaultClaudeModel: "claude-sonnet-5",
        },
      },
    });

    it("renders the harness option rows, and sends each engine's default model to Models & providers", async () => {
      renderPanel(createMockStigmer());
      await findSyncedField("Keep answers terse.");

      // One harness of a few: a select, not a list of radio rows.
      const harness = screen.getByRole("combobox", { name: "Engine a new conversation starts on" });
      expect(within(harness).getAllByRole("option").map((o) => o.textContent)).toEqual([
        // The first option names the harness the platform picks.
        "Platform default (Stigmer)",
        "Stigmer",
        "Claude Agent",
      ]);
      expect(screen.queryByRole("radio")).toBeNull();
      expect(
        screen.getByRole("link", { name: "Models and providers" }).getAttribute("href"),
      ).toBe("/models");
    });

    it("links the host's own route to Models & providers when given one", async () => {
      renderPanel(createMockStigmer(), "cloud", "#/models");
      await findSyncedField("Keep answers terse.");

      expect(
        screen.getByRole("link", { name: "Models and providers" }).getAttribute("href"),
      ).toBe("#/models");
    });

    it("discards an unsaved engine back to the saved one", async () => {
      renderPanel(createMockStigmer({ whoAmI: vi.fn(async () => ACCOUNT_WITH_DEFAULTS) }));
      await findSyncedField("Keep answers terse.");
      const harness = () => screen.getByRole("combobox", { name: "Engine a new conversation starts on" }) as HTMLSelectElement;
      await waitFor(() => expect(harness().value).toBe("claude"));

      fireEvent.change(harness(), { target: { value: "stigmer" } });
      fireEvent.click(screen.getByRole("button", { name: "Discard" }));

      expect(harness().value).toBe("claude");
    });

    it("saves Claude as the default engine without naming either engine's default model", async () => {
      const update = vi.fn(async (_resource: IdentityAccount, _paths: string[]) => ACCOUNT);
      renderPanel(createMockStigmer({ update }));
      await findSyncedField("Keep answers terse.");

      fireEvent.change(screen.getByRole("combobox", { name: "Engine a new conversation starts on" }), {
        target: { value: "claude" },
      });
      fireEvent.click(screen.getByRole("button", { name: "Save" }));

      await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
      const sent = sentUpdate<IdentityAccount>(update);
      expect(sent.resource.spec?.preferences?.defaultHarness).toBe("claude");
      expect(sent.paths).not.toContain("spec.preferences.default_stigmer_model");
      expect(sent.paths).not.toContain("spec.preferences.default_claude_model");
    });

    it("says the chosen harness's line under the select", async () => {
      renderPanel(createMockStigmer());
      await findSyncedField("Keep answers terse.");

      // The lines come from HARNESS_META, the single source of harness
      // display copy, plus the platform-default explainer.
      expect(screen.getByText("Stigmer picks the engine for new sessions.")).toBeTruthy();
      const harness = screen.getByRole("combobox", { name: "Engine a new conversation starts on" });
      fireEvent.change(harness, { target: { value: "claude" } });
      expect(screen.getByText("Anthropic's Claude Agent SDK: Claude models on your Anthropic key")).toBeTruthy();
      expect(harness.getAttribute("aria-describedby")).toBeTruthy();
    });

    it("reflects the saved default engine in the form", async () => {
      renderPanel(createMockStigmer({ whoAmI: vi.fn(async () => ACCOUNT_WITH_DEFAULTS) }));
      await findSyncedField("Keep answers terse.");

      await waitFor(() => {
        expect(
          (screen.getByRole("combobox", { name: "Engine a new conversation starts on" }) as HTMLSelectElement).value,
        ).toBe("claude");
      });
    });

    it("editing only standing context preserves the structured defaults (nested wipe-bug guard)", async () => {
      const update = vi.fn(async (_resource: IdentityAccount, _paths: string[]) => ACCOUNT_WITH_DEFAULTS);
      renderPanel(
        createMockStigmer({ whoAmI: vi.fn(async () => ACCOUNT_WITH_DEFAULTS), update }),
      );

      const field = await findSyncedField("Keep answers terse.");
      fireEvent.change(field, { target: { value: "Terser still." } });
      fireEvent.click(screen.getByRole("button", { name: "Save" }));

      await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
      const sent = sentUpdate<IdentityAccount>(update);
      expect(sent.resource.spec?.preferences).toMatchObject({
        standingContext: "Terser still.",
        defaultHarness: "claude",
      });
      // The default models are not named, so the server keeps them.
      expect(sent.paths).not.toContain("spec.preferences.default_stigmer_model");
      expect(sent.paths).not.toContain("spec.preferences.default_claude_model");
    });

    it.each(["native", "cursor"])(
      "reads a stored harness word the platform does not offer (%s) as the platform default, and never writes it back",
      async (word) => {
        const stale = create(IdentityAccountSchema, {
          metadata: { id: "ia-1", name: "Ada", slug: "ada", org: "acme" },
          spec: { idpId: "auth0|abc", preferences: { standingContext: "Keep answers terse.", defaultHarness: word } },
        });
        const update = vi.fn(async (_resource: IdentityAccount, _paths: string[]) => stale);
        renderPanel(createMockStigmer({ whoAmI: vi.fn(async () => stale), update }));

        const field = await findSyncedField("Keep answers terse.");
        expect(
          (screen.getByRole("combobox", { name: "Engine a new conversation starts on" }) as HTMLSelectElement).value,
        ).toBe("");
        expect(screen.getByRole("button", { name: "Save" })).toHaveProperty("disabled", true);

        fireEvent.change(field, { target: { value: "Terser still." } });
        fireEvent.click(screen.getByRole("button", { name: "Save" }));

        await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
        expect(sentUpdate<IdentityAccount>(update).resource.spec?.preferences?.defaultHarness).toBe("");
      },
    );
  });
});
