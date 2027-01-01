/**
 * Two versions of a package side by side as one file list: each path in
 * either, said added, removed, changed or unchanged by its bytes' SHA-256, so
 * a comparison reads only the files that differ. Pure.
 */

/** What became of a file from the first version to the second. */
export type FileChange = "added" | "removed" | "modified" | "unchanged";

/** A file of one version, as its lister gives it. */
export interface ListedFile {
  readonly path: string;
  readonly sizeBytes: number;
  readonly executable: boolean;
  /** SHA-256 of its bytes; equal hashes are equal files. */
  readonly sha256: string;
}

/** A file of the comparison. */
export interface PackageCompareFile {
  readonly path: string;
  readonly change: FileChange;
  /** Its size in the second version, or the first's when it was removed. */
  readonly sizeBytes: number;
  /** Both versions' sizes together, what comparing it costs. */
  readonly bytesBoth: number;
  readonly executable: boolean;
}

/** Every path in either version, in path order, with what became of it. */
export function compareFiles(before: readonly ListedFile[], after: readonly ListedFile[]): PackageCompareFile[] {
  const was = new Map(before.map((file) => [file.path, file]));
  const now = new Map(after.map((file) => [file.path, file]));
  const paths = [...new Set([...was.keys(), ...now.keys()])].sort();
  return paths.map((path) => {
    const one = was.get(path);
    const two = now.get(path);
    const change: FileChange =
      one === undefined ? "added" : two === undefined ? "removed" : one.sha256 === two.sha256 ? "unchanged" : "modified";
    return {
      path,
      change,
      sizeBytes: (two ?? one)!.sizeBytes,
      bytesBoth: (one?.sizeBytes ?? 0) + (two?.sizeBytes ?? 0),
      executable: (two ?? one)!.executable,
    };
  });
}

/** The files that differ, and what reading them all costs. */
export function changedFiles(files: readonly PackageCompareFile[]): { readonly files: readonly PackageCompareFile[]; readonly bytes: number } {
  const changed = files.filter((file) => file.change !== "unchanged");
  return { files: changed, bytes: changed.reduce((total, file) => total + file.bytesBoth, 0) };
}

/** How much text a comparison reads at once in a browser: past it, files are compared one at a time. */
export const COMPARE_LIMIT_BYTES = 10 * 1024 * 1024;

/** Which version of a comparison a file is read from. */
export type CompareSide = "before" | "after";
