/**
 * Pins the key ladder (env var → key file → auto-generate), the strict
 * env-key validation (explicit misconfiguration errors, never degrades),
 * the refusal of a key file that is there and cannot be used (a mode other
 * than 0600, a wrong size, a file that cannot be read), which leaves the
 * file as it was and names the way out, and persistence of auto-generated
 * keys: whole or not at all, never over the key of another server starting
 * meanwhile, a failure being a warning. The replacement a caller may ask for
 * is pinned by the one that does (artifactstorage/__tests__/url-signer.test.ts).
 * All tests run against an injected temp home — the real ~/.stigmer is never
 * touched.
 */
import fs, {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  readlinkSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  KEY_FILE_PERMISSIONS,
  KEY_SIZE,
  KeyFileRefusedError,
  getOrCreateNamedKey,
  namedKeyFilePath,
} from "../key-manager.js";

const ENV_VAR = "STIGMER_TEST_KEY";
const FILE_NAME = "test.key";

const tempHomes: string[] = [];

function tempHome(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), "stigmer-keymgr-"));
  tempHomes.push(dir);
  return dir;
}

/** A temp home whose key file holds `content` under `mode`. */
function homeWithKeyFile(
  content: Buffer,
  mode: number,
): { homeDir: string; keyPath: string } {
  const homeDir = tempHome();
  const keyPath = namedKeyFilePath(FILE_NAME, { homeDir });
  mkdirSync(path.dirname(keyPath), { mode: 0o700 });
  writeFileSync(keyPath, content);
  chmodSync(keyPath, mode);
  return { homeDir, keyPath };
}

/** The ladder over `homeDir` with no env key. */
function loadFrom(homeDir: string): Buffer {
  return getOrCreateNamedKey(ENV_VAR, FILE_NAME, { env: {}, homeDir });
}

afterEach(() => {
  vi.restoreAllMocks();
  for (const dir of tempHomes.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("key ladder priority", () => {
  it("prefers a valid env key over an existing key file", () => {
    const homeDir = tempHome();
    const fileKey = Buffer.alloc(KEY_SIZE, 1);
    const keyPath = namedKeyFilePath(FILE_NAME, { homeDir });
    mkdirSync(path.dirname(keyPath), { recursive: true, mode: 0o700 });
    writeFileSync(keyPath, fileKey, { mode: KEY_FILE_PERMISSIONS });

    const envKey = Buffer.alloc(KEY_SIZE, 2);
    const key = getOrCreateNamedKey(ENV_VAR, FILE_NAME, {
      env: { [ENV_VAR]: envKey.toString("base64") },
      homeDir,
    });
    expect(key.equals(envKey)).toBe(true);
  });

  it("loads an existing 0600 key file when no env key is set", () => {
    const homeDir = tempHome();
    const fileKey = Buffer.alloc(KEY_SIZE, 3);
    const keyPath = namedKeyFilePath(FILE_NAME, { homeDir });
    mkdirSync(path.dirname(keyPath), { recursive: true, mode: 0o700 });
    writeFileSync(keyPath, fileKey, { mode: KEY_FILE_PERMISSIONS });

    const key = getOrCreateNamedKey(ENV_VAR, FILE_NAME, { env: {}, homeDir });
    expect(key.equals(fileKey)).toBe(true);
  });

  it("auto-generates and persists (0600) when neither source exists", () => {
    const homeDir = tempHome();
    const key = getOrCreateNamedKey(ENV_VAR, FILE_NAME, { env: {}, homeDir });
    expect(key.length).toBe(KEY_SIZE);

    const keyPath = namedKeyFilePath(FILE_NAME, { homeDir });
    expect(readFileSync(keyPath).equals(key)).toBe(true);
    expect(statSync(keyPath).mode & 0o777).toBe(KEY_FILE_PERMISSIONS);

    // A second load adopts the persisted key (stable across boots).
    const again = getOrCreateNamedKey(ENV_VAR, FILE_NAME, { env: {}, homeDir });
    expect(again.equals(key)).toBe(true);
  });
});

describe("explicit env misconfiguration errors (never degrades)", () => {
  it("rejects invalid Base64", () => {
    expect(() =>
      getOrCreateNamedKey(ENV_VAR, FILE_NAME, {
        env: { [ENV_VAR]: "not!!valid@@base64" },
        homeDir: tempHome(),
      }),
    ).toThrow(`invalid Base64 encoding in ${ENV_VAR}`);
  });

  it("rejects a wrong-length key with the exact byte count", () => {
    expect(() =>
      getOrCreateNamedKey(ENV_VAR, FILE_NAME, {
        env: { [ENV_VAR]: Buffer.alloc(16, 1).toString("base64") },
        homeDir: tempHome(),
      }),
    ).toThrow(
      `${ENV_VAR} must be exactly 32 bytes (256 bits) when decoded, got 16 bytes`,
    );
  });
});

describe("a key file that cannot be used is refused, never replaced", () => {
  it.skipIf(process.platform === "win32").each([
    ["0644", 0o644],
    ["0660", 0o660],
    ["0400", 0o400],
  ])(
    "refuses mode %s, and loads the same key after the chmod it names",
    (octal, mode) => {
      const key = Buffer.alloc(KEY_SIZE, 4);
      const { homeDir, keyPath } = homeWithKeyFile(key, mode);

      expect(() => loadFrom(homeDir)).toThrow(KeyFileRefusedError);
      expect(() => loadFrom(homeDir)).toThrow(
        `the key file '${keyPath}' has mode ${octal} and must have 0600: run \`chmod 600 '${keyPath}'\``,
      );
      expect(statSync(keyPath).mode & 0o777).toBe(mode);
      expect(readFileSync(keyPath).equals(key)).toBe(true);

      chmodSync(keyPath, 0o600);
      expect(loadFrom(homeDir).equals(key)).toBe(true);
    },
  );

  it.each([0, 16, 33])("refuses a file of %i bytes", (size) => {
    const content = Buffer.alloc(size, 5);
    const { homeDir, keyPath } = homeWithKeyFile(content, KEY_FILE_PERMISSIONS);

    expect(() => loadFrom(homeDir)).toThrow(
      `the key file '${keyPath}' is ${size} bytes long and does not hold a 32-byte key`,
    );
    expect(readFileSync(keyPath).equals(content)).toBe(true);
  });

  it("refuses a path it cannot read as a file, as a directory Docker made of a missing mount", () => {
    const homeDir = tempHome();
    const keyPath = namedKeyFilePath(FILE_NAME, { homeDir });
    mkdirSync(keyPath, { recursive: true });

    expect(() => loadFrom(homeDir)).toThrow(
      `the key file '${keyPath}' cannot be read (`,
    );
    expect(statSync(keyPath).isDirectory()).toBe(true);
  });

  it.skipIf(process.platform === "win32")(
    "refuses a link whose target is missing, as a key kept on a disk that is not mounted",
    () => {
      const homeDir = tempHome();
      const keyPath = namedKeyFilePath(FILE_NAME, { homeDir });
      const target = path.join(homeDir, "not-mounted", FILE_NAME);
      mkdirSync(path.dirname(keyPath), { mode: 0o700 });
      symlinkSync(target, keyPath);

      expect(() => loadFrom(homeDir)).toThrow(
        `the key file '${keyPath}' cannot be read (`,
      );
      expect(readlinkSync(keyPath)).toBe(target);
    },
  );

  it("refuses a home it cannot look into, as a backup restored by root, since a key may well be in it", () => {
    const homeDir = tempHome();
    const denied = "EACCES: permission denied, lstat";
    vi.spyOn(fs, "lstatSync").mockImplementationOnce(() => {
      throw Object.assign(new Error(denied), { code: "EACCES" });
    });

    expect(() => loadFrom(homeDir)).toThrow(
      `the key file '${namedKeyFilePath(FILE_NAME, { homeDir })}' cannot be read (${denied})`,
    );
    expect(readdirSync(homeDir)).toEqual([]);
  });

  it("takes the file's bytes from the env var instead, the way out where the mode does not stay 0600", () => {
    const key = Buffer.alloc(KEY_SIZE, 6);
    const { homeDir, keyPath } = homeWithKeyFile(key, 0o644);

    const loaded = getOrCreateNamedKey(ENV_VAR, FILE_NAME, {
      env: { [ENV_VAR]: readFileSync(keyPath).toString("base64") },
      homeDir,
    });
    expect(loaded.equals(key)).toBe(true);
  });
});

describe("persisting a generated key", () => {
  it("never shows half a key, to a server starting meanwhile or to the next start after a full disk", () => {
    const homeDir = tempHome();
    const keyPath = namedKeyFilePath(FILE_NAME, { homeDir });
    const { writeFileSync: write } = fs;
    let shownHalfWritten: boolean | undefined;
    vi.spyOn(fs, "writeFileSync").mockImplementationOnce(
      (file, data, options) => {
        write(file, (data as Buffer).subarray(0, KEY_SIZE / 2), options);
        shownHalfWritten = existsSync(keyPath);
        throw new Error("ENOSPC: no space left on device, write");
      },
    );
    const stderr = vi.spyOn(process.stderr, "write").mockReturnValue(true);

    expect(loadFrom(homeDir).length).toBe(KEY_SIZE);
    expect(shownHalfWritten).toBe(false);
    expect(stderr).toHaveBeenCalledWith(
      expect.stringMatching(/^Warning: could not save key to .*ENOSPC/),
    );
    expect(readdirSync(path.dirname(keyPath))).toEqual([]);

    const next = loadFrom(homeDir);
    expect(readFileSync(keyPath).equals(next)).toBe(true);
  });

  it("takes the key of a server that started over the same home meanwhile, and leaves it in place", () => {
    const homeDir = tempHome();
    const { writeFileSync: write } = fs;
    let theirs: Buffer | undefined;
    vi.spyOn(fs, "writeFileSync").mockImplementationOnce(
      (file, data, options) => {
        write(file, data, options);
        theirs = loadFrom(homeDir);
      },
    );

    const ours = loadFrom(homeDir);
    expect(theirs?.equals(ours)).toBe(true);
    const keyPath = namedKeyFilePath(FILE_NAME, { homeDir });
    expect(readFileSync(keyPath).equals(ours)).toBe(true);
    expect(readdirSync(path.dirname(keyPath))).toEqual([FILE_NAME]);
  });

  describe("on a disk without hard links", () => {
    /** Lets the next link fail as such a disk answers it, after `meanwhile`. */
    function failNextLink(meanwhile: () => void = () => {}): void {
      vi.spyOn(fs, "linkSync").mockImplementationOnce(() => {
        meanwhile();
        throw Object.assign(new Error("EPERM: operation not permitted, link"), {
          code: "EPERM",
        });
      });
    }

    it("keeps the key, at 0600", () => {
      const homeDir = tempHome();
      failNextLink();

      const key = loadFrom(homeDir);
      expect(loadFrom(homeDir).equals(key)).toBe(true);
    });

    it("still takes the key of a server that started over the same home meanwhile", () => {
      const homeDir = tempHome();
      let theirs: Buffer | undefined;
      failNextLink(() => {
        theirs = loadFrom(homeDir);
      });

      const ours = loadFrom(homeDir);
      expect(theirs?.equals(ours)).toBe(true);
      const keyPath = namedKeyFilePath(FILE_NAME, { homeDir });
      expect(readFileSync(keyPath).equals(ours)).toBe(true);
      expect(readdirSync(path.dirname(keyPath))).toEqual([FILE_NAME]);
    });
  });

  it("answers a key for this process, with a warning, when the home is no directory, as a service account's /dev/null", () => {
    const homeDir = path.join(tempHome(), "no-directory");
    writeFileSync(homeDir, "");
    const stderr = vi.spyOn(process.stderr, "write").mockReturnValue(true);

    expect(loadFrom(homeDir).length).toBe(KEY_SIZE);
    expect(stderr).toHaveBeenCalledWith(
      expect.stringMatching(/^Warning: could not save key to /),
    );
  });
});
