/**
 * Pins the skill uploader as a person meets it, against an in-memory Connect
 * backend holding Acme's chart-of-accounts: three numbered versions (Version
 * 3 current, tagged stable) and three agents naming it, one following the
 * newest, one the tag, one held at Version 1.
 *   - before a file: the drop zone, what a package holds with its limits,
 *     the CLI line, and Upload held;
 *   - each package problem in plain words, the server's name rule included
 *     (a namespaced name passes; a trailing hyphen doesn't);
 *   - a new skill, with or without its one line, and in an agent's host;
 *   - a new version: its number, who gets it and who keeps theirs, What
 *     changed carried into the push, the files marked against the current
 *     version and opened line by line, reading only the changed ones;
 *   - the current version's files (nothing to upload) and an earlier
 *     version's (made current again, the history read on to find it);
 *   - a package named otherwise on a skill's own page;
 *   - the name check failing and retried, the upload in flight, and the
 *     server's refusal in its words.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createHash } from "node:crypto";
import type { ReactNode } from "react";
import { strToU8, zipSync } from "fflate";
import { create } from "@bufbuild/protobuf";
import { timestampFromDate } from "@bufbuild/protobuf/wkt";
import { Code, ConnectError, createRouterTransport } from "@connectrpc/connect";
import { Stigmer } from "@stigmer/client";
import { AgentSchema } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import { AgentQueryController } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/query_pb";
import { SkillSchema } from "@stigmer/apis/ai/stigmer/agentic/skill/v1/api_pb";
import { SkillCommandController } from "@stigmer/apis/ai/stigmer/agentic/skill/v1/command_pb";
import { SkillQueryController } from "@stigmer/apis/ai/stigmer/agentic/skill/v1/query_pb";
import { OrganizationQueryController } from "@stigmer/apis/ai/stigmer/tenancy/organization/v1/query_pb";
import { ApiResourceKind } from "@stigmer/apis/ai/stigmer/commons/apiresource/apiresourcekind/api_resource_kind_pb";
import { StigmerContext } from "@stigmer/react-core";
import { SkillUploader, type SkillUploaderProps } from "../SkillUploader.js";

afterEach(cleanup);

const header = (name: string, description = "How Acme numbers its accounts.") =>
  `---\nname: ${name}\n${description !== "" ? `description: ${description}\n` : ""}---\n`;

const V1: Record<string, string> = {
  "SKILL.md": `${header("chart-of-accounts")}# Chart of accounts\n\nTravel is 6400.\n`,
  "references/accounts.csv": "vendor,account\nSkyline Air,6400\n",
};
const V3: Record<string, string> = {
  "SKILL.md": `${header("chart-of-accounts")}# Chart of accounts\n\nTravel is 6410.\nMeals are 6400.\n`,
  "references/accounts.csv": "vendor,account\nSkyline Air,6410\n",
  "scripts/lookup_account.py": "print('6410')\n",
};
const V4: Record<string, string> = {
  "SKILL.md": `${header("chart-of-accounts")}# Chart of accounts\n\nTravel is 6410.\nMeals are 6400.\nBills paid ahead are 1400.\n`,
  "references/accounts.csv": "vendor,account\nSkyline Air,6410\nHarbor Hotel,6410\n",
  "scripts/lookup_account.py": "print('6410')\n",
};

const zip = (files: Record<string, string>) => zipSync(Object.fromEntries(Object.entries(files).map(([path, text]) => [path, strToU8(text)])));
const sha = (bytes: Uint8Array | string) => createHash("sha256").update(bytes).digest("hex");

const ZIP1 = zip(V1);
const ZIP3 = zip(V3);
const H1 = sha(ZIP1);
const H2 = "2".repeat(64);
const H3 = sha(ZIP3);

function version(hash: string, number: number, day: string, message: string, tag = "", current = false) {
  return {
    versionHash: hash,
    number,
    tag,
    message,
    isCurrent: current,
    pushedAt: timestampFromDate(new Date(`${day}T12:00:00Z`)),
    pushedBy: { id: "ia_grace", displayName: "Grace Hopper" },
  };
}

const VERSIONS = [
  version(H3, 3, "2026-12-28", "Adds the 6000s by department", "stable", true),
  version(H2, 2, "2026-12-20", "Says which variances to flag first"),
  version(H1, 1, "2026-12-10", ""),
];

function agent(id: string, name: string, skillVersion: string) {
  return create(AgentSchema, {
    metadata: { id, org: "org_acme", slug: id, name },
    spec: { skillRefs: [{ kind: ApiResourceKind.skill, org: "org_acme", id: "skl_coa", version: skillVersion }] },
  });
}

const USERS = [agent("agt_ledger", "Ledger reviewer", ""), agent("agt_variance", "Variance Reporter", "stable"), agent("agt_close", "Month-end close", H1)];

interface Backend {
  /** The name check fails this many times first. */
  readonly checkFails?: number;
  /** The history comes a page at a time: Versions 3 and 2, then Version 1. */
  readonly paged?: boolean;
  /** The push's refusal; it goes through when absent. */
  readonly refuse?: string;
  /** The push never answers. */
  readonly hang?: boolean;
  /** The agents' read: missing on an older server, failing, or never answering. */
  readonly users?: "unimplemented" | "fails" | "hang";
  /** The agents that name the skill, in place of the three. */
  readonly agents?: readonly ReturnType<typeof agent>[];
  /** The name check never answers. */
  readonly checkHangs?: boolean;
  /** The current version's file list fails. */
  readonly listFails?: boolean;
  /** The current version's files won't read. */
  readonly readFails?: boolean;
  /** Each listed file's size, as a huge version reports it. */
  readonly sizeBytes?: number;
  /** Version 1 is current (repointed), its row on the history's second page. */
  readonly v1Current?: boolean;
  /** The skill holds no current archive (its version hash is empty). */
  readonly noHash?: boolean;
  /** File lists after the first never answer. */
  readonly listHangsAfterFirst?: boolean;
}

function renderUploader(props: Partial<SkillUploaderProps> = {}, backend: Backend = {}) {
  let checkFailures = backend.checkFails ?? 0;
  let lists = 0;
  const versions = backend.v1Current === true ? VERSIONS.map((entry) => ({ ...entry, isCurrent: entry.versionHash === H1 })) : VERSIONS;
  const pushed: { tag: string; message: string; org: string; bytes: number }[] = [];
  const read: string[] = [];
  const transport = createRouterTransport(({ service }) => {
    service(SkillQueryController, {
      getByReference: async (input) => {
        if (backend.checkHangs === true) await new Promise(() => undefined);
        if (checkFailures > 0) {
          checkFailures -= 1;
          throw new ConnectError("the store is away", Code.Unavailable);
        }
        if (input.slug !== "chart-of-accounts") throw new ConnectError(`skill ${input.slug} not found`, Code.NotFound);
        return create(SkillSchema, {
          metadata: { id: "skl_coa", org: "org_acme", slug: "chart-of-accounts", name: "chart-of-accounts" },
          status: { versionHash: backend.noHash === true ? "" : backend.v1Current === true ? H1 : H3 },
        });
      },
      listVersions: (input) => {
        if (backend.paged !== true) return { entries: versions };
        return input.pageToken === "" ? { entries: versions.slice(0, 2), nextPageToken: "p2" } : { entries: versions.slice(2) };
      },
      listFiles: async () => {
        lists += 1;
        if (backend.listHangsAfterFirst === true && lists > 1) await new Promise(() => undefined);
        if (backend.listFails === true) throw new ConnectError("the file store is away", Code.Unavailable);
        return {
          files: Object.entries(V3).map(([path, text]) => ({
            path,
            sizeBytes: BigInt(backend.sizeBytes ?? text.length),
            sha256: sha(text),
            executable: path.startsWith("scripts/"),
          })),
        };
      },
      readFile: (input) => {
        read.push(input.path);
        if (backend.readFails === true) throw new ConnectError("the file store is away", Code.Unavailable);
        return { content: strToU8(V3[input.path] ?? "") };
      },
    });
    service(SkillCommandController, {
      push: async (input) => {
        if (backend.hang === true) await new Promise(() => undefined);
        if (backend.refuse !== undefined) throw new ConnectError(backend.refuse, Code.InvalidArgument);
        pushed.push({ tag: input.tag, message: input.message, org: input.org, bytes: input.artifact.length });
        return create(SkillSchema, { metadata: { id: "skl_coa", org: "org_acme", slug: "chart-of-accounts", name: "chart-of-accounts" } });
      },
    });
    service(AgentQueryController, {
      listBySkill: async () => {
        if (backend.users === "hang") await new Promise(() => undefined);
        if (backend.users === "unimplemented") throw new ConnectError("no such method", Code.Unimplemented);
        if (backend.users === "fails") throw new ConnectError("the agents didn't answer", Code.Unavailable);
        return { entries: [...(backend.agents ?? USERS)] };
      },
    });
    service(OrganizationQueryController, { get: () => ({ metadata: { id: "org_acme", slug: "acme", name: "Acme" } }) });
  });
  const client = new Stigmer({ baseUrl: "/", getAccessToken: () => "t", customTransport: transport });
  const wrapper = ({ children }: { children: ReactNode }) => <StigmerContext.Provider value={client}>{children}</StigmerContext.Provider>;
  const onComplete = vi.fn();
  const onCancel = vi.fn();
  const view = render(<SkillUploader org="org_acme" onComplete={onComplete} onCancel={onCancel} {...props} />, { wrapper });
  const choose = (bytes: Uint8Array | string, name = "chart-of-accounts.zip") => {
    const input = view.container.querySelector<HTMLInputElement>('input[type="file"]');
    if (input === null) throw new Error("no file input");
    fireEvent.change(input, { target: { files: [new File([typeof bytes === "string" ? bytes : new Uint8Array(bytes)], name, { type: "application/zip" })] } });
  };
  return { ...view, choose, pushed, read, onComplete, onCancel };
}

const upload = (name: string) => screen.getByRole("button", { name });

describe("SkillUploader: before a file", () => {
  it("says what a package holds and its limits, with Upload held until there is one", () => {
    renderUploader({ forSkill: "chart-of-accounts" });

    expect(screen.getByRole("button", { name: "Upload skill package" }).textContent).toContain("Drop a skill package here");
    expect(screen.getByText("What the .zip holds")).toBeTruthy();
    expect(screen.getByText(/Up to 100 MB zipped and 500 MB unzipped, 10,000 files; SKILL.md up to 1 MB/)).toBeTruthy();
    expect(screen.getByText("stigmer push skill ./chart-of-accounts")).toBeTruthy();
    expect((upload("Upload") as HTMLButtonElement).disabled).toBe(true);
    expect(screen.queryByRole("button", { name: "Choose another file" })).toBeNull();
  });

  it("draws a package held over the zone as one to drop", () => {
    renderUploader();
    const zone = screen.getByRole("button", { name: "Upload skill package" });
    fireEvent.dragOver(zone);
    expect(zone.textContent).toContain("Drop to read it");
    fireEvent.dragLeave(zone);
    expect(zone.textContent).toContain("Drop a skill package here");
  });

  it("reads a dropped package, and Cancel tells the host", async () => {
    const { onCancel } = renderUploader();
    fireEvent.drop(screen.getByRole("button", { name: "Upload skill package" }), {
      dataTransfer: { files: [new File([zip({ "SKILL.md": header("intercompany-rules") })], "i.zip")] },
    });
    expect(await screen.findByRole("heading", { name: "A new skill, intercompany-rules" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onCancel).toHaveBeenCalled();
  });
});

describe("SkillUploader: a package the server wouldn't take", () => {
  const cases: [string, Uint8Array | string, string, string][] = [
    ["a file that isn't a zip", "plain text", "This isn't a .zip file", "Zip what is inside the skill's folder"],
    ["no SKILL.md", zip({ "README.md": "# hi" }), "There's no SKILL.md at the top of this .zip", "put it at the top of the folder you zip"],
    ["SKILL.md one folder down", zip({ "chart-of-accounts/SKILL.md": header("chart-of-accounts") }), "SKILL.md is one folder down, in chart-of-accounts/", "Zip the folder's contents"],
    ["SKILL.md two folders down", zip({ "work/chart-of-accounts/SKILL.md": header("chart-of-accounts") }), "SKILL.md is in work/chart-of-accounts/, not at the top", "Zip the folder's contents"],
    ["no header", zip({ "SKILL.md": "# Chart of accounts\n" }), "SKILL.md doesn't start with its header", "between two lines of three dashes"],
    ["no name", zip({ "SKILL.md": "---\ndescription: x\n---\n" }), "SKILL.md's header has no name", "it becomes the skill"],
    ["a name with spaces", zip({ "SKILL.md": header("Chart of Accounts") }), '"Chart of Accounts" can\'t be a skill\'s name', "starting with a letter and ending with a letter or digit"],
    ["a trailing hyphen", zip({ "SKILL.md": header("month-end-") }), '"month-end-" can\'t be a skill\'s name', "hyphens between words and dots between parts"],
  ];
  for (const [what, bytes, title, fix] of cases) {
    it(`says what is wrong with ${what}, and how to fix it`, async () => {
      const { choose, pushed } = renderUploader();
      choose(bytes);
      const alert = await screen.findByRole("alert");
      expect(within(alert).getByText(title)).toBeTruthy();
      expect(alert.textContent).toContain(fix);
      expect(screen.getByRole("button", { name: "Upload skill package" })).toBeTruthy();
      expect(screen.queryByRole("button", { name: /^Upload/ , hidden: false })?.textContent).not.toBe("Upload");
      expect(pushed).toEqual([]);
    });
  }

  it("takes a namespaced name, as the server does, and checks it by its slug", async () => {
    const { choose } = renderUploader();
    choose(zip({ "SKILL.md": header("finance.chart-of-accounts") }));
    expect(await screen.findByRole("heading", { name: "A new skill, finance.chart-of-accounts" })).toBeTruthy();
  });
});

describe("SkillUploader: a new skill", () => {
  it("says it reaches no agent until one names it, with its one line and files, then uploads it", async () => {
    const { choose, pushed, onComplete } = renderUploader();
    choose(zip({ "SKILL.md": `${header("intercompany-rules", "Which Acme companies trade with each other.")}# Rules\n\nOne.\n`, "references/entities.csv": "entity\nAcme US\nAcme UK\n" }));

    const section = await screen.findByRole("region", { name: "A new skill, intercompany-rules" });
    expect(within(section).getByText("No skill in Acme is named intercompany-rules. It reaches no agent until an agent names it.")).toBeTruthy();
    expect(within(section).getByText("Which Acme companies trade with each other.")).toBeTruthy();
    expect(within(section).getByText("2 files")).toBeTruthy();
    expect(within(section).getByText("7 lines")).toBeTruthy();
    expect(within(section).getByText("2 rows")).toBeTruthy();

    fireEvent.click(upload("Upload intercompany-rules"));
    await waitFor(() => expect(onComplete).toHaveBeenCalled());
    expect(pushed).toEqual([expect.objectContaining({ org: "org_acme", message: "" })]);
    expect(onComplete.mock.calls[0]![1]).toEqual({ title: "intercompany-rules is up", detail: "It reaches an agent once the agent names it." });
  });

  it("warns when SKILL.md gives agents no line to go on", async () => {
    const { choose } = renderUploader();
    choose(zip({ "SKILL.md": header("receipt-rules", ""), "scripts/check.py": "print(1)\n" }));
    expect(await screen.findByText("No description")).toBeTruthy();
    expect(screen.getByText(/Agents will see only “Skill: receipt-rules”/)).toBeTruthy();
    expect(screen.getByText("None")).toBeTruthy();
    expect(screen.getByText("runs only with a computer")).toBeTruthy();
  });

  it("in an agent's host, says it is added to the agent and uploads for it", async () => {
    const { choose } = renderUploader({ addTo: "Ledger reviewer" });
    choose(zip({ "SKILL.md": header("intercompany-rules") }));
    expect(await screen.findByText(/uploading here adds it to Ledger reviewer\.$/)).toBeTruthy();
    expect(upload("Upload and add to Ledger reviewer")).toBeTruthy();
  });
});

describe("SkillUploader: a new version", () => {
  it("numbers it, says who gets it and who keeps theirs, and carries What changed into the push", async () => {
    const { choose, pushed, onComplete } = renderUploader({ forSkill: "chart-of-accounts" });
    choose(zip(V4));

    const section = await screen.findByRole("region", { name: "A new version of chart-of-accounts" });
    expect(within(section).getByText(/^Its current version: Version 3, uploaded .+ by Grace Hopper, tag stable$/)).toBeTruthy();
    const who = await within(section).findByRole("list", { name: "Who gets Version 4" });
    const rows = within(who).getAllByRole("listitem").map((row) => row.textContent);
    expect(rows).toEqual([
      "Ledger reviewerfollows the newest: gets Version 4 at its next messagegets it",
      "Variance Reporterfollows the tag stable: keeps Version 3, since this upload carries no tagkeeps its version",
      "Month-end closeheld at Version 1: keeps itkeeps its version",
    ]);
    expect(within(section).getByText("3 agents use chart-of-accounts: 1 gets this at its next message, 2 keep the version they’re on.")).toBeTruthy();
    expect(await within(section).findByText("3 files · 2 changed from Version 3")).toBeTruthy();

    fireEvent.change(screen.getByRole("textbox", { name: /What changed/ }), { target: { value: "  Adds a rule for bills paid months ahead  " } });
    fireEvent.click(upload("Upload Version 4"));
    await waitFor(() => expect(onComplete).toHaveBeenCalled());
    expect(pushed).toEqual([expect.objectContaining({ message: "Adds a rule for bills paid months ahead" })]);
    expect(onComplete.mock.calls[0]![1]).toEqual({
      title: "Version 4 of chart-of-accounts is up",
      detail: "Ledger reviewer gets it at its next message. Variance Reporter stays on Version 3 (tag stable); Month-end close stays on Version 1.",
    });
  });

  it("gives an agent following the upload's tag the new version", async () => {
    const { choose } = renderUploader({ tag: "stable" });
    choose(zip(V4));
    expect(await screen.findByText("follows the tag stable: gets Version 4, since this upload carries it")).toBeTruthy();
    expect(screen.getByText("3 agents use chart-of-accounts: 2 get this at their next message, 1 keeps the version it’s on.")).toBeTruthy();
  });

  it("marks each file against the current version, and opens one's changes read on the computer, reading only the changed files", async () => {
    const { choose, read } = renderUploader();
    choose(zip(V4));

    const files = await screen.findByRole("list", { name: "Files" });
    await waitFor(() => expect(within(files).getByRole("button", { name: /^SKILL\.md/ }).textContent).toBe("SKILL.mdchangedM+1lines"));
    await waitFor(() => expect(within(files).getByRole("button", { name: /accounts\.csv/ }).textContent).toBe("references/accounts.csvchangedM+1rows"));
    expect(within(files).getByRole("button", { name: /lookup_account/ }).textContent).toBe("scripts/lookup_account.pysame");

    fireEvent.click(within(files).getByRole("button", { name: /^SKILL\.md/ }));
    expect(await screen.findByText("What your .zip changes, before anything is uploaded")).toBeTruthy();
    const compare = screen.getByRole("region", { name: "chart-of-accounts: Version 3 and your .zip compared" });
    await waitFor(() => expect(compare.textContent).toContain("2 of 3 files changed · +2 −0 · read on your computer; nothing is uploaded yet"));
    await waitFor(() => expect(compare.textContent).toContain("Bills paid ahead are 1400."));
    expect(upload("Upload Version 4")).toBeTruthy();
    expect(new Set(read)).toEqual(new Set(["SKILL.md", "references/accounts.csv"]));

    fireEvent.click(screen.getByRole("button", { name: "Back to the upload" }));
    expect(await screen.findByRole("region", { name: "A new version of chart-of-accounts" })).toBeTruthy();
  });

  it("tells the host as a file's changes open and close", async () => {
    const onComparingChange = vi.fn();
    const { choose } = renderUploader({ onComparingChange });
    choose(zip(V4));
    fireEvent.click(await screen.findByRole("button", { name: /^SKILL\.md/ }));
    await waitFor(() => expect(onComparingChange).toHaveBeenLastCalledWith(true));
    fireEvent.click(screen.getByRole("button", { name: "Back to the upload" }));
    await waitFor(() => expect(onComparingChange).toHaveBeenLastCalledWith(false));
  });

  it("says a package named otherwise updates that skill, not this page's", async () => {
    const { choose } = renderUploader({ forSkill: "vendor-terms" });
    choose(zip(V4));
    expect(await screen.findByText("This package is named chart-of-accounts, not vendor-terms")).toBeTruthy();
    expect(screen.getByText("Uploading it updates chart-of-accounts, and vendor-terms stays as it is.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Upload to chart-of-accounts" })).toBeTruthy();
  });

  it("says the upload is in flight and that agents keep their version meanwhile", async () => {
    const { choose } = renderUploader({}, { hang: true });
    choose(zip(V4));
    fireEvent.click(await screen.findByRole("button", { name: "Upload Version 4" }));
    expect(await screen.findByText("Uploading Version 4 of chart-of-accounts…")).toBeTruthy();
    expect(screen.getByText(/^3 files, \d+ B\. Agents keep the version they’re on until it’s done\.$/)).toBeTruthy();
    expect((upload("Uploading…") as HTMLButtonElement).disabled).toBe(true);
  });

  it("says the server's refusal in its words, and that nothing was saved", async () => {
    const { choose } = renderUploader({}, { refuse: "the archive unzips to 612 MB, over the 500 MB limit" });
    choose(zip(V4));
    fireEvent.click(await screen.findByRole("button", { name: "Upload Version 4" }));
    const alert = await screen.findByRole("alert");
    expect(within(alert).getByText("Couldn’t upload chart-of-accounts")).toBeTruthy();
    expect(alert.textContent).toContain("The server said: the archive unzips to 612 MB, over the 500 MB limit. Nothing was saved.");
    expect((upload("Upload Version 4") as HTMLButtonElement).disabled).toBe(true);
  });
});

describe("SkillUploader: agents that can't be listed", () => {
  it("says an older server can't list them, rather than waiting", async () => {
    const { choose } = renderUploader({}, { users: "unimplemented" });
    choose(zip(V4));
    expect(await screen.findByText(/can’t list the agents that use a skill yet/)).toBeTruthy();
    expect(upload("Upload Version 4")).toBeTruthy();
  });

  it("says the list couldn't be read, and who gets the version all the same", async () => {
    const { choose } = renderUploader({}, { users: "fails" });
    choose(zip(V4));
    expect(await screen.findByText("Couldn’t read which agents use chart-of-accounts; agents that follow the newest get Version 4 at their next message.")).toBeTruthy();
  });
});

describe("SkillUploader: content the skill already has", () => {
  it("has nothing to upload when the package is the current version", async () => {
    const { choose } = renderUploader();
    choose(ZIP3);
    expect(await screen.findByRole("heading", { name: "Nothing to upload: these are Version 3’s files" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Upload/ })).toBeNull();
    expect(screen.getByRole("button", { name: "Choose another file" })).toBeTruthy();
  });

  it("makes an earlier version current again, reading the history on to find it", async () => {
    const { choose, pushed, onComplete } = renderUploader({}, { paged: true });
    choose(ZIP1);
    const section = await screen.findByRole("region", { name: "The same files as Version 1" });
    expect(within(section).getByText("Uploading makes Version 1 current again and adds no version.")).toBeTruthy();
    expect(within(section).queryByRole("textbox")).toBeNull();
    expect(await within(section).findByText("follows the newest: gets Version 1 at its next message")).toBeTruthy();
    expect(within(section).getByText("held at Version 1: keeps it")).toBeTruthy();

    fireEvent.click(upload("Make Version 1 current"));
    await waitFor(() => expect(onComplete).toHaveBeenCalled());
    expect(pushed).toEqual([expect.objectContaining({ message: "" })]);
    expect(onComplete.mock.calls[0]![1].title).toBe("Version 1 of chart-of-accounts is current again");
  });
});

describe("SkillUploader: the name check", () => {
  it("says it couldn't check and tries again", async () => {
    const { choose } = renderUploader({}, { checkFails: 1 });
    choose(zip(V4));
    const alert = await screen.findByRole("alert");
    expect(within(alert).getByText("Couldn’t check whether chart-of-accounts exists")).toBeTruthy();
    expect((upload("Upload") as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(within(alert).getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("region", { name: "A new version of chart-of-accounts" })).toBeTruthy();
  });

  it("starts over with another file", async () => {
    const { container, choose } = renderUploader();
    choose("not a zip");
    expect(await screen.findByText("This isn't a .zip file")).toBeTruthy();
    const again = container.querySelector<HTMLInputElement>('input[aria-label="Choose another skill package"]')!;
    fireEvent.change(again, { target: { files: [new File([zip({ "SKILL.md": header("intercompany-rules") })], "i.zip")] } });
    expect(await screen.findByRole("heading", { name: "A new skill, intercompany-rules" })).toBeTruthy();
  });
});

describe("SkillUploader: the rest of its states", () => {
  it("says it is checking the name while the server hasn't answered", async () => {
    const { choose } = renderUploader({}, { checkHangs: true });
    choose(zip(V4));
    expect(await screen.findByText("Reading chart-of-accounts.zip…")).toBeTruthy();
    expect(screen.getByText("Checking what\u2019s inside, then whether Acme already has a skill by its name.")).toBeTruthy();
    expect((upload("Upload") as HTMLButtonElement).disabled).toBe(true);
  });

  it("opens the file picker from the zone, by a press or Enter, and from Choose another file", async () => {
    const picked = vi.spyOn(HTMLInputElement.prototype, "click").mockImplementation(() => undefined);
    try {
      const { choose } = renderUploader();
      const zone = screen.getByRole("button", { name: "Upload skill package" });
      fireEvent.click(zone);
      fireEvent.keyDown(zone, { key: "Enter" });
      fireEvent.keyDown(zone, { key: "Tab" });
      expect(picked).toHaveBeenCalledTimes(2);
      // The input's own click stays inside it, so the zone doesn't open the picker twice.
      const input = zone.querySelector("input");
      if (input === null) throw new Error("no input in the zone");
      fireEvent.click(input);
      expect(picked).toHaveBeenCalledTimes(2);
      choose(zip({ "SKILL.md": header("intercompany-rules") }));
      fireEvent.click(await screen.findByRole("button", { name: "Choose another file" }));
      expect(picked).toHaveBeenCalledTimes(3);
    } finally {
      picked.mockRestore();
    }
  });

  it("says it is still reading which agents use the skill", async () => {
    const { choose } = renderUploader({}, { users: "hang" });
    choose(zip(V4));
    expect(await screen.findByText("Reading which agents use chart-of-accounts…")).toBeTruthy();
  });

  it("says when every agent gets the version, and names them together once it is up", async () => {
    const { choose, onComplete } = renderUploader({}, { agents: [agent("agt_ledger", "Ledger reviewer", ""), agent("agt_close", "Month-end close", "")] });
    choose(zip(V4));
    expect(await screen.findByText("2 agents use chart-of-accounts, and all of them get this at their next message.")).toBeTruthy();
    fireEvent.click(upload("Upload Version 4"));
    await waitFor(() =>
      expect(onComplete).toHaveBeenCalledWith(expect.anything(), {
        title: "Version 4 of chart-of-accounts is up",
        detail: "Ledger reviewer and Month-end close get it at their next message.",
      }),
    );
  });

  it("says when its one agent keeps its version", async () => {
    const { choose } = renderUploader({}, { agents: [agent("agt_close", "Month-end close", H1)] });
    choose(zip(V4));
    expect(await screen.findByText("1 agent uses chart-of-accounts, and it keeps the version it\u2019s on.")).toBeTruthy();
  });

  it("counts nothing when the changes are too large, and reads only the file opened", async () => {
    const { choose, read } = renderUploader({}, { sizeBytes: 11 * 1024 * 1024 });
    choose(zip(V4));
    const files = await screen.findByRole("list", { name: /files/i });
    const row = await within(files).findByRole("button", { name: /^SKILL\.md/ });
    expect(row.textContent).toBe("SKILL.mdchangedM");
    expect(read).toEqual([]);
    fireEvent.click(row);
    await waitFor(() => expect(read).toEqual(["SKILL.md"]));
  });

  it("counts nothing for a file that won't read, and reads it again when opened", async () => {
    const { choose, read } = renderUploader({}, { readFails: true });
    choose(zip(V4));
    const files = await screen.findByRole("list", { name: /files/i });
    await waitFor(() => expect(read).toContain("SKILL.md"));
    expect(within(files).getByRole("button", { name: /^SKILL\.md/ }).textContent).toBe("SKILL.mdchangedM");
    const before = read.filter((path) => path === "SKILL.md").length;
    fireEvent.click(within(files).getByRole("button", { name: /^SKILL\.md/ }));
    await waitFor(() => expect(read.filter((path) => path === "SKILL.md").length).toBeGreaterThan(before));
  });

  it("lists the package's files when the current version's list won't read", async () => {
    const { choose } = renderUploader({}, { listFails: true });
    choose(zip(V4));
    expect(await screen.findByRole("heading", { name: "A new version of chart-of-accounts" })).toBeTruthy();
    expect(await screen.findByText("3 files")).toBeTruthy();
  });

  it("says a new version from an agent's editor is added to that agent", async () => {
    const { choose } = renderUploader({ addTo: "Ledger reviewer" });
    choose(zip(V4));
    expect(await screen.findByRole("button", { name: "Upload and add to Ledger reviewer" })).toBeTruthy();
  });

  it("lists SKILL.md first whatever the .zip's order, and sizes files that aren't text", async () => {
    const { choose } = renderUploader();
    choose(
      zip({
        "assets/logo.png": "\u0000".repeat(2048),
        "assets/report.pdf": "\u0000".repeat(1_300_000),
        "SKILL.md": header("intercompany-rules"),
        "references/entities.csv": "from,to\nAcme US,Acme UK\n",
      }),
    );
    expect(await screen.findByRole("heading", { name: "A new skill, intercompany-rules" })).toBeTruthy();
    const rows = screen.getAllByRole("listitem").map((row) => row.textContent ?? "");
    expect(rows[0]).toContain("SKILL.md");
    expect(rows.some((row) => row.includes("assets/logo.png") && row.includes("2 KB"))).toBe(true);
    expect(rows.some((row) => row.includes("assets/report.pdf") && row.includes("1.2 MB"))).toBe(true);
  });
});

describe("SkillUploader: what the review found", () => {
  it("lets an agent's editor add a skill from its current version's files", async () => {
    const { choose, pushed, onComplete } = renderUploader({ addTo: "Ledger reviewer" });
    choose(ZIP3);
    expect(await screen.findByRole("heading", { name: "These are Version 3\u2019s files" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Add to Ledger reviewer" }));
    await waitFor(() =>
      expect(onComplete).toHaveBeenCalledWith(expect.anything(), {
        title: "chart-of-accounts is added to Ledger reviewer",
        detail: "Ledger reviewer gets Version 3 at its next message.",
      }),
    );
    expect(pushed).toHaveLength(1);
  });

  it("tags the current version when the host pushes with a tag", async () => {
    const { choose, pushed, onComplete } = renderUploader({ tag: "stable" });
    choose(ZIP3);
    expect(await screen.findByText(/uploading it tags Version 3 stable\./)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Tag Version 3 stable" }));
    await waitFor(() =>
      expect(onComplete).toHaveBeenCalledWith(expect.anything(), { title: "Version 3 of chart-of-accounts is tagged stable", detail: "No version was added." }),
    );
    expect(pushed[0]?.tag).toBe("stable");
  });

  it("knows a package whose name gives this skill's slug is this skill", async () => {
    const { choose } = renderUploader({ forSkill: "chart-of-accounts" });
    choose(zip({ ...V4, "SKILL.md": V4["SKILL.md"]!.replace("name: chart-of-accounts", "name: chart.of-accounts") }));
    expect(await screen.findByRole("button", { name: "Upload Version 4" })).toBeTruthy();
    expect(screen.queryByText(/This package is named/)).toBeNull();
  });

  it("reads the history on to its current version before naming it", async () => {
    const { choose } = renderUploader({}, { paged: true, v1Current: true });
    choose(ZIP1);
    expect(await screen.findByRole("heading", { name: "Nothing to upload: these are Version 1\u2019s files" })).toBeTruthy();
  });

  it("matches a .zip's backslash paths to the server's", async () => {
    const { choose } = renderUploader();
    choose(zip({ "SKILL.md": V3["SKILL.md"]!, "references\\accounts.csv": V3["references/accounts.csv"]!, "scripts\\lookup_account.py": V3["scripts/lookup_account.py"]! }));
    // Other bytes, so a new version; every file the same as Version 3's.
    expect(await screen.findByText("3 files · 0 changed from Version 3")).toBeTruthy();
  });

  it("lists the package's files when the skill holds no current archive", async () => {
    const { choose } = renderUploader({}, { noHash: true });
    choose(zip(V4));
    expect(await screen.findByRole("heading", { name: "A new version of chart-of-accounts" })).toBeTruthy();
    expect(await screen.findByText("3 files")).toBeTruthy();
    expect(screen.queryByText(/Checking which files changed/)).toBeNull();
  });

  it("never shows an earlier .zip's marks for another of the same name and size", async () => {
    const { choose } = renderUploader({}, { listHangsAfterFirst: true });
    choose(zip(V4));
    expect(await screen.findByText("3 files · 2 changed from Version 3")).toBeTruthy();
    choose(zip({ ...V4, "SKILL.md": V4["SKILL.md"]!.replace("1400", "1401") }));
    expect(await screen.findByText("Checking which files changed from Version 3…")).toBeTruthy();
  });

  it("tells the host the comparison is closed when it goes away with a file open", async () => {
    const onComparingChange = vi.fn();
    const { choose, unmount } = renderUploader({ onComparingChange });
    choose(zip(V4));
    const files = await screen.findByRole("list", { name: /files/i });
    fireEvent.click(await within(files).findByRole("button", { name: /^SKILL\.md/ }));
    await waitFor(() => expect(onComparingChange).toHaveBeenLastCalledWith(true));
    unmount();
    expect(onComparingChange).toHaveBeenLastCalledWith(false);
  });

  it("says a name that isn't text is missing, as the server does", async () => {
    const { choose } = renderUploader();
    choose(zip({ "SKILL.md": "---\nname: true\ndescription: x\n---\n" }));
    expect(await screen.findByText("SKILL.md's header has no name")).toBeTruthy();
  });
});

