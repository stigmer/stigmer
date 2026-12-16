/**
 * A Cloudflare quick tunnel to a loopback port, for a stage whose tool
 * server must be reached the way a developer's on Stigmer Cloud is: at a
 * public address. The coding-agent question bank needs it because
 * `claude plugin eval` fences a try's shell to its proxy, which never
 * carries loopback (Claude Code puts loopback and the private ranges in
 * NO_PROXY), and because an agent's run refuses a public name that resolves
 * to this machine (backend/services/runner/src/shared/mcp-manager.ts,
 * assertServersReachable). Behind a quick tunnel the server is public for
 * both, and the agent needs no computer.
 *
 * `cloudflared tunnel --url http://127.0.0.1:<port>` needs no account; it
 * prints its `https://<name>.trycloudflare.com` address and serves it
 * until stopped. The name then takes about 30 seconds to reach public DNS,
 * and a lookup made before that is cached as "not found" for the zone's
 * negative TTL (60 seconds, measured 2026-12-02), so `waitReachable` waits
 * up to three minutes. stigmer-cloud's nightly first-hour journey runs the
 * same fixture behind the same tunnels.
 *
 * Plain node, no dependencies. Quick tunnels carry no uptime promise: a
 * tunnel that never prints an address or never answers is refused in one
 * line, before anything paid runs.
 */

import { spawn as spawnProcess } from "node:child_process";
import { writeFileSync } from "node:fs";
import { setTimeout as sleepFor } from "node:timers/promises";

const EMPTY_TUNNEL_ID = "failed to parse quick Tunnel ID: invalid UUID length: 0";
const RETRY_DELAYS_MS = [30_000, 90_000];

/** A quick tunnel's address, as `cloudflared` prints it. */
export const TUNNEL_URL = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/;

/** How long `cloudflared` may take to print its address. */
export const ADDRESS_TIMEOUT_MS = 60_000;

/** How long a new address may take to answer: public DNS (~30 s) plus a cached "not found" (60 s), with margin. */
export const REACHABLE_TIMEOUT_MS = 180_000;

/** The tunnel's address in what `cloudflared` printed, or undefined before it has one. */
export function tunnelUrlIn(text) {
  return TUNNEL_URL.exec(text)?.[0];
}

/** `cloudflared`'s own command for a tunnel to 127.0.0.1:`port`. */
export function cloudflaredArgs(port) {
  return ["tunnel", "--no-autoupdate", "--url", `http://127.0.0.1:${port}`];
}

/**
 * Starts a quick tunnel to 127.0.0.1:`port`; resolves with its public
 * address and its stop once `cloudflared` has printed the address.
 * `spawn` is the seam a test replaces (a stand-in printing cloudflared's
 * lines). An empty tunnel ID is retried after the process has closed. Each
 * attempt writes its own output when `logFile` is given.
 */
export async function startQuickTunnel(port, {
  spawn = (args) => spawnProcess("cloudflared", args, { stdio: ["ignore", "pipe", "pipe"] }),
  logFile,
  timeoutMs = ADDRESS_TIMEOUT_MS,
  sleep = sleepFor,
} = {}) {
  for (let attempt = 0; ; attempt++) {
    const attemptLog = logFile === undefined || attempt === 0 ? logFile : `${logFile}.attempt-${attempt + 1}`;
    const result = await startQuickTunnelAttempt(port, { spawn, logFile: attemptLog, timeoutMs });
    if ("url" in result) return result;

    const retryDelay = RETRY_DELAYS_MS[attempt];
    if (retryDelay === undefined || !result.printed.split("\n").some((line) => line.trim() === EMPTY_TUNNEL_ID)) {
      throw new Error(`cloudflared exited (code ${String(result.code)}) before it printed an address: ${result.printed.trim().slice(-500)}`);
    }
    await sleep(retryDelay);
  }
}

function startQuickTunnelAttempt(port, { spawn, logFile, timeoutMs }) {
  return new Promise((resolve, reject) => {
    const child = spawn(cloudflaredArgs(port));
    let printed = "";
    let settled = false;
    const stop = () =>
      new Promise((done) => {
        if (child.exitCode !== null || child.signalCode !== null) return done();
        child.once("exit", () => done());
        child.kill("SIGTERM");
      });
    const fail = (message) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      child.kill("SIGTERM");
      reject(new Error(message));
    };
    const timer = setTimeout(() => fail(`the quick tunnel to port ${port} printed no address within ${timeoutMs / 1000}s: ${printed.trim().slice(-500)}`), timeoutMs);
    const read = (chunk) => {
      printed += chunk.toString("utf8");
      if (logFile !== undefined) writeFileSync(logFile, printed);
      const url = tunnelUrlIn(printed);
      if (url === undefined || settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ url, stop });
    };
    child.stdout?.on("data", read);
    child.stderr?.on("data", read);
    child.once("error", (error) =>
      fail(error.code === "ENOENT" ? "cloudflared is not installed (brew install cloudflared): the stage's tool server needs a quick tunnel" : `cloudflared could not start: ${error.message}`),
    );
    // By "close" the last lines are available for the retry decision and refusal.
    child.once("close", (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ code, printed });
    });
  });
}

/**
 * Waits until `url` answers through its tunnel: any answer below 500 counts
 * (a tool server's 401 or 404 means the origin was reached), while
 * Cloudflare's own 5xx (no origin yet) and a failed lookup do not.
 */
export async function waitReachable(url, { fetch = globalThis.fetch, timeoutMs = REACHABLE_TIMEOUT_MS, intervalMs = 2000, now = Date.now, sleep = (ms) => new Promise((done) => setTimeout(done, ms)) } = {}) {
  const deadline = now() + timeoutMs;
  let last = "no answer";
  for (;;) {
    try {
      const response = await fetch(url, { method: "GET", signal: AbortSignal.timeout(10_000) });
      if (response.status < 500) return;
      last = `answered ${response.status}`;
    } catch (error) {
      last = error instanceof Error ? (error.cause instanceof Error ? error.cause.message : error.message) : String(error);
    }
    if (now() >= deadline) throw new Error(`${url} did not answer through its quick tunnel within ${timeoutMs / 1000}s (last: ${last})`);
    await sleep(intervalMs);
  }
}
