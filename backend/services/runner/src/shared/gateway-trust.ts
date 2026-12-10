/**
 * A separating runner puts the CA its environment names in `SSL_CERT_FILE`
 * into the machine's own trust store at boot, so a tool that reads only that
 * store trusts a sandbox's egress gateway (stigmer#3509).
 *
 * A sandbox with HTTPS egress reaches the internet through a gateway that
 * re-signs every connection with its own CA. The sandbox template points
 * five variables at that CA (`GATEWAY_TRUST_VARIABLES` in
 * `@stigmer/outbound/egress`), which Node, curl, git and pip read. wget, on
 * Debian's GnuTLS build, reads none of them, only the system store
 * (`/etc/ssl/certs/ca-certificates.crt`), so it refused every HTTPS address
 * curl reached. Fixing the store rather than wget's own setting covers every
 * tool that reads only the store.
 *
 * `SSL_CERT_FILE` is the one name read: the template sets all five to the
 * same path, and it is the one whose meaning is "the CA this machine
 * trusts", not one tool's setting. An operator who gives a container runner
 * `SSL_CERT_FILE` (a corporate proxy's CA) gets the same store entry.
 *
 * How. Each certificate of the bundle becomes its own local anchor in
 * Debian's folder for them (`/usr/local/share/ca-certificates`), named by
 * its fingerprint, and `update-ca-certificates` rebuilds the store. One file
 * a certificate, because the bundle is the gateway's CA pool, which holds two
 * roots during a rotation, and `openssl rehash` links only a file holding
 * exactly one, so a lookup by hash in `/etc/ssl/certs` finds each. A local
 * anchor survives the next rebuild anything else runs (an Environment's apt
 * install), which a line appended to the store by hand would not. Our
 * anchors the pool no longer holds are removed. A certificate the store
 * already trusts from elsewhere gets none: an `SSL_CERT_FILE` naming the
 * system bundle itself adds nothing.
 *
 * When. At every separating runner boot, before the Environment's install
 * and the first turn (`agent-host/hosting.ts`). A sandbox's disk is kept
 * across sleep, so a woken sandbox finds the anchors in place and the store
 * holding them, and neither writes nor rebuilds; only a new sandbox, or a
 * pool that changed, pays for the rebuild. A rebuild that failed leaves the
 * store without them, and the next boot tries again. A pool that rotates
 * while the sandbox is awake reaches the store at its next boot.
 *
 * Root starts the tool by its absolute path on the system's own folders,
 * with only those as its PATH, as setpriv is started
 * (`agent-identity.ts` `programOnPath`): it runs hooks and `openssl` by
 * name. An image without the tool, a bundle with no certificate, or a write
 * or rebuild that fails comes back as one reason the runner logs, never a
 * refusal: the five variables still cover Node, curl, git and pip.
 */

import { spawnSync } from "node:child_process";
import { X509Certificate } from "node:crypto";
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { programOnPath } from "./agent-identity.js";

/** Debian's (and Alpine's) folder for local trust anchors, which every rebuild of the store includes. */
export const LOCAL_ANCHOR_DIR = "/usr/local/share/ca-certificates";

/** The system store the rebuild writes, which GnuTLS and OpenSSL read by default. */
export const SYSTEM_BUNDLE = "/etc/ssl/certs/ca-certificates.crt";

/** The folders root finds and runs the rebuild from: the system's own, none an install writes. */
export const SYSTEM_TOOL_PATH = "/usr/sbin:/usr/bin:/sbin:/bin";

const REBUILD_TOOL = "update-ca-certificates";
const ANCHOR_PREFIX = "stigmer-egress-gateway-";
const ANCHOR_SUFFIX = ".crt";
const REBUILD_TIMEOUT_MS = 30_000;
const PEM_CERTIFICATE = /-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g;

/** What the step touches; the tests hold a disk in memory. */
export interface GatewayTrustIo {
  /** A file's text, or `undefined` when there is none. */
  readonly readFile: (path: string) => string | undefined;
  /** The names in the anchor folder ({@link LOCAL_ANCHOR_DIR}). */
  readonly listAnchors: () => readonly string[];
  readonly readAnchor: (name: string) => string | undefined;
  readonly writeAnchor: (name: string, pem: string) => void;
  readonly removeAnchor: (name: string) => void;
  /** The tool's absolute path on `path`, or `undefined`. */
  readonly findTool: (program: string, path: string) => string | undefined;
  /** Run the rebuild with `path` as its PATH. */
  readonly rebuild: (program: string, path: string) => { readonly status: number | null; readonly error?: Error | undefined; readonly stderr: string };
}

/** What the step did. */
export type GatewayTrustOutcome =
  | { readonly kind: "none" }
  | { readonly kind: "current"; readonly certificates: number }
  | { readonly kind: "rebuilt"; readonly certificates: number; readonly removed: number }
  | { readonly kind: "failed"; readonly reason: string };

/** Put the CA `SSL_CERT_FILE` names into the system trust store, when it is not already there. */
export function trustGatewayInSystemStore(env: NodeJS.ProcessEnv = process.env, io: GatewayTrustIo = systemTrustIo()): GatewayTrustOutcome {
  const bundlePath = env.SSL_CERT_FILE?.trim();
  if (!bundlePath) return { kind: "none" };
  try {
    const bundle = io.readFile(bundlePath);
    if (bundle === undefined) return { kind: "none" };
    const certificates = certificatesIn(bundle);
    if (certificates.size === 0) return { kind: "failed", reason: `${bundlePath} (SSL_CERT_FILE) holds no certificate` };
    const store = io.readFile(SYSTEM_BUNDLE) ?? "";
    const ours = new Map(io.listAnchors().filter(isOurAnchor).map((name) => [name, io.readAnchor(name)] as const));
    // A certificate the store holds and no anchor of ours put there is trusted from elsewhere.
    const wanted = new Map([...certificates].filter(([name, pem]) => ours.has(name) || !store.includes(pem)));
    const stale = [...ours.keys()].filter((name) => !wanted.has(name));
    const missing = [...wanted].filter(([name, pem]) => ours.get(name) !== pem);
    if (stale.length === 0 && missing.length === 0 && [...wanted.values()].every((pem) => store.includes(pem))) {
      return { kind: "current", certificates: wanted.size };
    }
    const tool = io.findTool(REBUILD_TOOL, SYSTEM_TOOL_PATH);
    if (tool === undefined) return { kind: "failed", reason: `${REBUILD_TOOL} is not on this image (Debian's and Alpine's ca-certificates package carries it)` };
    for (const [name, pem] of missing) io.writeAnchor(name, pem);
    for (const name of stale) io.removeAnchor(name);
    const rebuilt = io.rebuild(tool, SYSTEM_TOOL_PATH);
    if (rebuilt.error !== undefined) return { kind: "failed", reason: `${REBUILD_TOOL} did not run (${rebuilt.error.message})` };
    if (rebuilt.status !== 0) return { kind: "failed", reason: `${REBUILD_TOOL} failed (${rebuilt.stderr.trim() || `exit ${rebuilt.status}`})` };
    return { kind: "rebuilt", certificates: wanted.size, removed: stale.length };
  } catch (err) {
    return { kind: "failed", reason: err instanceof Error ? err.message : String(err) };
  }
}

/** The boot step: run it and log what it did; a failure is a warning, never a refusal. */
export function trustEgressGateway(env: NodeJS.ProcessEnv = process.env, io: GatewayTrustIo = systemTrustIo()): void {
  const outcome = trustGatewayInSystemStore(env, io);
  if (outcome.kind === "rebuilt") {
    console.log(`[agent-host] the system trust store holds the egress gateway's CA (${outcome.certificates} certificate${outcome.certificates === 1 ? "" : "s"} from SSL_CERT_FILE${outcome.removed > 0 ? `, ${outcome.removed} removed` : ""})`);
  } else if (outcome.kind === "failed") {
    console.warn(
      `[agent-host] the egress gateway's CA is not in the system trust store, so wget and other tools that read only that store will not trust it: ${outcome.reason}. Node, curl, git and pip still trust it through SSL_CERT_FILE and its siblings`,
    );
  }
}

/** Each certificate of a PEM bundle by its anchor's name, in canonical PEM; a block that does not parse is skipped. */
function certificatesIn(bundle: string): Map<string, string> {
  const found = new Map<string, string>();
  for (const [block] of bundle.matchAll(PEM_CERTIFICATE)) {
    let certificate: X509Certificate;
    try {
      certificate = new X509Certificate(block);
    } catch {
      continue;
    }
    found.set(`${ANCHOR_PREFIX}${certificate.fingerprint256.replaceAll(":", "").slice(0, 16).toLowerCase()}${ANCHOR_SUFFIX}`, certificate.toString());
  }
  return found;
}

function isOurAnchor(name: string): boolean {
  return name.startsWith(ANCHOR_PREFIX) && name.endsWith(ANCHOR_SUFFIX);
}

/** The machine's own disk and tool, with the anchors in `anchorDir`; the tests name a folder of their own. */
export function systemTrustIo(anchorDir: string = LOCAL_ANCHOR_DIR): GatewayTrustIo {
  const readFile = (path: string): string | undefined => {
    try {
      return readFileSync(path, "utf8");
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return undefined;
      throw err;
    }
  };
  return {
    readFile,
    listAnchors: () => {
      try {
        return readdirSync(anchorDir);
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
        throw err;
      }
    },
    readAnchor: (name) => readFile(join(anchorDir, name)),
    writeAnchor: (name, pem) => {
      mkdirSync(anchorDir, { recursive: true, mode: 0o755 });
      writeFileSync(join(anchorDir, name), pem, { mode: 0o644 });
    },
    removeAnchor: (name) => rmSync(join(anchorDir, name), { force: true }),
    findTool: (program, path) => programOnPath(program, path),
    rebuild: (program, path) => {
      const result = spawnSync(program, [], { env: { PATH: path }, encoding: "utf8", timeout: REBUILD_TIMEOUT_MS });
      return { status: result.status, error: result.error, stderr: result.stderr ?? "" };
    },
  };
}
