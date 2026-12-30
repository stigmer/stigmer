// Holds the one list of example agents, and the apps beside them, to their
// files: the committed modules are what the generator writes now, and every
// rule an example keeps (each folder
// listed, each listed file present, the output named in the instructions and
// no folder for it, the first message naming its samples, a message for a
// person's own file, no two ids or agent slugs alike) and every rule a
// ready-made skill keeps (its SKILL.md present, its frontmatter naming it by
// its id with a description, no folder for a file it hands back) and every
// rule an app keeps (its folder under apps/, a README.md opening with its
// name, the examples README linking it, an id no example or skill has, the
// commands to run next) is both met by the tree and caught when broken. The
// order desk's tool handler is a built entry of the package, so the cloud's
// public copy imports exactly what `stigmer example get` hands out.

import assert from "node:assert/strict";
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import {
  GENERATED,
  GENERATED_APPS,
  GENERATED_SLUGS,
  ROOT,
  appFilesOf,
  displayName,
  frontmatterOf,
  problems,
  readTree,
  render,
  renderApps,
  renderSlugs,
  withLf,
} from "./generate.mjs";

const tree = readTree();

test("the tree keeps every rule", () => {
  assert.deepEqual(problems(tree), []);
});

test("the committed modules are what the generator writes now", () => {
  assert.equal(readFileSync(join(ROOT, GENERATED), "utf8"), render(tree));
  assert.equal(readFileSync(join(ROOT, GENERATED_SLUGS), "utf8"), renderSlugs(tree));
  assert.equal(readFileSync(join(ROOT, GENERATED_APPS), "utf8"), renderApps(tree));
});

test("an agent's display name is its slug in words", () => {
  assert.equal(displayName("variance-reporter"), "Variance Reporter");
});

/** The real tree with one change, for proving a rule is caught. */
function broken(change) {
  const catalogue = structuredClone(tree.catalogue);
  const copy = { catalogue, folders: [...tree.folders], read: tree.read, appFiles: tree.appFiles };
  change(copy);
  return problems(copy);
}

const first = tree.catalogue.examples[0];

test("a folder the catalogue doesn't list is caught", () => {
  assert.ok(broken((t) => t.folders.push("stray")).includes("stray: a folder catalogue.json doesn't list"));
});

test("apps are listed as apps, never offered as an agent example", () => {
  assert.ok(statSync(join(ROOT, "apps")).isDirectory(), "examples/apps exists");
  assert.ok(!tree.folders.includes("apps"), "apps is read as no example");
  assert.ok(!tree.catalogue.examples.some((example) => example.id === "apps"));
  for (const folder of readdirSync(join(ROOT, "apps"))) {
    const catalogued = tree.catalogue.apps.some((app) => app.folder === `apps/${folder}` || app.folder.startsWith(`apps/${folder}/`));
    // The ledger is a repository-only example, held to its own rule below;
    // it must not be offered by the catalogue or `stigmer example get`.
    assert.equal(catalogued, folder !== "ledger", `apps/${folder} has the intended catalogue membership`);
    assert.ok(!tree.catalogue.examples.some((example) => example.id === folder), `${folder} is no agent example`);
  }
  // An app's own package installs on its own, apart from the repository's:
  // the root never lists it as a workspace, so its dependencies never reach
  // the root lockfile.
  const workspaces = JSON.parse(readFileSync(join(ROOT, "..", "package.json"), "utf8")).workspaces;
  for (const entry of tree.catalogue.apps) {
    assert.ok(!workspaces.includes(`examples/${entry.folder}`), `${entry.folder} is no workspace`);
    assert.ok(!workspaces.some((pattern) => pattern.includes("*")), "the workspaces are named one by one, never a glob that could take an app in");
  }
});

test("the ledger is a private repository example, not a downloadable catalogue app", () => {
  const rootPackage = JSON.parse(readFileSync(join(ROOT, "..", "package.json"), "utf8"));
  const ledger = JSON.parse(readFileSync(join(ROOT, "apps/ledger/package.json"), "utf8"));
  assert.equal(ledger.name, "@stigmer/example-ledger");
  assert.equal(ledger.private, true);
  assert.ok(rootPackage.workspaces.includes("examples/apps/ledger"));
  assert.ok(rootPackage.scripts["test:root"].includes("npm test -w @stigmer/example-ledger"));
  assert.ok(readFileSync(join(ROOT, "apps/ledger/README.md"), "utf8").startsWith("# Ledger\n"));
  assert.ok(readFileSync(join(ROOT, "README.md"), "utf8").includes("(apps/ledger/)"));
  assert.ok(!tree.catalogue.apps.some((app) => app.id === "ledger" || app.folder === "apps/ledger" || app.folder.startsWith("apps/ledger/")));
  assert.ok(!tree.catalogue.examples.some((example) => example.id === "ledger"));
});

const app = tree.catalogue.apps[0];

test("an app's inlined files leave out what an install, a build or a person's settings make", () => {
  const scratch = mkdtempSync(join(tmpdir(), "examples-app-"));
  try {
    for (const path of [
      "README.md",
      "src/a.ts",
      "node_modules/x/index.js",
      ".next/cache",
      "dist/a.js",
      ".env",
      ".env.local",
      ".env.development.local",
      ".env.example",
      "package-lock.json",
      "next-env.d.ts",
      "tsconfig.tsbuildinfo",
    ]) {
      const file = join(scratch, path);
      cpSync(join(ROOT, "catalogue.json"), file, { recursive: true });
    }
    assert.deepEqual(
      appFilesOf(scratch).map((file) => file.path),
      [".env.example", "README.md", "src/a.ts"],
    );
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
});

test("an app without a README that opens with its name, or one the examples README doesn't link, is caught", () => {
  const renamed = broken((t) => (t.catalogue.apps[0].name = "Order counter"));
  assert.ok(renamed.includes(`app ${app.id}: its README.md doesn't open with its name, "# Order counter"`), renamed.join("\n"));
  const unlinked = broken((t) => {
    t.read = (folder, file) => (folder === "." && file === "README.md" ? "# Examples\n" : tree.read(folder, file));
  });
  assert.ok(unlinked.includes(`app ${app.id}: the examples README's apps table doesn't link ${app.folder}/`), unlinked.join("\n"));
});

test("an app whose folder is missing or outside apps/, or whose id an example has, is caught", () => {
  const gone = broken((t) => (t.catalogue.apps[0].folder = "apps/none"));
  assert.ok(gone.includes(`app ${app.id}: no folder apps/none`), gone.join("\n"));
  const outside = broken((t) => (t.catalogue.apps[0].folder = "variance-report"));
  assert.ok(outside.includes(`app ${app.id}: its folder is not under apps/`), outside.join("\n"));
  const clash = broken((t) => (t.catalogue.apps[0].id = first.id));
  assert.ok(clash.some((line) => line.includes("would be ambiguous")), clash.join("\n"));
  const silent = broken((t) => (t.catalogue.apps[0].next = []));
  assert.ok(silent.includes(`app ${app.id}: "next" lists no command to run after getting it`), silent.join("\n"));
});

test("the order desk's tool handler is the package's order-desk-tools entry, built from the shop's own source, its imports optional peers", () => {
  const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));
  const config = JSON.parse(readFileSync(join(ROOT, "tsconfig.order-desk-tools.json"), "utf8"));
  // Its sources live outside the published dist/, so a map naming them would be refused by the release (publish-libs).
  assert.equal(config.compilerOptions.sourceMap, false);
  assert.equal(config.compilerOptions.declarationMap, false);
  for (const exports of [pkg.exports, pkg.publishConfig.exports]) {
    assert.equal(exports["./order-desk-tools"].import, "./dist/order-desk-tools/tools.js");
    assert.equal(exports["./order-desk-tools"].types, "./dist/order-desk-tools/tools.d.ts");
    assert.equal(exports["./apps"].import, "./dist/apps.js");
  }
  assert.equal(config.compilerOptions.rootDir, "apps/order-desk/shop/lib");
  assert.equal(config.compilerOptions.outDir, "dist/order-desk-tools");
  assert.ok(config.include.includes("apps/order-desk/shop/lib/tools.ts"));
  assert.match(pkg.scripts.build, /tsc -p tsconfig\.order-desk-tools\.json/);
  const shop = tree.catalogue.apps.find((entry) => entry.id === "order-desk");
  assert.ok(appFilesOf(join(ROOT, shop.folder)).some((file) => file.path === "lib/tools.ts"), "the handler is in what `example get` writes");
  assert.deepEqual(pkg.peerDependenciesMeta, {
    "@modelcontextprotocol/sdk": { optional: true },
    zod: { optional: true },
  });
  assert.deepEqual(Object.keys(pkg.peerDependencies).sort(), ["@modelcontextprotocol/sdk", "zod"]);
  assert.equal(pkg.dependencies, undefined, "the kit's consumers install nothing for the tools entry");
});

test("a listed sample missing from its folder is caught", () => {
  const found = broken((t) => t.catalogue.examples[0].samples.push("missing.csv"));
  assert.ok(found.includes(`${first.id}: sample missing.csv is not in its folder`), found.join("\n"));
});

test("a first message that doesn't name its sample is caught", () => {
  const found = broken((t) => (t.catalogue.examples[0].message = "Do the job."));
  assert.ok(found.includes(`${first.id}: the first message doesn't name ${first.samples[0]}`), found.join("\n"));
});

test("an output the instructions don't name is caught", () => {
  const found = broken((t) => (t.catalogue.examples[0].output = "elsewhere.md"));
  assert.ok(found.includes(`${first.id}: the instructions don't name the output elsewhere.md`), found.join("\n"));
});

test("instructions that say where the output goes, not only its name, are caught (stigmer#3200)", () => {
  const firstManifest = tree.read(first.id, first.manifest);
  const found = broken((t) => {
    t.read = (folder, file) =>
      folder === first.id && file === first.manifest
        ? firstManifest.replace(`as a file named ${first.output}`, `as ${first.output} in your outputs folder`)
        : tree.read(folder, file);
  });
  assert.ok(found.includes(`${first.id}: the instructions say where to save the output; name the file only`), found.join("\n"));
  assert.ok(!found.some((line) => line.includes("don't name the output")), found.join("\n"));
});

test("a skill that says where to save a file is caught (stigmer#3200)", () => {
  const skill = tree.catalogue.skills[0];
  const found = broken((t) => {
    t.read = (folder, file) => (file === skill.file ? `${tree.read(folder, file)}\nSave it in .stigmer/outputs/.\n` : tree.read(folder, file));
  });
  assert.ok(found.includes(`skill ${skill.id}: ${skill.file} says where to save a file; name the file only`), found.join("\n"));
});

test("two examples with one id, or one agent, are caught", () => {
  const found = broken((t) => t.catalogue.examples.push(structuredClone(t.catalogue.examples[0])));
  assert.ok(found.includes(`${first.id}: two examples share this id`), found.join("\n"));
  assert.ok(found.some((line) => line.endsWith("two examples make the agent variance-reporter")), found.join("\n"));
});

test("a sample an agent can't be sure to read is caught", () => {
  const found = broken((t) => {
    t.catalogue.examples[0].samples = ["contract.pdf"];
    t.catalogue.examples[0].message = "Read contract.pdf.";
  });
  assert.ok(found.includes(`${first.id}: sample contract.pdf is not a text type an agent reads`), found.join("\n"));
});

test("every example has a message for the person's own file", () => {
  for (const entry of tree.catalogue.examples) assert.ok(typeof entry.ownFileMessage === "string" && entry.ownFileMessage.trim() !== "", entry.id);
  const found = broken((t) => delete t.catalogue.examples[0].ownFileMessage);
  assert.ok(found.includes(`${first.id}: "ownFileMessage" is missing`), found.join("\n"));
});

test("every skill's SKILL.md names it by its id, with a description", () => {
  assert.ok(tree.catalogue.skills.length > 0);
  for (const skill of tree.catalogue.skills) {
    const front = frontmatterOf(tree.read(".", skill.file));
    assert.equal(front?.name, skill.id);
    assert.ok(typeof front?.description === "string" && front.description !== "");
  }
});

test("a skill whose frontmatter names another skill, or is missing, is caught", () => {
  const renamed = broken((t) => (t.catalogue.skills[0].id = "other-name"));
  assert.ok(renamed.includes("skill other-name: its frontmatter names it spreadsheet-export"), renamed.join("\n"));
  const missing = broken((t) => (t.catalogue.skills[0].file = "skills/none/SKILL.md"));
  assert.ok(missing.includes("skill spreadsheet-export: skills/none/SKILL.md is not in the package"), missing.join("\n"));
  const bare = broken((t) => (t.read = (folder, file) => (file.endsWith("SKILL.md") ? "# no frontmatter\n" : tree.read(folder, file))));
  assert.ok(bare.includes("skill spreadsheet-export: skills/spreadsheet-export/SKILL.md opens with no frontmatter"), bare.join("\n"));
});

test("the catalogue holds the skill the React kit's agent page offers by id", () => {
  // sdk/react/src/journey/MakeItYoursTab.tsx offers `spreadsheet-export` by
  // this id; renaming it here without there would leave the tab's skill card
  // with nothing to offer.
  assert.ok(tree.catalogue.skills.some((skill) => skill.id === "spreadsheet-export"));
});

test("a Windows checkout's CRLF files read to the modules the repository keeps", () => {
  // The examples tree as git checks it out on Windows: every text file with CRLF endings.
  const crlfRoot = mkdtempSync(join(tmpdir(), "examples-crlf-"));
  try {
    cpSync(ROOT, crlfRoot, { recursive: true, filter: (from) => !/[\\/](node_modules|dist)$/.test(from) });
    const toCrlf = (dir) => {
      for (const name of readdirSync(dir)) {
        const path = join(dir, name);
        if (statSync(path).isDirectory()) toCrlf(path);
        else if (/\.(md|ya?ml|json|csv|txt|ts)$/.test(name)) writeFileSync(path, readFileSync(path, "utf8").replace(/\n/g, "\r\n"));
      }
    };
    toCrlf(crlfRoot);
    const crlf = readTree(crlfRoot);
    assert.equal(render(crlf), readFileSync(join(ROOT, GENERATED), "utf8"));
    assert.equal(renderSlugs(crlf), readFileSync(join(ROOT, GENERATED_SLUGS), "utf8"));
    assert.equal(renderApps(crlf), readFileSync(join(ROOT, GENERATED_APPS), "utf8"));
    assert.equal(withLf(readFileSync(join(crlfRoot, GENERATED), "utf8")), render(crlf));
  } finally {
    rmSync(crlfRoot, { recursive: true, force: true });
  }
});
