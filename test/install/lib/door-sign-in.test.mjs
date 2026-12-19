// Holds the door's sign-in loop (lib/door-sign-in.mjs) to what a walk on a
// deployed Stigmer relies on, with a stand-in browser context and target:
// a code the CLI printed to the coding agent is answered once, in the
// person's context at its complete address, and counts only once the CLI's
// config holds the sign-in; a code only the coding agent's own words quote
// is never answered; `settled()` reads the stream once more and waits for a
// code being answered, and resolves at once when none is; a target with no
// device answer is logged, not thrown, and the code is reported unanswered;
// and an address the CLI opened still takes the browser path. The stream is
// read by whole lines as it grows.

import assert from "node:assert/strict";
import {
  appendFileSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
  existsSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { answerSignIns, newLinesReader } from "./door-sign-in.mjs";

const SIGNED_IN = [
  "current_backend: cloud",
  "backends:",
  "  cloud:",
  "    oidc_issuer: https://id.acme.test/",
  "    refresh_token: r-1",
  "",
].join("\n");
const EXPECTED = { backend: { kind: "default" } };

/** A Bash command's output as Claude Code's stream-json carries it back to the coding agent. */
function printedLine(output, id = "toolu_1") {
  return `${JSON.stringify({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: id, content: output }] } })}\n`;
}

/** The coding agent's own words, as an assistant event. */
function saidLine(text) {
  return `${JSON.stringify({ type: "assistant", message: { content: [{ type: "text", text }] } })}\n`;
}

const DEVICE = [
  "To sign in, open https://id.acme.test/activate and enter VXRD-VVCJ",
  "or open https://id.acme.test/activate?user_code=VXRD-VVCJ",
  "The code works for 15 minutes. Waiting...",
].join("\n");

/** A scratch walk: the stream, the CLI's config, a stand-in context recording each page, and the loop's log. */
function scratchWalk(t) {
  const dir = mkdtempSync(join(tmpdir(), "door-sign-in-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const streamPath = join(dir, "stream.jsonl");
  const configPath = join(dir, "config.yaml");
  const pages = [];
  const context = {
    newPage: async () => {
      const page = {
        visited: [],
        closed: false,
        goto: async (url) => void page.visited.push(url),
        waitForURL: async () => {},
        close: async () => void (page.closed = true),
      };
      pages.push(page);
      return page;
    },
  };
  const logged = [];
  return {
    streamPath,
    pages,
    logged,
    saveSignIn: () => writeFileSync(configPath, SIGNED_IN),
    loop: (target, { opened = [], pollMs = 20, savedMs = 1_000 } = {}) =>
      answerSignIns({
        context,
        handoff: { opened: () => opened },
        streamPath,
        cliConfig: () =>
          existsSync(configPath) ? readFileSync(configPath, "utf8") : "",
        expected: EXPECTED,
        target: { name: "acme-prod", ...target },
        log: (line) => logged.push(line),
        pollMs,
        savedMs,
      }),
  };
}

test("a code the CLI printed is answered once, at its complete address, and counts once the CLI saved its sign-in", async (t) => {
  const walk = scratchWalk(t);
  const approved = [];
  const loop = walk.loop({
    approveDevice: async (page, code) => {
      approved.push({ code, at: page.visited.at(-1) });
      walk.saveSignIn();
    },
  });
  // Read twice, as a coding agent reads a backgrounded login's output file again.
  appendFileSync(
    walk.streamPath,
    printedLine(DEVICE) + printedLine(DEVICE, "toolu_2"),
  );
  await loop.stop();
  assert.deepEqual(approved, [
    {
      code: "VXRD-VVCJ",
      at: "https://id.acme.test/activate?user_code=VXRD-VVCJ",
    },
  ]);
  assert.deepEqual(loop.codes(), ["VXRD-VVCJ"]);
  assert.deepEqual(loop.unanswered(), []);
  assert.ok(walk.pages.every((page) => page.closed));
  assert.deepEqual(walk.logged, [
    "the coding agent signed in with a code (VXRD-VVCJ at id.acme.test/activate); answered in acme-prod's browser; the CLI saved its sign-in",
  ]);
});

test("a code only the coding agent's own words quote is never answered", async (t) => {
  const walk = scratchWalk(t);
  let calls = 0;
  const loop = walk.loop({ approveDevice: async () => void (calls += 1) });
  appendFileSync(
    walk.streamPath,
    saidLine(`Open the address and enter the code. ${DEVICE}`),
  );
  await loop.stop();
  assert.equal(calls, 0);
  assert.deepEqual(loop.codes(), []);
});

test("an answered page the CLI never saves counts as unanswered, with the reason", async (t) => {
  const walk = scratchWalk(t);
  const loop = walk.loop({ approveDevice: async () => {} }, { savedMs: 100 });
  appendFileSync(walk.streamPath, printedLine(DEVICE));
  await loop.stop();
  assert.deepEqual(loop.unanswered(), [
    {
      code: "VXRD-VVCJ",
      reason:
        "the device page was answered, and the CLI saved no sign-in within 0.1 s",
    },
  ]);
  assert.match(
    walk.logged[0],
    /^the CLI printed a code \(VXRD-VVCJ at id\.acme\.test\/activate\), which was not answered: /,
  );
});

test("settled() reads the turn's last lines and waits for a code being answered; with none it resolves at once", async (t) => {
  const walk = scratchWalk(t);
  let approve;
  const answering = new Promise((resolve) => (approve = resolve));
  // No poll before settled(): the code is printed in the turn's last chunk.
  const loop = walk.loop(
    { approveDevice: async () => (await answering, walk.saveSignIn()) },
    { pollMs: 60_000 },
  );
  await loop.settled();
  appendFileSync(walk.streamPath, printedLine(DEVICE));
  let done = false;
  const held = loop.settled().then(() => (done = true));
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(
    done,
    false,
    "settled() resolved while the code was still being answered",
  );
  approve();
  await held;
  assert.deepEqual(loop.unanswered(), []);
  await loop.stop();
});

test("a target with no device answer is logged, not thrown, and the code reported unanswered", async (t) => {
  const walk = scratchWalk(t);
  const loop = walk.loop({});
  appendFileSync(walk.streamPath, printedLine(DEVICE));
  await loop.settled();
  await loop.stop();
  assert.deepEqual(loop.unanswered(), [
    { code: "VXRD-VVCJ", reason: "this target does not answer a code" },
  ]);
  assert.deepEqual(walk.logged, [
    "the CLI printed a code (VXRD-VVCJ at id.acme.test/activate), which this target does not answer",
  ]);
  assert.equal(walk.pages.length, 0);
});

test("an address the CLI opened still takes the browser path, answered by consentToCli", async (t) => {
  const walk = scratchWalk(t);
  const consented = [];
  const loop = walk.loop(
    {
      consentToCli: async (page) => void consented.push(page.visited.at(-1)),
      approveDevice: async () => assert.fail("no code was printed"),
    },
    { opened: ["https://id.acme.test/authorize?client_id=cli"] },
  );
  await new Promise((resolve) => setTimeout(resolve, 60));
  await loop.stop();
  assert.deepEqual(consented, ["https://id.acme.test/authorize?client_id=cli"]);
  assert.deepEqual(walk.logged, [
    "the CLI opened id.acme.test; answered in acme-prod's browser, back at the CLI's own page",
  ]);
});

test("the stream is read by whole lines as it grows, a line still being written waiting for its newline", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "door-lines-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "stream.jsonl");
  const read = newLinesReader(path);
  assert.equal(read(), "");
  // The second line stops inside "é", between its two bytes.
  const e = Buffer.from("é");
  writeFileSync(
    path,
    Buffer.concat([Buffer.from('{"a":1}\n{"b":"'), e.subarray(0, 1)]),
  );
  assert.equal(read(), '{"a":1}\n');
  assert.equal(read(), "");
  appendFileSync(path, Buffer.concat([e.subarray(1), Buffer.from('"}\n')]));
  assert.equal(read(), '{"b":"é"}\n');
});
