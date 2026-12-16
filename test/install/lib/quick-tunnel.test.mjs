// Pins the quick-tunnel helper (quick-tunnel.mjs) the hermetic stage puts the
// bank's tool server behind: the address read from what `cloudflared`
// prints (its 2026.1.1 banner, verbatim), a tunnel that never gives one
// refused in one line, bounded retries for an empty tunnel ID, and the wait
// that outlasts a new name's DNS. A
// stand-in process prints cloudflared's lines through the helper's own
// spawn seam, so no tunnel is opened. Run via `npm run test:scripts`.

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { cloudflaredArgs, REACHABLE_TIMEOUT_MS, startQuickTunnel, tunnelUrlIn, waitReachable } from "./quick-tunnel.mjs";

/** cloudflared 2026.1.1's lines up to its address, as it printed them on 2026-12-02. */
const BANNER = [
  "2026-12-02T17:01:16Z INF Thank you for trying Cloudflare Tunnel. Doing so, without a Cloudflare account, is a quick way to experiment.",
  "2026-12-02T17:01:16Z INF Requesting new quick Tunnel on trycloudflare.com...",
  "2026-12-02T17:01:21Z INF +--------------------------------------------------------------------------------------------+",
  "2026-12-02T17:01:21Z INF |  Your quick Tunnel has been created! Visit it at (it may take some time to be reachable):  |",
  "2026-12-02T17:01:21Z INF |  https://approaches-changing-published-terry.trycloudflare.com                             |",
];

const EMPTY_TUNNEL_ID = "failed to parse quick Tunnel ID: invalid UUID length: 0";

/** A stand-in for cloudflared: prints `lines` on stderr, then exits with `exit` or stays up until stopped. */
function standIn(lines, { exit } = {}) {
  const script = `for (const line of ${JSON.stringify(lines)}) process.stderr.write(line + "\\n"); ${exit === undefined ? "setInterval(() => {}, 1000);" : `process.exit(${exit});`}`;
  return () => spawn(process.execPath, ["-e", script], { stdio: ["ignore", "pipe", "pipe"] });
}

test("the address is the one cloudflared prints, never the zone it asks on", () => {
  assert.equal(tunnelUrlIn(BANNER.slice(0, 4).join("\n")), undefined, "'Requesting new quick Tunnel on trycloudflare.com' names no tunnel");
  assert.equal(tunnelUrlIn(BANNER.join("\n")), "https://approaches-changing-published-terry.trycloudflare.com");
  assert.deepEqual(cloudflaredArgs(4100), ["tunnel", "--no-autoupdate", "--url", "http://127.0.0.1:4100"]);
});

test("a tunnel resolves with its address once printed, and stops", async () => {
  let argv;
  const tunnel = await startQuickTunnel(4100, {
    spawn: (args) => {
      argv = args;
      return standIn(BANNER)();
    },
  });
  assert.deepEqual(argv, cloudflaredArgs(4100));
  assert.equal(tunnel.url, "https://approaches-changing-published-terry.trycloudflare.com");
  await tunnel.stop();
  await tunnel.stop();
});

test("retries empty tunnel IDs after close and keeps each attempt's log", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "stigmer-quick-tunnel-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const logFile = join(dir, "quick-tunnel.log");
  const events = [];
  let attempts = 0;
  const tunnel = await startQuickTunnel(4100, {
    logFile,
    sleep: async (ms) => events.push(ms),
    spawn: () => {
      const attempt = ++attempts;
      events.push(`start ${attempt}`);
      const child = attempt <= 2 ? standIn([`attempt ${attempt}`, EMPTY_TUNNEL_ID], { exit: 1 })() : standIn(BANNER)();
      child.once("close", () => events.push(`close ${attempt}`));
      return child;
    },
  });
  t.after(() => tunnel.stop());

  assert.equal(tunnel.url, tunnelUrlIn(BANNER.join("\n")));
  assert.deepEqual(events, ["start 1", "close 1", 30_000, "start 2", "close 2", 90_000, "start 3"]);
  assert.equal(readFileSync(logFile, "utf8"), `attempt 1\n${EMPTY_TUNNEL_ID}\n`);
  assert.equal(readFileSync(`${logFile}.attempt-2`, "utf8"), `attempt 2\n${EMPTY_TUNNEL_ID}\n`);
  assert.match(readFileSync(`${logFile}.attempt-3`, "utf8"), /https:\/\/approaches-changing-published-terry\.trycloudflare\.com/);
});

test("refuses after three empty tunnel IDs and quotes only the last log tail", async () => {
  const delays = [];
  let attempts = 0;
  await assert.rejects(startQuickTunnel(4100, {
    spawn: () => {
      const attempt = ++attempts;
      assert.ok(attempt <= 3, "retry limit exceeded");
      return standIn([EMPTY_TUNNEL_ID, "x".repeat(600), `end of attempt ${attempt}`], { exit: 1 })();
    },
    sleep: async (ms) => delays.push(ms),
  }), {
    message: `cloudflared exited (code 1) before it printed an address: ${("x".repeat(600) + "\nend of attempt 3").slice(-500)}`,
  });
  assert.equal(attempts, 3);
  assert.deepEqual(delays, [30_000, 90_000]);
});

test("a tunnel that never gives an address is refused in one line", async () => {
  await assert.rejects(startQuickTunnel(1, { spawn: standIn(BANNER.slice(0, 2), { exit: 1 }) }), /cloudflared exited \(code 1\) before it printed an address: .*Requesting new quick Tunnel/s);
  await assert.rejects(startQuickTunnel(1, { spawn: standIn(BANNER.slice(0, 2)), timeoutMs: 300 }), /printed no address within 0\.3s/);
  await assert.rejects(
    startQuickTunnel(1, { spawn: (args) => spawn("cloudflared-that-is-not-installed", args, { stdio: ["ignore", "pipe", "pipe"] }) }),
    /cloudflared is not installed \(brew install cloudflared\)/,
  );
});

test("refuses unrelated exits and timeouts without retrying", async () => {
  const sleep = async () => assert.fail("only a closed attempt with an empty tunnel ID may be retried");
  await assert.rejects(
    startQuickTunnel(1, { spawn: standIn(["failed to parse quick Tunnel ID: invalid UUID length: 01"], { exit: 1 }), sleep }),
    /cloudflared exited \(code 1\) before it printed an address: .*invalid UUID length: 01/,
  );
  await assert.rejects(startQuickTunnel(1, { spawn: standIn([EMPTY_TUNNEL_ID]), timeoutMs: 300, sleep }), /printed no address within 0\.3s/);
});

test("the wait outlasts a new name's DNS and Cloudflare's own errors, and takes any answer from the origin", async () => {
  assert.ok(REACHABLE_TIMEOUT_MS >= 90_000 + 30_000, "a lookup cached as not found (60 s) after a name reaches DNS (~30 s), with margin");
  const answers = [new TypeError("fetch failed", { cause: new Error("getaddrinfo ENOTFOUND x.trycloudflare.com") }), 530, 502, 404];
  const seen = [];
  await waitReachable("https://x.trycloudflare.com", {
    fetch: async (url) => {
      seen.push(url);
      const next = answers.shift();
      if (next instanceof Error) throw next;
      return { status: next };
    },
    sleep: async () => {},
  });
  assert.equal(seen.length, 4, "a 404 is the origin answering; ENOTFOUND, 530 and 502 are not");

  let clock = 0;
  await assert.rejects(
    waitReachable("https://x.trycloudflare.com", {
      fetch: async () => ({ status: 530 }),
      timeoutMs: 6000,
      now: () => clock,
      sleep: async (ms) => {
        clock += ms;
      },
    }),
    /did not answer through its quick tunnel within 6s \(last: answered 530\)/,
  );
});
