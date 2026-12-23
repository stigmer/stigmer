/**
 * The Skills and Plugins editors' Upload pop-ups, on the agent's page: what
 * the uploader makes is added to the agent by its id and the pop-up closes;
 * Cancel closes it and adds nothing. The uploaders themselves are pinned by
 * their own tests (`skill/__tests__`, `plugin/__tests__`); here they are
 * stand-ins that finish or cancel, so only the editors' wiring is read.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { create } from "@bufbuild/protobuf";
import { AgentSpecSchema } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/spec_pb";
import type { Agent } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import { samples } from "@stigmer/react-core/test";
import { AgentDetailView } from "../../AgentDetailView";
import { sentRefs, sentUpdate } from "../../../internal/__tests__/sent-update";
import {
  ACME_ID,
  orgWrapper,
} from "../../../organization/__tests__/org-fixture";

vi.mock("../../../skill/SkillUploader", () => ({
  SkillUploader: (props: {
    readonly onComplete?: (skill: unknown) => void;
    readonly onCancel?: () => void;
  }) => (
    <div>
      <button
        type="button"
        onClick={() =>
          props.onComplete?.(
            samples.skill({ name: "month-end", org: ACME_ID, id: "skl_new" }),
          )
        }
      >
        Finish the upload
      </button>
      <button type="button" onClick={() => props.onCancel?.()}>
        Cancel the upload
      </button>
    </div>
  ),
}));

vi.mock("../../../plugin/PluginUploader", () => ({
  PluginUploader: (props: {
    readonly onComplete?: (outcome: unknown) => void;
    readonly onCancel?: () => void;
  }) => (
    <div>
      <button
        type="button"
        onClick={() =>
          props.onComplete?.({
            plugin: samples.plugin({
              name: "ledger-tools",
              org: ACME_ID,
              id: "plg_new",
            }),
          })
        }
      >
        Finish the upload
      </button>
      <button type="button" onClick={() => props.onCancel?.()}>
        Cancel the upload
      </button>
    </div>
  ),
}));

afterEach(cleanup);
beforeEach(() => localStorage.clear());

function renderView() {
  const agent = samples.agent({
    name: "Ledger Reviewer",
    slug: "ledger-reviewer",
    org: ACME_ID,
  });
  agent.spec = create(AgentSpecSchema, { instructions: "Review the ledger." });
  const update = vi.fn(async (resource: Agent, paths: string[]) => {
    void paths;
    return resource;
  });
  render(<AgentDetailView org="acme" slug="ledger-reviewer" editable />, {
    wrapper: orgWrapper(
      {
        agent: { getByReference: vi.fn(async () => agent), update },
        skill: {
          list: vi.fn(async () => ({ entries: [], nextPageToken: "" })),
        },
        plugin: {
          list: vi.fn(async () => ({ entries: [], nextPageToken: "" })),
        },
        platform: { getServerInfo: vi.fn(async () => ({ singleOrg: false })) },
        grant: {
          checkMyPermission: vi.fn(async () => ({ isAuthorized: true })),
        },
      },
      undefined,
      true,
    ),
  });
  return { update };
}

async function openUpload(part: "skill" | "plugin"): Promise<HTMLElement> {
  fireEvent.click(await screen.findByRole("button", { name: `Add a ${part}` }));
  fireEvent.click(
    await screen.findByRole("button", { name: `Upload a ${part}` }),
  );
  return screen.findByRole("dialog", { name: `Upload a ${part}` });
}

describe("the editors' Upload pop-ups", () => {
  it("adds a skill uploaded in the pop-up to the agent by its id, and closes it", async () => {
    const { update } = renderView();
    const dialog = await openUpload("skill");
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Finish the upload" }),
    );

    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    expect(
      sentRefs(sentUpdate<Agent>(update).resource.spec?.skillRefs),
    ).toEqual([{ org: ACME_ID, slug: "", id: "skl_new" }]);
    expect(screen.queryByRole("dialog", { name: "Upload a skill" })).toBeNull();
  });

  it("adds a plugin uploaded in the pop-up to the agent by its id, and closes it", async () => {
    const { update } = renderView();
    const dialog = await openUpload("plugin");
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Finish the upload" }),
    );

    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    expect(sentRefs(sentUpdate<Agent>(update).resource.spec?.plugins)).toEqual([
      { org: ACME_ID, slug: "", id: "plg_new" },
    ]);
    expect(
      screen.queryByRole("dialog", { name: "Upload a plugin" }),
    ).toBeNull();
  });

  it.each(["skill", "plugin"] as const)(
    "closes the %s pop-up on the uploader's Cancel, adding nothing",
    async (part) => {
      const { update } = renderView();
      const dialog = await openUpload(part);
      fireEvent.click(
        within(dialog).getByRole("button", { name: "Cancel the upload" }),
      );

      await waitFor(() =>
        expect(
          screen.queryByRole("dialog", { name: `Upload a ${part}` }),
        ).toBeNull(),
      );
      expect(update).not.toHaveBeenCalled();
    },
  );
});
