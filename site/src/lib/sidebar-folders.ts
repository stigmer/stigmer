/**
 * Every folder in the docs sidebar opens a page, on every tab.
 *
 * The docs framework makes a folder's name a link only when the folder has an
 * `index.mdx`; without one, clicking the name only expands it. Self-hosting,
 * Authentication, Identity federation and Integrations once kept their
 * overview as an ordinary child page, so their names only expanded while
 * Runners, Routines and Channels opened a page, and the overview showed under
 * the folder with the folder's own name (#3591). Evals, AI tools and the
 * Stigmer resource reference were folders holding a single page, so a click
 * expanded to show one link. On the SDK tab, React core, Theme and Resources
 * only expanded while React SDK and Ink SDK opened a page (#3593).
 *
 * `foldersThatOnlyExpand` walks the tree the sidebar is built from, from the
 * root `meta.json` down through every folder it lists, the SDK and CLI tabs
 * (a folder whose `meta.json` sets `root`) included, and returns each folder
 * with no `index.mdx` or with nothing listed beside it.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { isLinkEntry, isSeparator, type SectionMeta } from "./llms-pages";

export interface FolderThatOnlyExpands {
  /** The folder, as a path under `docs/`. */
  folder: string;
  /** What is wrong with it, in the words the failure prints. */
  reason: "no index.mdx" | "nothing listed beside its index.mdx";
}

function readMeta(docsDir: string, dir: string): SectionMeta {
  return JSON.parse(readFileSync(join(docsDir, dir, "meta.json"), "utf8")) as SectionMeta;
}

function walk(docsDir: string, dir: string, pages: string[]): FolderThatOnlyExpands[] {
  const found: FolderThatOnlyExpands[] = [];
  for (const entry of pages) {
    if (isSeparator(entry) || isLinkEntry(entry) || entry === "index") continue;
    const folder = join(dir, entry);
    if (existsSync(join(docsDir, `${folder}.mdx`)) || !existsSync(join(docsDir, folder, "meta.json"))) continue;
    const meta = readMeta(docsDir, folder);
    const children = (meta.pages ?? []).filter((child) => !isSeparator(child) && child !== "index");
    if (!existsSync(join(docsDir, folder, "index.mdx"))) found.push({ folder, reason: "no index.mdx" });
    else if (children.length === 0) found.push({ folder, reason: "nothing listed beside its index.mdx" });
    found.push(...walk(docsDir, folder, meta.pages ?? []));
  }
  return found;
}

/**
 * Every folder in the docs sidebar, on every tab, under `docsDir`, whose name would
 * only expand it or would open a page with nothing under it; empty when every
 * folder opens its own page and lists more.
 */
export function foldersThatOnlyExpand(docsDir: string): FolderThatOnlyExpands[] {
  return walk(docsDir, "", readMeta(docsDir, "").pages ?? []);
}
