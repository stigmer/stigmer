/**
 * wget trusts a sandbox's egress gateway once the runner has put the
 * gateway's CA in the system trust store (stigmer#3509), proved in a Linux
 * container shaped as every separating runner ships: root with only SETUID,
 * SETGID, CHOWN, KILL and DAC_OVERRIDE, no-new-privileges, the agent's
 * commands as uid 10001 through `setpriv` (`shared/agent-identity.ts`).
 *
 * The container stands in for the gateway: an HTTPS server on
 * `gateway.test` signed by a scratch CA the image does not trust, and a
 * bundle at the path the sandbox template projects, holding that CA beside
 * a second scratch root, as a pool holds two during a rotation. The agent
 * gets the five variables the template sets (`GATEWAY_TRUST_VARIABLES`),
 * which is where the issue measured wget failing. The runner's own store
 * step (`shared/gateway-trust.ts`), bundled as it is, then runs as root.
 *
 * Pinned, as the agent: wget fails before the step and passes after it;
 * curl, given no variable at all, passes too (it reads the same store);
 * a second boot finds the store current; and a rotation that drops the
 * server's CA from the pool takes it out of the store, so wget refuses that
 * server again. SSL_CERT_FILE naming Debian's own store adds no anchor:
 * every certificate is found already trusted. Red first, in the same container: without the step, wget
 * still fails with every variable set. The step's cost, on a first boot
 * and on a woken one, is reported for the pull request.
 *
 * It needs Docker and the Node image, so it runs only when
 * `STIGMER_TEST_CONTAINER=1` (the runner lane sets it); elsewhere it skips.
 */

import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { GATEWAY_TRUST_VARIABLES } from "@stigmer/outbound/egress";
import { describe, expect, it } from "vitest";

import { AGENT_GID, AGENT_UID, setprivArgs } from "../shared/agent-identity.js";

const IMAGE = "node:22.22.1-bookworm";
const RUN = process.env.STIGMER_TEST_CONTAINER === "1";
const RUNNER = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const GATEWAY_TRUST = join(RUNNER, "src", "shared", "gateway-trust.ts");
const BUNDLE = "/run/ate/trust-bundle.pem";

/** The stand-in runner: root, making the gateway, running the real store step, probing as the agent. */
const PROOF_SCRIPT = `
import { spawn, spawnSync } from "node:child_process";
import * as fs from "node:fs";
import { trustGatewayInSystemStore } from ${JSON.stringify(GATEWAY_TRUST)};

const mode = process.argv[2];
const plan = JSON.parse(fs.readFileSync("/proof/plan.json", "utf8"));
const must = (command, args) => {
  const result = spawnSync(command, args, { encoding: "utf8" });
  if (result.status !== 0) throw new Error(command + " " + args.join(" ") + ": " + result.stderr);
};
spawnSync("groupadd", ["--gid", "${AGENT_GID}", "stigmer-agent"]);
spawnSync("useradd", ["--uid", "${AGENT_UID}", "--gid", "${AGENT_GID}", "--create-home", "stigmer-agent"]);

// The gateway: two scratch roots, the server signed by the first.
fs.mkdirSync("/gw");
process.chdir("/gw");
const root = (name) => must("openssl", ["req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes", "-keyout", name + ".key", "-subj", "/CN=" + name, "-days", "2", "-out", name + ".pem", "-addext", "basicConstraints=critical,CA:TRUE", "-addext", "keyUsage=critical,keyCertSign,cRLSign"]);
root("serving-root");
root("next-root");
must("openssl", ["req", "-new", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes", "-keyout", "server.key", "-subj", "/CN=gateway.test", "-out", "server.csr"]);
fs.writeFileSync("server.ext", "subjectAltName=DNS:gateway.test\\nextendedKeyUsage=serverAuth\\n");
must("openssl", ["x509", "-req", "-in", "server.csr", "-CA", "serving-root.pem", "-CAkey", "serving-root.key", "-CAcreateserial", "-days", "2", "-extfile", "server.ext", "-out", "server.pem"]);
fs.mkdirSync("/run/ate", { recursive: true });
const pool = (...names) => fs.writeFileSync(${JSON.stringify(BUNDLE)}, names.map((name) => fs.readFileSync(name + ".pem", "utf8")).join(""));
pool("serving-root", "next-root");

const server = spawn("openssl", ["s_server", "-accept", "8443", "-cert", "server.pem", "-key", "server.key", "-www", "-quiet"], { stdio: "ignore" });
for (let i = 0; i < 50; i += 1) {
  if (spawnSync("bash", ["-c", "exec 3<>/dev/tcp/127.0.0.1/8443"]).status === 0) break;
  await new Promise((r) => setTimeout(r, 100));
}

const asAgent = (command, env) => {
  const result = spawnSync("setpriv", [...plan.setpriv, "--", "sh", "-c", command], { encoding: "utf8", env, cwd: "/tmp" });
  return { ok: result.status === 0, stderr: (result.stderr ?? "").trim().split("\\n").slice(-2).join(" ") };
};
const wget = () => asAgent("wget -nv -O /dev/null https://gateway.test:8443/", plan.agentEnv);
const curl = () => asAgent("curl -sS -o /dev/null https://gateway.test:8443/", { PATH: plan.agentEnv.PATH, HOME: "/home/stigmer-agent" });
const timed = (f) => {
  const start = process.hrtime.bigint();
  const outcome = f();
  return { outcome, ms: Number((process.hrtime.bigint() - start) / 1000000n) };
};

const report = { before: wget() };
if (mode === "with-step") {
  report.systemBundle = trustGatewayInSystemStore({ SSL_CERT_FILE: "/etc/ssl/certs/ca-certificates.crt" });
  const env = { SSL_CERT_FILE: ${JSON.stringify(BUNDLE)} };
  report.firstBoot = timed(() => trustGatewayInSystemStore(env));
  report.after = wget();
  report.curlNoVariable = curl();
  report.wokenBoot = timed(() => trustGatewayInSystemStore(env));
  report.anchors = fs.readdirSync("/usr/local/share/ca-certificates").sort();
  pool("next-root");
  report.rotated = trustGatewayInSystemStore(env);
  report.afterRotation = wget();
  report.anchorsAfterRotation = fs.readdirSync("/usr/local/share/ca-certificates").sort();
} else {
  report.after = wget();
}
server.kill();
process.stdout.write(JSON.stringify(report) + "\\n");
`;

interface Tried {
  readonly ok: boolean;
  readonly stderr: string;
}

interface Timed {
  readonly outcome: { readonly kind: string; readonly certificates?: number; readonly removed?: number; readonly reason?: string };
  readonly ms: number;
}

interface Report {
  readonly before: Tried;
  readonly after: Tried;
  readonly systemBundle?: Timed["outcome"];
  readonly curlNoVariable?: Tried;
  readonly firstBoot?: Timed;
  readonly wokenBoot?: Timed;
  readonly anchors?: readonly string[];
  readonly rotated?: Timed["outcome"];
  readonly afterRotation?: Tried;
  readonly anchorsAfterRotation?: readonly string[];
}

function runProof(mode: "with-step" | "without-step"): Report {
  const dir = mkdtempSync(join(tmpdir(), "gateway-trust-"));
  chmodSync(dir, 0o755);
  writeFileSync(join(dir, "entry.mjs"), PROOF_SCRIPT);
  const bundled = spawnSync(
    join(RUNNER, "node_modules", ".bin", "esbuild"),
    [join(dir, "entry.mjs"), "--bundle", "--platform=node", "--format=esm", "--target=node22", `--outfile=${join(dir, "proof.mjs")}`, "--log-level=error"],
    { encoding: "utf8", cwd: RUNNER },
  );
  expect(bundled.status, bundled.stderr).toBe(0);
  const identity = { name: "stigmer-agent", uid: AGENT_UID, gid: AGENT_GID, home: "/home/stigmer-agent" };
  const agentEnv = {
    PATH: "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin",
    HOME: identity.home,
    ...Object.fromEntries(GATEWAY_TRUST_VARIABLES.map((name) => [name, BUNDLE])),
  };
  writeFileSync(join(dir, "plan.json"), JSON.stringify({ setpriv: setprivArgs(identity), agentEnv }));
  const result = spawnSync(
    "docker",
    [
      "run", "--rm",
      "--cap-drop", "ALL", "--cap-add", "SETUID", "--cap-add", "SETGID", "--cap-add", "CHOWN", "--cap-add", "KILL", "--cap-add", "DAC_OVERRIDE",
      "--security-opt", "no-new-privileges",
      "--network", "none",
      "--add-host", "gateway.test:127.0.0.1",
      "--volume", `${dir}:/proof:ro`,
      IMAGE, "node", "/proof/proof.mjs", mode,
    ],
    { encoding: "utf8", timeout: 120_000 },
  );
  expect(result.status, result.stderr).toBe(0);
  return JSON.parse(result.stdout.trim().split("\n").at(-1)!) as Report;
}

describe.skipIf(!RUN)("wget behind the egress gateway, in a container shaped as every separating runner ships", () => {
  it("trusts the gateway once the runner has put its CA in the system store, and stops trusting a root the pool dropped", () => {
    const report = runProof("with-step");
    expect(report.before.ok, "the issue: wget refuses the gateway with every variable set").toBe(false);
    expect(report.before.stderr).toContain("not trusted");
    expect(report.systemBundle, "SSL_CERT_FILE naming Debian's own store adds nothing to it").toEqual({ kind: "current", certificates: 0 });
    expect(report.firstBoot?.outcome).toEqual({ kind: "rebuilt", certificates: 2, removed: 0 });
    expect(report.after.ok, `wget as the agent, after the step: ${report.after.stderr}`).toBe(true);
    expect(report.curlNoVariable?.ok, `curl with no variable reads the same store: ${report.curlNoVariable?.stderr}`).toBe(true);
    expect(report.wokenBoot?.outcome, "a woken sandbox's boot finds the store current").toEqual({ kind: "current", certificates: 2 });
    expect(report.anchors).toHaveLength(2);
    expect(report.anchors?.every((name) => /^stigmer-egress-gateway-[0-9a-f]{16}\.crt$/.test(name))).toBe(true);
    expect(report.rotated).toEqual({ kind: "rebuilt", certificates: 1, removed: 1 });
    expect(report.afterRotation?.ok, "the server's CA left the pool, so it left the store").toBe(false);
    expect(report.anchorsAfterRotation).toHaveLength(1);
    console.log(`[gateway-trust proof] first boot ${report.firstBoot?.ms} ms, woken boot ${report.wokenBoot?.ms} ms`);
  }, 180_000);

  it("is red without the step: wget still refuses the gateway with every variable set", () => {
    const report = runProof("without-step");
    expect(report.before.ok).toBe(false);
    expect(report.after.ok).toBe(false);
    expect(report.after.stderr).toContain("not trusted");
  }, 180_000);
});
