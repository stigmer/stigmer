/**
 * A folder dropped on a drop zone as a browser hands it over: the drop's
 * first item answers `webkitGetAsEntry()` with a directory entry, and each
 * directory's reader hands its children out a few per `readEntries` call,
 * then an empty batch, as browsers do (at most a hundred per call), so a
 * walk that stops after the first batch reads a partial folder.
 */

/** One picked file, root-relative. */
export interface DroppedFile {
  readonly path: string;
  readonly file: File;
}

/** The items of a drop of the folder `name` holding `files`, its readers handing out `batch` entries per call. */
export function droppedFolder(name: string, files: readonly DroppedFile[], batch = 2): DataTransferItemList {
  const root = directoryEntry(name, files, batch);
  return [{ webkitGetAsEntry: () => root }] as unknown as DataTransferItemList;
}

/** A drop's files: what `DataTransfer.files` holds beside the items. */
export function droppedFiles(...files: File[]): FileList {
  return files as unknown as FileList;
}

function directoryEntry(name: string, files: readonly DroppedFile[], batch: number): FileSystemDirectoryEntry {
  const children: FileSystemEntry[] = [];
  const subfolders = new Map<string, DroppedFile[]>();
  for (const { path, file } of files) {
    const slash = path.indexOf("/");
    if (slash === -1) {
      children.push(fileEntry(path, file));
      continue;
    }
    const folder = path.slice(0, slash);
    const inside = subfolders.get(folder) ?? [];
    if (inside.length === 0) subfolders.set(folder, inside);
    inside.push({ path: path.slice(slash + 1), file });
  }
  for (const [folder, inside] of subfolders) children.push(directoryEntry(folder, inside, batch));
  return {
    name,
    isDirectory: true,
    isFile: false,
    createReader: () => {
      let next = 0;
      return {
        readEntries: (resolve: (entries: FileSystemEntry[]) => void) => {
          const handed = children.slice(next, next + batch);
          next += handed.length;
          resolve(handed);
        },
      };
    },
  } as unknown as FileSystemDirectoryEntry;
}

function fileEntry(name: string, file: File): FileSystemFileEntry {
  return {
    name,
    isDirectory: false,
    isFile: true,
    file: (resolve: (file: File) => void) => resolve(file),
  } as unknown as FileSystemFileEntry;
}
