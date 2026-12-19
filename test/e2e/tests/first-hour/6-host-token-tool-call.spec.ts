// A developer's first hour, step six: an app whose users are already signed
// in to it hands each user's own token to its own tool server, and the chat
// never asks them to sign in a second time.
//
// What it proves: the developer gives a third agent the app's own tool
// server, written into the agent's file by its address alone; the server
// takes only the tokens the app's own identity provider gave its users, and
// answers anything else with an OAuth challenge, as a server fronted by its
// own login does, so `stigmer apply` says it signs in and, without the
// app's tokens, the chat offers "Sign in" (a login Stigmer cannot finish
// for this app). A server written with `Authorization: Bearer ${VAR}` is
// never asked and never offers one; its login at the address fills the
// variable the same way, which the server's resolver tests and the
// runner-as-subject conformance arm hold. The tutorial's app
// passes `AgentChat` a `toolTokens` function for that server, which fetches
// the signed-in user's token from the app's own backend. Then:
//   - the chat offers its user no sign-in;
//   - the user's message calls the tool as them: the tool's result names
//     them and the very token the page fetched for that send;
//   - another user of the same app, in another browser, calls it as
//     themselves, never as the first;
//   - an answer to an approval sends the user's token as it is then: the
//     resumed call carries the token fetched for the approval, not the one
//     fetched for the message;
//   - no token the page fetched is anywhere but sealed in its user's own
//     My vault: not in the conversations' events (a message sent while a
//     turn works, kept in the conversation's queue, included) nor their
//     runs, read through the API as each user; the vault answers the login
//     without its token; and on the local stack with its logs on
//     (STIGMER_E2E_DIAG=1), not in the server's or the runner's log.
//
// The app plays its own sign-in: the page's `?user=` says who is signed in,
// and the backend mints that user's Stigmer token and fetches their tool
// token from the tool server's identity provider (the journey's tool server
// plays both, helpers/first-hour/steps.ts `hostToolServerOf`), as a host's
// backend would from its own. Those are the reader's own edits to the
// tutorial's two files; the rest is the page as written.
//
// Each user's first message is followed by a read of the conversation it
// started, as that user: one started without the agent fails naming that,
// before the tool's result is awaited (stigmer/stigmer#3550).
//
// Dana's chat and Omar's under `#root` are each measured for text placement
// once their tool call is drawn (helpers/text-placement.ts).
//
// Stack shape: as the first step (tests/first-hour/1-sign-up-to-an-agent.spec.ts).
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Locator, Page } from "@playwright/test";
import { callResult } from "@stigmer/test-support/chat-timeline";
import type { Stigmer } from "@stigmer/client";
import { TOOL, expect, journeySkipReason, test } from "../../fixtures/first-hour";
import { diagEnabled, diagLogPath } from "../../fixtures/diag";
import { anthropicText, anthropicToolUses } from "../../fixtures/mock-llm";
import { APP_PORT, packKit, runTutorial, type TutorialRun } from "../../helpers/embed-tutorial";
import { expectTextPlaced } from "../../helpers/text-placement";
import { MockControl } from "../../helpers/mock-llm-control";
import {
  appUserClient,
  conversationIds,
  drainModel,
  expectCliSucceeded,
  expectConversationsOfAgent,
  hostToolServerOf,
  journeyAgent,
  nonce,
  prepareEmbedding,
  toolCallRows,
  turnSummary,
  type HostToolServer,
} from "../../helpers/first-hour/steps";

/** The third agent, whose file names the app's own tool server. */
const HOST_AGENT = "ledger-concierge";
/** The server's name in that agent's file: a turn calls its tools mcp__<name>__<tool>. */
const HOST_SERVER = "acme-tools";
/** The login the server's sign-in slot asks for, as a run names it when it is missing. */
const LOGIN_KEY = "ACME_TOOLS_ACCESS_TOKEN";
/** The tool the approval default asks before (the fixture marks it destructive). */
const GATED_TOOL = "echo_destructive";
/** The app's two users, as its own sign-in names them. */
const DANA = { id: "user_123", email: "dana@example.com", name: "Dana" };
const OMAR = { id: "user_456", email: "omar@example.com", name: "Omar" };

/** The user and id a fixture token names (the middle part of its JWT shape). */
function claimsOf(token: string): { readonly sub: string; readonly jti: string } {
  const [, claims = ""] = token.split(".");
  return JSON.parse(Buffer.from(claims, "base64url").toString("utf8")) as { sub: string; jti: string };
}

/** What the fixture's echo answers on the host surface for `text`, called with `token`. */
function echoedAs(text: string, token: string): string {
  const { sub, jti } = claimsOf(token);
  return `${text} (as ${sub}, token ${jti})`;
}

/** Anything a read answers, as text, bytes included, so a token in any field is found. */
function dump(value: unknown): string {
  return JSON.stringify(value, (_key, field: unknown) =>
    typeof field === "bigint" ? field.toString() : field instanceof Uint8Array ? Buffer.from(field).toString("latin1") : field,
  );
}

/**
 * The reader's edits to the tutorial's files: the agent's name; their own
 * sign-in (the page's `?user=`) in the backend, which also hands the page
 * its user's tool token; and the chat's `toolTokens`. Each edit fails
 * naming its file when the page's text moved, so a page change never
 * silently drops one.
 */
function hostAppEdits(host: HostToolServer): (path: string, content: string) => string {
  const replaced = (path: string, content: string, from: string | RegExp, to: string): string => {
    const next = content.replace(from, to);
    if (next === content) throw new Error(`the tutorial's ${path} no longer holds ${String(from)}; the step's edit of it must follow the page`);
    return next;
  };
  return (path, content) => {
    if (path.endsWith("App.tsx")) {
      let app = replaced(path, content, 'fetch("/api/stigmer-token")', 'fetch(`/api/stigmer-token${location.search}`)');
      app = replaced(
        path,
        app,
        /<AgentChat agent=\{`\$\{org\}\/variance-reporter`\} \/>/,
        [
          `<AgentChat`,
          `          agent={\`\${org}/${HOST_AGENT}\`}`,
          `          toolTokens={{`,
          `            ${JSON.stringify(host.mcpUrl)}: async () => {`,
          `              const res = await fetch(\`/api/tool-token\${location.search}\`);`,
          `              return (await res.json()).token;`,
          `            },`,
          `          }}`,
          `        />`,
        ].join("\n"),
      );
      return app;
    }
    if (path.endsWith("server.ts")) {
      let server = replaced(
        path,
        content,
        'if (req.url !== "/api/stigmer-token") {',
        [
          `// Your product's own sign-in says who this request is from: here, the page's ?user=.`,
          `  const users: Record<string, { id: string; email: string; name: string }> = ${JSON.stringify({ [DANA.id]: DANA, [OMAR.id]: OMAR })};`,
          `  const url = new URL(req.url ?? "/", "http://localhost");`,
          `  const user = users[url.searchParams.get("user") ?? ""] ?? users.${DANA.id};`,
          `  if (url.pathname === "/api/tool-token") {`,
          `    // The user's token for the app's own tool server, from the app's own identity provider.`,
          `    const issued = await fetch(${JSON.stringify(host.tokenUrl)}, { method: "POST", body: JSON.stringify({ user: user.id }) });`,
          `    res.writeHead(issued.status, { "content-type": "application/json", "cache-control": "no-store" });`,
          `    res.end(await issued.text());`,
          `    return;`,
          `  }`,
          `  if (url.pathname !== "/api/stigmer-token") {`,
        ].join("\n"),
      );
      server = replaced(path, server, /\n\s*\/\/ Your product's own sign-in says who this request is from\.\n\s*const user = \{[^}]*\};/, "");
      return server;
    }
    return content;
  };
}

/** Sends `text` from the chat's composer, again while the agent is still loading, as a person does. */
async function send(app: Page, text: string): Promise<void> {
  await app.getByRole("textbox").first().fill(text);
  const stillLoading = app.getByText("This agent is still loading. Please try again in a moment.");
  for (let attempt = 1; ; attempt++) {
    await app.getByRole("button", { name: "Send message" }).click({ timeout: 30_000 });
    if (!(await stillLoading.isVisible({ timeout: 3_000 }).catch(() => false))) return;
    expect(attempt, "the agent finishes loading within a minute").toBeLessThan(20);
    await app.waitForTimeout(3_000);
  }
}

/**
 * What the last finished turn's call of `tool` with `value` returned: its
 * row under "How it got there", opened. The model's own reply is never read.
 */
async function resultOfCall(app: Page, tool: string, value: string): Promise<string> {
  const howItGotThere = turnSummary(app);
  await expect(howItGotThere, "the turn finishes having used a tool").toBeVisible({ timeout: 120_000 });
  if ((await howItGotThere.getAttribute("aria-expanded")) !== "true") await howItGotThere.click({ timeout: 30_000 });
  // The row names the tool as people read it ("Echo destructive"); the
  // step's nonce, in its input, is what tells this call from every other.
  const row = toolCallRows(app).filter({ hasText: value }).last();
  await expect(row, `the call of ${tool} with ${value} shows in the conversation`).toBeVisible({ timeout: 30_000 });
  await row.click({ timeout: 30_000 });
  const result = callResult(row) as Locator;
  await expect(result, `the ${tool} call answered`).toContainText(value, { timeout: 30_000 });
  return (await result.textContent()) ?? "";
}

/** What the person asks the agent: a call of `tool` with `value`, in words a live model acts on. */
function askFor(tool: string, value: string): string {
  return `Call the ${tool} tool of ${HOST_SERVER} with the text "${value}", then say that you did.`;
}

/** Readies the mock for one turn that calls `tool` with `value`; then, when given, holds its reply `holdMs`, and answers one more message. */
async function scriptCall(control: MockControl | null, tool: string, value: string, opts: { holdMs?: number; then?: string } = {}): Promise<void> {
  if (control === null) return;
  await control.reset();
  await control.enqueue(anthropicToolUses([{ toolCallId: `call_${value}`, toolName: `mcp__${HOST_SERVER}__${tool}`, toolInput: { text: value } }]));
  await control.enqueue(anthropicText("Done: the tool answered."), opts.holdMs ?? 0);
  if (opts.then !== undefined) await control.enqueue(anthropicText(opts.then));
}

/** The app's page for `user`, with every tool token its backend handed the page collected in order. */
async function openApp(page: Page, user: { readonly id: string }): Promise<Promise<string>[]> {
  const fetched: Promise<string>[] = [];
  page.on("response", (response) => {
    if (new URL(response.url()).pathname !== "/api/tool-token" || !response.ok()) return;
    fetched.push(response.json().then((body: { token: string }) => body.token));
  });
  await page.goto(`http://localhost:${APP_PORT}/?user=${user.id}`);
  await expect(page.getByRole("textbox").first(), "the chat is drawn").toBeVisible({ timeout: 60_000 });
  return fetched;
}

/** Every event and run of every conversation `user` holds in `org`, as one text. */
async function everythingKeptFor(user: Stigmer, org: string): Promise<string> {
  const sessions = await user.session.list({ org, pageSize: 100 });
  const kept: string[] = [];
  for (const session of sessions.entries) {
    const id = session.metadata?.id ?? "";
    kept.push(dump(session), dump(await user.session.listEvents({ sessionId: id, pageSize: 1000 })), dump(await user.run.listBySession({ sessionId: id, pageSize: 100 })));
  }
  expect(sessions.entries.length, "the user holds the conversations the step had").toBeGreaterThan(0);
  return kept.join("\n");
}

test.describe("an app's signed-in users reach its own tool server with their own tokens", () => {
  test.skip(journeySkipReason() !== null, journeySkipReason() ?? "");
  test.describe.configure({ mode: "serial", timeout: 900_000 });

  let tutorial: TutorialRun | null = null;
  let folder = "";

  test.afterAll(() => {
    tutorial?.stop();
    if (folder !== "") rmSync(folder, { recursive: true, force: true });
  });

  test("the app hands each user's token to the chat, which never asks them to sign in, and the tool runs as that user", async ({ journey, browser }) => {
    journey.require("host-token-tool-call");
    const { target, cli } = journey;
    const org = journey.found.org ?? "";
    const toolServer = journey.found.toolServer;
    expect(toolServer, "the tool server the console step added").toBeDefined();
    const host = hostToolServerOf(toolServer!);
    const mock = target.model.kind === "mock" ? new MockControl(target.model.controlUrl) : null;

    await test.step("the developer gives a third agent the app's own tool server, which takes the app's users' tokens", async () => {
      const lines = [
        "apiVersion: agentic.stigmer.ai/v1",
        "kind: Agent",
        "metadata:",
        `  name: ${HOST_AGENT}`,
        "spec:",
        "  description: Answers with the app's own tools, as the app's user.",
        "  instructions: |",
        "    You help the app's users with the app's own tools. When asked to",
        "    call a tool, call it with exactly the text you were given.",
        "  mcp_servers:",
        `    - name: ${HOST_SERVER}`,
        `      url: ${host.mcpUrl}`,
        ...(toolServer!.reach === "loopback" ? ["  computer: COMPUTER_REQUIRED"] : []),
      ];
      writeFileSync(join(cli.workDir, `${HOST_AGENT}.yaml`), `${lines.join("\n")}\n`);
      const applied = await cli.line(`stigmer apply -f ${HOST_AGENT}.yaml`);
      expectCliSucceeded(applied);
      expect(`${applied.stdout}\n${applied.stderr}`, "the server is fronted by a login, as apply says").toContain(`${HOST_SERVER} signs in`);
    });

    await test.step("the tutorial's app hands the chat its user's tool token", async () => {
      const apiKey = await prepareEmbedding(journey, "report-backend-host-tools");
      folder = mkdtempSync(join(tmpdir(), "stigmer-first-hour-host-tokens-"));
      const kit =
        target.packages.kind === "checkout"
          ? packKit(join(folder, "tarballs"))
          : { version: target.packages.version, ...(target.packages.registry === undefined ? {} : { registry: target.packages.registry }) };
      tutorial = await runTutorial(join(folder, "reader"), kit, { apiUrl: target.apiUrl, apiKey, org }, undefined, hostAppEdits(host));
    });

    const danaContext = await browser.newContext();
    const omarContext = await browser.newContext();
    const fetchedFor = new Map<string, Promise<string>[]>();
    try {
      const dana = await danaContext.newPage();
      const omar = await omarContext.newPage();

      await test.step("Dana's chat offers her no sign-in, and her message calls the tool as her", async () => {
        const fetched = await openApp(dana, DANA);
        fetchedFor.set(DANA.id, fetched);
        const value = nonce("host-token");
        const agent = await journeyAgent(journey, HOST_AGENT);
        const user = await appUserClient(target.apiUrl, DANA);
        const before = await conversationIds(user, org);
        await scriptCall(mock, TOOL, value);
        await send(dana, askFor(TOOL, value));
        await expectConversationsOfAgent(user, org, agent, before);
        const result = await resultOfCall(dana, TOOL, value);
        expect(fetched.length, "the page fetched Dana's token for the send").toBe(1);
        expect(result, "the tool ran as Dana, on the token fetched for her message").toContain(echoedAs(value, await fetched[0]!));
        await expect(dana.getByRole("button", { name: /^Sign in/ }), "no sign-in is offered").toHaveCount(0);
        await expect(dana.getByText(new RegExp(`needs ${LOGIN_KEY}`)), "the message is never refused for the login").toHaveCount(0);
        await drainModel(target.model);
        await expectTextPlaced(dana, "#root");
      });

      await test.step("Omar, signed in to the same app, calls it as himself, and a message he sends while the turn works waits in its queue", async () => {
        const fetched = await openApp(omar, OMAR);
        fetchedFor.set(OMAR.id, fetched);
        const value = nonce("host-token-omar");
        const user = await appUserClient(target.apiUrl, OMAR);
        const before = await conversationIds(user, org);
        // On the mock, the turn's reply is held while Omar sends a second
        // message, which waits in the conversation's queue and is read by
        // the turn's next step; a live model's turn may end first, and the
        // second message then starts a turn of its own.
        await scriptCall(mock, TOOL, value, { holdMs: 8_000, then: "You're welcome." });
        await send(omar, askFor(TOOL, value));
        await expectConversationsOfAgent(user, org, await journeyAgent(journey, HOST_AGENT), before);
        if (mock !== null) {
          await expect.poll(() => mock.remaining(), { timeout: 60_000, message: "the turn called the tool and waits on its reply" }).toBe(1);
        }
        await send(omar, "Thanks!");
        const result = await resultOfCall(omar, TOOL, value);
        expect(result, "the tool ran as Omar, never as Dana").toContain(echoedAs(value, await fetched[0]!));
        expect(result).not.toContain(DANA.id);
        await expect(omar.getByRole("button", { name: /^Sign in/ })).toHaveCount(0);
        await drainModel(target.model);
        await expectTextPlaced(omar, "#root");
      });

      await test.step("Dana's answer to an approval sends her token as it is then, not as it was at her message", async () => {
        const fetched = fetchedFor.get(DANA.id)!;
        const value = nonce("host-token-gated");
        await scriptCall(mock, GATED_TOOL, value);
        await send(dana, askFor(GATED_TOOL, value));
        const allow = dana.getByRole("button", { name: "Allow", exact: true });
        await expect(allow, "the gated call waits for Dana's answer").toBeVisible({ timeout: 120_000 });
        const atMessage = fetched.length;
        await allow.click();
        const result = await resultOfCall(dana, GATED_TOOL, value);
        expect(fetched.length, "the page fetched Dana's token again for her answer").toBe(atMessage + 1);
        const forMessage = await fetched[atMessage - 1]!;
        const forAnswer = await fetched[atMessage]!;
        expect(claimsOf(forAnswer).jti).not.toBe(claimsOf(forMessage).jti);
        expect(result, "the resumed call carried the token fetched for the answer").toContain(echoedAs(value, forAnswer));
        await drainModel(target.model);
      });

      await test.step("no token is kept anywhere but sealed in its user's own My vault", async () => {
        const logs = diagEnabled() ? ["server", "runner"].map((name) => readFileSync(diagLogPath(name), "utf8")) : [];
        if (logs.length === 0) test.info().annotations.push({ type: "logs", description: "the stack's logs are read only with STIGMER_E2E_DIAG=1" });
        for (const user of [DANA, OMAR]) {
          const tokens = await Promise.all(fetchedFor.get(user.id)!);
          const client = await appUserClient(target.apiUrl, user);
          const kept = await everythingKeptFor(client, org);
          const vault = await client.vault.getMine({ org });
          expect(Object.keys(vault.spec?.connections ?? {}), `${user.name}'s My vault holds the login at the server's address`).toContain(host.mcpUrl);
          for (const token of tokens) {
            expect(kept.includes(token), `${user.name}'s token is in no event or run of theirs`).toBe(false);
            expect(dump(vault).includes(token), `${user.name}'s My vault answers the login without its token`).toBe(false);
            for (const log of logs) expect(log.includes(token), "no log line carries the token").toBe(false);
          }
        }
      });
    } finally {
      await Promise.all([danaContext.close(), omarContext.close()]);
    }
    journey.reach("host-token-tool-call");
  });
});
