/**
 * The egress gateway's CA in the system trust store (`shared/gateway-trust.ts`),
 * over a file system held in memory and a stand-in for
 * `update-ca-certificates`.
 *
 * Pinned:
 *  - a runner whose environment names no CA file, or names one that is not
 *    there, writes nothing and rebuilds nothing;
 *  - a first boot writes one anchor per certificate of the bundle, named by
 *    the certificate's fingerprint, and rebuilds the store once, by the
 *    tool's absolute path on the system's own folders;
 *  - a boot that finds those anchors and the store holding them does
 *    neither (a woken sandbox);
 *  - a pool that drops a root has that root's anchor removed and the store
 *    rebuilt; one that gains a root gets its anchor;
 *  - a rebuild that failed is retried at the next boot, though the anchors
 *    are already on disk;
 *  - a certificate the store already trusts from elsewhere gets no anchor
 *    (an `SSL_CERT_FILE` naming the system bundle itself);
 *  - a file with no certificate, an image without the tool and a failing
 *    rebuild each come back as one reason, never a throw, and the first two
 *    write nothing.
 */

import { X509Certificate } from "node:crypto";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";

import { LOCAL_ANCHOR_DIR, SYSTEM_BUNDLE, SYSTEM_TOOL_PATH, type GatewayTrustIo, trustGatewayInSystemStore } from "../gateway-trust.js";

const BUNDLE = "/run/ate/trust-bundle.pem";
const TOOL = "/usr/sbin/update-ca-certificates";

/** A self-signed CA, made with the machine's openssl (Node can read a certificate but not make one). */
function scratchCa(name: string): string {
  const dir = mkdtempSync(join(tmpdir(), "gateway-trust-"));
  const cert = join(dir, "cert.pem");
  const made = spawnSync(
    "openssl",
    ["req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes", "-keyout", join(dir, "key.pem"), "-subj", `/CN=${name}`, "-days", "2", "-out", cert],
    { encoding: "utf8" },
  );
  if (made.status !== 0) throw new Error(made.stderr);
  return new X509Certificate(readFileSync(cert)).toString();
}

/** The anchor a certificate is written as. */
function anchorOf(pem: string): string {
  return join(LOCAL_ANCHOR_DIR, `stigmer-egress-gateway-${new X509Certificate(pem).fingerprint256.replaceAll(":", "").slice(0, 16).toLowerCase()}.crt`);
}

/** A file system in memory and a rebuild that concatenates the anchors into the store, as the tool does. */
class Disk {
  readonly files = new Map<string, string>();
  rebuilds = 0;
  rebuiltWith: { program: string; path: string } | undefined;
  rebuildFails: string | undefined;
  tool = true;
  systemRoots = "";

  io(): GatewayTrustIo {
    return {
      readFile: (path) => this.files.get(path),
      listAnchors: () => [...this.files.keys()].filter((path) => path.startsWith(`${LOCAL_ANCHOR_DIR}/`)).map((path) => path.slice(LOCAL_ANCHOR_DIR.length + 1)),
      writeAnchor: (name, pem) => void this.files.set(join(LOCAL_ANCHOR_DIR, name), pem),
      removeAnchor: (name) => void this.files.delete(join(LOCAL_ANCHOR_DIR, name)),
      findTool: (program, path) => (this.tool && path === SYSTEM_TOOL_PATH ? `/usr/sbin/${program}` : undefined),
      rebuild: (program, path) => {
        this.rebuilds += 1;
        this.rebuiltWith = { program, path };
        if (this.rebuildFails !== undefined) return { status: 1, stderr: this.rebuildFails };
        const anchors = [...this.files].filter(([path]) => path.startsWith(`${LOCAL_ANCHOR_DIR}/`)).map(([, pem]) => pem);
        this.files.set(SYSTEM_BUNDLE, this.systemRoots + anchors.join(""));
        return { status: 0, stderr: "" };
      },
    };
  }

  anchors(): string[] {
    return [...this.files.keys()].filter((path) => path.startsWith(`${LOCAL_ANCHOR_DIR}/`)).sort();
  }
}

const env = { SSL_CERT_FILE: BUNDLE };
let gatewayA: string;
let gatewayB: string;
let distroRoot: string;

beforeAll(() => {
  gatewayA = scratchCa("gateway A");
  gatewayB = scratchCa("gateway B");
  distroRoot = scratchCa("a distribution root");
});

describe("the egress gateway's CA in the system trust store", () => {
  it("does nothing when the environment names no CA file, or one that is not there", () => {
    const disk = new Disk();
    expect(trustGatewayInSystemStore({}, disk.io())).toEqual({ kind: "none" });
    expect(trustGatewayInSystemStore({ SSL_CERT_FILE: " " }, disk.io())).toEqual({ kind: "none" });
    expect(trustGatewayInSystemStore(env, disk.io())).toEqual({ kind: "none" });
    expect(disk.anchors()).toEqual([]);
    expect(disk.rebuilds).toBe(0);
  });

  it("writes one anchor per certificate on a first boot and rebuilds the store once, by the tool's absolute path", () => {
    const disk = new Disk();
    disk.files.set(BUNDLE, gatewayA + gatewayB);
    expect(trustGatewayInSystemStore(env, disk.io())).toEqual({ kind: "rebuilt", certificates: 2, removed: 0 });
    expect(disk.anchors()).toEqual([anchorOf(gatewayA), anchorOf(gatewayB)].sort());
    expect(disk.files.get(anchorOf(gatewayB))).toBe(gatewayB);
    expect(disk.rebuilds).toBe(1);
    expect(disk.rebuiltWith).toEqual({ program: TOOL, path: SYSTEM_TOOL_PATH });
    expect(SYSTEM_TOOL_PATH.split(":"), "root runs it on the system's folders alone, none an install could write").toEqual(["/usr/sbin", "/usr/bin", "/sbin", "/bin"]);
  });

  it("neither writes nor rebuilds on a boot that finds the anchors in place (a woken sandbox)", () => {
    const disk = new Disk();
    disk.files.set(BUNDLE, gatewayA + gatewayB);
    trustGatewayInSystemStore(env, disk.io());
    const before = new Map(disk.files);
    expect(trustGatewayInSystemStore(env, disk.io())).toEqual({ kind: "current", certificates: 2 });
    expect(disk.rebuilds).toBe(1);
    expect(disk.files).toEqual(before);
  });

  it("removes the anchor of a root the pool dropped, adds one it gained, and rebuilds", () => {
    const disk = new Disk();
    disk.files.set(BUNDLE, gatewayA + gatewayB);
    trustGatewayInSystemStore(env, disk.io());
    disk.files.set(BUNDLE, gatewayB);
    expect(trustGatewayInSystemStore(env, disk.io())).toEqual({ kind: "rebuilt", certificates: 1, removed: 1 });
    expect(disk.anchors()).toEqual([anchorOf(gatewayB)]);
    expect(disk.files.get(SYSTEM_BUNDLE)).not.toContain(gatewayA);
    disk.files.set(BUNDLE, gatewayB + gatewayA);
    expect(trustGatewayInSystemStore(env, disk.io())).toEqual({ kind: "rebuilt", certificates: 2, removed: 0 });
    expect(disk.rebuilds).toBe(3);
  });

  it("rebuilds again at the next boot when the last rebuild failed, though the anchors are on disk", () => {
    const disk = new Disk();
    disk.files.set(BUNDLE, gatewayA);
    disk.rebuildFails = "run-parts: failed";
    expect(trustGatewayInSystemStore(env, disk.io())).toEqual({ kind: "failed", reason: "update-ca-certificates failed (run-parts: failed)" });
    expect(disk.anchors()).toEqual([anchorOf(gatewayA)]);
    disk.rebuildFails = undefined;
    expect(trustGatewayInSystemStore(env, disk.io())).toEqual({ kind: "rebuilt", certificates: 1, removed: 0 });
    expect(disk.files.get(SYSTEM_BUNDLE)).toContain(gatewayA);
  });

  it("gives no anchor to a certificate the store already trusts from elsewhere (SSL_CERT_FILE naming the system bundle)", () => {
    const disk = new Disk();
    disk.systemRoots = distroRoot;
    disk.files.set(SYSTEM_BUNDLE, distroRoot);
    expect(trustGatewayInSystemStore({ SSL_CERT_FILE: SYSTEM_BUNDLE }, disk.io())).toEqual({ kind: "current", certificates: 0 });
    disk.files.set(BUNDLE, distroRoot + gatewayA);
    expect(trustGatewayInSystemStore(env, disk.io())).toEqual({ kind: "rebuilt", certificates: 1, removed: 0 });
    expect(disk.anchors()).toEqual([anchorOf(gatewayA)]);
  });

  it("reads a bundle with carriage returns, blank lines and text around its certificates", () => {
    const disk = new Disk();
    disk.files.set(BUNDLE, `# the gateway's pool\r\n${gatewayA.replaceAll("\n", "\r\n")}\r\n\r\nsubject=CN=gateway B\n${gatewayB}`);
    expect(trustGatewayInSystemStore(env, disk.io())).toEqual({ kind: "rebuilt", certificates: 2, removed: 0 });
    expect(disk.files.get(anchorOf(gatewayA))).toBe(gatewayA);
  });

  it("writes nothing for a file that holds no certificate", () => {
    const disk = new Disk();
    disk.files.set(BUNDLE, "-----BEGIN CERTIFICATE-----\nbm90IGEgY2VydGlmaWNhdGU=\n-----END CERTIFICATE-----\n");
    expect(trustGatewayInSystemStore(env, disk.io())).toEqual({ kind: "failed", reason: `${BUNDLE} (SSL_CERT_FILE) holds no certificate` });
    expect(disk.anchors()).toEqual([]);
    expect(disk.rebuilds).toBe(0);
  });

  it("writes nothing on an image without update-ca-certificates", () => {
    const disk = new Disk();
    disk.tool = false;
    disk.files.set(BUNDLE, gatewayA);
    expect(trustGatewayInSystemStore(env, disk.io())).toEqual({
      kind: "failed",
      reason: "update-ca-certificates is not on this image (Debian's and Alpine's ca-certificates package carries it)",
    });
    expect(disk.anchors()).toEqual([]);
  });

  it("comes back with a reason, never a throw, when the disk refuses a write", () => {
    const disk = new Disk();
    disk.files.set(BUNDLE, gatewayA);
    const io: GatewayTrustIo = {
      ...disk.io(),
      writeAnchor: () => {
        throw new Error("EROFS: read-only file system");
      },
    };
    expect(trustGatewayInSystemStore(env, io)).toEqual({ kind: "failed", reason: "EROFS: read-only file system" });
    expect(disk.rebuilds).toBe(0);
  });
});
