import { describe, it, expect, vi, afterEach } from "vitest";
import { Code, ConnectError } from "@connectrpc/connect";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { create } from "@bufbuild/protobuf";
import {
  OrganizationSchema,
  type Organization,
} from "@stigmer/apis/ai/stigmer/tenancy/organization/v1/api_pb";
import { EnvironmentSchema } from "@stigmer/apis/ai/stigmer/agentic/environment/v1/api_pb";
import { EnvironmentListSchema } from "@stigmer/apis/ai/stigmer/agentic/environment/v1/io_pb";
import { sentUpdate } from "../../internal/__tests__/sent-update";
import { StigmerContext } from "@stigmer/react-core";
import { DeploymentModeContext } from "@stigmer/react-core";
import type { UseServerInfoReturn } from "../../server-info";
import { OrgPreferencesPanel } from "../OrgPreferencesPanel";

// The memory row's copy follows the server's posture. The mock client below
// has no `platform`, so the hook is stubbed file-wide; every case not about
// posture runs against a server that authenticates its callers.
function answering(authenticationRequired: boolean): UseServerInfoReturn {
  return {
    serverInfo: {
      deploymentMode: "local",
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
  // As the real hook reads the same answer.
  useSingleOrg: () => (serverInfo.isLoading ? undefined : serverInfo.serverInfo?.singleOrg === true),
  useEnvironmentAvailability: () => serverInfo.serverInfo?.environments,
}));

// The id differs from the slug, as for every organization made today; an
// organization belongs to no organization, so its metadata.org is unset.
const ACME_ID = "org_01jaaaaaaaaaaaaaaaaaaaaaaa";

const ORG: Organization = create(OrganizationSchema, {
  metadata: { id: ACME_ID, name: "Acme Corp", slug: "acme" },
  spec: {
    description: "We make everything.",
    logoUrl: "https://acme.example/logo.png",
    preferences: { standingContext: "We deploy to us-east-1." },
  },
});

const ENVIRONMENTS = create(EnvironmentListSchema, {
  entries: [
    create(EnvironmentSchema, { metadata: { id: "env_bt", org: ACME_ID, slug: "base-tools", name: "Base tools" } }),
  ],
  nextPageToken: "",
});

function createMockStigmer(overrides?: {
  update?: ReturnType<typeof vi.fn>;
  canEdit?: boolean;
  organization?: Organization;
}) {
  return {
    organization: {
      get: vi.fn(async () => overrides?.organization ?? ORG),
      update: overrides?.update ?? vi.fn(async () => ORG),
    },
    environment: { list: vi.fn(async () => ENVIRONMENTS) },
    grant: {
      checkMyPermission: vi.fn(async () => ({
        isAuthorized: overrides?.canEdit ?? true,
      })),
    },
  } as never;
}

function renderPanel(client: unknown) {
  return render(
    <StigmerContext.Provider value={client as never}>
      <DeploymentModeContext.Provider value="local">
        <OrgPreferencesPanel org={ACME_ID} />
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

describe("OrgPreferencesPanel", () => {
  it("loads and displays the declared standing context", async () => {
    renderPanel(createMockStigmer());

    await findSyncedField("We deploy to us-east-1.");
  });

  it("names the standing context alone, on the organization's id — profile fields are not named", async () => {
    const update = vi.fn(async (_resource: Organization, _paths: string[]) => ORG);
    renderPanel(createMockStigmer({ update }));

    const field = await findSyncedField("We deploy to us-east-1.");
    fireEvent.change(field, { target: { value: "Prefer terse answers." } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    const sent = sentUpdate<Organization>(update);

    expect(sent.resource.spec?.preferences?.standingContext).toBe("Prefer terse answers.");
    // The one path: fields this form never renders keep their stored
    // values without being sent back.
    expect(sent.paths).toEqual(["spec.preferences.standing_context"]);
    expect(sent.id).toBe(ACME_ID);
  });

  it("clears the standing context when the text is emptied", async () => {
    const update = vi.fn(async (_resource: Organization, _paths: string[]) => ORG);
    renderPanel(createMockStigmer({ update }));

    const field = await findSyncedField("We deploy to us-east-1.");
    fireEvent.change(field, { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    const sent = sentUpdate<Organization>(update);
    expect(sent.paths).toEqual(["spec.preferences.standing_context"]);
    expect(sent.resource.spec?.preferences?.standingContext).toBe("");
  });

  it("discard resets the field to the server value", async () => {
    renderPanel(createMockStigmer());

    const field = await findSyncedField("We deploy to us-east-1.");
    fireEvent.change(field, { target: { value: "Edited but regretted" } });
    fireEvent.click(screen.getByRole("button", { name: "Discard" }));

    expect(field).toHaveProperty("value", "We deploy to us-east-1.");
  });

  it("renders read-only with an explanation when the caller lacks can_edit", async () => {
    renderPanel(createMockStigmer({ canEdit: false }));

    const field = await screen.findByLabelText("Standing context");
    await waitFor(() =>
      expect(field).toHaveProperty("readOnly", true),
    );
    expect(
      screen.getByText("Only admins of acme change these."),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
  });

  it("names the organization only where the server holds several", async () => {
    renderPanel(createMockStigmer({ canEdit: false }));
    expect(await screen.findByText("Only admins of acme change these.")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "What agents should know about acme" })).toBeTruthy();
    cleanup();

    // A server that holds one organization never names it.
    serverInfo = { ...SIGN_IN_SERVER, serverInfo: { ...SIGN_IN_SERVER.serverInfo!, singleOrg: true } };
    try {
      renderPanel(createMockStigmer({ canEdit: false }));
      expect(await screen.findByText("Only admins of this organization change these.")).toBeTruthy();
      expect(screen.getByRole("heading", { name: "What agents should know about this organization" })).toBeTruthy();
      expect(screen.queryByText(/acme/)).toBeNull();
    } finally {
      serverInfo = SIGN_IN_SERVER;
    }
  });

  it("memory toggle applies instantly, naming the flag alone", async () => {
    const update = vi.fn(async (_resource: Organization, _paths: string[]) => ORG);
    renderPanel(createMockStigmer({ update }));
    await findSyncedField("We deploy to us-east-1.");

    // No Save click: consent applies the moment it is flipped (the
    // UX-checkpoint decision — a flipped-but-unsaved consent bit that
    // silently reverts on navigation is the failure this prevents).
    fireEvent.click(screen.getByRole("switch", { name: "Agents may remember confirmed facts" }));

    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    const sent = sentUpdate<Organization>(update);
    expect(sent.resource.spec?.preferences?.memoryEnabled).toBe(true);
    // The flag alone: the sibling preference and every profile field keep
    // their stored values without being sent back.
    expect(sent.paths).toEqual(["spec.preferences.memory_enabled"]);
  });

  it("memory toggle keeps text not saved yet, through the read that follows it; another organization starts from its own", async () => {
    const OTHER_ID = "org_01jbbbbbbbbbbbbbbbbbbbbbbb";
    const stored = (id: string, memoryEnabled: boolean) =>
      create(OrganizationSchema, { metadata: { id, name: id, slug: id }, spec: { preferences: { memoryEnabled } } });
    let memoryEnabled = false;
    const client = createMockStigmer({ update: vi.fn(async () => ((memoryEnabled = true), stored(ACME_ID, true))) }) as { organization: { get: unknown } };
    client.organization.get = vi.fn(async (id: string) => stored(id, id === ACME_ID && memoryEnabled));
    const panel = (org: string) => (
      <StigmerContext.Provider value={client as never}>
        <DeploymentModeContext.Provider value="local">
          <OrgPreferencesPanel org={org} />
        </DeploymentModeContext.Provider>
      </StigmerContext.Provider>
    );
    const view = render(panel(ACME_ID));
    const field = await screen.findByLabelText("Standing context");
    fireEvent.change(field, { target: { value: "A long note, not saved yet." } });

    const memorySwitch = () => screen.getByRole("switch", { name: "Agents may remember confirmed facts" });
    fireEvent.click(memorySwitch());
    await waitFor(() => expect(memorySwitch().getAttribute("aria-checked")).toBe("true"));
    expect(field).toHaveProperty("value", "A long note, not saved yet.");

    view.rerender(panel(OTHER_ID));
    await waitFor(() => expect(memorySwitch().getAttribute("aria-checked")).toBe("false"));
    await findSyncedField("");
  });

  it("saving standing context does not name memory_enabled, so it stays (the wipe-hazard regression)", async () => {
    const orgWithMemoryOn = create(OrganizationSchema, {
      metadata: { id: ACME_ID, name: "Acme Corp", slug: "acme" },
      spec: {
        description: "We make everything.",
        logoUrl: "https://acme.example/logo.png",
        preferences: {
          standingContext: "We deploy to us-east-1.",
          memoryEnabled: true,
        },
      },
    });
    const update = vi.fn(async (_resource: Organization, _paths: string[]) => orgWithMemoryOn);
    const client = {
      organization: {
        get: vi.fn(async () => orgWithMemoryOn),
        update,
      },
      grant: {
        checkMyPermission: vi.fn(async () => ({ isAuthorized: true })),
      },
    } as never;
    renderPanel(client);

    const field = await findSyncedField("We deploy to us-east-1.");
    fireEvent.change(field, { target: { value: "Prefer terse answers." } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    // The form names its one preference: the memory switch is not among
    // the paths, so the save can never turn the org's memory off.
    expect(sentUpdate<Organization>(update).paths).toEqual(["spec.preferences.standing_context"]);
  });

  it("memory toggle is read-only without can_edit", async () => {
    renderPanel(createMockStigmer({ canEdit: false }));
    await screen.findByLabelText("Standing context");

    await waitFor(() =>
      expect(
        screen.getByRole("switch", { name: "Agents may remember confirmed facts" }).hasAttribute("disabled"),
      ).toBe(true),
    );
  });

  describe("memory copy by server posture (stigmer/stigmer#1404)", () => {
    const MEMBERS_ALSO_CONSENT = /Each member must also turn memory on/;
    const SWITCH_ALONE_DECIDES = /this switch alone decides memory/;

    it("tells admins each member must also consent on a server that authenticates its callers", async () => {
      renderPanel(createMockStigmer());
      await findSyncedField("We deploy to us-east-1.");

      expect(screen.getByText(MEMBERS_ALSO_CONSENT)).toBeTruthy();
      expect(screen.queryByText(SWITCH_ALONE_DECIDES)).toBeNull();
    });

    it("says this switch alone decides on a server that trusts every request: there is no person's switch there", async () => {
      serverInfo = answering(false);
      renderPanel(createMockStigmer());
      await findSyncedField("We deploy to us-east-1.");

      expect(screen.getByText(SWITCH_ALONE_DECIDES)).toBeTruthy();
      expect(screen.queryByText(MEMBERS_ALSO_CONSENT)).toBeNull();
    });
  });

  describe("the default environment", () => {
    const DEFAULTED = create(OrganizationSchema, {
      metadata: { id: ACME_ID, name: "Acme Corp", slug: "acme", etag: "e1" },
      spec: { preferences: { defaultEnvironmentRef: { org: ACME_ID, slug: "base-tools", id: "env_bt" } } },
    });

    it("saves the picked Environment instantly, naming the default alone", async () => {
      const update = vi.fn(async (_resource: Organization, _paths: string[]) => ORG);
      renderPanel(createMockStigmer({ update }));
      const select = await screen.findByRole("combobox", { name: "Default environment" });
      await screen.findByRole("option", { name: "Base tools" });
      expect(screen.getByRole("option", { name: "None" })).toBeTruthy();

      fireEvent.change(select, { target: { value: "base-tools" } });

      await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
      const sent = sentUpdate<Organization>(update);
      expect(sent.paths).toEqual(["spec.preferences.default_environment_ref"]);
      expect(sent.resource.spec?.preferences?.defaultEnvironmentRef).toMatchObject({ org: ACME_ID, slug: "base-tools" });
      expect(sent.id).toBe(ACME_ID);
    });

    it("clears it when None is picked, naming the path with no value", async () => {
      const update = vi.fn(async (_resource: Organization, _paths: string[]) => ORG);
      renderPanel(createMockStigmer({ update, organization: DEFAULTED }));
      const select = await screen.findByRole("combobox", { name: "Default environment" });
      await waitFor(() => expect(select).toHaveProperty("value", "base-tools"));

      fireEvent.change(select, { target: { value: "" } });

      await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
      const sent = sentUpdate<Organization>(update);
      expect(sent.paths).toEqual(["spec.preferences.default_environment_ref"]);
      expect(sent.resource.spec?.preferences?.defaultEnvironmentRef).toBeUndefined();
      expect(sent.etag).toBe("e1");
    });

    it("is read-only without can_edit, naming the default", async () => {
      renderPanel(createMockStigmer({ canEdit: false, organization: DEFAULTED }));
      expect(await screen.findByText("Base tools")).toBeTruthy();
      expect(screen.queryByRole("combobox", { name: "Default environment" })).toBeNull();
    });

    it("says where the default applies, and that Environments don't apply on a server that starts no sandbox", async () => {
      renderPanel(createMockStigmer());
      expect(await screen.findByText(/Conversations on a person's own machine ignore it\./)).toBeTruthy();
      cleanup();
      serverInfo = {
        ...SIGN_IN_SERVER,
        serverInfo: { ...SIGN_IN_SERVER.serverInfo!, environments: { applies: false, limitedNetworking: false, packages: false } },
      };
      renderPanel(createMockStigmer());
      expect(
        await screen.findByText("Environments don't apply here: conversations on this server don't run in sandboxes it starts"),
      ).toBeTruthy();
    });
  });

  it("shows the fetch error with a retry action when loading fails", async () => {
    const client = {
      organization: {
        get: vi.fn(async () => {
          // A read that may succeed again: the shared error offers Try again.
          throw new ConnectError("boom", Code.Unavailable);
        }),
        update: vi.fn(),
      },
      grant: {
        checkMyPermission: vi.fn(async () => ({ isAuthorized: true })),
      },
    } as never;
    renderPanel(client);

    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
  });
});

describe("CON-01 the preferences offer no edit before the server says yes (stigmer#2662)", () => {
  /** A client whose self-check answers as `answer` says: never, no, or a failure. */
  function clientAnswering(answer: "pending" | "refused" | "fails") {
    const client = createMockStigmer() as unknown as { grant: { checkMyPermission: () => Promise<unknown> } };
    client.grant.checkMyPermission = vi.fn(() =>
      answer === "pending"
        ? new Promise<never>(() => {})
        : answer === "refused"
          ? Promise.resolve({ isAuthorized: false })
          : Promise.reject(new ConnectError("the check failed", Code.Unavailable)),
    );
    return client;
  }

  it("shows the standing context read-only, with no Save and no refusal, while the check is in flight", async () => {
    renderPanel(clientAnswering("pending"));
    const field = await findSyncedField("We deploy to us-east-1.");
    expect(field).toHaveProperty("readOnly", true);
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
    expect(screen.queryByText("Only admins of acme change these.")).toBeNull();
  });

  it("says who can edit them once the server says no", async () => {
    renderPanel(clientAnswering("refused"));
    expect(await screen.findByText("Only admins of acme change these.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
  });

  it("keeps the standing context read-only, with no Save, and says it could not check when the check fails", async () => {
    renderPanel(clientAnswering("fails"));
    expect(await screen.findByText(/Could not check whether you may edit these preferences\./)).toBeTruthy();
    expect(await screen.findByLabelText("Standing context")).toHaveProperty("readOnly", true);
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
    expect(screen.queryByText("Only admins of acme change these.")).toBeNull();
  });
});
