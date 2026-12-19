/**
 * Every block of terminal output a step page shows is what Stigmer prints.
 *
 * A how-to or tutorial page (docs/_inventory/classification.yaml) that says
 * "run this, and you'll see this" shows the output as a `text` fence. Typed
 * by hand, such a block drifts: a catalogue that grew, a warning the CLI
 * added, a message wrapped differently. So each one names the golden that
 * the test beside the code that prints it writes by running the real thing
 * (`output="<path from the repository root>"`), and this test holds the two
 * equal. A change to what Stigmer prints then fails here until the page moves
 * in the same pull request, the way a console picture must be redrawn.
 *
 * As with the YAML gate (docs/STYLE.md), every `text` fence on a step page
 * says what it is, so an unheld output block cannot slip in:
 *   - `output="<golden>"`: held by equality with that file;
 *   - `held-by="<file>"`: held by another test, which must exist and name the
 *     page's file (an install smoke, the docs-screens examples);
 *   - `not-output="<reason>"`: a prompt to paste, a list to type, a format.
 * A titled fence is a file the reader writes and needs none. A fence with no
 * language fails, asking for one. Any page's `output=` fence is held; only
 * step pages must carry an attribute.
 *
 * A `text` fence may show part of its golden under the rule the repository's
 * code quotes follow (test/install/lib/doc-steps.mjs, `elidedRuns` and
 * `firstUnmarkedGap`): runs of the golden's consecutive lines, every gap
 * marked by a line that is only `…`. Output adds one rule: an unmarked start
 * is the golden's first line and an unmarked end its last, so a page cannot
 * silently drop the tail the reader sees. Blank lines are layout, and
 * trailing spaces are invisible on a page; neither is compared. A `json`
 * fence is compared as data, so the page keeps readable JSON for a body the
 * server sends on one line.
 *
 * Beyond docs/, this test reads only the files the pages name: the goldens
 * and the held-by files. One the docs lane does not watch would go stale
 * with this test green, so each must select the docs lane
 * (scripts/ci-lanes.mjs `selectLanes`).
 */
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { selectLanes } from "../../../../scripts/ci-lanes.mjs";
import { elidedRuns, fencesOf, firstUnmarkedGap, parseInfo } from "../../../../test/install/lib/doc-steps.mjs";
import { parseClassification } from "../docs-inventory";

const DOCS = resolve(dirname(fileURLToPath(import.meta.url)), "../../../../docs");
/** The repository root, which the pages' output= and held-by= paths start from; the lane hold below watches each file they name. */
const ROOT = dirname(DOCS);

/** The line that marks output left out: doc-steps.mjs's `// …` without the comment syntax output has no use for. */
const CUT = "…";

/** The page kinds whose readers follow steps and compare what they see with the page. */
const STEP_KINDS: readonly string[] = ["how-to", "tutorial"];

/** The attributes a `text` fence on a step page carries exactly one of. */
const HOLDS = ["output", "held-by", "not-output"] as const;

interface Fence {
  /** The page's file, from the repository root. */
  readonly file: string;
  readonly line: number;
  readonly language: string;
  readonly title: string | undefined;
  readonly attributes: Readonly<Record<string, string>>;
  readonly body: readonly string[];
}

/** The page's file from the repository root: `docs/<page>.mdx`, or its folder's `index.mdx`. */
function pageFile(page: string): string {
  const flat = join(DOCS, `${page}.mdx`);
  return relative(ROOT, existsSync(flat) ? flat : join(DOCS, page, "index.mdx"));
}

/** The fences of the page at `file`, its info string read. */
function fencesIn(file: string): Fence[] {
  return fencesOf(readFileSync(join(ROOT, file), "utf8")).map(({ line, info, body }) => {
    const { language, title, attributes } = parseInfo(info);
    return { file, line, language, title, attributes, body };
  });
}

/** The step pages' files, from the classification. */
function stepPageFiles(): string[] {
  const { classification, errors } = parseClassification(readFileSync(join(DOCS, "_inventory/classification.yaml"), "utf8"));
  if (classification === null) throw new Error(errors.join("\n"));
  return Object.entries(classification.pages)
    .filter(([, page]) => STEP_KINDS.includes(page.diataxis))
    .map(([page]) => pageFile(page))
    .sort();
}

/** Every docs page's file. */
function allPageFiles(): string[] {
  return (readdirSync(DOCS, { recursive: true }) as string[])
    .filter((file) => file.endsWith(".mdx"))
    .map((file) => relative(ROOT, join(DOCS, file)))
    .sort();
}

/**
 * Why a step page's fence fails the gate, or undefined: a fence with no
 * language, or an untitled `text` fence without exactly one of the three
 * attributes (a `not-output` with an empty reason counts as none).
 */
export function unlabelled(fence: Fence): string | undefined {
  const where = `${fence.file}:${fence.line}`;
  if (fence.language === "") return `${where}: a fence with no language; name one (\`text\` for output, as below)`;
  if (fence.language !== "text" || fence.title !== undefined) return undefined;
  const carried = HOLDS.filter((hold) => (fence.attributes[hold] ?? "").trim() !== "");
  if (carried.length === 1) return undefined;
  return `${where}: a \`text\` fence carries exactly one of output="<golden>", held-by="<file that holds it>" or not-output="<reason>"${carried.length > 1 ? ` (it carries ${carried.join(", ")})` : ""}`;
}

const visible = (lines: readonly string[]): string[] => lines.map((line) => line.trimEnd()).filter((line) => line.trim() !== "");

/**
 * Where a `text` fence leaves its golden, or undefined: the fence is runs of
 * the golden's consecutive lines with every gap marked by `…`, and an
 * unmarked start or end is the golden's first or last line.
 */
export function outputMismatch(fence: readonly string[], golden: readonly string[]): string | undefined {
  const shown = visible(fence);
  const source = visible(golden);
  const runs: string[][] = elidedRuns(shown, CUT);
  if (runs.length === 0) return "the fence shows no output";
  const gap = firstUnmarkedGap(runs, source);
  if (gap !== undefined) return `"${gap}" (or a line after it, up to the next \`${CUT}\`) is not the output's next line`;
  const first = runs[0]!;
  const last = runs.at(-1)!;
  const markedStart = shown[0]!.trim() === CUT;
  const markedEnd = shown.at(-1)!.trim() === CUT;
  if (!markedStart && first.some((line, i) => source[i] !== line)) {
    return `the fence starts at "${first[0]}" without a \`${CUT}\` above it, and the output starts "${source[0]}"`;
  }
  if (!markedEnd && last.some((line, i) => source[source.length - last.length + i] !== line)) {
    return `the fence ends at "${last.at(-1)}" without a \`${CUT}\` below it, and the output ends "${source.at(-1)}"`;
  }
  if (!markedStart && !markedEnd && runs.length === 1 && first.length !== source.length) {
    return `the fence shows ${first.length} of the output's ${source.length} lines with no \`${CUT}\` where the rest were left out`;
  }
  return undefined;
}

/** Where a `json` fence differs from its golden as data, or undefined. */
export function jsonMismatch(fence: string, golden: string): string | undefined {
  const parse = (text: string, what: string): unknown => {
    try {
      return JSON.parse(text);
    } catch (error) {
      throw new Error(`the ${what} is not JSON: ${(error as Error).message}`);
    }
  };
  const shown = JSON.stringify(parse(fence, "fence"));
  const printed = JSON.stringify(parse(golden, "golden"));
  return shown === printed ? undefined : `the fence holds ${shown}, the output ${printed}`;
}

/** Whether a change to `path` alone reruns the docs lane (scripts/ci-lanes.mjs). */
function docsLaneRunsFor(path: string): boolean {
  const { lanes } = selectLanes({ event: "pull_request", changedFiles: [path] });
  return (lanes as Record<string, boolean>).docs === true;
}

/** Why a `held-by` file does not hold `fence`, or undefined: it must exist and name the page's file. */
function heldByProblem(fence: Fence): string | undefined {
  const holder = fence.attributes["held-by"]!;
  const path = join(ROOT, holder);
  if (!existsSync(path)) return `held-by="${holder}" names no file`;
  const page = basename(fence.file);
  return readFileSync(path, "utf8").includes(page) ? undefined : `${holder} does not name ${page}, so it cannot be what holds it`;
}

describe("the docs' terminal output is what Stigmer prints", () => {
  const stepFences = stepPageFiles().flatMap(fencesIn);
  const held = allPageFiles()
    .flatMap(fencesIn)
    .filter((fence) => fence.attributes.output !== undefined);

  it("reads the step pages and finds their output fences", () => {
    expect(stepFences.length).toBeGreaterThan(100);
    expect(held.length).toBeGreaterThanOrEqual(16);
  });

  it("says what every text fence on a step page is", () => {
    const problems = stepFences.flatMap((fence) => unlabelled(fence) ?? []);
    expect(problems, "see docs/STYLE.md, \"Output is held to what Stigmer prints\"").toEqual([]);
  });

  for (const fence of held) {
    const golden = fence.attributes.output!;
    it(`holds ${fence.file}:${fence.line} to ${golden}`, () => {
      const path = join(ROOT, golden);
      expect(existsSync(path), `output="${golden}" names no file; the test that prints it writes it (npx vitest run -u in its package)`).toBe(true);
      const text = readFileSync(path, "utf8");
      const problem =
        fence.language === "json"
          ? jsonMismatch(fence.body.join("\n"), text)
          : outputMismatch(fence.body, text.split("\n"));
      expect(problem, `${fence.file}:${fence.line} shows what ${golden} does not print. It prints:\n\n${text}`).toBeUndefined();
    });
  }

  it("holds every held-by fence by a file that names its page", () => {
    const problems = stepFences
      .filter((fence) => fence.attributes["held-by"] !== undefined)
      .flatMap((fence) => {
        const problem = heldByProblem(fence);
        return problem === undefined ? [] : [`${fence.file}:${fence.line}: ${problem}`];
      });
    expect(problems).toEqual([]);
  });

  it("reruns the docs lane when any golden or held-by file changes", () => {
    const named = [
      ...held.map((fence) => fence.attributes.output!),
      ...stepFences.flatMap((fence) => fence.attributes["held-by"] ?? []),
    ];
    const unwatched = [...new Set(named)].filter((path) => !docsLaneRunsFor(path));
    expect(unwatched, "add each file, or its golden's directory, to ci.docs.yaml's paths in scripts/ci-lanes.mjs").toEqual([]);
  });
});

describe("the hold's rules", () => {
  const fence = (info: string, body: string[] = []): Fence => {
    const { language, title, attributes } = parseInfo(info);
    return { file: "docs/p.mdx", line: 3, language, title, attributes, body };
  };

  it("asks an unlabelled fence for a language, and a text fence for exactly one hold", () => {
    expect(unlabelled(fence(""))).toMatch(/docs\/p\.mdx:3: a fence with no language/);
    expect(unlabelled(fence("text"))).toMatch(/exactly one of output=/);
    expect(unlabelled(fence('text not-output=""'))).toMatch(/exactly one of/);
    expect(unlabelled(fence('text output="a.txt" not-output="why"'))).toMatch(/it carries output, not-output/);
    expect(unlabelled(fence('text output="a.txt"'))).toBeUndefined();
    expect(unlabelled(fence('text held-by="test/install/smoke-compose.mjs"'))).toBeUndefined();
    expect(unlabelled(fence('text not-output="a prompt to paste"'))).toBeUndefined();
    expect(unlabelled(fence('text title="Caddyfile"'))).toBeUndefined();
    expect(unlabelled(fence("json"))).toBeUndefined();
    expect(unlabelled(fence("bash"))).toBeUndefined();
  });

  const golden = ["✓ Done", "", "Plugin", "  Name  thermos", "  Size  1 KB", "", "Next", "  - run it"];

  it("holds a whole fence, blank lines and trailing spaces aside", () => {
    expect(outputMismatch(["✓ Done", "Plugin  ", "  Name  thermos", "  Size  1 KB", "Next", "", "  - run it"], golden)).toBeUndefined();
    expect(outputMismatch(["✓ Done", "Plugin", "  Name  thermos", "  Size  2 KB", "Next", "  - run it"], golden)).toMatch(/"✓ Done"/);
  });

  it("holds cuts marked with …, and refuses an unmarked gap", () => {
    expect(outputMismatch(["✓ Done", "…", "Next", "  - run it"], golden)).toBeUndefined();
    expect(outputMismatch(["…", "  Name  thermos", "…"], golden)).toBeUndefined();
    expect(outputMismatch(["✓ Done", "Next", "  - run it"], golden)).toMatch(/is not the output's next line/);
    expect(outputMismatch(["✓ Done", "...", "Next", "  - run it"], golden)).toMatch(/is not the output's next line/);
  });

  it("refuses an unmarked start or end that is not the output's", () => {
    expect(outputMismatch(["Plugin", "  Name  thermos"], golden)).toMatch(/starts at "Plugin" without a `…` above it/);
    expect(outputMismatch(["✓ Done", "…", "Plugin", "  Name  thermos"], golden)).toMatch(/ends at "  Name  thermos" without a `…` below it/);
    expect(outputMismatch(["…"], golden)).toBe("the fence shows no output");
    expect(outputMismatch(["a"], ["a", "b", "a"])).toMatch(/shows 1 of the output's 3 lines/);
  });

  it("compares JSON as data", () => {
    expect(jsonMismatch('{\n  "a": 1,\n  "b": [true]\n}', '{"a":1,"b":[true]}')).toBeUndefined();
    expect(jsonMismatch('{ "a": 2 }', '{"a":1}')).toMatch(/the fence holds \{"a":2\}/);
    expect(() => jsonMismatch("{ a }", "{}")).toThrow(/the fence is not JSON/);
  });

  it("reruns the docs lane for a golden it watches, and not for one it does not", () => {
    expect(docsLaneRunsFor("client-apps/cli/src/x.txt")).toBe(true);
    expect(docsLaneRunsFor("backend/services/runner/src/x.txt")).toBe(false);
  });
});
