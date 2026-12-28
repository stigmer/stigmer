/**
 * Named-key loader.
 *
 * One convention for every key the server holds: env var (Base64) →
 * ~/.stigmer/<file> (0600) → auto-generate and persist. The
 * loader is generalized over the env var, the file name and a KeyCodec so
 * sibling key material rides the same ladder instead of growing a
 * divergent loader: the runner-token signing key (oss#535) and the
 * encryption key are 32 raw bytes (RAW_32_BYTE_KEY); the platform-token
 * signing key is an RSA private key (platformtoken/key-ring.ts). The codec
 * says what a key IS — how an env value and a file decode, how one is
 * generated and written — and nothing about the ladder, which stays one.
 *
 * Ladder semantics, for every codec:
 *   - An EXPLICITLY configured env key that is unusable (bad Base64, wrong
 *     length, not the key type the codec holds) is an ERROR, never a
 *     degrade — silently ignoring deliberate configuration would be worse
 *     than refusing to boot.
 *   - A key file that is there and fails its load checks (permissions other
 *     than 0600, content the codec does not accept, a file that cannot be
 *     read) is REFUSED with a KeyFileRefusedError, never replaced: whatever
 *     the key sealed is lost with it, so giving a key up is the operator's
 *     act, moving the file away (stigmer#2957). A caller whose key protects
 *     nothing that lasts may ask for a replacement (`unusableFile`).
 *   - Only a MISSING file is auto-generated. The new key persists for future
 *     boots; a persist FAILURE is a stderr warning only — the key is still
 *     usable for this process.
 *
 * `env` and `homeDir` are injectable with process defaults — the
 * loadConfig(env = process.env) idiom (boot/config.ts) — so unit tests
 * stay hermetic and never touch the real ~/.stigmer. The key env
 * vars deliberately do NOT ride ServerConfig: the key ladder is their one
 * reader, and config.ts's contract is that no entry exists before the
 * code that reads it.
 */
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/** AES-256 / HMAC-SHA256 key size (32 bytes = 256 bits). */
export const KEY_SIZE = 32;

/** Directory under home for key files. */
export const KEY_FILE_DIR = ".stigmer";

/** Key file permissions (owner read/write only). */
export const KEY_FILE_PERMISSIONS = 0o600;

/** Key directory permissions. */
export const KEY_DIR_PERMISSIONS = 0o700;

export interface KeyLoaderOptions {
  /** Environment map; defaults to the live process env. */
  readonly env?: NodeJS.ProcessEnv;
  /** Home directory for ~/.stigmer; defaults to os.homedir(). */
  readonly homeDir?: string;
}

/**
 * The ladder's own options for one key. Apart from KeyLoaderOptions, which
 * the package exports, so that a composition cannot ask for a replacement.
 */
export interface KeyLadderOptions extends KeyLoaderOptions {
  /**
   * What a key file that is there and cannot be used meets: "refuse" (the
   * default) stops the start and leaves the file as it is, "replace" puts a
   * new key in its place.
   */
  readonly unusableFile?: "refuse" | "replace";
}

/**
 * A key file that is there and cannot be used. Its message is what the
 * operator reads when the server does not start, so it says which file, what
 * is wrong with it and what mends it, on one line.
 */
export class KeyFileRefusedError extends Error {
  constructor(keyPath: string, problem: string) {
    super(`the key file '${keyPath}' ${problem}`);
    this.name = "KeyFileRefusedError";
  }
}

/**
 * What one kind of key is, for the ladder. `kind` is the key in words, for
 * the refusal of a file that holds something else. `fromEnv` receives the
 * env value already strictly Base64-decoded and THROWS when the bytes are
 * not a usable key (explicit configuration is never silently ignored);
 * `fromFile` answers `undefined` for content it does not accept.
 */
export interface KeyCodec<Key> {
  readonly kind: string;
  fromEnv(envVar: string, decoded: Buffer): Key;
  fromFile(content: Buffer): Key | undefined;
  generate(): Key;
  toFile(key: Key): Buffer;
}

/** The 32 raw bytes the encryption and runner-token keys are. */
export const RAW_32_BYTE_KEY: KeyCodec<Buffer> = {
  kind: "a 32-byte key",
  fromEnv(envVar, decoded) {
    if (decoded.length !== KEY_SIZE) {
      throw new Error(
        `${envVar} must be exactly 32 bytes (256 bits) when decoded, got ${decoded.length} bytes`,
      );
    }
    return decoded;
  },
  fromFile(content) {
    return content.length === KEY_SIZE ? content : undefined;
  },
  generate() {
    return randomBytes(KEY_SIZE);
  },
  toFile(key) {
    return key;
  },
};

/**
 * Env var → key file → auto-generate, for a 32-byte
 * raw key. Throws only on unusable EXPLICIT configuration (bad env value),
 * on a refused key file, or when no key can be produced at all.
 */
export function getOrCreateNamedKey(
  envVar: string,
  fileName: string,
  options: KeyLadderOptions = {},
): Buffer {
  return getOrCreateKey(RAW_32_BYTE_KEY, envVar, fileName, options);
}

/** The ladder over any codec: env var → key file → auto-generate. */
export function getOrCreateKey<Key>(
  codec: KeyCodec<Key>,
  envVar: string,
  fileName: string,
  options: KeyLadderOptions = {},
): Key {
  const env = options.env ?? process.env;

  // 1. Environment variable (highest priority) — Base64-encoded.
  const envValue = env[envVar];
  if (envValue !== undefined && envValue !== "") {
    return codec.fromEnv(envVar, decodeEnvBase64(envVar, envValue));
  }

  // 2. Local key file — used or refused; only a missing one falls through.
  const keyPath = namedKeyFilePath(fileName, options);
  let replace = false;
  try {
    const fromFile = readKeyFile(codec, envVar, keyPath);
    if (fromFile !== undefined) {
      return fromFile;
    }
  } catch (error) {
    if (options.unusableFile !== "replace") {
      throw error;
    }
    replace = true;
  }

  // 3. Auto-generate (local development); persist for future boots.
  const key = codec.generate();
  let saved: boolean;
  try {
    saved = saveKeyToFile(keyPath, codec.toFile(key), replace);
  } catch (error) {
    // Warn but don't fail — the key is still usable for this process.
    process.stderr.write(
      `Warning: could not save key to ${keyPath}: ${error instanceof Error ? error.message : String(error)}\n`,
    );
    return key;
  }
  // Another server that started over this home meanwhile made the key first,
  // and its key is the one that lasts.
  return saved ? key : getOrCreateKey(codec, envVar, fileName, options);
}

/** Strict Base64 decode for an env-configured key. */
function decodeEnvBase64(envVar: string, value: string): Buffer {
  const decoded = Buffer.from(value, "base64");
  // Node's base64 decoder is lenient (skips invalid characters, accepts
  // missing padding) and never throws; an explicitly configured key must
  // be canonical. Round-tripping — Buffer always re-emits the canonical
  // padded form — refuses any non-canonical input.
  if (decoded.toString("base64") !== value) {
    throw new Error(`invalid Base64 encoding in ${envVar}`);
  }
  return decoded;
}

/** Path to a named key file under <home>/.stigmer. */
export function namedKeyFilePath(
  fileName: string,
  options: KeyLoaderOptions = {},
): string {
  const home = options.homeDir ?? os.homedir();
  return path.join(home, KEY_FILE_DIR, fileName);
}

/**
 * The key a file holds, or undefined when there is no file. Anything else is
 * a refusal, a file that cannot be read included, since a key may well be in
 * it. The 0600 check is skipped on Windows, where POSIX modes are not
 * meaningful.
 */
function readKeyFile<Key>(
  codec: KeyCodec<Key>,
  envVar: string,
  keyPath: string,
): Key | undefined {
  let mode: number;
  let content: Buffer;
  try {
    if (!isThere(keyPath)) {
      return undefined;
    }
    mode = fs.statSync(keyPath).mode & 0o777;
    content = fs.readFileSync(keyPath);
  } catch (error) {
    throw new KeyFileRefusedError(
      keyPath,
      `cannot be read (${error instanceof Error ? error.message : String(error)}): make it a file the server's user can read, or set ${envVar} to the key in Base64 on one line`,
    );
  }
  if (process.platform !== "win32" && mode !== KEY_FILE_PERMISSIONS) {
    throw new KeyFileRefusedError(
      keyPath,
      `has mode ${mode.toString(8).padStart(4, "0")} and must have 0600: run \`chmod 600 '${keyPath}'\`, or, if the mode does not stay 0600, set ${envVar} to the file's bytes in Base64 on one line`,
    );
  }
  const key = codec.fromFile(content);
  if (key === undefined) {
    throw new KeyFileRefusedError(
      keyPath,
      `is ${content.length} bytes long and does not hold ${codec.kind}: restore it from a backup, set ${envVar} to the key in Base64 on one line, or move the file away to start with a new key, which loses what the old one protects`,
    );
  }
  return key;
}

/**
 * Whether anything is at the path. A link is, even when its target is not (a
 * disk that is not mounted yet). A home that is no directory, as a service
 * account's `/dev/null`, holds nothing.
 */
function isThere(filePath: string): boolean {
  try {
    fs.lstatSync(filePath);
    return true;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT" || code === "ENOTDIR") {
      return false;
    }
    throw error;
  }
}

/**
 * Writes a new key with secure permissions (dir 0700, file 0600). Answers
 * false when the file appeared meanwhile: another server's key is never
 * overwritten, unless `replace` asks for it. The key is written beside the
 * file and linked into place, so its name never shows half of it, which would
 * be refused: by another server starting over the same home, or by the next
 * boot after a full disk or a crash. A disk without hard links gets the file
 * created in place instead, which keeps that risk.
 */
function saveKeyToFile(
  keyPath: string,
  content: Buffer,
  replace: boolean,
): boolean {
  fs.mkdirSync(path.dirname(keyPath), {
    recursive: true,
    mode: KEY_DIR_PERMISSIONS,
  });
  const secured = { mode: KEY_FILE_PERMISSIONS, flush: true };
  const temporary = `${keyPath}.${randomBytes(4).toString("hex")}.tmp`;
  try {
    fs.writeFileSync(temporary, content, secured);
    if (replace) {
      fs.renameSync(temporary, keyPath);
      return true;
    }
    try {
      fs.linkSync(temporary, keyPath);
    } catch {
      // No hard links here, or the file is there by now, which this create
      // answers with EEXIST too.
      fs.writeFileSync(keyPath, content, { ...secured, flag: "wx" });
    }
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") {
      return false;
    }
    throw error;
  } finally {
    fs.rmSync(temporary, { force: true });
  }
}
