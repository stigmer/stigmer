// Holds the contributing guides (CONTRIBUTING.md and sdk/CONTRIBUTING.md) to
// the repository they describe, so the first page a newcomer follows cannot
// quietly rot again: before this test the root guide cited seven files that
// did not exist and a setup for a server that had been rewritten. Run via
// `npm run test:scripts`, whose lane runs uncached on every pull request, so a
// guide edit that cites something missing fails, and so does a Makefile
// target or package script renamed under the guide.
//
// What these pin, in both guides:
//   - every relative Markdown link, and every backticked span holding a `/`,
//     resolves from the guide's folder or the root (agents-check's rule for
//     guidance files, kept here in a few lines because its export surface is
//     a CLI; that check skips fences, where the commands are);
//   - every link to an anchor names a heading of the file it points at, by
//     GitHub's slug rule, and so do the links into the root guide from
//     README.md and ee/README.md;
//   - in `bash` fences and backticked commands: `make <target>` and
//     `make -C <dir> <target>` name a target of that Makefile; `--only=` and
//     `-w` name root workspace members, and the task or script they run is in
//     that member's package.json; `npm run <script>` without `-w` is a root
//     script; `node scripts/<file>` exists.
// And in the root guide: "Start here" is its first section, its steps are
// numbered `###` headings (the anchors issues and reviews link to), its clone
// fence starts its line where lib/doc-steps.mjs's firstFence reads it (the
// timed walk read its commands from there), and every promise of time says
// "two business days", the number the review brief keeps.
// And the starter issue: each part "Start here" step 1 promises a
// `good first issue` says is a `##` heading of the template the
// write-a-starter-issue skill files them from, held as one table of the
// guide's phrase beside the template's heading (a parser over the guide's
// sentence would break on a rewording, not on a broken promise), and the
// template's links into the root guide name its headings. Step 1 also sends
// people who have merged to `help wanted`, so it links that label and the
// skill keeps a section on how those bigger issues are written.
// And the quiet claim: the times step 2 promises before an issue is freed are
// the times the skill gives whoever asks and frees, and the question keeps the
// fixed words it is recognised by later.
// Trade-off: the checks read text, not run it; running the "Start here" path
// costs a gigabyte clone and a full install, so it was walked once by hand
// rather than on every change.

import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, normalize } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { fencesOf, firstFence, sectionOf } from "./lib/doc-steps.mjs";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const read = (path) => readFileSync(join(ROOT, path), "utf8");

const GUIDES = ["CONTRIBUTING.md", "sdk/CONTRIBUTING.md"];
/** Pages outside the guides that link to an anchor inside the root guide. */
const INBOUND = ["README.md", "ee/README.md"];

/** A page's prose: its lines outside every fenced block, joined. */
function proseOf(markdown) {
  const lines = markdown.split("\n");
  const inFence = new Set();
  for (const fence of fencesOf(markdown)) {
    for (let at = fence.line; at <= fence.line + fence.body.length + 1; at++)
      inFence.add(at);
  }
  return lines.filter((_, index) => !inFence.has(index + 1)).join("\n");
}

/** The anchor GitHub gives a heading: link text kept, lowercased, punctuation dropped, spaces to hyphens. */
function slugOf(heading) {
  return heading
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, "")
    .replace(/\s/g, "-");
}

/** Every anchor a Markdown page's headings give, fences left out. */
function anchorsOf(markdown) {
  return new Set(
    [...proseOf(markdown).matchAll(/^#{1,6}\s+(.+?)\s*#*$/gm)].map((match) =>
      slugOf(match[1]),
    ),
  );
}

/** Every Markdown link target in a page's prose. */
const linksOf = (markdown) =>
  [...proseOf(markdown).matchAll(/\]\(([^)\s]+)\)/g)].map((match) => match[1]);

/** Every inline code span in a page's prose. */
const spansOf = (markdown) =>
  [...proseOf(markdown).matchAll(/`([^`\n]+)`/g)].map((match) => match[1]);

/** The commands a page shows: each `bash` fence line (its comment cut) and each inline span holding a space. */
function commandsOf(markdown) {
  const fenced = fencesOf(markdown)
    .filter((fence) => fence.info.split(/\s/)[0] === "bash")
    .flatMap((fence) => fence.body)
    .map((line) => line.replace(/\s+#.*$/, "").trim())
    .filter(Boolean);
  return [...fenced, ...spansOf(markdown).filter((span) => /\s/.test(span))];
}

/** A span read as a path: no whitespace, a `/`, not a URL, a package name or a placeholder. */
const isPathSpan = (span) =>
  !/\s/.test(span) &&
  span.includes("/") &&
  !/^[a-z]+:\/\//.test(span) &&
  !span.startsWith("@") &&
  !/[<>*{}$]/.test(span);

/** True when `path` exists from the guide's folder or from the root. */
const resolves = (guide, path) =>
  [join(ROOT, dirname(guide), path), join(ROOT, path)].some((candidate) =>
    existsSync(candidate),
  );

/** The targets a Makefile declares. */
function makeTargets(dir) {
  const makefile = read(join(dir, "Makefile"));
  return new Set(
    [
      ...makefile.matchAll(/^([\w./-]+(?:[ \t]+[\w./-]+)*)[ \t]*::?(?!=)/gm),
    ].flatMap((match) => match[1].split(/\s+/)),
  );
}

/** The root workspace's members, by package name, with their scripts. */
function workspaceMembers() {
  const members = new Map();
  for (const folder of JSON.parse(read("package.json")).workspaces) {
    const manifest = JSON.parse(read(join(folder, "package.json")));
    members.set(manifest.name, new Set(Object.keys(manifest.scripts ?? {})));
  }
  return members;
}

/**
 * Every reason the commands of a guide do not name what exists, as one line
 * each (empty when all resolve). Takes the repository's facts as an argument
 * so the last test can prove each check refuses.
 */
function commandProblems(
  commands,
  { targetsOf, members, rootScripts, exists },
) {
  const problems = [];
  for (const command of commands) {
    for (const match of command.matchAll(
      /\bmake\s+(?:-C\s+(\S+)\s+)?([a-z][\w-]*)/g,
    )) {
      const dir = match[1] ?? ".";
      if (!targetsOf(dir).has(match[2]))
        problems.push(
          `${command}: no target "${match[2]}" in ${join(dir, "Makefile")}`,
        );
    }
    const turbo = /turbo-set\.mjs\s+(\S+)\s+(\S+)/.exec(command);
    for (const match of command.matchAll(/--only=(\S+)/g)) {
      for (const name of match[1].split(",")) {
        if (!members.has(name))
          problems.push(`${command}: ${name} is not a workspace member`);
        else if (turbo && !members.get(name).has(turbo[2]))
          problems.push(`${command}: ${name} has no "${turbo[2]}" script`);
      }
    }
    for (const match of command.matchAll(
      /\bnpm\s+(?:run\s+)?(\S+)\s+(?:-w|--workspace)\s+(\S+)/g,
    )) {
      const [, script, name] = match;
      if (!members.has(name))
        problems.push(`${command}: ${name} is not a workspace member`);
      else if (!members.get(name).has(script))
        problems.push(`${command}: ${name} has no "${script}" script`);
    }
    for (const match of command.matchAll(
      /\bnpm\s+run\s+(\S+)(?![^\n]*\s(?:-w|--workspace)\s)/g,
    )) {
      if (!rootScripts.has(match[1]))
        problems.push(`${command}: no root script "${match[1]}"`);
    }
    for (const match of command.matchAll(/\bnode\s+(scripts\/\S+)/g)) {
      if (!exists(match[1]))
        problems.push(`${command}: ${match[1]} does not exist`);
    }
  }
  return problems;
}

const facts = () => ({
  targetsOf: makeTargets,
  members: workspaceMembers(),
  rootScripts: new Set(Object.keys(JSON.parse(read("package.json")).scripts)),
  exists: (path) => existsSync(join(ROOT, path)),
});

/** Every reason one of `targets`, linked from `page` (a path from the root), does not land, as one line each. */
function linkProblems(page, targets) {
  const problems = [];
  for (const target of targets) {
    if (/^[a-z]+:/.test(target)) continue;
    const [path, anchor] = target.split("#");
    const file = path === "" ? page : normalize(join(dirname(page), path));
    if (path !== "" && !existsSync(join(ROOT, file))) {
      problems.push(`${page}: link ${target} names no file`);
      continue;
    }
    if (
      anchor !== undefined &&
      file.endsWith(".md") &&
      !anchorsOf(read(file)).has(anchor)
    ) {
      problems.push(`${page}: link ${target} names no heading in ${file}`);
    }
  }
  return problems;
}

for (const guide of GUIDES) {
  test(`${guide}: every link lands, on a file and on a heading`, () => {
    assert.deepEqual(linkProblems(guide, linksOf(read(guide))), []);
  });

  test(`${guide}: every backticked path exists`, () => {
    const missing = spansOf(read(guide))
      .filter(isPathSpan)
      .map((span) => span.replace(/:\d+(-\d+)?$/, ""))
      .filter((path) => !resolves(guide, path));
    assert.deepEqual(missing, []);
  });

  test(`${guide}: every make target, workspace, script and node script it runs exists`, () => {
    assert.deepEqual(commandProblems(commandsOf(read(guide)), facts()), []);
  });
}

test("the links into the root guide from outside it name its headings", () => {
  for (const page of INBOUND) {
    const inbound = linksOf(read(page)).filter((target) =>
      /(^|\/)CONTRIBUTING\.md#/.test(target),
    );
    assert.ok(inbound.length > 0, `${page} links an anchor in CONTRIBUTING.md`);
    assert.deepEqual(linkProblems(page, inbound), []);
  }
  assert.ok(
    linksOf(read("README.md")).includes("CONTRIBUTING.md#start-here"),
    "the README sends a newcomer to Start here",
  );
});

test('"Start here" opens the root guide, its steps numbered headings, its commands readable', () => {
  const guide = read("CONTRIBUTING.md");
  const sections = [...proseOf(guide).matchAll(/^## (.+)$/gm)].map(
    (match) => match[1],
  );
  assert.equal(sections[0], "Start here");
  const steps = [
    ...sectionOf(guide, "Start here").matchAll(/^### (\d+)\. /gm),
  ].map((match) => Number(match[1]));
  assert.deepEqual(
    steps,
    steps.map((_, index) => index + 1),
    "steps numbered 1, 2, 3 ... in order",
  );
  assert.ok(steps.length >= 5, "the whole path, pick to what happens next");
  const clone = firstFence(guide, "Start here", "bash").split("\n");
  assert.ok(
    clone.some((line) => line.startsWith("git clone ")),
    "the fence clones",
  );
  assert.ok(clone.includes("npm ci"), "the fence installs from the lockfile");
});

test('every promise of time in the root guide says "two business days"', () => {
  const said = [
    ...read("CONTRIBUTING.md").matchAll(/(\S+) business days?/g),
  ].map((match) => match[1]);
  assert.ok(said.length >= 2, "the claim and the review promise a time");
  assert.deepEqual(
    said.filter((word) => word !== "two"),
    [],
  );
});

const STARTER_SKILL = ".agents/skills/write-a-starter-issue/SKILL.md";
/** The template every `good first issue` is written from. */
const STARTER_TEMPLATE =
  ".agents/skills/write-a-starter-issue/references/issue-template.md";

/** What "Start here" step 1 promises each starter issue says, beside the template heading that says it. */
const STARTER_PROMISE = [
  ["why it matters", "Why it matters"],
  ["what done looks like", "What done looks like"],
  ["the files to start in", "Where to start"],
  ["the one command that tests that part", "Set up and test"],
  ["roughly how big it is", "Size"],
];

test('the starter issue template keeps what "Start here" promises a good first issue says', () => {
  const guide = read("CONTRIBUTING.md");
  const pick =
    /^### 1\. [^\n]*\n([\s\S]*?)(?=^### )/m
      .exec(sectionOf(guide, "Start here"))?.[1]
      .replace(/\s+/g, " ") ?? "";
  assert.match(pick, /good first issue/, "step 1 is where the promise is made");
  assert.ok(
    linksOf(pick).includes(
      "https://github.com/stigmer/stigmer/labels/help%20wanted",
    ),
    "step 1 links the bigger issues",
  );
  assert.match(
    proseOf(read(STARTER_SKILL)),
    /^## .*`help wanted`/m,
    "the skill has a section on the bigger issues step 1 links",
  );
  const template = read(STARTER_TEMPLATE);
  const headings = new Set(
    [...proseOf(template).matchAll(/^## (.+)$/gm)].map((match) => match[1]),
  );
  for (const [phrase, heading] of STARTER_PROMISE) {
    assert.ok(pick.includes(phrase), `step 1 promises "${phrase}"`);
    assert.ok(headings.has(heading), `the template has "## ${heading}"`);
  }
  const anchors = anchorsOf(guide);
  const intoGuide = linksOf(template)
    .map(
      (target) =>
        /^https:\/\/github\.com\/stigmer\/stigmer\/blob\/main\/CONTRIBUTING\.md#(.+)$/.exec(
          target,
        )?.[1],
    )
    .filter(Boolean);
  assert.ok(intoGuide.length > 0, "the template links into Start here");
  assert.deepEqual(
    intoGuide.filter((anchor) => !anchors.has(anchor)),
    [],
  );
});

/** The question's fixed words: a reader of the issue finds "we asked" by them, so a rewording loses the ask. */
const STILL_ASK = "are you still working on this one?";

test('a quiet claim is freed when "Start here" says it is, in the words the skill keeps', () => {
  const claim =
    /^### 2\. [^\n]*\n([\s\S]*?)(?=^### )/m
      .exec(sectionOf(read("CONTRIBUTING.md"), "Start here"))?.[1]
      .replace(/\s+/g, " ") ?? "";
  assert.match(claim, /nothing for two weeks/, "step 2 says when we ask");
  assert.match(claim, /after another week/, "step 2 says when it is free");
  const skill = sectionOf(read(STARTER_SKILL), "5. Answer a claim").replace(
    /\s+/g,
    " ",
  );
  assert.match(skill, /after two weeks/, "the skill asks then");
  assert.match(skill, /After a week with no answer/, "the skill frees it then");
  assert.ok(skill.includes(`@<login>, ${STILL_ASK}`), "the fixed question");
});

test("the checks refuse what does not exist", () => {
  const scratch = {
    targetsOf: (dir) => new Set(dir === "." ? ["setup"] : ["test"]),
    members: new Map([["@stigmer/client", new Set(["test"])]]),
    rootScripts: new Set(["build:libs"]),
    exists: (path) => path === "scripts/turbo-set.mjs",
  };
  assert.deepEqual(
    commandProblems(
      [
        "make setup",
        "make -C sdk/go test",
        "node scripts/turbo-set.mjs workspace test --only=@stigmer/client",
        "npm run build:libs -- --force",
      ],
      scratch,
    ),
    [],
  );
  assert.equal(
    commandProblems(["make nosuch"], scratch).length,
    1,
    "a missing target",
  );
  assert.equal(
    commandProblems(
      ["node scripts/turbo-set.mjs workspace test --only=@stigmer/nosuch"],
      scratch,
    ).length,
    1,
    "an unknown workspace",
  );
  assert.equal(
    commandProblems(
      ["node scripts/turbo-set.mjs workspace lint --only=@stigmer/client"],
      scratch,
    ).length,
    1,
    "a missing script",
  );
  assert.equal(
    commandProblems(["npm start -w @stigmer/client"], scratch).length,
    1,
    "a missing -w script",
  );
  assert.equal(
    commandProblems(["npm run nosuch"], scratch).length,
    1,
    "a missing root script",
  );
  assert.equal(
    commandProblems(["node scripts/gone.mjs"], scratch).length,
    1,
    "a missing node script",
  );
  assert.equal(slugOf("6. What happens next"), "6-what-happens-next");
  assert.equal(slugOf("Go: `sdk/go`"), "go-sdkgo");
});
