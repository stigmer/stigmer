/**
 * The skill page's version history, against an in-memory Connect backend:
 * the Versions tab shows the newest versions and loads older ones on
 * demand, each named by its number with what changed (or that nothing was
 * said) and its short hash, the tab's badge counting the newest's number;
 * picking two opens Compare as the page, named by their numbers, the older
 * first, and Versions goes back; a comparison the host's address names
 * (by number or hash) opens the page as it, and its pickers move the
 * address; and a server that serves no history (UNIMPLEMENTED) leaves the
 * tab out rather than failing the page.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { create } from "@bufbuild/protobuf";
import { Code, ConnectError, createRouterTransport } from "@connectrpc/connect";
import { Stigmer } from "@stigmer/client";
import { SkillSchema } from "@stigmer/apis/ai/stigmer/agentic/skill/v1/api_pb";
import { SkillQueryController } from "@stigmer/apis/ai/stigmer/agentic/skill/v1/query_pb";
import { GrantQueryController } from "@stigmer/apis/ai/stigmer/iam/grant/v1/query_pb";
import { StigmerContext } from "@stigmer/react-core";
import { SkillDetailView, type SkillDetailViewProps } from "../SkillDetailView.js";

afterEach(cleanup);

function renderView(history: boolean, props: Partial<SkillDetailViewProps> = {}) {
  const transport = createRouterTransport(({ service }) => {
    service(SkillQueryController, {
      getByReference: () =>
        create(SkillSchema, { metadata: { id: "skl_1", org: "acme", slug: "triage", name: "triage" } }),
      listVersions: (input) => {
        if (!history) throw new ConnectError("no history here", Code.Unimplemented);
        return input.pageToken === ""
          ? {
              entries: [
                {
                  versionHash: "9f2c41d07ab3e5c86d14",
                  tag: "stable",
                  isCurrent: true,
                  number: 2,
                  message: "Splits travel from meals",
                  artifactStorageKey: "skills/triage/2.zip",
                },
              ],
              nextPageToken: "older",
            }
          : {
              entries: [{ versionHash: "3b81e6a2c95d07f4e128", number: 1, artifactStorageKey: "skills/triage/1.zip" }],
              nextPageToken: "",
            };
      },
      listFiles: (input) => ({
        files: [{ path: "SKILL.md", sizeBytes: 8n, sha256: input.versionHash, executable: false }],
      }),
      readFile: (input) => ({ content: new TextEncoder().encode(`# ${input.versionHash.slice(0, 4)}\n`) }),
    });
    service(GrantQueryController, {
      checkMyPermission: () => ({ isAuthorized: false }),
    });
  });
  const client = new Stigmer({ baseUrl: "/", getAccessToken: () => "t", customTransport: transport });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <StigmerContext.Provider value={client}>{children}</StigmerContext.Provider>
  );
  render(<SkillDetailView org="acme" slug="triage" {...props} />, { wrapper });
}

describe("SkillDetailView: its versions", () => {
  it("shows the newest versions first, numbered, and loads older ones on demand", async () => {
    renderView(true);
    // The badge counts the newest version's number: how many versions there are.
    const tab = await screen.findByRole("tab", { name: /Versions/ });
    await waitFor(() => expect(tab.textContent).toBe("Versions2"));
    fireEvent.click(tab);
    expect(await screen.findByText("Version 2")).toBeTruthy();
    expect(screen.getByText("stable")).toBeTruthy();
    expect(screen.getByText("Splits travel from meals")).toBeTruthy();
    // The hash leaves the row: a version's own view says it.
    expect(screen.queryByText("9f2c41d07ab3")).toBeNull();
    expect(screen.getByRole("columnheader", { name: "Uploaded" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Load more" }));
    expect(await screen.findByText("Version 1")).toBeTruthy();
    expect(screen.getByText("Nothing said")).toBeTruthy();
  });

  it("opens two picked versions as the Compare page, the older first, and goes back to Versions", async () => {
    renderView(true);
    fireEvent.click(await screen.findByRole("tab", { name: /Versions/ }));
    fireEvent.click(await screen.findByRole("checkbox", { name: "Tick Version 2 to compare" }));
    expect(screen.getByRole("status").textContent).toBe("Version 2 ticked. Tick one more to compare.");
    fireEvent.click(screen.getByRole("button", { name: "Load more" }));
    fireEvent.click(await screen.findByRole("checkbox", { name: "Tick Version 1 to compare" }));
    fireEvent.click(screen.getByRole("button", { name: "Compare" }));
    expect(await screen.findByRole("heading", { name: "Compare Version 1 and Version 2" })).toBeTruthy();
    expect(await screen.findByText(/1 of 1 file changed/)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Versions" }));
    expect(await screen.findByRole("tab", { name: /Versions/, selected: true })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: /^Compare/ })).toBeNull();
  });

  it("opens the comparison the host's address names, by number or hash, and moves the address", async () => {
    const onCompareChange = vi.fn();
    const onOpenFileChange = vi.fn();
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    renderView(true, { compare: { from: "1", to: "9f2c41d" }, onCompareChange, onOpenFileChange, fileHref: ({ path }) => `https://x/triage?compare=1..2&file=${path}` });
    // The older version is on the second page: the page reads on until both are found.
    expect(await screen.findByRole("heading", { name: "Compare Version 1 and Version 2" })).toBeTruthy();
    // The open file and its link are the host's, as the page's viewer's are.
    fireEvent.click((await screen.findByRole("treeitem", { name: /^SKILL\.md/ })).querySelector("button")!);
    expect(onOpenFileChange).toHaveBeenCalledWith({ path: "SKILL.md" });
    fireEvent.click(await screen.findByRole("button", { name: "Copy a link to this file's changes" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith("https://x/triage?compare=1..2&file=SKILL.md"));

    fireEvent.change(await screen.findByRole("combobox", { name: "Compare to" }), { target: { value: "3b81e6a2c95d07f4e128" } });
    expect(onCompareChange).toHaveBeenLastCalledWith({ from: "1", to: "1" });
    fireEvent.click(screen.getByRole("button", { name: "Versions" }));
    expect(onCompareChange).toHaveBeenLastCalledWith(null);
  });

  it("leaves the tab out when the server serves no history", async () => {
    renderView(false);
    expect((await screen.findAllByText("triage")).length).toBeGreaterThan(0);
    expect(screen.queryByRole("tab", { name: "Versions" })).toBeNull();
  });
});
