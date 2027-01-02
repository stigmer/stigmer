/**
 * "Upload a new version" on a skill's page: a new version is a fresh upload
 * of the same name, which the server allows only to who may upload to the
 * organization (`can_create_skill`). The view offers the act, drawn as an
 * outline button, to that person, and never to a member, while the server
 * has not answered, or over a primary act the host passes itself (CON-01).
 * It opens the page's own uploader in a dialog that knows the skill; once
 * the upload is done the dialog closes and the page reads the skill again.
 * A host that keeps the upload elsewhere gets the act instead. A `stigmer.ai/plugin` label
 * on the skill changes nothing: the server never refuses an upload because
 * of it (stigmer/stigmer#2818).
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { strToU8, zipSync } from "fflate";
import type { ReactNode } from "react";
import { create } from "@bufbuild/protobuf";
import { Code, ConnectError, createRouterTransport } from "@connectrpc/connect";
import { Stigmer } from "@stigmer/client";
import { SkillSchema } from "@stigmer/apis/ai/stigmer/agentic/skill/v1/api_pb";
import { SkillQueryController } from "@stigmer/apis/ai/stigmer/agentic/skill/v1/query_pb";
import { SkillCommandController } from "@stigmer/apis/ai/stigmer/agentic/skill/v1/command_pb";
import { AgentQueryController } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/query_pb";
import { PluginSchema } from "@stigmer/apis/ai/stigmer/agentic/plugin/v1/api_pb";
import { PluginQueryController } from "@stigmer/apis/ai/stigmer/agentic/plugin/v1/query_pb";
import { GrantQueryController } from "@stigmer/apis/ai/stigmer/iam/grant/v1/query_pb";
import { StigmerContext } from "@stigmer/react-core";
import {
  SkillDetailView,
  type SkillDetailViewProps,
} from "../SkillDetailView.js";

afterEach(cleanup);

/** Who is looking: an admin may upload to the organization, a member may not, "asking" is never answered. */
type Viewer = "admin" | "member" | "asking";

interface Setup {
  readonly viewer: Viewer;
  readonly fromPlugin?: boolean;
  readonly props?: Partial<SkillDetailViewProps>;
}

function renderView({ viewer, fromPlugin = false, props = {} }: Setup) {
  const asked: { relation: string; kind: string; id: string }[] = [];
  const pushed: string[] = [];
  let reads = 0;
  const transport = createRouterTransport(({ service }) => {
    service(SkillQueryController, {
      getByReference: () => {
        reads += 1;
        return create(SkillSchema, {
          metadata: {
            id: "skl_1",
            org: "acme",
            slug: "triage",
            name: "triage",
            labels: fromPlugin ? { "stigmer.ai/plugin": "plg_1" } : {},
          },
          spec: { skillMd: "# Triage incidents" },
        });
      },
      listVersions: () => {
        throw new ConnectError("no history here", Code.Unimplemented);
      },
    });
    service(SkillCommandController, {
      push: (input) => {
        pushed.push(input.org);
        return create(SkillSchema, { metadata: { id: "skl_1", org: "acme", slug: "triage", name: "triage" } });
      },
    });
    service(AgentQueryController, { listBySkill: () => ({ entries: [] }) });
    service(PluginQueryController, {
      get: () =>
        create(PluginSchema, {
          metadata: {
            id: "plg_1",
            org: "acme",
            slug: "ledger",
            name: "Ledger",
          },
        }),
    });
    service(GrantQueryController, {
      checkMyPermission: (input) => {
        asked.push({
          relation: input.relation,
          kind: input.resource?.kind ?? "",
          id: input.resource?.id ?? "",
        });
        return viewer === "asking"
          ? new Promise<never>(() => {})
          : { isAuthorized: viewer === "admin" };
      },
    });
  });
  const client = new Stigmer({
    baseUrl: "/",
    getAccessToken: () => "t",
    customTransport: transport,
  });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <StigmerContext.Provider value={client}>{children}</StigmerContext.Provider>
  );
  const onUploadNewVersion = vi.fn();
  render(
    <SkillDetailView
      org="acme"
      slug="triage"
      onUploadNewVersion={onUploadNewVersion}
      {...props}
    />,
    { wrapper },
  );
  return { asked, onUploadNewVersion, pushed, reads: () => reads };
}

const UPLOAD = { name: "Upload a new version" } as const;

describe("SkillDetailView: Upload a new version", () => {
  it("offers it to someone who may upload to the organization, as an outline button that goes to the host's upload when it keeps one", async () => {
    const { asked, onUploadNewVersion } = renderView({ viewer: "admin" });

    const button = await screen.findByRole("button", UPLOAD);
    expect(button.className).toContain("stg:border-border");
    expect(button.className).not.toContain("stg:bg-primary ");
    expect(asked).toContainEqual({
      relation: "can_create_skill",
      kind: "organization",
      id: "acme",
    });
    // The page re-renders as its version history settles; click the button on screen until the click lands.
    await waitFor(() => {
      fireEvent.click(screen.getByRole("button", UPLOAD));
      expect(onUploadNewVersion).toHaveBeenCalledOnce();
    });
  });

  it("CON-01 never offers it to a member the server refuses", async () => {
    const { asked } = renderView({ viewer: "member" });

    await screen.findByRole("heading", { name: "triage" });
    await waitFor(() =>
      expect(asked.some((a) => a.relation === "can_create_skill")).toBe(true),
    );
    expect(screen.queryByRole("button", UPLOAD)).toBeNull();
  });

  it("CON-01 does not offer it while the server has not answered", async () => {
    renderView({ viewer: "asking" });

    await screen.findByRole("heading", { name: "triage" });
    expect(screen.queryByRole("button", UPLOAD)).toBeNull();
  });

  it("offers it on a labelled skill too, even while the labelled plugin exists", async () => {
    renderView({ viewer: "admin", fromPlugin: true });

    expect(await screen.findByRole("button", UPLOAD)).toBeTruthy();
    expect(screen.queryByText(/Installed by the plugin/)).toBeNull();
  });

  it("opens its own uploader knowing the skill, then reads the skill again once the version is up", async () => {
    const { pushed, reads } = renderView({ viewer: "admin", props: { onUploadNewVersion: undefined } });

    await waitFor(() => {
      fireEvent.click(screen.getByRole("button", UPLOAD));
      expect(screen.getByRole("dialog", { name: "Upload a new version of triage" })).toBeTruthy();
    });
    const dialog = screen.getByRole("dialog", { name: "Upload a new version of triage" });
    expect(within(dialog).getByText("Before you confirm, it says which of its agents get the new version.")).toBeTruthy();
    expect(within(dialog).getByText("stigmer push skill ./triage")).toBeTruthy();

    const input = dialog.querySelector<HTMLInputElement>('input[type="file"]')!;
    const bytes = zipSync({ "SKILL.md": strToU8("---\nname: triage\ndescription: Triage incidents.\n---\n# Triage\n") });
    fireEvent.change(input, { target: { files: [new File([new Uint8Array(bytes)], "triage.zip")] } });
    const before = reads();
    fireEvent.click(await within(dialog).findByRole("button", { name: "Upload triage" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Upload a new version of triage" })).toBeNull());
    expect(pushed).toEqual(["acme"]);
    await waitFor(() => expect(reads()).toBeGreaterThan(before));
  });

  it("closes its uploader on Cancel", async () => {
    renderView({ viewer: "admin", props: { onUploadNewVersion: undefined } });
    await waitFor(() => {
      fireEvent.click(screen.getByRole("button", UPLOAD));
      expect(screen.getByRole("dialog", { name: "Upload a new version of triage" })).toBeTruthy();
    });
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("keeps a primary act the host passes itself", async () => {
    renderView({
      viewer: "admin",
      props: {
        primaryAction: { id: "run", label: "Try it", onAction: () => {} },
      },
    });

    expect(await screen.findByRole("button", { name: "Try it" })).toBeTruthy();
    expect(screen.queryByRole("button", UPLOAD)).toBeNull();
  });
});
