"use client";

import { useCallback, useMemo, type ReactNode } from "react";
import { Cpu, Download, Eye, History, Info, Search } from "lucide-react";
import { cn } from "@stigmer/design-tokens";
import { Button } from "../button/Button.js";
import { buttonClasses } from "../button/buttonClasses.js";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "../internal/menu.js";
import { PackageViewer, packageFacts, type PackageFolder } from "../internal/package-viewer/index.js";
import type { TreeRowNote } from "../internal/file-tree/index.js";
import type { TextContentFace, TextLineRange } from "../run/TextContentRenderer.js";
import type { SkillUser } from "./skill-users.js";
import { SkillGlyph } from "./internal/SkillGlyph.js";
import { useSkillPackage } from "./useSkillPackage.js";

/** Which file of a skill's package is open, and which of its lines are picked. */
export interface SkillFileAddress {
  /** The file's path, as the version's file list names it, or a folder's with its trailing slash. */
  readonly path: string;
  /** The lines picked, as a link to them names them. */
  readonly lines?: TextLineRange;
}

/** A version the package can be compared with. */
export interface SkillCompareChoice {
  /** The version's hash. */
  readonly id: string;
  /** Its name: "Version 2", "stable". */
  readonly label: string;
}

/** Props for {@link SkillPackageViewer}. */
export interface SkillPackageViewerProps {
  /** The skill's id. */
  readonly skillId: string;
  /** The version to show, by hash; `""` shows the current version. */
  readonly versionHash?: string;
  /** The skill's name: `chart-of-accounts`. */
  readonly name: string;
  /** The version's name on the bar: "Version 3". */
  readonly versionLabel?: string;
  /** The version's archive, for Download .zip and Search all files; neither act without it. */
  readonly artifactStorageKey?: string | null;
  /** The agents that use the skill, so a script's note says which have a computer. */
  readonly users?: readonly SkillUser[] | null;
  /** The other versions, for Compare with…; no Compare act when empty. */
  readonly compareChoices?: readonly SkillCompareChoice[];
  /** Called with the version picked under Compare with…. */
  readonly onCompareWith?: (choice: SkillCompareChoice) => void;
  /** The open file, when the host keeps it in its address. */
  readonly openFile?: SkillFileAddress;
  /** Called as the open file or its picked lines change, for the host's address. */
  readonly onOpenFileChange?: (address: SkillFileAddress) => void;
  /** A link to a file or its lines, for Copy link; no link acts without it. */
  readonly fileHref?: (address: SkillFileAddress) => string;
  /** Additional CSS classes for the root. */
  readonly className?: string;
}

export const MANIFEST = "SKILL.md";

/** The folders a skill keeps by convention, each saying what it is for (the Agent Skills layout). */
export const SKILL_FOLDERS: readonly PackageFolder[] = [
  {
    path: "references/",
    note: "read when SKILL.md points to them",
    emptyNote: "none: documents it reads when SKILL.md points to them",
    emptyBody:
      "A skill's references are documents the agent reads when SKILL.md points to them: a table, a policy, worked examples. Add them to the folder and upload a new version.",
  },
  {
    path: "scripts/",
    note: "code it runs, only with a computer",
    emptyNote: "none: code it runs, only with a computer",
    emptyBody: "A skill's scripts are code the agent runs when it has a computer: a lookup, a check. Add them to the folder and upload a new version.",
  },
  {
    path: "assets/",
    note: "templates or files it hands back",
    emptyNote: "none: templates or files it hands back",
    emptyBody: "A skill's assets are files it hands back as they are: a template, a logo, a form. Add them to the folder and upload a new version.",
  },
];

/** The two header fields every agent reads, from SKILL.md's front matter. */
function frontFields(text: string): { readonly name: string; readonly description: string } | null {
  const match = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  if (match === null) return null;
  const field = (key: string) => {
    const line = match[1]!.split(/\r?\n/).find((one) => one.startsWith(`${key}:`));
    return line === undefined ? "" : line.slice(key.length + 1).trim().replace(/^["']|["']$/g, "");
  };
  return { name: field("name"), description: field("description") };
}

/** "A", "A and B", "A, B and C". */
function namesOf(users: readonly SkillUser[]): string {
  const names = users.map((user) => user.name);
  if (names.length <= 1) return names.join("");
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/** Which agents that use the skill can run its scripts: "Ledger reviewer has a computer; Month-end close doesn't." */
export function computerWords(users: readonly SkillUser[]): string {
  const have = users.filter((user) => user.hasComputer);
  const lack = users.filter((user) => !user.hasComputer);
  if (have.length === 0 && lack.length === 0) return "";
  if (lack.length === 0) return have.length === 1 ? `${namesOf(have)}, the one agent that uses it, has one.` : "Every agent that uses it has one.";
  if (have.length === 0) return lack.length === 1 ? `${namesOf(lack)}, the one agent that uses it, doesn\u2019t.` : "None of the agents that use it has one.";
  return `${namesOf(have)} ${have.length === 1 ? "has" : "have"} a computer; ${namesOf(lack)} ${lack.length === 1 ? "doesn\u2019t" : "don\u2019t"}.`;
}

export function isScript(path: string): boolean {
  return path.startsWith("scripts/");
}

export const NOTE_ICON = "stg:mt-0.5 stg:size-3.5 stg:shrink-0";

/**
 * A skill version's files, as the agent gets them: SKILL.md first and open,
 * each folder saying what it is for, a script marked as running only for an
 * agent with a computer, each file drawn by its kind (Markdown rendered, code
 * numbered, a CSV as a table), links to a file or its lines, go to file, find
 * and search all files.
 *
 * Reads one file at a time through `skill.readFile`, which asks whether the
 * reader may view the skill; Download .zip and Search all files read the
 * version's archive, once.
 *
 * @example
 * ```tsx
 * function Files({ skillId }: { skillId: string }) {
 *   return <SkillPackageViewer skillId={skillId} name="chart-of-accounts" versionLabel="Version 3" />;
 * }
 * ```
 */
export function SkillPackageViewer({
  skillId,
  versionHash = "",
  name,
  versionLabel,
  artifactStorageKey = null,
  users,
  compareChoices = [],
  onCompareWith,
  openFile,
  onOpenFileChange,
  fileHref,
  className,
}: SkillPackageViewerProps) {
  const pkg = useSkillPackage(skillId, versionHash, artifactStorageKey);
  const files = pkg.files;

  const rowNote = useCallback((path: string): TreeRowNote | undefined => {
    if (path === MANIFEST) return { text: "what it teaches; read when a task matches" };
    if (isScript(path)) return { mark: <Cpu className="stg:size-3 stg:shrink-0 stg:text-muted-foreground" aria-label="Runs only with a computer" role="img" /> };
    return undefined;
  }, []);

  const fileNote = useCallback(
    (path: string, face: TextContentFace): ReactNode => {
      if (path === MANIFEST) {
        if (face === "preview") return null;
        return (
          <>
            <Eye className={NOTE_ICON} aria-hidden="true" />
            <span>
              The <span className="stg:font-mono">description</span> is the one line every agent that names this skill always has; the rest is read when a task matches.
            </span>
          </>
        );
      }
      if (isScript(path)) {
        const who = users !== undefined && users !== null ? computerWords(users) : "";
        return (
          <>
            <Cpu className={NOTE_ICON} aria-hidden="true" />
            <span>
              <span className="stg:font-medium stg:text-foreground">Runs only for an agent with a computer.</span> Without one, the agent reads it as text and can&rsquo;t run it.
              {who !== "" && ` ${who}`}
            </span>
          </>
        );
      }
      if (path.startsWith("references/")) {
        return (
          <>
            <Info className={NOTE_ICON} aria-hidden="true" />
            <span>A reference: the agent opens it when SKILL.md points to it.</span>
          </>
        );
      }
      return null;
    },
    [users],
  );

  const front = useCallback((path: string, text: string): ReactNode => {
    if (path !== MANIFEST) return null;
    const fields = frontFields(text);
    if (fields === null) return null;
    return (
      <dl className="stg:mx-4.5 stg:mt-3.5 stg:mb-0 stg:grid stg:grid-cols-[auto_minmax(0,1fr)] stg:gap-x-3 stg:gap-y-1 stg:rounded-md stg:border stg:border-border stg:bg-muted-subtle stg:px-3 stg:py-2 stg:text-xs">
        <dt className="stg:text-muted-foreground">name</dt>
        <dd className="stg:m-0 stg:font-mono">{fields.name}</dd>
        <dt className="stg:text-muted-foreground">description</dt>
        <dd className="stg:m-0">
          {fields.description}
          <span className="stg:mt-0.5 stg:block stg:text-xs stg:text-muted-foreground">Every agent that names this skill always has this line.</span>
        </dd>
      </dl>
    );
  }, []);

  const facts = useMemo(() => (files !== null ? packageFacts(files) : ""), [files]);

  const bar = ({ openSearch }: { readonly openSearch?: () => void }) => (
    <>
      <SkillGlyph className="stg:size-4 stg:text-muted-foreground" />
      <span className="stg:text-sm stg:font-medium stg:text-foreground">{name}</span>
      {versionLabel !== undefined && (
        <span className="stg:rounded-full stg:border stg:border-border stg:px-2 stg:py-0.5 stg:text-2xs stg:leading-4 stg:text-muted-foreground">{versionLabel}</span>
      )}
      {facts !== "" && <span className="stg:text-xs stg:text-muted-foreground">{facts}</span>}
      <span className="stg:flex-1" />
      {/* The acts wrap together, so a narrow bar keeps them in one row where they fit. */}
      <span className="stg:flex stg:w-full stg:flex-wrap stg:items-center stg:gap-1 stg:md:w-auto">
      {compareChoices.length > 0 && onCompareWith !== undefined && (
        <Menu>
          <MenuTrigger className={cn(buttonClasses("outline", "xs"), "stg:gap-1.5")}>
            <History className="stg:size-3.5" aria-hidden="true" />
            Compare with…
          </MenuTrigger>
          <MenuContent align="end" className="stg:min-w-44">
            {compareChoices.map((choice) => (
              <MenuItem key={choice.id} onClick={() => onCompareWith(choice)}>
                {choice.label}
              </MenuItem>
            ))}
          </MenuContent>
        </Menu>
      )}
      {openSearch !== undefined && (
        <Button size="xs" variant="ghost" icon={<Search className="stg:size-3.5" />} onClick={openSearch}>
          Search all files
        </Button>
      )}
      {pkg.downloadZip !== null && (
        <Button size="xs" variant="ghost" icon={<Download className="stg:size-3.5" />} onClick={() => void pkg.downloadZip?.(name)}>
          Download .zip
        </Button>
      )}
      </span>
    </>
  );

  return (
    <PackageViewer
      label={`${name}'s files`}
      bar={bar}
      files={files}
      isLoading={pkg.isLoading}
      error={pkg.error}
      retry={pkg.refetch}
      failedTitle={`Couldn\u2019t read ${name}\u2019s package`}
      failedNote="The skill itself is fine: agents still read it."
      read={pkg.read}
      folders={SKILL_FOLDERS}
      first={MANIFEST}
      rowNote={rowNote}
      fileNote={fileNote}
      front={front}
      open={openFile}
      onOpenChange={onOpenFileChange}
      linkTo={fileHref}
      searchAll={pkg.readAll ?? undefined}
      className={className}
    />
  );
}
