/**
 * The agent page's Versions tab, through the page as a person meets it:
 * - the tab's badge is the newest version's number, and "N+" only from a
 *   server that doesn't number versions;
 * - the list: "3 versions", each row "Version N" with Current and its tag,
 *   who saved it and its note, what it changed against the one before it
 *   ("Its first version." for version 1) and how it did (the quality
 *   report's answers and problems, the latest eval run's cases);
 * - an opened version: when and by whom with its code, what it changed
 *   part by part (a model the registry doesn't know as written), its
 *   answers opening Quality's Needs a look on that version and its cases
 *   Quality's Cases, Compare with… (against
 *   the current version, or the one before for the current), See it as it
 *   was (the overview, read-only, on its definition, its index taking the
 *   reader to a group of that version); Tag it and Go back
 *   only for an editor, each closed on Escape with nothing saved;
 * - Compare two versions: What changed from the older to the newer, and
 *   How each did, with each case's result on both;
 * - a quality report or cases read that fails says so in Quality's words
 *   in the rows, an opened version and Compare, never "not used";
 * - Tag it: the tag call, a tag that moves, and a refusal; the places
 *   following the tag named, and Go back naming what moves and what stays,
 *   from the page's one read of the places;
 * - Go back: one save of the version's definition by the `spec` path with
 *   the etag read; refused before it is pressed for a non-admin bringing
 *   back an MCP server and for a subagent the viewer may not run (and
 *   not offered while that run check is out); a
 *   deleted skill offered as "Save version 2 without it", saying it
 *   writes version 4; a teammate's
 *   save while it was open reads the agent again and says whose; a member
 *   may go back past MCP servers the agent already has; a failed save says
 *   why; a save that moves the current version reads the list again;
 * - Current again after a going back; a guest's words;
 * - no versions, a failed first read, a failed next page.
 */
import { describe, it, expect, vi, afterEach, beforeAll, beforeEach } from "vitest";
import { render, screen, fireEvent, cleanup, within, waitFor } from "@testing-library/react";
import { create, type MessageInitShape } from "@bufbuild/protobuf";
import { timestampFromDate } from "@bufbuild/protobuf/wkt";
import { Code, ConnectError } from "@connectrpc/connect";
import { StigmerError } from "@stigmer/client";
import { AgentVersionEntrySchema } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/version_pb";
import type { Agent } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import { AgentSpecSchema, type AgentSpec } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/spec_pb";
import { AgentQualityReportSchema } from "@stigmer/apis/ai/stigmer/agentic/score/v1/io_pb";
import { EvalRunPhase } from "@stigmer/apis/ai/stigmer/agentic/evalrun/v1/status_pb";
import { ErrorInfoSchema } from "@stigmer/apis/google/rpc/error_details_pb";
import { samples } from "@stigmer/react-core/test";
import { AgentDetailView } from "../AgentDetailView";
import { ACME_ID, GLOBEX_ID, GUEST_ORGS, orgWrapper } from "../../organization/__tests__/org-fixture";
import { agentEvalRunWith } from "../../eval-run/__tests__/eval-fixture.agent";

vi.mock("../../models/ModelSelector.js", () => ({
  ModelSelector: () => <span>model picker</span>,
}));

beforeEach(() => {
  // A date shows its year once the year is over, so the clock stays in the fixtures' year.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-07-31T12:00:00Z"));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});
beforeAll(() => {
  if (!("ResizeObserver" in globalThis)) {
    (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
  }
});

const V1 = "a".repeat(64);
const V2 = "c".repeat(64);
const V3 = "b".repeat(64);
const DAY = (d: number) => new Date(Date.UTC(2026, 6, d, 12));

type Entry = ReturnType<typeof create<typeof AgentVersionEntrySchema>>;
type SpecInit = MessageInitShape<typeof AgentSpecSchema>;

function entry(
  hash: string,
  number: number,
  spec: SpecInit,
  extra: { readonly message?: string; readonly tag?: string; readonly isCurrent?: boolean } = {},
): Entry {
  return create(AgentVersionEntrySchema, {
    versionHash: hash,
    number,
    appliedAt: timestampFromDate(DAY(number + 5)),
    appliedBy: { id: number === 1 ? "ida_ada" : "ida_grace", displayName: number === 1 ? "Ada Lovelace" : "Grace Hopper" },
    specSnapshot: spec,
    ...extra,
  });
}

const S1 = { instructions: "Review pull requests." };
const S2 = {
  instructions: "Review pull requests.\nFlag missing tests.",
  mcpServers: [{ name: "jira", url: "https://jira.example/mcp" }],
};
const S3 = { instructions: "Review pull requests.\nFlag missing tests." };

function history(current = V3): Entry[] {
  return [
    entry(V3, 3, S3, { message: "drops jira", isCurrent: current === V3 }),
    entry(V2, 2, S2, { message: "adds jira", tag: "stable", isCurrent: current === V2 }),
    // The first save said nothing: its row shows what it is instead.
    entry(V1, 1, S1, { isCurrent: current === V1 }),
  ];
}

interface Setup {
  readonly entries?: Entry[];
  readonly nextPageToken?: string;
  readonly current?: string;
  readonly editable?: boolean;
  readonly admin?: boolean;
  readonly runnable?: boolean | "pending";
  readonly org?: string;
  readonly listVersions?: (req: { pageToken?: string; pageSize?: number }) => Promise<unknown>;
  readonly update?: (...args: unknown[]) => Promise<unknown>;
  readonly tagVersion?: (...args: unknown[]) => Promise<unknown>;
  readonly spec?: SpecInit;
  /** The quality report's read is refused, as past 50,000 grades. */
  readonly qualityFails?: boolean;
  /** The latest eval runs' read fails. */
  readonly evalRunsFail?: boolean;
  /** The agent's channels, each as `[name, the version its reference names]`. */
  readonly channels?: readonly (readonly [string, string])[];
}

function agentAt(current: string, spec: SpecInit, org: string, etag = "etag-1"): Agent {
  const agent = samples.agent({ name: "Reviewer", org });
  agent.metadata = { ...agent.metadata!, etag };
  agent.spec = { ...agent.spec!, ...spec } as AgentSpec;
  agent.status = {
    ...agent.status!,
    versionHash: current,
    audit: {
      specAudit: {
        updatedAt: timestampFromDate(DAY(20)),
        updatedBy: { id: "ida_grace", displayName: "Grace Hopper" },
      },
    },
  } as Agent["status"];
  return agent;
}

function renderTab(setup: Setup = {}) {
  const current = setup.current ?? V3;
  const org = setup.org ?? ACME_ID;
  const entries = setup.entries ?? history(current);
  let agent = agentAt(current, setup.spec ?? (current === V2 ? S2 : current === V1 ? S1 : S3), org);
  const getByReference = vi.fn(async () => agent);
  const listVersions = vi.fn(
    setup.listVersions ??
      (async (req: { pageSize?: number }) => ({
        entries: entries.slice(0, req.pageSize !== undefined && req.pageSize > 0 ? req.pageSize : 50),
        nextPageToken: setup.nextPageToken ?? "",
      })),
  );
  const update = vi.fn(setup.update ?? (async () => agent));
  const tagVersion = vi.fn(setup.tagVersion ?? (async () => agent));
  const checkMyPermission = vi.fn(async (input: { relation: string }) => {
    if (input.relation === "can_execute" && setup.runnable === "pending") return new Promise<never>(() => undefined);
    return {
    isAuthorized:
      input.relation === "can_edit"
        ? setup.editable !== false
        : input.relation === "can_create_plugin"
          ? setup.admin !== false
          : input.relation === "can_execute"
            ? setup.runnable !== false
            : false,
    };
  });
  const report = create(AgentQualityReportSchema, {
    versions: [
      { agentVersionHash: V3, summary: { runs: 12, flaggedRuns: 3 } },
      { agentVersionHash: V2, summary: { runs: 4, flaggedRuns: 0, metrics: [
        { metric: "run-health", passed: 3, failed: 1 },
        { metric: "feedback", passed: 2, failed: 1 },
        { metric: "judge", passed: 1, failed: 1 },
      ] } },
    ],
  });
  const caseCount = 6;
  render(<AgentDetailView org="acme" slug="reviewer" editable />, {
    wrapper: orgWrapper(
      {
        agent: {
          getByReference,
          listVersions,
          update,
          tagVersion,
          getVersion: vi.fn(async () => {
            throw new ConnectError("not found", Code.NotFound);
          }),
          listBySubagent: vi.fn(async () => ({ entries: [], nextPageToken: "" })),
        },
        channel: {
          listByAgent: vi.fn(async () => ({
            entries: (setup.channels ?? []).map(([name, version], index) => ({
              metadata: { id: `chn_${index}`, org, slug: `chn-${index}`, name },
              spec: { agentRef: { org, slug: "reviewer", version }, enabled: true, type: { case: "web", value: {} } },
            })),
            nextPageToken: "",
          })),
        },
        routine: { listByAgent: vi.fn(async () => ({ entries: [], nextPageToken: "" })) },
        score: {
          getAgentQualityReport: vi.fn(async () => {
            if (setup.qualityFails === true) {
              throw new ConnectError("too many grades to count", Code.FailedPrecondition);
            }
            return report;
          }),
          listFlaggedByAgent: vi.fn(async () => ({ entries: [], nextPageToken: "" })),
        },
        eval: {
          getByAgent: vi.fn(async () => ({ status: { caseCount } })),
        },
        evalrun: {
          listByAgent: vi.fn(async () => {
            if (setup.evalRunsFail === true) throw new ConnectError("unavailable", Code.Unavailable);
            return {
            entries: [
              agentEvalRunWith([], {
                version: V3,
                phase: EvalRunPhase.completed,
                evals: [
                  {
                    slug: "reviewer",
                    cases: ["a", "b", "c", "d", "e", "f"].map((name, i) => ({ name, score: i < 4 ? 1 : 0 })),
                  },
                ],
              }),
            ],
            nextPageToken: "",
          };
          }),
        },
        identityAccount: { whoAmI: vi.fn(async () => ({ metadata: { id: "ida_me" }, spec: { idpId: "" } })) },
        platform: { getServerInfo: vi.fn(async () => ({ singleOrg: false })) },
        grant: { checkMyPermission },
      },
      // Globex's agent is a guest's: the person belongs to Acme, Globex's child.
      org === GLOBEX_ID ? GUEST_ORGS : undefined,
      true,
    ),
  });
  return {
    listVersions,
    update,
    tagVersion,
    getByReference,
    checkMyPermission,
    setAgent: (next: Agent) => {
      agent = next;
    },
  };
}

async function openTab() {
  fireEvent.click(await screen.findByRole("tab", { name: /Versions/ }));
}

async function openVersion(number: number) {
  fireEvent.click(await screen.findByRole("button", { name: new RegExp(`^Version ${number}\\b`) }));
  return screen.findByRole("heading", { level: 3, name: new RegExp(`^Version ${number}`) });
}

describe("AgentDetailView — the Versions tab", () => {
  it("counts the versions on the badge by the newest's number, and N+ only when unnumbered", async () => {
    renderTab();
    const tab = await screen.findByRole("tab", { name: /Versions/ });
    expect(await within(tab).findByText("3")).toBeTruthy();
    cleanup();

    renderTab({
      entries: [create(AgentVersionEntrySchema, { versionHash: V3, isCurrent: true, message: "latest" })],
      nextPageToken: "tok_more",
    });
    const unnumbered = await screen.findByRole("tab", { name: /Versions/ });
    expect(await within(unnumbered).findByText("1+")).toBeTruthy();
  });

  it("lists every version with its number, who saved it, what it changed and how it did", async () => {
    renderTab();
    await openTab();

    expect(await screen.findByRole("heading", { name: "3 versions" })).toBeTruthy();
    expect(
      screen.getByText("Newest first, by when each was first saved. Each save that changes what the agent is adds one."),
    ).toBeTruthy();
    expect(screen.getAllByRole("columnheader").map((cell) => cell.textContent)).toEqual([
      "Compare",
      "Version",
      "What changed",
      "Its tests",
      "Runs in",
      "Saved",
    ]);
    const newest = (await screen.findByRole("button", { name: /^Version 3\b/ })).closest("tr")!;
    expect(within(newest).getByText("Current")).toBeTruthy();
    expect(within(newest).getByText("drops jira")).toBeTruthy();
    // The row says who by first name; its tooltip says the whole name.
    expect(newest.querySelector("time")!.textContent).toMatch(/ · Grace$/);
    // Its own note says what changed: the computed summary stands in only where a save said nothing.
    expect(within(newest).queryByText("MCP server removed: jira")).toBeNull();
    expect(await within(newest).findByText("12 answers, 3 with a problem · 4 of 6 cases pass")).toBeTruthy();

    const middle = screen.getByRole("button", { name: /^Version 2\b/ }).closest("tr")!;
    expect(within(middle).getByText("stable")).toBeTruthy();
    expect(within(middle).queryByText(/Instructions: 1 line added · MCP server added: jira/)).toBeNull();
    expect(within(middle).getByText("4 answers, 0 with a problem · No case ran on it")).toBeTruthy();

    const oldest = screen.getByRole("button", { name: /^Version 1\b/ }).closest("tr")!;
    expect(within(oldest).getByText("Its first version.")).toBeTruthy();
    expect(within(oldest).getByText("Not used in the last 90 days · No case ran on it")).toBeTruthy();
  });

  it("opens a version with what it changed part by part, and shows it as it was, read-only", async () => {
    renderTab();
    await openTab();
    const heading = await openVersion(2);
    const detail = heading.closest("[data-version]") as HTMLElement;

    expect(within(detail).getByText(/^Saved .* by Grace Hopper ·/)).toBeTruthy();
    expect(within(detail).getByText(V2.slice(0, 12))).toBeTruthy();
    expect(within(detail).getByText("What it changed, against version 1")).toBeTruthy();
    expect(within(detail).getByText("Flag missing tests.")).toBeTruthy();
    expect(within(detail).getByText("jira")).toBeTruthy();
    expect(within(detail).getByText(/^Unchanged: /)).toBeTruthy();
    expect(within(detail).getByRole("button", { name: "4 answers, 0 with a problem" })).toBeTruthy();
    expect(within(detail).getByRole("button", { name: "Tag it" })).toBeTruthy();
    expect(within(detail).getByRole("button", { name: "Go back to this version" })).toBeTruthy();

    fireEvent.click(within(detail).getByRole("button", { name: "See it as it was" }));
    expect(await screen.findByText(/^Version 2, as it was saved on /)).toBeTruthy();
    expect(screen.getByText("Read-only. A conversation that ran on it was told this.")).toBeTruthy();
    fireEvent.click(screen.getAllByRole("button", { name: "Back to versions" })[0]!);
    expect(await screen.findByRole("heading", { level: 3, name: /^Version 2/ })).toBeTruthy();
  });

  it("takes the reader to a group of the version as it was from its own index", async () => {
    const scrolled: Element[] = [];
    const scrollIntoView = vi.fn(function (this: Element) {
      scrolled.push(this);
    });
    Element.prototype.scrollIntoView = scrollIntoView;
    try {
      renderTab();
      await openTab();
      const heading = await openVersion(2);
      fireEvent.click(within(heading.closest("[data-version]") as HTMLElement).getByRole("button", { name: "See it as it was" }));
      const banner = await screen.findByText(/^Version 2, as it was saved on /);
      const view = banner.closest("[data-version]") ?? document.body;
      const indexes = within(view as HTMLElement).getAllByRole("navigation", { name: "What it is made of" });
      fireEvent.click(within(indexes[indexes.length - 1]!).getAllByRole("button")[3]!);
      expect(scrolled.map((element) => element.getAttribute("data-scroll-target"))).toEqual(["agent-group-works"]);
    } finally {
      delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
    }
  });

  it("closes an opened version and gives the list its full width back", async () => {
    renderTab();
    await openTab();
    const footnote = /^Who saved each version, and when, is the save's own record\./;
    expect(await screen.findByText(footnote)).toBeTruthy();
    const heading = await openVersion(2);
    expect(screen.queryByText(footnote)).toBeNull();
    fireEvent.click(within(heading.closest("[data-version]") as HTMLElement).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("heading", { level: 3, name: /^Version 2/ })).toBeNull());
    expect(screen.getByText(footnote)).toBeTruthy();
  });

  it("offers a reader neither Tag it nor Go back", async () => {
    renderTab({ editable: false });
    await openTab();
    const heading = await openVersion(1);
    const detail = heading.closest("[data-version]") as HTMLElement;
    expect(within(detail).getByText("Nothing came before it.")).toBeTruthy();
    expect(within(detail).getByRole("button", { name: "Compare with…" })).toBeTruthy();
    expect(within(detail).queryByRole("button", { name: "Tag it" })).toBeNull();
    expect(within(detail).queryByRole("button", { name: "Go back to this version" })).toBeNull();
  });

  it("compares two versions: what changed from the older to the newer, and how each did", async () => {
    renderTab();
    await openTab();
    fireEvent.click(await screen.findByRole("checkbox", { name: "Tick Version 3 to compare" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Tick Version 2 to compare" }));
    fireEvent.click(screen.getByRole("button", { name: "Compare" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Version 2"), { target: { value: V1 } });
    expect(within(dialog).getByText("From version 1 to version 3")).toBeTruthy();
    expect(within(dialog).getByText("Flag missing tests.")).toBeTruthy();

    fireEvent.change(within(dialog).getByLabelText("Version 2"), { target: { value: V2 } });
    fireEvent.click(within(dialog).getByRole("button", { name: "How each did" }));
    const checks = within(dialog).getByRole("row", { name: /Passed the checks/ });
    expect(within(checks).getAllByRole("cell").map((cell) => cell.textContent)).toEqual(["None", "3 of 4"]);
    const thumbs = within(dialog).getByRole("row", { name: /Thumbs/ });
    expect(within(thumbs).getAllByRole("cell").map((cell) => cell.textContent)).toEqual(["0 up, 0 down", "2 up, 1 down"]);
    const cases = within(dialog).getByRole("row", { name: /Cases/ });
    expect(within(cases).getAllByRole("cell").map((cell) => cell.textContent)).toEqual(["4 of 6 cases pass", "No case ran on it"]);
    // Each case's result on both, side by side.
    const caseA = within(dialog).getByRole("row", { name: /^A / });
    expect(within(caseA).getAllByRole("cell").map((cell) => cell.textContent)).toEqual([expect.stringMatching(/^Passed \d+ of \d+$/), "Not run"]);
    const caseE = within(dialog).getByRole("row", { name: /^E / });
    expect(within(caseE).getAllByRole("cell").map((cell) => cell.textContent)).toEqual([expect.stringMatching(/^Failed \d+ of \d+$/), "Not run"]);
  });

  it("says a version's counts couldn't be read when the quality report fails, never that it wasn't used", async () => {
    renderTab({ qualityFails: true });
    await openTab();
    await waitFor(() => expect(screen.getAllByText(/^Couldn't be counted just now/).length).toBe(3));
    expect(screen.queryByText(/Not used/)).toBeNull();
    expect(screen.queryByText(/with a problem/)).toBeNull();

    fireEvent.click(await screen.findByRole("checkbox", { name: "Tick Version 3 to compare" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Tick Version 2 to compare" }));
    fireEvent.click(screen.getByRole("button", { name: "Compare" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "How each did" }));
    expect(within(dialog).queryByRole("row", { name: /Passed the checks/ })).toBeNull();
    expect(within(dialog).getByText("Couldn't be counted just now.")).toBeTruthy();
    expect(within(dialog).getByRole("row", { name: /Cases/ })).toBeTruthy();
    fireEvent(dialog, new Event("cancel", { cancelable: true }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    const heading = await openVersion(3);
    const detail = heading.closest("[data-version]") as HTMLElement;
    expect(within(detail).getByText("Couldn't be counted just now")).toBeTruthy();
    expect(within(detail).getByText("4 of 6 cases pass")).toBeTruthy();
  });

  it("says a version's cases couldn't be read when their eval runs fail", async () => {
    renderTab({ evalRunsFail: true });
    await openTab();
    await waitFor(() =>
      expect(screen.getAllByText("12 answers, 3 with a problem · The cases couldn't be read just now").length).toBe(1),
    );
    expect(screen.queryByText(/No case ran on it/)).toBeNull();
  });

  it("tags a version, says a tag moves, and says so when refused", async () => {
    const { tagVersion } = renderTab({
      tagVersion: vi
        .fn()
        .mockRejectedValueOnce(new StigmerError("permission-denied", "no", Code.PermissionDenied))
        .mockResolvedValue({}),
    });
    await openTab();
    const heading = await openVersion(3);
    fireEvent.click(within(heading.closest("[data-version]") as HTMLElement).getByRole("button", { name: "Tag it" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/Taken by this agent:/).textContent).toContain("stable (version 2)");
    fireEvent.change(within(dialog).getByRole("textbox"), { target: { value: "stable" } });
    expect(within(dialog).getByText(/It moves here: a tag names one version at a time\./)).toBeTruthy();
    expect(within(dialog).getByText("A tag can be moved to another version. It can't be removed.")).toBeTruthy();

    fireEvent.click(within(dialog).getByRole("button", { name: "Tag version 3" }));
    expect(await within(dialog).findByText("Not tagged: you may no longer edit this agent.")).toBeTruthy();
    expect(dialog.textContent).toContain("Someone changed who can edit it while this was open. Nothing changed.");
    fireEvent.click(within(dialog).getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(tagVersion).toHaveBeenLastCalledWith(expect.objectContaining({ versionHash: V3, tag: "stable" }));
  });

  it("names the places a tag moves and the places Go back moves and keeps, from the page's read of them", async () => {
    renderTab({ channels: [["Help desk", "stable"], ["Website chat", ""]] });
    await openTab();
    const heading = await openVersion(3);
    fireEvent.click(within(heading.closest("[data-version]") as HTMLElement).getByRole("button", { name: "Tag it" }));
    const tagDialog = await screen.findByRole("dialog");
    fireEvent.change(within(tagDialog).getByRole("textbox"), { target: { value: "stable" } });
    expect(
      await within(tagDialog).findByText(
        (_, node) =>
          node?.tagName === "P" &&
          node.textContent === "Help desk follows stable. Moving it here starts Help desk\u2019s new conversations on version 3; ones under way keep theirs.",
      ),
    ).toBeTruthy();
    fireEvent(tagDialog, new Event("cancel", { cancelable: true }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    const older = await openVersion(1);
    fireEvent.click(within(older.closest("[data-version]") as HTMLElement).getByRole("button", { name: "Go back to this version" }));
    const backDialog = await screen.findByRole("dialog");
    expect(
      within(backDialog).getByText("New conversations, the chat link Website chat, and code that asks for the current version."),
    ).toBeTruthy();
    expect(
      within(backDialog).getByText((_, node) => node?.tagName === "P" && node.textContent === "Help desk follows stable, on version 2."),
    ).toBeTruthy();
  });

  it("goes back with one save of the version's definition, by the spec path and the etag read", async () => {
    const { update } = renderTab();
    await openTab();
    const heading = await openVersion(2);
    fireEvent.click(
      within(heading.closest("[data-version]") as HTMLElement).getByRole("button", { name: "Go back to this version" }),
    );
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Go back to version 2?")).toBeTruthy();
    expect(within(dialog).getByText("It becomes the current version. Nothing is deleted.")).toBeTruthy();
    expect(within(dialog).getByText("What changes, against version 3 (current)")).toBeTruthy();
    expect(within(dialog).getByText("New conversations, and code that asks for the current version.")).toBeTruthy();
    expect(dialog.textContent).toContain("Anything that names a tag or a version keeps it: stable is on version 2.");
    expect(within(dialog).getByText("Every version stays in this list. Version 2 keeps its number and its date, and its note.")).toBeTruthy();

    fireEvent.click(within(dialog).getByRole("button", { name: "Go back to version 2" }));
    await waitFor(() => expect(update).toHaveBeenCalled());
    const [resource, paths] = update.mock.calls[0] as [{ metadata: { etag: string }; spec: AgentSpec }, string[]];
    expect(paths).toEqual(["spec"]);
    expect(resource.metadata.etag).toBe("etag-1");
    expect(resource.spec.mcpServers.map((server) => server.name)).toEqual(["jira"]);
    expect(resource.spec.instructions).toBe(S2.instructions);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("can't go back for a member bringing back an MCP server, and says to ask an admin", async () => {
    const { update } = renderTab({ admin: false });
    await openTab();
    const heading = await openVersion(2);
    fireEvent.click(
      within(heading.closest("[data-version]") as HTMLElement).getByRole("button", { name: "Go back to this version" }),
    );
    const dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findByText("Only an admin can bring back jira.")).toBeTruthy();
    expect(within(dialog).getByText(/^Ask an admin: it brings back an MCP server\./)).toBeTruthy();
    const go = within(dialog).getByRole("button", { name: "Go back to version 2" }) as HTMLButtonElement;
    expect(go.disabled).toBe(true);
    expect(update).not.toHaveBeenCalled();
  });

  it("can't go back when it would pin a subagent the viewer may not run", async () => {
    const helper = { id: "agt_helper", slug: "helper", org: "acme", version: V1 };
    const entries = [
      entry(V3, 3, { ...S3, subagents: [{ ...helper, version: V2 }] }, { isCurrent: true }),
      entry(V2, 2, { ...S3, subagents: [helper] }),
      entry(V1, 1, S1),
    ];
    renderTab({ entries, runnable: false, spec: { ...S3, subagents: [{ ...helper, version: V2 }] } });
    await openTab();
    const heading = await openVersion(2);
    fireEvent.click(
      within(heading.closest("[data-version]") as HTMLElement).getByRole("button", { name: "Go back to this version" }),
    );
    const dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findByText("You can't run helper any more.")).toBeTruthy();
    expect(dialog.textContent).toContain("Ask its owner to share it, or to go back from their own account.");
    expect((within(dialog).getByRole("button", { name: "Go back to version 2" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("waits for the run checks of a subagent pin it moves before it offers Go back", async () => {
    const helper = { id: "agt_helper", slug: "helper", org: "acme", version: V1 };
    const entries = [
      entry(V3, 3, { ...S3, subagents: [{ ...helper, version: V2 }] }, { isCurrent: true }),
      entry(V2, 2, { ...S3, subagents: [helper] }),
      entry(V1, 1, S1),
    ];
    renderTab({ entries, runnable: "pending", spec: { ...S3, subagents: [{ ...helper, version: V2 }] } });
    await openTab();
    const heading = await openVersion(2);
    fireEvent.click(
      within(heading.closest("[data-version]") as HTMLElement).getByRole("button", { name: "Go back to this version" }),
    );
    const dialog = await screen.findByRole("dialog");
    expect((within(dialog).getByRole("button", { name: "Go back to version 2" }) as HTMLButtonElement).disabled).toBe(true);
    expect(within(dialog).queryByText(/You can't run/)).toBeNull();
  });

  it("goes back past a skill deleted since by saving the version without it", async () => {
    const gone = { id: "skl_gone", slug: "", org: "acme", version: "" };
    const kept = { id: "skl_kept", slug: "style", org: "acme", version: "" };
    const entries = [
      entry(V3, 3, S3, { isCurrent: true }),
      entry(V2, 2, { ...S3, skillRefs: [gone, kept] }),
      entry(V1, 1, S1),
    ];
    const { update } = renderTab({ entries });
    await openTab();
    const heading = await openVersion(2);
    const detail = heading.closest("[data-version]") as HTMLElement;
    expect(
      within(detail).getByText("A skill this version names was deleted since. Conversations on it run without it."),
    ).toBeTruthy();
    fireEvent.click(within(detail).getByRole("button", { name: "Go back to this version" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Going back saves version 2 without it.")).toBeTruthy();
    // The definition is new, so the save writes version 4: the words say so.
    expect(
      within(dialog).getByText("It saves version 2 without what was deleted since, as version 4. Nothing is deleted."),
    ).toBeTruthy();
    expect(within(dialog).queryByText("It becomes the current version. Nothing is deleted.")).toBeNull();
    expect(within(dialog).getByText("Moves to version 4 at once")).toBeTruthy();
    expect(
      within(dialog).getByText(/^Every version stays in this list\. Version 2 keeps its number and its date.*\. The new one is version 4\.$/),
    ).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Save version 2 without it" }));
    await waitFor(() => expect(update).toHaveBeenCalled());
    const [resource] = update.mock.calls[0] as [{ spec: AgentSpec }];
    expect(resource.spec.skillRefs.map((ref) => ref.id)).toEqual(["skl_kept"]);
  });

  it("reads the agent again when a teammate saved while Go back was open, and says whose save it now compares with", async () => {
    const harness = renderTab({
      update: vi.fn(async () => {
        throw new ConnectError("changed since you read it", Code.Aborted, undefined, [
          { desc: ErrorInfoSchema, value: { domain: "stigmer.ai", reason: "ETAG_MISMATCH", metadata: {} } },
        ]);
      }),
    });
    await openTab();
    const heading = await openVersion(1);
    fireEvent.click(
      within(heading.closest("[data-version]") as HTMLElement).getByRole("button", { name: "Go back to this version" }),
    );
    const dialog = await screen.findByRole("dialog");
    const reads = harness.getByReference.mock.calls.length;
    harness.setAgent(agentAt(V3, S3, ACME_ID, "etag-2"));
    fireEvent.click(within(dialog).getByRole("button", { name: "Go back to version 1" }));
    expect(await within(dialog).findByText("Grace Hopper saved version 3 while this was open.")).toBeTruthy();
    expect(harness.getByReference.mock.calls.length).toBeGreaterThan(reads);
    expect(within(dialog).getByText(/Go back again if you still want version 1\./)).toBeTruthy();
  });

  it("says a version is current again after a going back, with the agent's last save", async () => {
    renderTab({ current: V2 });
    await openTab();
    const notice = await screen.findByText("Version 2 is current again.");
    expect(notice.closest("[role=status]")?.textContent).toContain(
      "The agent was last saved Jul 20, by Grace Hopper. New conversations get version 2.",
    );
    expect(within(screen.getByRole("button", { name: /^Version 2\b/ }).closest("tr")!).getByText("Current again")).toBeTruthy();
    const heading = await openVersion(3);
    expect(
      within(heading.closest("[data-version]") as HTMLElement).getByRole("button", { name: "Make this version current" }),
    ).toBeTruthy();
  });

  it("shows a guest their own organization's answers and no cases", async () => {
    renderTab({ org: GLOBEX_ID, editable: false });
    await openTab();
    const newest = (await screen.findByRole("button", { name: /^Version 3\b/ })).closest("tr")!;
    expect(await within(newest).findByText("12 answers, 3 with a problem")).toBeTruthy();
    const oldest = screen.getByRole("button", { name: /^Version 1\b/ }).closest("tr")!;
    expect(within(oldest).getByText("Not used in acme in the last 90 days")).toBeTruthy();
    const heading = await openVersion(3);
    expect(
      within(heading.closest("[data-version]") as HTMLElement).getByText(
        "Its cases are globex's, so they aren't shown in acme.",
      ),
    ).toBeTruthy();
  });

  it("says an agent with no version yet was made before versions were kept", async () => {
    renderTab({ entries: [] });
    await openTab();
    expect(
      await screen.findByText(
        "No versions yet. This agent was made before Stigmer kept versions. Its next save records its first one, and every save after adds another.",
      ),
    ).toBeTruthy();
  });

  it("reports a failed first read with Try again, and recovers", async () => {
    // The page reads the history's first page three times before the tab
    // opens on it: the tab's count, the versions Where it runs names, and
    // the tab itself. Each fails here.
    const listVersions = vi
      .fn()
      .mockRejectedValueOnce(new ConnectError("unavailable", Code.Unavailable))
      .mockRejectedValueOnce(new ConnectError("unavailable", Code.Unavailable))
      .mockRejectedValueOnce(new ConnectError("unavailable", Code.Unavailable))
      .mockResolvedValue({ entries: history(), nextPageToken: "" });
    renderTab({ listVersions });
    await openTab();
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Couldn't read this agent's versions. Stigmer didn't answer.");
    expect(alert.textContent).toContain("Nothing was lost: only this read failed. The agent itself is unchanged.");
    fireEvent.click(within(alert).getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("heading", { name: "3 versions" })).toBeTruthy();
  });

  it("keeps the loaded versions when the next page fails, and loads it on Try again", async () => {
    const pages = history();
    let failed = false;
    const listVersions = vi.fn(async (req: { pageToken?: string }) => {
      if (req.pageToken === "tok_2") {
        if (!failed) {
          failed = true;
          throw new ConnectError("unavailable", Code.Unavailable);
        }
        return { entries: pages.slice(2), nextPageToken: "" };
      }
      return { entries: pages.slice(0, 2), nextPageToken: "tok_2" };
    });
    renderTab({ listVersions });
    await openTab();
    fireEvent.click(await screen.findByRole("button", { name: "Load 1 more" }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Couldn't load the next 1.");
    expect(alert.textContent).toContain("The 2 above are still here.");
    expect(screen.getByRole("button", { name: /^Version 2\b/ })).toBeTruthy();
    fireEvent.click(within(alert).getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("button", { name: /^Version 1\b/ })).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("opens Quality's Needs a look on a version from its answers, and Quality's Cases from its cases", async () => {
    renderTab();
    await openTab();
    let heading = await openVersion(3);
    fireEvent.click(
      await within(heading.closest("[data-version]") as HTMLElement).findByRole("button", { name: "12 answers, 3 with a problem" }),
    );
    expect(screen.getByRole("tab", { name: /Quality/ }).getAttribute("aria-selected")).toBe("true");
    const rooms = await screen.findByRole("navigation", { name: "Quality" });
    expect(within(rooms).getByRole("button", { name: /^Needs a look/ }).getAttribute("aria-current")).toBe("page");
    expect(await screen.findByText(/3 of 12 answers had a problem/)).toBeTruthy();

    await openTab();
    heading = await openVersion(3);
    fireEvent.click(
      await within(heading.closest("[data-version]") as HTMLElement).findByRole("button", { name: "4 of 6 cases pass" }),
    );
    expect(screen.getByRole("tab", { name: /Quality/ }).getAttribute("aria-selected")).toBe("true");
    expect(
      within(await screen.findByRole("navigation", { name: "Quality" }))
        .getByRole("button", { name: /^Cases/ })
        .getAttribute("aria-current"),
    ).toBe("page");
    expect(screen.queryByRole("tab", { name: /Evals/ })).toBeNull();
  });

  it("compares an opened version with the current one, and the current one with the one before it", async () => {
    renderTab();
    await openTab();
    let heading = await openVersion(1);
    fireEvent.click(within(heading.closest("[data-version]") as HTMLElement).getByRole("button", { name: "Compare with…" }));
    let dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("From version 1 to version 3")).toBeTruthy();
    fireEvent(dialog, new Event("cancel", { cancelable: true }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    heading = await openVersion(3);
    fireEvent.click(within(heading.closest("[data-version]") as HTMLElement).getByRole("button", { name: "Compare with…" }));
    dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("From version 2 to version 3")).toBeTruthy();
  });

  it("closes Tag it and Go back on Escape, saving nothing", async () => {
    const { update, tagVersion } = renderTab();
    await openTab();
    const heading = await openVersion(2);
    const detail = heading.closest("[data-version]") as HTMLElement;
    for (const act of ["Tag it", "Go back to this version"]) {
      fireEvent.click(within(detail).getByRole("button", { name: act }));
      fireEvent(await screen.findByRole("dialog"), new Event("cancel", { cancelable: true }));
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    }
    expect(update).not.toHaveBeenCalled();
    expect(tagVersion).not.toHaveBeenCalled();
  });

  it("lets a member go back to a version that keeps the agent's MCP servers as they are, and says why a save failed", async () => {
    // A message, as the server's read gives it: every field present.
    const now = create(AgentSpecSchema, { instructions: `${S2.instructions}\nBe brief.`, mcpServers: S2.mcpServers });
    const entries = [entry(V3, 3, now, { isCurrent: true }), entry(V2, 2, S2), entry(V1, 1, S1)];
    const { update } = renderTab({
      entries,
      spec: now,
      admin: false,
      update: vi.fn(async () => {
        throw new ConnectError("the store is down", Code.Internal);
      }),
    });
    await openTab();
    const heading = await openVersion(2);
    fireEvent.click(
      within(heading.closest("[data-version]") as HTMLElement).getByRole("button", { name: "Go back to this version" }),
    );
    const dialog = await screen.findByRole("dialog");
    const go = within(dialog).getByRole("button", { name: "Go back to version 2" }) as HTMLButtonElement;
    await waitFor(() => expect(go.disabled).toBe(false));
    expect(within(dialog).queryByText(/Only an admin can bring back/)).toBeNull();

    fireEvent.click(go);
    const alert = await within(dialog).findByRole("alert");
    expect(alert.textContent).toContain("Not saved: the store is down.");
    expect(alert.textContent).toContain("Nothing was changed.");
    expect(update).toHaveBeenCalledTimes(1);
  });

  it("reads the list again when a save moves the agent's current version", async () => {
    const harness = renderTab();
    await openTab();
    const heading = await openVersion(2);
    fireEvent.click(
      within(heading.closest("[data-version]") as HTMLElement).getByRole("button", { name: "Go back to this version" }),
    );
    const dialog = await screen.findByRole("dialog");
    const reads = harness.listVersions.mock.calls.length;
    harness.setAgent(agentAt(V2, S2, ACME_ID, "etag-2"));
    fireEvent.click(within(dialog).getByRole("button", { name: "Go back to version 2" }));
    await waitFor(() => expect(harness.listVersions.mock.calls.length).toBeGreaterThan(reads));
  });

  it("names a model as it was written when the registry doesn't know it", async () => {
    const entries = [
      entry(V3, 3, { ...S3, runConfig: { modelName: "acme-large" } }, { isCurrent: true }),
      entry(V2, 2, { ...S3, runConfig: { modelName: "acme-small" } }),
      entry(V1, 1, S1),
    ];
    renderTab({ entries, spec: { ...S3, runConfig: { modelName: "acme-large" } } });
    await openTab();
    const heading = await openVersion(3);
    expect(within(heading.closest("[data-version]") as HTMLElement).getByText("acme-small → acme-large")).toBeTruthy();
  });
});
