/**
 * Every folder in the Docs tab's sidebar opens a page (#3591).
 *
 * The first case reads the real `docs/` tree, so a folder added without an
 * `index.mdx`, or holding a single page, fails here and names the folder. The
 * rest hold what counts, on small trees written for the case.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { foldersThatOnlyExpand } from "../sidebar-folders";

const DOCS = join(dirname(fileURLToPath(import.meta.url)), "../../../../docs");

const page = (title: string): string => `---\ntitle: ${title}\n---\n\nText.\n`;
const meta = (data: object): string => JSON.stringify(data);

const made: string[] = [];

/** A docs tree on disk, from a map of path to contents. */
function tree(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "sidebar-folders-"));
  made.push(dir);
  for (const [file, contents] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), contents);
  }
  return dir;
}

afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("the docs sidebar's folders", () => {
  it("each open a page and list more under it, anywhere in the Docs tab", () => {
    expect(
      foldersThatOnlyExpand(DOCS),
      'give the folder an index.mdx, or list its one page directly (docs/CONTRIBUTING.md, "Content architecture")',
    ).toEqual([]);
  });

  it("names a folder whose overview is an ordinary child page", () => {
    const docs = tree({
      "meta.json": meta({ pages: ["---Run it---", "guides/self-hosting"] }),
      "guides/self-hosting/meta.json": meta({ title: "Self-hosting", pages: ["overview", "docker-compose"] }),
      "guides/self-hosting/overview.mdx": page("Self-hosting"),
      "guides/self-hosting/docker-compose.mdx": page("Docker Compose"),
    });
    expect(foldersThatOnlyExpand(docs)).toEqual([{ folder: "guides/self-hosting", reason: "no index.mdx" }]);
  });

  it("names a folder whose index has nothing listed beside it", () => {
    const docs = tree({
      "meta.json": meta({ pages: ["evals"] }),
      "evals/meta.json": meta({ pages: ["index"] }),
      "evals/index.mdx": page("Evals"),
    });
    expect(foldersThatOnlyExpand(docs)).toEqual([{ folder: "evals", reason: "nothing listed beside its index.mdx" }]);
  });

  it("checks folders inside folders", () => {
    const docs = tree({
      "meta.json": meta({ pages: ["auth"] }),
      "auth/meta.json": meta({ pages: ["keys", "federation"] }),
      "auth/index.mdx": page("Authentication"),
      "auth/keys.mdx": page("Keys"),
      "auth/federation/meta.json": meta({ pages: ["overview", "grant-access"] }),
      "auth/federation/overview.mdx": page("Federation"),
      "auth/federation/grant-access.mdx": page("Grant access"),
    });
    expect(foldersThatOnlyExpand(docs)).toEqual([{ folder: "auth/federation", reason: "no index.mdx" }]);
  });

  it("passes a page listed by its path inside a folder, a link entry, and a tab of generated reference", () => {
    const docs = tree({
      "meta.json": meta({ pages: ["[Evals](/docs/guides/evals/test)", "hosting", "sdk"] }),
      "guides/evals/test.mdx": page("Test with evals"),
      "hosting/meta.json": meta({ pages: ["reference/resource"] }),
      "hosting/index.mdx": page("Self-hosting"),
      "hosting/reference/resource.mdx": page("The resource"),
      "sdk/meta.json": meta({ root: true, pages: ["index", "resources"] }),
      "sdk/index.mdx": page("SDK"),
      "sdk/resources/meta.json": meta({ title: "Resources", pages: ["agent"] }),
      "sdk/resources/agent.mdx": page("Agent"),
    });
    expect(foldersThatOnlyExpand(docs)).toEqual([]);
  });
});
