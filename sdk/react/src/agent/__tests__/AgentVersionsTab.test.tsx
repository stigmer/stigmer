/**
 * The agent detail view's Versions tab: the tab carries the number of
 * versions on the history's first page, with "+" when more follow (a list
 * carries no total); it lists them newest first through the shared
 * timeline, the current one marked; selecting an older version shows how
 * its instructions differ from the current version's, and nothing when the
 * loaded history does not hold the current one; and an agent with no
 * recorded version yet says its next change records the first.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup, within } from "@testing-library/react";
import { create } from "@bufbuild/protobuf";
import { Code, ConnectError } from "@connectrpc/connect";
import { AgentVersionEntrySchema } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/version_pb";
import { samples } from "@stigmer/react-core/test";
import { AgentDetailView } from "../AgentDetailView";
import { ACME_ID, orgWrapper } from "../../organization/__tests__/org-fixture";

afterEach(cleanup);

const CURRENT = "b".repeat(64);
const OLDER = "a".repeat(64);

function renderView(
  versions: ReturnType<typeof create<typeof AgentVersionEntrySchema>>[],
  nextPageToken = "",
) {
  const agent = samples.agent({ name: "Reviewer", org: ACME_ID });
  // The server pages: a request answers its page size or the default of 50.
  const listVersions = vi.fn(async (req: { pageSize: number }) => ({
    entries: versions.slice(0, req.pageSize > 0 ? req.pageSize : 50),
    nextPageToken,
  }));
  render(<AgentDetailView org="acme" slug="reviewer" />, {
    wrapper: orgWrapper(
      {
        agent: { getByReference: vi.fn(async () => agent), listVersions },
        platform: { getServerInfo: vi.fn(async () => ({ singleOrg: false })) },
        grant: { checkMyPermission: vi.fn(async () => ({ isAuthorized: false })) },
      },
      undefined,
      true,
    ),
  });
  return { listVersions };
}

describe("AgentDetailView — the Versions tab", () => {
  it("reads N+ on the badge when more versions follow the first page", async () => {
    renderView(
      [create(AgentVersionEntrySchema, { versionHash: CURRENT, isCurrent: true, message: "latest" })],
      "tok_more",
    );
    const tab = await screen.findByRole("tab", { name: /Versions/ });
    expect(await within(tab).findByText("1+")).toBeTruthy();
  });

  it("lists the versions with the current one marked, and diffs an older version's instructions against the current", async () => {
    const { listVersions } = renderView([
      create(AgentVersionEntrySchema, {
        versionHash: CURRENT,
        isCurrent: true,
        tag: "stable",
        message: "tighter review",
        specSnapshot: { instructions: "Review pull requests.\nFlag missing tests." },
      }),
      create(AgentVersionEntrySchema, {
        versionHash: OLDER,
        message: "first cut",
        specSnapshot: { instructions: "Review pull requests." },
      }),
    ]);

    const tab = await screen.findByRole("tab", { name: /Versions/ });
    // The badge is the first page's length; no token follows, so no "+".
    expect(await within(tab).findByText("2")).toBeTruthy();
    expect(listVersions).toHaveBeenCalled();
    fireEvent.click(tab);

    expect(await screen.findByText("tighter review")).toBeTruthy();
    expect(screen.getByText("stable")).toBeTruthy();
    fireEvent.click(screen.getByText("first cut"));

    expect(await screen.findByText(/Comparing/)).toBeTruthy();
    expect(screen.getByText("instructions")).toBeTruthy();
    expect(screen.getByText("Flag missing tests.")).toBeTruthy();
    // The line both versions share is context, not removed and re-added.
    expect(screen.getAllByText("Review pull requests.")).toHaveLength(1);
  });

  it("shows no comparison when the loaded history does not hold the current version", async () => {
    renderView([
      create(AgentVersionEntrySchema, { versionHash: OLDER, message: "first cut", specSnapshot: { instructions: "Old." } }),
    ]);

    fireEvent.click(await screen.findByRole("tab", { name: /Versions/ }));
    fireEvent.click(await screen.findByText("first cut"));

    expect(screen.queryByText(/Comparing/)).toBeNull();
  });

  it("says an agent with no recorded version records its first on its next change", async () => {
    renderView([]);

    fireEvent.click(await screen.findByRole("tab", { name: /Versions/ }));

    expect(await screen.findByText("No versions yet. The agent's next change records its first version.")).toBeTruthy();
  });

  it("reports a failed first-page read with Try again instead of saying no versions yet, and recovers on retry", async () => {
    const agent = samples.agent({ name: "Reviewer", org: ACME_ID });
    const listVersions = vi
      .fn()
      .mockRejectedValueOnce(new ConnectError("unavailable", Code.Unavailable))
      .mockRejectedValueOnce(new ConnectError("unavailable", Code.Unavailable))
      .mockResolvedValue({
        entries: [
          create(AgentVersionEntrySchema, {
            versionHash: CURRENT,
            isCurrent: true,
            message: "recovered version",
          }),
        ],
        nextPageToken: "",
      });

    render(<AgentDetailView org="acme" slug="reviewer" />, {
      wrapper: orgWrapper(
        {
          agent: { getByReference: vi.fn(async () => agent), listVersions },
          platform: { getServerInfo: vi.fn(async () => ({ singleOrg: false })) },
          grant: { checkMyPermission: vi.fn(async () => ({ isAuthorized: false })) },
        },
        undefined,
        true,
      ),
    });

    fireEvent.click(await screen.findByRole("tab", { name: /Versions/ }));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain(
      "Couldn't read this agent's versions: unavailable. The agent itself is unchanged.",
    );
    expect(screen.queryByText(/No versions yet/)).toBeNull();

    fireEvent.click(within(alert).getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("recovered version")).toBeTruthy();
  });

  it("keeps loaded versions when Load more fails, shows a readable error with Try again, and appends on retry", async () => {
    const agent = samples.agent({ name: "Reviewer", org: ACME_ID });
    const firstPage = {
      entries: [
        create(AgentVersionEntrySchema, {
          versionHash: CURRENT,
          isCurrent: true,
          message: "latest version",
        }),
      ],
      nextPageToken: "tok_page_2",
    };
    const secondPage = {
      entries: [
        create(AgentVersionEntrySchema, {
          versionHash: OLDER,
          message: "older version",
        }),
      ],
      nextPageToken: "",
    };
    const listVersions = vi.fn(async (req: { pageToken?: string }) => {
      if (req.pageToken === "tok_page_2") {
        if (listVersions.mock.calls.filter(([r]) => r.pageToken === "tok_page_2").length === 1) {
          throw new ConnectError("unavailable", Code.Unavailable);
        }
        return secondPage;
      }
      return firstPage;
    });

    render(<AgentDetailView org="acme" slug="reviewer" />, {
      wrapper: orgWrapper(
        {
          agent: { getByReference: vi.fn(async () => agent), listVersions },
          platform: { getServerInfo: vi.fn(async () => ({ singleOrg: false })) },
          grant: { checkMyPermission: vi.fn(async () => ({ isAuthorized: false })) },
        },
        undefined,
        true,
      ),
    });

    fireEvent.click(await screen.findByRole("tab", { name: /Versions/ }));
    expect(await screen.findByText("latest version")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Load more" }));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Couldn't read the next ones: unavailable");
    expect(screen.getByText("latest version")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("older version")).toBeTruthy();
    expect(screen.getByText("latest version")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
