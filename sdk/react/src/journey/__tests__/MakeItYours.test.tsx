/**
 * The suite's title holds CON-08 on the UX bar (test/ux-bar.json): after
 * the first job, the console leads to making the agent the person's own.
 * Pinned on the agent page (`AgentDetailView` with `makeItYours`) over a
 * client that keeps one stored agent with an etag, as the server does. The
 * journey's acts sit where they act, on the Overview:
 * - a "Make it yours" strip above the agent's parts, only with the host's
 *   opt-in, only for an agent the journey made, and only to a person who
 *   may edit it; a link to the old Make it yours tab lands on it;
 * - "Change what it does" sits on the Instructions, whose save goes
 *   through the page's own save and whose next save carries the current
 *   etag; it then says the version the save made;
 * - "Try your own file" in the strip links the launcher on this agent for
 *   the person's own file, and "Put it in your app" the next step;
 * - "Give it a skill" sits in the empty Skills part: it makes "Spreadsheet
 *   export" from the shipped SKILL.md when the organization has none, never
 *   pushes over a skill of that name the organization already has, adds
 *   the reference through the page's save, and tells a person who may not
 *   make skills that an admin adds them, with no button (CON-01);
 * - a change made on this visit earns one line in the strip, with the one
 *   run on the sample (or on their own file for an agent with no example);
 *   a visit with no change shows none.
 */
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { clone, create } from "@bufbuild/protobuf";
import { Code } from "@connectrpc/connect";
import { unzipSync, strFromU8 } from "fflate";
import {
  AgentSchema,
  type Agent,
} from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import { AgentStatusSchema } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/status_pb";
import { ApiResourceReferenceSchema } from "@stigmer/apis/ai/stigmer/commons/apiresource/io_pb";
import { StigmerError } from "@stigmer/client";
import { SKILLS } from "@stigmer/examples";
import { samples } from "@stigmer/react-core/test";
import {
  AgentDetailView,
  type AgentDetailViewProps,
} from "../../agent/AgentDetailView";
import { ACME_ID, orgWrapper } from "../../organization/__tests__/org-fixture";
import type { MakeItYoursLinks } from "../MakeItYoursTab";

// The instructions pop-up's writing surface, as a plain box (CodeMirror is the brief editor's own tests').
vi.mock("../../agent/brief/BriefEditor.js", () => ({
  BriefEditor: (props: {
    value: string;
    onChange: (value: string) => void;
  }) => (
    <textarea
      aria-label="Instructions draft"
      value={props.value}
      onChange={(event) => props.onChange(event.target.value)}
    />
  ),
}));
vi.mock("../../feedback/toast", () => ({
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }),
}));

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function showModal() {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function close() {
    this.open = false;
  };
});
afterEach(cleanup);

const INSTRUCTIONS = "Flag each account more than 10% over or under budget.";

const LINKS: MakeItYoursLinks = {
  launch: ({ agent, example, mode }) =>
    `/?agent=${agent.org}/${agent.slug}&example=${example ?? ""}&with=${mode}`,
  putInApp: (agent) => `/agents/${agent.slug}?tab=in-app`,
};

function storedAgent(slug: string): Agent {
  const agent = samples.agent({ name: "Variance Reporter", org: ACME_ID });
  agent.metadata!.slug = slug;
  agent.metadata!.etag = "1";
  agent.spec!.instructions = INSTRUCTIONS;
  return agent;
}

/** The strip's line that a change on this visit earns, or null. */
function runRow(): HTMLElement | null {
  const strip = screen.queryByRole("region", { name: "Make it yours" });
  return strip === null
    ? null
    : (within(strip).queryByRole("status")?.parentElement ?? null);
}

/** A proto field path's spec field, as the generated message names it ("spec.skill_refs" is `skillRefs`). */
function specField(path: string): string {
  return path
    .replace(/^spec\./, "")
    .replace(/_([a-z])/g, (_, letter: string) => letter.toUpperCase());
}

interface Options {
  readonly slug?: string;
  readonly canEdit?: boolean;
  readonly canCreateSkill?: boolean;
  readonly skillExists?: boolean;
  readonly hasSkill?: boolean;
  /** Another skill the agent already has, which adding this one keeps. */
  readonly otherSkill?: boolean;
  /** The skill read fails with an error other than not-found. */
  readonly readFails?: boolean;
  /** The skill push is refused. */
  readonly pushFails?: boolean;
  /** The first save of the agent is refused. */
  readonly firstSaveFails?: boolean;
}

function renderPage(
  props: Partial<AgentDetailViewProps> = {},
  opts: Options = {},
) {
  const store = {
    agent: storedAgent(opts.slug ?? "variance-reporter"),
    versions: 1,
  };
  if (opts.hasSkill)
    store.agent.spec!.skillRefs = [
      create(ApiResourceReferenceSchema, {
        org: ACME_ID,
        slug: "spreadsheet-export",
        id: "skl_1",
      }),
    ];
  if (opts.otherSkill)
    store.agent.spec!.skillRefs = [
      create(ApiResourceReferenceSchema, {
        org: ACME_ID,
        slug: "ledger-rules",
        id: "skl_rules",
        version: "v2",
      }),
    ];
  let saves = 0;
  let pushed = false;
  const update = vi.fn(async (resource: Agent, paths: string[]) => {
    saves += 1;
    if (opts.firstSaveFails && saves === 1)
      throw new StigmerError(
        "unavailable",
        "the store is busy",
        Code.Unavailable,
      );
    if (resource.metadata?.etag !== store.agent.metadata?.etag) {
      throw new StigmerError(
        "aborted",
        "ETAG_MISMATCH: the agent changed since it was read",
        Code.Aborted,
      );
    }
    const next = clone(AgentSchema, store.agent);
    for (const path of paths)
      Reflect.set(
        next.spec!,
        specField(path),
        Reflect.get(resource.spec!, specField(path)),
      );
    next.metadata!.etag = String(Number(store.agent.metadata!.etag) + 1);
    store.versions += 1;
    // A changed spec is a new version, named by its hash.
    const status = next.status ?? create(AgentStatusSchema, {});
    status.versionHash = `h${store.versions}`;
    next.status = status;
    store.agent = next;
    return clone(AgentSchema, next);
  });
  const push = vi.fn(
    async (_request: { org: string; artifact: Uint8Array }) => {
      if (opts.pushFails)
        throw new StigmerError(
          "invalid-argument",
          "SKILL.md is not valid",
          Code.InvalidArgument,
        );
      pushed = true;
      return {
        metadata: { id: "skl_new", org: ACME_ID, slug: "spreadsheet-export" },
      };
    },
  );
  const skillRead = vi.fn(async () => {
    if (opts.readFails)
      throw new StigmerError(
        "unavailable",
        "the skill store is down",
        Code.Unavailable,
      );
    if (pushed)
      return {
        metadata: { id: "skl_new", org: ACME_ID, slug: "spreadsheet-export" },
      };
    if (opts.skillExists)
      return {
        metadata: {
          id: "skl_theirs",
          org: ACME_ID,
          slug: "spreadsheet-export",
        },
      };
    throw new StigmerError("not-found", "skill not found", Code.NotFound);
  });
  render(
    <AgentDetailView
      org="acme"
      slug={opts.slug ?? "variance-reporter"}
      editable
      {...props}
    />,
    {
      wrapper: orgWrapper(
        {
          agent: {
            getByReference: vi.fn(async () => clone(AgentSchema, store.agent)),
            update,
            listVersions: vi.fn(async () => ({
              entries: Array.from({ length: store.versions }, (_, n) => ({
                versionHash: `h${n}`,
              })),
              nextPageToken: "",
            })),
          },
          skill: { getByReference: skillRead, push },
          platform: {
            getServerInfo: vi.fn(async () => ({ singleOrg: false })),
          },
          environment: {
            list: vi.fn(async () => ({ entries: [], nextPageToken: "" })),
          },
          grant: {
            checkMyPermission: vi.fn(async (input: { relation: string }) => ({
              isAuthorized:
                (input.relation === "can_edit" && (opts.canEdit ?? true)) ||
                (input.relation === "can_create_skill" &&
                  (opts.canCreateSkill ?? true)),
            })),
          },
          plugin: { get: vi.fn(async () => null) },
        },
        undefined,
        true,
      ),
    },
  );
  return { store, update, push, skillRead };
}

async function strip(): Promise<HTMLElement> {
  return screen.findByRole("region", { name: "Make it yours" });
}

async function part(name: string): Promise<HTMLElement> {
  return screen.findByRole("group", { name });
}

/** Waits until the Skills part, as drawn now, lists the offered skill as its own. */
async function skillListed(): Promise<void> {
  await waitFor(() =>
    expect(
      within(screen.getByRole("group", { name: "Skills" })).getByText(
        "spreadsheet-export",
      ),
    ).toBeTruthy(),
  );
}

/** Saves new instructions through the Instructions part's pencil. */
async function saveInstructions(to: string, note = ""): Promise<void> {
  fireEvent.click(
    await screen.findByRole("button", { name: "Edit instructions" }),
  );
  fireEvent.change(
    await screen.findByRole("textbox", { name: "Instructions draft" }),
    { target: { value: to } },
  );
  fireEvent.click(screen.getByRole("button", { name: "Review change" }));
  if (note !== "")
    fireEvent.change(
      screen.getByRole("textbox", { name: /What did you change\?/ }),
      { target: { value: note } },
    );
  fireEvent.click(
    screen.getByRole("button", { name: /^Save as (version \d+|a new version)$/ }),
  );
  await within(await part("Instructions")).findByText(to);
}

/** The offered skill's Add, once it can be pressed. */
async function addButton(): Promise<HTMLElement> {
  const add = await within(await part("Skills")).findByRole("button", {
    name: "Add it",
  });
  await waitFor(() => expect((add as HTMLButtonElement).disabled).toBe(false));
  return add;
}

describe("CON-08 after the first job, the console says what comes next and leads to making the agent theirs: change its instructions, run it on their own file, give it a skill", () => {
  it("offers the strip above the agent's parts, for a journey agent the person may edit, only with the host's opt-in", async () => {
    renderPage({ makeItYours: LINKS });

    const shown = await strip();
    expect(
      within(shown).getByText(
        "Change what it does in Instructions and give it a skill in Skills, below. Then try it on a file of your own.",
      ),
    ).toBeTruthy();
    expect(screen.queryByRole("tab", { name: "Make it yours" })).toBeNull();
    expect(
      screen
        .getByRole("tab", { name: "Overview" })
        .getAttribute("aria-selected"),
    ).toBe("true");
    // The strip comes before the parts.
    const instructions = await part("Instructions");
    expect(
      shown.compareDocumentPosition(instructions) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(within(instructions).getByText("Change what it does.")).toBeTruthy();
  });

  it("offers no strip without the host's opt-in, for an agent the journey did not make, or to a reader", async () => {
    const plain = renderPage();
    await part("Instructions");
    expect(screen.queryByRole("region", { name: "Make it yours" })).toBeNull();
    expect(screen.queryByText("Change what it does.")).toBeNull();
    expect(plain.skillRead).not.toHaveBeenCalled();
    cleanup();

    renderPage({ makeItYours: LINKS }, { slug: "triage-bot" });
    await part("Instructions");
    expect(screen.queryByRole("region", { name: "Make it yours" })).toBeNull();
    cleanup();

    renderPage({ makeItYours: LINKS }, { canEdit: false });
    await screen.findByText(INSTRUCTIONS);
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(screen.queryByRole("region", { name: "Make it yours" })).toBeNull();
    expect(screen.queryByText("Give it a skill.")).toBeNull();
  });

  it("lands a link to the old Make it yours tab on the strip, on the Overview", async () => {
    renderPage({ makeItYours: LINKS, defaultTab: "make-it-yours" });

    expect(await strip()).toBeTruthy();
    expect(
      screen
        .getByRole("tab", { name: "Overview" })
        .getAttribute("aria-selected"),
    ).toBe("true");
  });

  it("changes the instructions through the page's own save, says the version it made, offers a run on the sample, and saves again with a current etag", async () => {
    const { update, store } = renderPage({ makeItYours: LINKS });
    await strip();
    expect(runRow()).toBeNull();

    const changed = INSTRUCTIONS.replace("10%", "5%");
    const note = "It now flags accounts more than 5% over or under budget.";
    await saveInstructions(changed, note);
    // The note rides the same save, as the version's message.
    expect(update.mock.calls.at(-1)?.[0].metadata?.version?.message).toBe(note);

    // The strip says it, beside the one run on the sample.
    const row = await waitFor(() => {
      const found = runRow();
      if (found === null) throw new Error("no run row yet");
      return found;
    });
    expect(within(row).getByRole("status").textContent).toBe(
      "Your change is saved as a new version.",
    );
    expect(
      screen.getAllByRole("link", { name: "Run it on the sample" }),
    ).toHaveLength(1);
    expect(
      within(row)
        .getByRole("link", { name: "Run it on the sample" })
        .getAttribute("href"),
    ).toBe(
      `/?agent=${ACME_ID}/variance-reporter&example=variance-report&with=sample`,
    );
    expect(store.agent.spec?.instructions).toContain("5%");
    // The Instructions say which version the save made once the count has it, and the note it carried.
    expect(
      await within(await part("Instructions")).findByText(
        "Saved as version 2.",
      ),
    ).toBeTruthy();
    expect(within(await part("Instructions")).getByText(note)).toBeTruthy();
    expect(screen.queryByText("Change what it does.")).toBeNull();
    await waitFor(() =>
      expect(screen.getByRole("tab", { name: /Versions/ }).textContent).toBe(
        "Versions2",
      ),
    );

    // The next save carries the current etag and is not refused.
    await saveInstructions(`${changed} Be brief.`);
    expect(update).toHaveBeenCalledTimes(2);
    expect(screen.queryByText(/ETAG_MISMATCH/)).toBeNull();
  });

  it("links a run on the person's own file through the launcher", async () => {
    renderPage({ makeItYours: LINKS });
    const shown = await strip();

    expect(
      within(shown)
        .getByRole("link", { name: "Choose a file" })
        .getAttribute("href"),
    ).toBe(
      `/?agent=${ACME_ID}/variance-reporter&example=variance-report&with=own`,
    );
  });

  it("gives it the skill, made from the shipped SKILL.md when the organization has none", async () => {
    const { push, update, store } = renderPage({ makeItYours: LINKS });
    expect(
      within(await part("Skills")).getByText("Give it a skill."),
    ).toBeTruthy();

    fireEvent.click(await addButton());

    // The Skills part now lists it as its own.
    await skillListed();
    expect(screen.queryByText("Give it a skill.")).toBeNull();
    await waitFor(() => expect(runRow()).not.toBeNull());
    expect(within(runRow()!).getByRole("status").textContent).toBe(
      "Your change is saved as a new version.",
    );
    expect(
      within(runRow()!).getByRole("link", { name: "Run it on the sample" }),
    ).toBeTruthy();
    expect(push).toHaveBeenCalledTimes(1);
    const sent = push.mock.calls[0]![0];
    expect(sent.org).toBe(ACME_ID);
    const files = unzipSync(sent.artifact);
    expect(Object.keys(files)).toEqual(["SKILL.md"]);
    expect(strFromU8(files["SKILL.md"]!)).toBe(
      SKILLS.find((skill) => skill.id === "spreadsheet-export")?.text,
    );
    expect(update.mock.calls.at(-1)?.[1]).toEqual(["spec.skill_refs"]);
    expect(store.agent.spec?.skillRefs.map((ref) => ref.slug)).toEqual([
      "spreadsheet-export",
    ]);
  });

  it("uses the organization's own skill of that name as it is, never pushing over it", async () => {
    const { push, store } = renderPage(
      { makeItYours: LINKS },
      { skillExists: true, canCreateSkill: false },
    );

    fireEvent.click(await addButton());

    await waitFor(() =>
      expect(store.agent.spec?.skillRefs.map((ref) => ref.slug)).toEqual([
        "spreadsheet-export",
      ]),
    );
    expect(push).not.toHaveBeenCalled();
  });

  it("CON-01 tells a person who may not make skills that an admin adds them, with no button", async () => {
    const { push } = renderPage(
      { makeItYours: LINKS },
      { canCreateSkill: false },
    );
    const skills = await part("Skills");

    expect(
      await within(skills).findByText(
        "An admin of this organization adds skills.",
      ),
    ).toBeTruthy();
    expect(within(skills).queryByRole("button", { name: "Add it" })).toBeNull();
    expect(push).not.toHaveBeenCalled();
  });

  it("offers no skill once the agent has one, and checks for it no more; with no change this visit, offers no run", async () => {
    const { skillRead } = renderPage(
      { makeItYours: LINKS },
      { hasSkill: true },
    );
    await strip();

    await skillListed();
    expect(screen.queryByText("Give it a skill.")).toBeNull();
    expect(
      screen.queryByRole("link", { name: "Run it on the sample" }),
    ).toBeNull();
    expect(runRow()).toBeNull();
    // Read once, for its row in the Skills part, by the reference the agent stores; the offer reads nothing.
    expect(skillRead).toHaveBeenCalledTimes(1);
  });

  it("offers one run after two changes: instructions saved, then the skill turned on", async () => {
    renderPage({ makeItYours: LINKS });
    await strip();
    await saveInstructions(`${INSTRUCTIONS} Be brief.`);
    await waitFor(() => expect(runRow()).not.toBeNull());

    fireEvent.click(await addButton());

    await skillListed();
    expect(within(await strip()).getAllByRole("status")).toHaveLength(1);
    expect(
      screen.getAllByRole("link", { name: "Run it on the sample" }),
    ).toHaveLength(1);
  });

  it("offers the run on the person's own file for an agent described in their own words, which has no sample", async () => {
    renderPage({ makeItYours: LINKS }, { slug: "your-agent" });
    await strip();
    await saveInstructions(`${INSTRUCTIONS} Be brief.`);

    await waitFor(() => expect(runRow()).not.toBeNull());
    expect(
      within(runRow()!)
        .getByRole("link", { name: "Run it on your file" })
        .getAttribute("href"),
    ).toBe(`/?agent=${ACME_ID}/your-agent&example=&with=own`);
  });

  it("says a push the server refused, in its words, and leaves the agent as it was", async () => {
    const { update } = renderPage({ makeItYours: LINKS }, { pushFails: true });

    fireEvent.click(await addButton());

    // What happened, the server's sentence, then what to do.
    expect(
      (await within(await part("Skills")).findByRole("alert")).textContent,
    ).toMatch(
      /^Spreadsheet export wasn't added\. SKILL\.md is not valid.*[.!?] Try again\.$/,
    );
    expect(update).not.toHaveBeenCalled();
  });

  it("never pushes twice: a retry after the agent's save failed adds the skill the first click made", async () => {
    const { push, store } = renderPage(
      { makeItYours: LINKS },
      { firstSaveFails: true },
    );

    fireEvent.click(await addButton());
    expect(
      (await within(await part("Skills")).findByRole("alert")).textContent,
    ).toMatch(
      /^Spreadsheet export wasn't added\. .*the store is busy.*[.!?] Try again\.$/,
    );

    fireEvent.click(await addButton());
    await waitFor(() =>
      expect(store.agent.spec?.skillRefs.map((ref) => ref.slug)).toEqual([
        "spreadsheet-export",
      ]),
    );
    expect(push).toHaveBeenCalledTimes(1);
  });

  it("says a skill read that failed, and offers no add it could not judge", async () => {
    renderPage({ makeItYours: LINKS }, { readFails: true });
    const skills = await part("Skills");

    expect((await within(skills).findByRole("alert")).textContent).toMatch(
      /^Stigmer couldn't check whether Spreadsheet export is in this organization\. .*the skill store is down.*[.!?] Reload the page to try again\.$/,
    );
    expect(
      (
        within(skills).getByRole("button", {
          name: "Add it",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
  });

  it("leads to the next step: putting the agent where its users are", async () => {
    renderPage({ makeItYours: LINKS });
    const shown = await strip();

    expect(
      within(shown)
        .getByRole("link", { name: "Put it in your app" })
        .getAttribute("href"),
    ).toBe("/agents/variance-reporter?tab=in-app");
  });
});
