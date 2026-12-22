/**
 * Pins usePluginUpload's drop, the path a plugin dragged onto the upload
 * zone takes: a dropped folder is walked and prepared to the digest
 * `stigmer push plugin` prints for it; a dropped `.zip` is read as a zip
 * (a file that is not one is refused as such); a drop of neither is refused
 * in the plugin upload's own words; `reset` goes back to the drop zone.
 */
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { LocalPluginError } from "../sources/local.js";
import { usePluginUpload } from "../usePluginUpload.js";
import { droppedFiles, droppedFolder } from "./fixtures/dropped-folder.js";

afterEach(cleanup);

// Resolved from the package root (vitest's cwd), as local.test.ts resolves it.
const THERMOS = resolve(process.cwd(), "../../backend/libs/ts/plugin-package/src/__tests__/fixtures/cursor-plugins/thermos");
/** The CLI's digest for the thermos fixture (backend/libs/ts/plugin-package/src/__tests__/client-select-archive.test.ts). */
const THERMOS_DIGEST = "51bc4e5450e24762bb8515765c76bfe262f65c57f9afeda015c5818038396d5a";

function thermosFiles(): { path: string; file: File }[] {
  return readdirSync(THERMOS, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => {
      const full = resolve(entry.parentPath, entry.name);
      return { path: full.slice(THERMOS.length + 1), file: new File([new Uint8Array(readFileSync(full))], entry.name) };
    });
}

const NO_ENTRY = [{ webkitGetAsEntry: () => null }] as unknown as DataTransferItemList;

describe("usePluginUpload's drop", () => {
  it("walks a dropped folder and prepares it to the CLI's digest", async () => {
    const { result } = renderHook(() => usePluginUpload());
    await act(async () => {
      await result.current.fromDrop(droppedFolder("thermos", thermosFiles()), droppedFiles());
    });
    const phase = result.current.phase;
    if (phase.kind !== "prepared") throw new Error(`expected a prepared plugin, got ${phase.kind}`);
    expect(phase.prepared.digest).toBe(THERMOS_DIGEST);
    expect(phase.prepared.origin).toEqual({ kind: "upload", pick: "folder", name: "thermos" });
  });

  it("reads a dropped .zip as a zip, refusing one that is not", async () => {
    const { result } = renderHook(() => usePluginUpload());
    await act(async () => {
      await result.current.fromDrop(NO_ENTRY, droppedFiles(new File(["not a zip"], "thermos.zip")));
    });
    const phase = result.current.phase;
    if (phase.kind !== "refused") throw new Error(`expected a refusal, got ${phase.kind}`);
    expect(phase.error).toBeInstanceOf(LocalPluginError);
    expect(phase.pick).toBe("zip");
  });

  it("refuses a drop of neither in its own words, and resets to the drop zone", async () => {
    const { result } = renderHook(() => usePluginUpload());
    await act(async () => {
      await result.current.fromDrop(NO_ENTRY, droppedFiles(new File(["x"], "notes.txt")));
    });
    const phase = result.current.phase;
    if (phase.kind !== "refused") throw new Error(`expected a refusal, got ${phase.kind}`);
    expect(phase.error.message).toBe("drop a plugin folder or a .zip of one");
    expect(phase.pick).toBeNull();
    act(() => result.current.reset());
    expect(result.current.phase).toEqual({ kind: "idle" });
  });
});
