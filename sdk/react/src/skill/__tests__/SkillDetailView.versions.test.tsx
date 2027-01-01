/**
 * The skill page's version history, against an in-memory Connect backend:
 * the Versions tab shows the newest versions and loads older ones on
 * demand, each named by its number with what changed (or that nothing was
 * said) and its short hash, the tab's badge counting the newest's number;
 * picking two opens Compare named by their numbers; and a server that
 * serves no history (UNIMPLEMENTED) leaves the tab out rather than failing
 * the page.
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { create } from "@bufbuild/protobuf";
import { Code, ConnectError, createRouterTransport } from "@connectrpc/connect";
import { Stigmer } from "@stigmer/client";
import { SkillSchema } from "@stigmer/apis/ai/stigmer/agentic/skill/v1/api_pb";
import { SkillQueryController } from "@stigmer/apis/ai/stigmer/agentic/skill/v1/query_pb";
import { GrantQueryController } from "@stigmer/apis/ai/stigmer/iam/grant/v1/query_pb";
import { StigmerContext } from "@stigmer/react-core";
import { SkillDetailView } from "../SkillDetailView.js";

afterEach(cleanup);

function renderView(history: boolean) {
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
    });
    service(GrantQueryController, {
      checkMyPermission: () => ({ isAuthorized: false }),
    });
  });
  const client = new Stigmer({ baseUrl: "/", getAccessToken: () => "t", customTransport: transport });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <StigmerContext.Provider value={client}>{children}</StigmerContext.Provider>
  );
  render(<SkillDetailView org="acme" slug="triage" />, { wrapper });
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
    expect(screen.getByText("9f2c41d07ab3")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Load more" }));
    expect(await screen.findByText("Version 1")).toBeTruthy();
    expect(screen.getByText("Nothing said about what changed")).toBeTruthy();
    expect(screen.getByText("3b81e6a2c95d")).toBeTruthy();
  });

  it("names two picked versions by their numbers in Compare", async () => {
    renderView(true);
    fireEvent.click(await screen.findByRole("tab", { name: /Versions/ }));
    fireEvent.click(await screen.findByText("Version 2"));
    expect(screen.getByRole("status").textContent).toContain("Select another version to compare with Version 2");
    fireEvent.click(screen.getByRole("button", { name: "Load more" }));
    fireEvent.click(await screen.findByText("Version 1"));
    expect(await screen.findByText("Compare Version 2 and Version 1")).toBeTruthy();
  });

  it("leaves the tab out when the server serves no history", async () => {
    renderView(false);
    expect((await screen.findAllByText("triage")).length).toBeGreaterThan(0);
    expect(screen.queryByRole("tab", { name: "Versions" })).toBeNull();
  });
});
