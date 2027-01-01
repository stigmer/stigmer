/**
 * The skill page's acts for an owner and a reader (CON-01), with the act a
 * console host declares (Copy ID) and the page's own Delete (given
 * `onDeleted`, requiring `can_delete`): the view checks them on the skill
 * it loaded, so an owner is offered Delete and a reader Copy ID alone,
 * from the first frame while the server has not answered. Nothing on the
 * page edits the skill in place, whoever looks: a skill changes only by a
 * new upload. A `stigmer.ai/plugin` label on the skill locks nothing, even
 * while the labelled plugin exists (stigmer/stigmer#2818).
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { create } from "@bufbuild/protobuf";
import { Code, ConnectError, createRouterTransport } from "@connectrpc/connect";
import { Stigmer } from "@stigmer/client";
import { SkillSchema } from "@stigmer/apis/ai/stigmer/agentic/skill/v1/api_pb";
import { SkillQueryController } from "@stigmer/apis/ai/stigmer/agentic/skill/v1/query_pb";
import { PluginSchema } from "@stigmer/apis/ai/stigmer/agentic/plugin/v1/api_pb";
import { PluginQueryController } from "@stigmer/apis/ai/stigmer/agentic/plugin/v1/query_pb";
import { GrantQueryController } from "@stigmer/apis/ai/stigmer/iam/grant/v1/query_pb";
import { StigmerContext } from "@stigmer/react-core";
import { SkillDetailView } from "../SkillDetailView.js";
import type { DetailAction } from "../../resource-detail/types.js";
import { openMenu } from "../../__tests__/helpers/open-menu";

afterEach(cleanup);

const HOST_ACTS: readonly DetailAction[] = [
  { id: "copy-id", label: "Copy ID", group: "clipboard", onAction: () => {} },
];

/** Who is looking: the owner holds every relation, a reader none, and "asking" is never answered. */
type Viewer = "owner" | "reader" | "asking";

function renderView(viewer: Viewer, labels: Record<string, string> = {}) {
  const asked: { relation: string; kind: string; id: string }[] = [];
  const transport = createRouterTransport(({ service }) => {
    service(SkillQueryController, {
      getByReference: () =>
        create(SkillSchema, {
          metadata: { id: "skl_1", org: "acme", slug: "triage", name: "triage", labels },
          spec: { skillMd: "# Triage incidents" },
        }),
      listVersions: () => {
        throw new ConnectError("no history here", Code.Unimplemented);
      },
    });
    service(PluginQueryController, {
      get: () => create(PluginSchema, { metadata: { id: "plg_1", org: "acme", slug: "toolkit", name: "Toolkit" } }),
    });
    service(GrantQueryController, {
      checkMyPermission: (input) => {
        asked.push({ relation: input.relation, kind: input.resource?.kind ?? "", id: input.resource?.id ?? "" });
        return viewer === "asking" ? new Promise<never>(() => {}) : { isAuthorized: viewer === "owner" };
      },
    });
  });
  const client = new Stigmer({ baseUrl: "/", getAccessToken: () => "t", customTransport: transport });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <StigmerContext.Provider value={client}>{children}</StigmerContext.Provider>
  );
  render(<SkillDetailView org="acme" slug="triage" editable actions={HOST_ACTS} onDeleted={() => {}} />, { wrapper });
  return { asked };
}

describe("SkillDetailView: the acts each person is offered", () => {
  it("CON-01 offers the owner Delete, and nothing that edits in place", async () => {
    const { asked } = renderView("owner");

    expect(await screen.findByRole("heading", { name: "What every agent sees" })).toBeTruthy();
    expect(screen.queryByText("Tag")).toBeNull();
    expect(screen.queryByRole("button", { name: /Add a description/ })).toBeNull();
    await openMenu(screen.getByRole("button", { name: "More actions" }));
    expect(screen.getByRole("menuitem", { name: "Delete" })).toBeTruthy();
    expect(asked).toContainEqual({ relation: "can_delete", kind: "skill", id: "skl_1" });
  });

  it("locks nothing on a labelled skill, while its labelled plugin exists", async () => {
    renderView("owner", { "stigmer.ai/plugin": "plg_1" });

    expect(await screen.findByRole("heading", { name: "What every agent sees" })).toBeTruthy();
    expect(screen.queryByText(/Installed by the plugin/)).toBeNull();
    await openMenu(screen.getByRole("button", { name: "More actions" }));
    expect(screen.getByRole("menuitem", { name: "Delete" })).toBeTruthy();
  });

  it("CON-01 offers a reader Copy ID alone, and a read-only page", async () => {
    renderView("reader");

    await openMenu(await screen.findByRole("button", { name: "More actions" }));
    expect(screen.getByRole("menuitem", { name: "Copy ID" })).toBeTruthy();
    expect(screen.queryByRole("menuitem", { name: "Delete" })).toBeNull();
  });

  it("CON-01 is read-only from the first frame, with no Delete, while the server has not answered", async () => {
    renderView("asking");

    await openMenu(await screen.findByRole("button", { name: "More actions" }));
    expect(screen.queryByRole("menuitem", { name: "Delete" })).toBeNull();
  });
});
