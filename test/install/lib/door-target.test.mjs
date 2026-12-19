// Holds the door's target seam (lib/door-target.mjs) to what a walk on any
// Stigmer relies on: a deployed target's module is refused, naming each
// missing part, before anything starts; the prompt ends as the console's
// first screen ends it; the coding agent's proof run is read from the
// `stigmer run … -o ndjson` lines its commands printed, a result counting
// only when it answers a call of the tool by id, is no error, and names the
// caller (a model's words, or the call's own input, prove nothing); the
// CLI's sign-in is read on the target's backend; a device code the CLI
// printed is read from what the coding agent's commands printed, never from
// its own words quoting one; the shim keeps the CLI's
// HOME and BROWSER the walk's; a green walk's kept app holds no env file and
// no file holding its key; and the whole walk's spend bound leaves each
// prompt what is left.
// The stream sample is the shape Claude Code 2.1 writes with
// `--output-format stream-json`: a Bash tool_use, then a user event whose
// tool_result carries what the command printed.

import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import {
  cliSignInProblem,
  commandOutputs,
  copyAppSource,
  deployedShim,
  deployedTargetProblems,
  deviceSignIns,
  doorPrompt,
  isAppSource,
  promptBudget,
  printedRunIds,
  proofRunCall,
  runCall,
  streamTranscript,
} from "./door-target.mjs";

const ORDER = '{"id":"1042","customer":"dana@example.com","status":"delivered"}';
const asDeveloper = (result) => /"id":"1042"|^No order 1042\./.test(result);

/** One `stigmer run -o ndjson` event, as a line. */
const event = (fields) => JSON.stringify(fields);
const CALL = event({ type: "agent.mcp_tool_use", id: "mcptoolu_1", name: "look_up_order", mcp_server_name: "order-desk", input: { order_id: "1042" } });
const RESULT = event({ type: "agent.mcp_tool_result", mcp_tool_use_id: "mcptoolu_1", is_error: false, content: [{ type: "text", text: ORDER }] });

/** A coding agent's stream in which one Bash command printed `output`, its tool_result's content in `shape`. */
function streamWith(output, shape = "string") {
  const content = shape === "string" ? output : [{ type: "text", text: output }];
  return [
    event({ type: "system", subtype: "init" }),
    event({ type: "assistant", message: { content: [{ type: "text", text: "Now the proof run." }, { type: "tool_use", id: "toolu_9", name: "Bash", input: { command: "stigmer provider-key list; stigmer run order-helper -o ndjson -m \"Where is order 1042?\"" } }] } }),
    event({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "toolu_9", content }] } }),
    event({ type: "assistant", message: { content: [{ type: "text", text: "It called your look_up_order and got back order 1042." }] } }),
    event({ type: "result", result: "done", total_cost_usd: 0.42 }),
  ].join("\n");
}

const RUN_OUTPUT = ["Provider   State", "Anthropic  ready", event({ type: "session.started" }), CALL, RESULT, event({ type: "agent.message", content: [{ type: "text", text: "Order 1042 was delivered." }] })].join("\n");

test("the proof run is the tool's result answering its call, read from what the run printed", () => {
  assert.equal(proofRunCall(streamWith(RUN_OUTPUT), "look_up_order", asDeveloper), ORDER);
  assert.equal(proofRunCall(streamWith(RUN_OUTPUT, "blocks"), "look_up_order", asDeveloper), ORDER);
  assert.deepEqual(commandOutputs(streamWith(RUN_OUTPUT)), [RUN_OUTPUT]);
});

test("a run with the call removed proves nothing, however the agent describes it", () => {
  const withoutCall = RUN_OUTPUT.replace(`${CALL}\n`, "");
  assert.equal(proofRunCall(streamWith(withoutCall), "look_up_order", asDeveloper), undefined);
  // The model's own words, and the call's input, both name order 1042.
  assert.equal(proofRunCall(streamWith(`It called look_up_order and got ${ORDER}`), "look_up_order", asDeveloper), undefined);
  assert.equal(proofRunCall(streamWith(CALL), "look_up_order", asDeveloper), undefined);
});

test("a result counts only for the tool asked, by id, when it is no error and names the caller", () => {
  const otherTool = RUN_OUTPUT.replace('"name":"look_up_order"', '"name":"list_orders"');
  assert.equal(proofRunCall(streamWith(otherTool), "look_up_order", asDeveloper), undefined);
  const otherId = RUN_OUTPUT.replace('"mcp_tool_use_id":"mcptoolu_1"', '"mcp_tool_use_id":"mcptoolu_2"');
  assert.equal(proofRunCall(streamWith(otherId), "look_up_order", asDeveloper), undefined);
  const errored = RUN_OUTPUT.replace('"is_error":false', '"is_error":true');
  assert.equal(proofRunCall(streamWith(errored), "look_up_order", asDeveloper), undefined);
  const refused = RUN_OUTPUT.replace(ORDER.replaceAll('"', '\\"'), "unauthorized");
  assert.equal(proofRunCall(streamWith(refused), "look_up_order", asDeveloper), undefined);
  const noOrder = RUN_OUTPUT.replace(ORDER.replaceAll('"', '\\"'), "No order 1042.");
  assert.equal(proofRunCall(streamWith(noOrder), "look_up_order", asDeveloper), "No order 1042.");
});

test("a run printed only in part is read back by its id, from what Stigmer recorded", () => {
  // As a coding agent printed it: its own filter cut each line at 420 characters.
  const callLine = event({ id: "run_01m9a84tvgfady1z1f1w2kqdr1.toolu_3", type: "agent.mcp_tool_use", name: "look_up_order", input: { order_id: "1042" } });
  const resultLine = event({ id: "run_01m9a84tvgfady1z1f1w2kqdr1.toolu_3.r", mcp_tool_use_id: "run_01m9a84tvgfady1z1f1w2kqdr1.toolu_3", content: [{ type: "text", text: `${ORDER.slice(0, -1)},"items":[${"x".repeat(400)}]}` }], type: "agent.mcp_tool_result" });
  const cut = [callLine, resultLine].map((line) => line.slice(0, 420)).join("\n");
  assert.equal(proofRunCall(streamWith(cut), "look_up_order", asDeveloper), undefined);
  assert.deepEqual(printedRunIds(streamWith(cut)), ["run_01m9a84tvgfady1z1f1w2kqdr1"]);
  // `stigmer runs logs <id> -o ndjson` prints the same events whole.
  assert.match(wholeRunCall(callLine, resultLine) ?? "", /^\{"id":"1042"/);
  // An id the model only wrote, never a command's output, is not read back.
  assert.deepEqual(printedRunIds(streamWith("no run")), []);
  assert.deepEqual(printedRunIds(streamWith(RUN_OUTPUT).replace("Now the proof run.", "run_01m9a84tvgfady1z1f1w2kqdr9")), []);
});

test("a device code is read from what the CLI printed to the coding agent, never from the agent's words", () => {
  // As a production walk printed it on 2026-12-08 (stigmer/stigmer#3720): a backgrounded
  // `stigmer auth login --device`, its output read back with cat.
  const printed = [
    "To sign in, open https://id.stigmer.ai/activate and enter VXRD-VVCJ",
    "or open https://id.stigmer.ai/activate?user_code=VXRD-VVCJ",
    "The code works for 15 minutes. Waiting...",
  ].join("\n");
  assert.deepEqual(deviceSignIns(streamWith(printed)), [
    { uri: "https://id.stigmer.ai/activate", code: "VXRD-VVCJ", complete: "https://id.stigmer.ai/activate?user_code=VXRD-VVCJ" },
  ]);
  assert.equal(deviceSignIns(streamWith(printed, "blocks"))[0]?.code, "VXRD-VVCJ");
  // The agent's own message quoting a code, with no command printing one.
  const quoted = streamWith("Installed.").replace("Now the proof run.", "To sign in, open https://id.stigmer.ai/activate and enter QRLN-JKDM");
  assert.deepEqual(deviceSignIns(quoted), []);
  assert.deepEqual(deviceSignIns(""), []);
});

/** runCall over whole lines, as the read-back hands them. */
function wholeRunCall(...lines) {
  return runCall(lines.join("\n"), "look_up_order", asDeveloper);
}

test("a deployed target is refused naming each part it lacks", () => {
  const whole = {
    name: "acme-prod",
    apiUrl: "https://api.acme.test",
    consoleUrl: "https://app.acme.test",
    cliBackend: { kind: "default" },
    signUp: async () => "",
    toolsUrl: "https://order-desk.acme.test/mcp",
    cleanup: async () => {},
  };
  assert.deepEqual(deployedTargetProblems(whole), []);
  assert.deepEqual(deployedTargetProblems({ ...whole, cliBackend: { kind: "address", endpoint: "api.acme.test:443" }, consentToCli: async () => {} }), []);
  assert.deepEqual(deployedTargetProblems({ ...whole, approveDevice: async () => {} }), []);
  assert.deepEqual(deployedTargetProblems({ ...whole, approveDevice: "yes" }), ["approveDevice is not a function"]);
  assert.deepEqual(deployedTargetProblems({ ...whole, consoleUrl: "", signUp: undefined, cliBackend: { kind: "address" } }), [
    "no consoleUrl",
    "no signUp(page)",
    'cliBackend is neither { kind: "default" } nor { kind: "address", endpoint }',
  ]);
  assert.deepEqual(deployedTargetProblems(undefined).length, 7);
});

test("the prompt ends as the console's first screen ends it", () => {
  assert.equal(doorPrompt("Set up Stigmer.", { apiUrl: "http://127.0.0.1:7234" }), "Set up Stigmer. Use the Stigmer at http://127.0.0.1:7234.");
  assert.equal(
    doorPrompt("Set up Stigmer.", { apiUrl: "https://api.stigmer.ai", consoleUrl: "https://app.stigmer.ai" }),
    "Set up Stigmer. Use the Stigmer at https://api.stigmer.ai; its console is https://app.stigmer.ai.",
  );
});

test("the CLI's sign-in is read on the target's backend", () => {
  const stage = "backends:\n  door:\n    type: selfhost\n    endpoint: 127.0.0.1:7234\n    oidc_issuer: http://127.0.0.1:9000\n";
  assert.equal(cliSignInProblem(stage, { issuer: "http://127.0.0.1:9000" }), undefined);
  assert.match(cliSignInProblem(stage, { issuer: "http://127.0.0.1:9001" }), /stage's issuer/);
  const cloud = "backends:\n  cloud:\n    type: cloud\n    token: t\n    refresh_token: r\n    oidc_issuer: https://id.acme.test/\ncurrent_backend: cloud\n";
  assert.equal(cliSignInProblem(cloud, { backend: { kind: "default" } }), undefined);
  assert.match(cliSignInProblem(cloud.replace("current_backend: cloud", "current_backend: local"), { backend: { kind: "default" } }), /default backend/);
  assert.match(cliSignInProblem("current_backend: cloud\n", { backend: { kind: "default" } }), /no sign-in/);
  const dev = cloud.replace("    type: cloud\n", "    type: selfhost\n    endpoint: api.dev.acme.test:443\n");
  assert.equal(cliSignInProblem(dev, { backend: { kind: "address", endpoint: "https://api.dev.acme.test" } }), undefined);
  assert.match(cliSignInProblem(dev, { backend: { kind: "address", endpoint: "api.acme.test:443" } }), /no backend at api\.acme\.test/);
});

test("the shim keeps the CLI's HOME and BROWSER the walk's and drops a coding agent's key", () => {
  const shim = deployedShim({ cliHome: "/scratch/cli-home", browser: '"/node" "/scratch/browser-handoff.mjs" "/scratch/browser-opened.txt"', cliCommand: "'/scratch/published-cli/node_modules/.bin/stigmer'" });
  assert.match(shim, /^unset ANTHROPIC_API_KEY CI$/m);
  assert.match(shim, /HOME='\/scratch\/cli-home' BROWSER='"\/node" "\/scratch\/browser-handoff\.mjs" "\/scratch\/browser-opened\.txt"' exec '\/scratch\/published-cli\/node_modules\/\.bin\/stigmer' "\$@"/);
  assert.throws(() => deployedShim({ cliHome: "/it's", browser: "", cliCommand: "" }), /single quote/);
});

test("a green walk's kept app is its own source, with no env file and nothing holding its key", () => {
  const root = mkdtempSync(join(tmpdir(), "door-target-test-"));
  try {
    const app = join(root, "shop");
    for (const dir of ["app/api/stigmer-token", "node_modules/x", ".next", ".git", "stigmer"]) mkdirSync(join(app, dir), { recursive: true });
    const files = {
      "package.json": "{}",
      "app/api/stigmer-token/route.ts": "export const org = 'vf-pr1208';",
      "stigmer/order-helper.yaml": "kind: Agent",
      ".env.local": "STIGMER_API_KEY=stk_secret_value",
      "notes.md": "the key is stk_secret_value",
      "node_modules/x/index.js": "",
      ".next/build": "",
      ".git/HEAD": "",
    };
    for (const [path, text] of Object.entries(files)) writeFileSync(join(app, path), text);
    const to = join(root, "kept");
    const { kept, skipped } = copyAppSource(app, to, ["stk_secret_value", ""]);
    assert.deepEqual(kept, ["app/api/stigmer-token/route.ts", "package.json", "stigmer/order-helper.yaml"]);
    assert.deepEqual(skipped, ["notes.md"]);
    assert.deepEqual(readdirSync(to).sort(), ["app", "package.json", "stigmer"]);
    assert.equal(isAppSource("app/.env.production"), false);
    assert.equal(isAppSource("lib/node_modules/y.js"), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("the whole walk's bound leaves each prompt what is left, never more than the per-prompt bound", () => {
  assert.equal(promptBudget(undefined, 5, 3), 3);
  assert.equal(promptBudget(undefined, 5, undefined), undefined);
  assert.equal(promptBudget(3, 0, undefined), 3);
  assert.equal(promptBudget(3, 2.25, undefined), 0.75);
  assert.equal(promptBudget(3, 0.5, 2), 2);
  assert.equal(promptBudget(3, 4, 2), 0);
});

test("the transcript says what the agent said, ran and got back", () => {
  const transcript = streamTranscript(streamWith(RUN_OUTPUT), { resultChars: 40 });
  assert.match(transcript, /^Claude: Now the proof run\.$/m);
  assert.match(transcript, /^ {2}\$ stigmer provider-key list; stigmer run order-helper -o ndjson/m);
  assert.match(transcript, /^ {4}-> Provider State Anthropic ready \{"type":…$/m);
  assert.match(transcript, /^Claude: It called your look_up_order/m);
});
