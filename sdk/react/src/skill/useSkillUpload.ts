"use client";

import { useCallback, useRef, useState } from "react";
import { parse as parseYaml } from "yaml";
import { SKILL_NAME_RULE, skillNameAccepted } from "./skill-name.js";

// ---------------------------------------------------------------------------
// Public types
// ---------------------------------------------------------------------------

/** A single file entry within a skill ZIP package. */
export interface SkillFileEntry {
  /** Relative path within the ZIP (e.g. "SKILL.md", "scripts/validate.py"). */
  readonly path: string;
  /** Uncompressed file size in bytes. */
  readonly size: number;
  /** Whether this entry represents a directory. */
  readonly isDirectory: boolean;
}

/** Preview metadata extracted from a validated skill package. */
export interface SkillUploadPreview {
  /** Skill name extracted from SKILL.md YAML frontmatter. */
  readonly name: string;
  /** Skill description extracted from SKILL.md YAML frontmatter. */
  readonly description: string;
  /** All files contained in the ZIP package. */
  readonly files: SkillFileEntry[];
  /** Raw SKILL.md content (frontmatter + body). */
  readonly skillMdContent: string;
  /** Total uncompressed size of all files in bytes. */
  readonly totalSize: number;
  /** The chosen file's name ("chart-of-accounts.zip"). */
  readonly fileName: string;
  /** Each file's bytes by its path (folders left out), read on the person's computer. */
  readonly contents: ReadonlyMap<string, Uint8Array>;
}

/** Why a chosen file is not a skill package the server would take. */
export type SkillPackageProblem =
  | { readonly kind: "not-zip" }
  | { readonly kind: "unreadable"; readonly reason: string }
  | { readonly kind: "no-skill-md" }
  | { readonly kind: "nested"; readonly folder: string }
  | { readonly kind: "no-header" }
  | { readonly kind: "no-name" }
  | { readonly kind: "bad-name"; readonly name: string };

/** A package problem in words: what is wrong, then what to do. */
export function packageProblemWords(problem: SkillPackageProblem): { readonly title: string; readonly fix: string } {
  switch (problem.kind) {
    case "not-zip":
      return { title: "This isn't a .zip file", fix: "Zip what is inside the skill's folder, then choose the .zip." };
    case "unreadable":
      return { title: "This .zip couldn't be read", fix: `It says: ${problem.reason}. Zip the skill's folder again, then choose the new .zip.` };
    case "no-skill-md":
      return {
        title: "There's no SKILL.md at the top of this .zip",
        fix: "A skill package starts with its SKILL.md; put it at the top of the folder you zip.",
      };
    case "nested":
      return {
        title: problem.folder.includes("/")
          ? `SKILL.md is in ${problem.folder}/, not at the top`
          : `SKILL.md is one folder down, in ${problem.folder}/`,
        fix: "Zip the folder's contents, not the folder itself.",
      };
    case "no-header":
      return {
        title: "SKILL.md doesn't start with its header",
        fix: "Put the name and description between two lines of three dashes at the very top: --- name: chart-of-accounts description: … ---",
      };
    case "no-name":
      return {
        title: "SKILL.md's header has no name",
        fix: "Add a line such as name: chart-of-accounts: it becomes the skill's name and its address.",
      };
    case "bad-name":
      return {
        title: `"${problem.name}" can't be a skill's name`,
        fix: `${SKILL_NAME_RULE}: chart-of-accounts, or finance.chart-of-accounts.`,
      };
  }
}

/** Return value of {@link useSkillUpload}. */
export interface UseSkillUploadReturn {
  /** Validated preview of the uploaded package, or `null` before upload. */
  readonly preview: SkillUploadPreview | null;
  /** Why the file isn't a package the server would take, in words (title, then the fix); `null` if valid or not yet chosen. */
  readonly validationError: string | null;
  /** The same problem as data, for a host that draws its own words; `null` with `validationError`. */
  readonly problem: SkillPackageProblem | null;
  /** `true` while the file is being read and validated. */
  readonly isProcessing: boolean;
  /** Process a file selected by the user (triggers validation). */
  readonly processFile: (file: File) => Promise<void>;
  /** Reset to initial state (clear preview and errors). */
  readonly reset: () => void;
  /** Raw ZIP bytes ready for push, or `null` before successful validation. */
  readonly artifact: Uint8Array | null;
}

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const ZIP_MAGIC_BYTES = [0x50, 0x4b, 0x03, 0x04];
const FRONTMATTER_RE = /^---\r?\n([\s\S]*?)\r?\n---/;

// ---------------------------------------------------------------------------
// Hook implementation
// ---------------------------------------------------------------------------

/**
 * Behavior hook for the skill upload flow.
 *
 * Handles file reading, ZIP unpacking, structure validation, and
 * metadata extraction. Produces a {@link SkillUploadPreview} that
 * the UI can render, and exposes the raw artifact bytes for pushing.
 *
 * Validation rules (Anthropic Agent Skills spec):
 * - File must be a valid ZIP archive (checked via magic bytes)
 * - ZIP must contain `SKILL.md` at the root level
 * - SKILL.md must have YAML frontmatter with a valid `name` field
 * - Name must pass the server's rule (`skill-name.ts`): words of lowercase
 *   letters and digits joined by hyphens or dots, 2 to 63 characters,
 *   starting with a letter
 *
 * @example
 * ```tsx
 * function UploadSkill() {
 *   const upload = useSkillUpload();
 *   const { push, isPushing } = usePushSkill();
 *   const { preview, artifact } = upload;
 *   if (!preview || !artifact) {
 *     return <input type="file" accept=".zip" onChange={(e) => e.target.files?.[0] && upload.processFile(e.target.files[0])} />;
 *   }
 *   return (
 *     <button disabled={isPushing} onClick={() => push({ org: "acme", artifact })}>
 *       Push {preview.name} ({preview.files.length} files)
 *     </button>
 *   );
 * }
 * ```
 */
export function useSkillUpload(): UseSkillUploadReturn {
  const [preview, setPreview] = useState<SkillUploadPreview | null>(null);
  const [problem, setProblem] = useState<SkillPackageProblem | null>(null);
  const [isProcessing, setIsProcessing] = useState(false);
  const [artifact, setArtifact] = useState<Uint8Array | null>(null);

  const abortRef = useRef(0);

  const reset = useCallback(() => {
    abortRef.current++;
    setPreview(null);
    setProblem(null);
    setIsProcessing(false);
    setArtifact(null);
  }, []);

  const processFile = useCallback(async (file: File) => {
    const callId = ++abortRef.current;
    setIsProcessing(true);
    setProblem(null);
    setPreview(null);
    setArtifact(null);

    try {
      const bytes = new Uint8Array(await file.arrayBuffer());

      if (abortRef.current !== callId) return;

      if (!isZip(bytes)) {
        setProblem({ kind: "not-zip" });
        return;
      }

      const { unzipSync, strFromU8 } = await import("fflate");
      const unzipped = unzipSync(bytes);

      if (abortRef.current !== callId) return;

      // Paths as the server indexes them: a Windows tool's backslashes are slashes.
      const entries = Object.entries(unzipped).map(([path, data]): [string, Uint8Array] => [path.replaceAll("\\", "/"), data]);
      const skillMdEntry = findRootSkillMd(entries);

      if (!skillMdEntry) {
        const nestedPath = findNestedSkillMd(entries);
        setProblem(
          nestedPath ? { kind: "nested", folder: nestedPath.slice(0, -"/SKILL.md".length) } : { kind: "no-skill-md" },
        );
        return;
      }

      const skillMdContent = strFromU8(skillMdEntry[1]);
      const frontmatter = parseFrontmatter(skillMdContent);

      if (!frontmatter) {
        setProblem({ kind: "no-header" });
        return;
      }

      // A name the YAML reads as anything but text (true, 42) is missing to the server too.
      if (typeof frontmatter.name !== "string" || frontmatter.name === "") {
        setProblem({ kind: "no-name" });
        return;
      }

      const name = frontmatter.name;
      if (!skillNameAccepted(name)) {
        setProblem({ kind: "bad-name", name });
        return;
      }

      const files: SkillFileEntry[] = entries.map(([path, data]) => ({
        path,
        size: data.length,
        isDirectory: data.length === 0 && path.endsWith("/"),
      }));

      const totalSize = files.reduce((sum, f) => sum + f.size, 0);
      const description =
        typeof frontmatter.description === "string"
          ? frontmatter.description
          : "";

      if (abortRef.current !== callId) return;

      const contents = new Map(entries.filter(([path]) => !path.endsWith("/")));
      setPreview({ name, description, files, skillMdContent, totalSize, fileName: file.name, contents });
      setArtifact(bytes);
    } catch (err) {
      if (abortRef.current !== callId) return;
      setProblem({ kind: "unreadable", reason: err instanceof Error ? err.message : String(err) });
    } finally {
      if (abortRef.current === callId) {
        setIsProcessing(false);
      }
    }
  }, []);

  const validationError = problem === null ? null : wordsLine(problem);
  return { preview, validationError, problem, isProcessing, processFile, reset, artifact };
}

function wordsLine(problem: SkillPackageProblem): string {
  const { title, fix } = packageProblemWords(problem);
  return `${title}. ${fix}`;
}

// ---------------------------------------------------------------------------
// Internal utilities
// ---------------------------------------------------------------------------

function isZip(bytes: Uint8Array): boolean {
  if (bytes.length < 4) return false;
  return (
    bytes[0] === ZIP_MAGIC_BYTES[0] &&
    bytes[1] === ZIP_MAGIC_BYTES[1] &&
    bytes[2] === ZIP_MAGIC_BYTES[2] &&
    bytes[3] === ZIP_MAGIC_BYTES[3]
  );
}

/**
 * The layout contract is root-only on both editions (#452): the
 * server rejects an archive whose only SKILL.md is nested, so the preview
 * must too — accepting it here converts a clear pre-upload error into a
 * confusing post-upload rejection (issue #684).
 */
function findRootSkillMd(
  entries: [string, Uint8Array][],
): [string, Uint8Array] | undefined {
  return entries.find(([path]) => path === "SKILL.md");
}

/**
 * Detect the "zipped the folder instead of its contents" mistake so the
 * error can say what to do. Any-depth suffix match, mirroring the server's
 * nested-occurrence detection (skill/storage/zip_extractor.go).
 */
function findNestedSkillMd(entries: [string, Uint8Array][]): string | undefined {
  return entries.find(([path]) => path.endsWith("/SKILL.md"))?.[0];
}

function parseFrontmatter(content: string): Record<string, unknown> | null {
  const match = content.match(FRONTMATTER_RE);
  if (!match) return null;

  try {
    const parsed = parseYaml(match[1]);
    if (typeof parsed === "object" && parsed !== null) {
      return parsed as Record<string, unknown>;
    }
    return null;
  } catch {
    return null;
  }
}
