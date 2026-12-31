// The first-hour journey's shared acts: what more than one of its steps does
// the same way, kept once (tests/first-hour).
//
// The proof every tool step shares: the step sends a fresh nonce, and the
// tool's RESULT carries it (the fixture's `echo` answers its `text`). On the
// mock the call is scripted with the nonce and the model's own words never
// hold it, so only the tool can have put it there; against a live model the
// message asks for the call with the nonce, and the result is read the same
// way. A screen appearing, or the model saying it called something, is never
// the proof.

import { randomBytes } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Locator, type Page } from "@playwright/test";
import { create } from "@bufbuild/protobuf";
import type { Stigmer } from "@stigmer/client";
import { createNodeClient } from "@stigmer/client/node";
import type { Session } from "@stigmer/apis/ai/stigmer/agentic/session/v1/api_pb";
import { CreateServiceAccountInputSchema } from "@stigmer/apis/ai/stigmer/iam/identityaccount/v1/io_pb";
import { CreateServiceAccountKeyInputSchema } from "@stigmer/apis/ai/stigmer/iam/apikey/v1/io_pb";
import { UpdateOrganizationEmbeddingInputSchema } from "@stigmer/apis/ai/stigmer/tenancy/organization/v1/io_pb";
import { IamRole } from "@stigmer/apis/ai/stigmer/iam/v1/enum_pb";
import { callResult, toolCallRows as timelineRows, turnSummary as timelineSummary } from "@stigmer/test-support/chat-timeline";
import { anthropicText, anthropicToolUses } from "../../fixtures/mock-llm";
import { AGENT, TOOL, TOOL_AS_CALLED, TOOL_SERVER, type Journey } from "../../fixtures/first-hour";
import type { CliResult } from "../cli";
import { BACKEND_PORT } from "../embed-tutorial";
import { MockControl } from "../mock-llm-control";
import { sidePanel } from "../side-panel";
import { expectTextPlaced } from "../text-placement";
import type { JourneyModel, JourneyToolServer } from "./target";

/** Fails naming the command and what it printed, unless it exited 0. */
export function expectCliSucceeded(result: CliResult): void {
  expect(result.status, `\`${result.line}\` exited ${String(result.status)}\nstdout:\n${result.stdout}\nstderr:\n${result.stderr}`).toBe(0);
}

/** A value no screen, script or model could hold before this step made it. */
export function nonce(step: string): string {
  return `${step}-${randomBytes(6).toString("hex")}`;
}

/** What the person asks the agent: the call to `server`'s tool, with the nonce, in words a live model acts on. */
export function askForTheTool(value: string, server: string = TOOL_SERVER): string {
  return `Call the ${TOOL} tool of ${server} with the text "${value}", then say that you did.`;
}

/**
 * Readies the model for one turn that calls the tool with `value`: on the
 * mock, the call (by the name a turn gives it: the plugin's by default) and
 * then a reply that does not repeat the value; a live model needs nothing.
 */
export async function scriptToolCall(model: JourneyModel, value: string, callId: string, toolName: string = TOOL_AS_CALLED): Promise<void> {
  if (model.kind !== "mock") return;
  const control = new MockControl(model.controlUrl);
  await control.reset();
  await control.enqueue(anthropicToolUses([{ toolCallId: callId, toolName, toolInput: { text: value } }]));
  await control.enqueue(anthropicText("Done: the tool answered."));
}

/** Drops whatever the mock still holds, so a step that ended early leaves nothing for the next. */
export async function resetModel(model: JourneyModel): Promise<void> {
  if (model.kind === "mock") await new MockControl(model.controlUrl).reset();
}

/**
 * Lets the turn that called the tool finish on the mock (its script served
 * whole, so no run is left asking for a turn the next step scripts), then
 * clears it. With `served` false the run never reached the model, and the
 * script is cleared at once.
 */
export async function drainModel(model: JourneyModel, served = true): Promise<void> {
  if (model.kind !== "mock") return;
  const control = new MockControl(model.controlUrl);
  if (served) await expect.poll(() => control.remaining(), { timeout: 60_000, message: "the turn takes its whole script" }).toBe(0);
  await control.reset();
}

/**
 * The state the embedding tutorial's earlier pages leave, made through the
 * API as the person: the `report-backend` service account (or `account`,
 * for a second app) with a key of its own, and account creation on in the
 * embedding settings with the member role. Returns the key, the tutorial's
 * STIGMER_API_KEY.
 */
export async function prepareEmbedding(journey: Journey, account = "report-backend"): Promise<string> {
  const person = await journey.asPerson();
  const org = journey.found.org ?? "";
  const created = await person.identityAccount.createServiceAccount(
    create(CreateServiceAccountInputSchema, { org, name: account, role: IamRole.admin }),
  );
  const key = await person.apiKey.createForServiceAccount(
    create(CreateServiceAccountKeyInputSchema, { serviceAccountId: created.metadata?.id ?? "", name: account, neverExpires: true }),
  );
  await person.organization.updateEmbedding(
    create(UpdateOrganizationEmbeddingInputSchema, { orgId: org, embedding: { createAccountsOnSignIn: true, signInRole: IamRole.member } }),
  );
  const apiKey = key.spec?.keyHash ?? "";
  expect(apiKey, "the service account's key").not.toBe("");
  return apiKey;
}

/**
 * The CLI line that signs in through the browser (`stigmer auth login`):
 * each address it opens is opened in the person's browser, where their
 * console session is, and answered as the target's login page asks, until
 * it hands the CLI its sign-in at the CLI's own loopback address, whose page
 * then says the person is signed in. That page is the CLI's own HTML, not a
 * kit view, so its text placement is measured here, where a browser is on it.
 */
export async function signInFromCli(journey: Journey, line: string): Promise<CliResult> {
  return journey.cli.line(line, {
    timeoutMs: 120_000,
    onBrowser: async (url) => {
      const login = await journey.context.newPage();
      try {
        await login.goto(url);
        await journey.target.consentToCli?.(login);
        await login.waitForURL((at) => at.hostname === "127.0.0.1" || at.hostname === "localhost", { timeout: 60_000 });
        // The CLI answers its own page only once the sign-in is saved, so it
        // says signed in, never before (client-apps/cli/src/auth/pages.ts).
        await expect(login.getByRole("heading", { name: "You're signed in to the Stigmer CLI" })).toBeVisible();
        await expectTextPlaced(login);
      } finally {
        await login.close();
      }
    },
  });
}

/**
 * Adds the tool server as the console adds one ("Add MCP server": a plugin
 * of that one server, named for it), and waits for its page to offer the
 * sign-in its install found it needs. The dialog and the plugin's page are
 * each measured for text placement once drawn.
 */
export async function addToolServer(page: Page, toolServer: JourneyToolServer): Promise<void> {
  await page.goto("/library/plugins?add=mcp-server");
  const add = page.getByRole("dialog", { name: "Add MCP server" });
  await expect(add).toBeVisible({ timeout: 30_000 });
  await expectTextPlaced(page);
  await add.getByLabel("Name").fill(TOOL_SERVER);
  await add.getByLabel("URL").fill(toolServer.mcpUrl);
  await add.getByRole("button", { name: "Add", exact: true }).click();
  await page.waitForURL(new RegExp(`/library/plugins/[^/]+/${TOOL_SERVER}$`), { timeout: 60_000 });
  await expect(page.getByRole("button", { name: `Sign in to ${TOOL_SERVER}`, exact: true })).toBeVisible({ timeout: 30_000 });
  await expectTextPlaced(page);
}

/**
 * Lists the plugin in the agent's file and applies it again, as a developer
 * does from their editor: `plugins:` under `spec:`, and, when only an agent
 * with a computer reaches the tool server (one on this machine), the
 * computer it needs.
 */
export async function listPluginInAgentFile(journey: Journey, toolServer: JourneyToolServer): Promise<void> {
  const file = join(journey.cli.workDir, `${AGENT}.yaml`);
  const before = readFileSync(file, "utf8");
  expect(before, `${AGENT}.yaml is the quickstart's, with its spec last`).toMatch(/^spec:\n/m);
  const lines = [
    "  plugins:",
    "    - kind: plugin",
    `      slug: ${TOOL_SERVER}`,
    ...(toolServer.reach === "loopback" ? ["  computer: COMPUTER_REQUIRED"] : []),
  ];
  writeFileSync(file, `${before.trimEnd()}\n${lines.join("\n")}\n`);
  expectCliSucceeded(await journey.cli.line(`stigmer apply -f ${AGENT}.yaml`));
}

/**
 * The journey's tool server also plays an app's own tool server and its
 * users' identity provider, on the same origin (the OAuth MCP fixture's
 * host posture, test/conformance/src/harness/mcp-server.ts
 * `serveHostTokens`): its issuer gives a user a short-lived token, and its
 * MCP surface serves the echoes to those tokens alone, each result naming
 * the token's user and id ("<text> (as <user>, token <id>)").
 */
export interface HostToolServer {
  /** The MCP server's URL, as an agent's file names it. */
  readonly mcpUrl: string;
  /** `POST` `{ "user": id }` here answers `{ token }`. */
  readonly tokenUrl: string;
}

/** The host surface beside the journey's tool server, on its origin. */
export function hostToolServerOf(toolServer: JourneyToolServer): HostToolServer {
  const origin = new URL(toolServer.mcpUrl).origin;
  return { mcpUrl: `${origin}/host/mcp`, tokenUrl: `${origin}/host/token` };
}

/** A tool-call row of the kit's conversation timeline (test/support's chat-timeline.ts holds the marker). */
export function toolCallRows(scope: Page | Locator): Locator {
  return timelineRows(scope) as Locator;
}

/**
 * Waits for the conversation to show the tool's call whose result carries
 * `value`: the row of the call, opened to what it returned. The model's
 * own reply is never read.
 */
export async function expectToolResultInTimeline(scope: Page | Locator, value: string, timeout = 120_000): Promise<void> {
  // A finished turn keeps its calls one click away, under "How it got there";
  // the rows are read once the turn has finished, so none re-renders under
  // the click.
  const howItGotThere = turnSummary(scope);
  await expect(howItGotThere, `the turn finishes having used a tool`).toBeVisible({ timeout });
  if ((await howItGotThere.getAttribute("aria-expanded")) !== "true") await howItGotThere.click({ timeout: 30_000 });
  const row = toolCallRows(scope).filter({ hasText: TOOL }).first();
  await expect(row, `a call to ${TOOL} shows in the conversation`).toBeVisible({ timeout: 30_000 });
  await row.click({ timeout: 30_000 });
  // The opened row lists the call's input and what the tool returned, each
  // under its own term; the input holds the nonce too, so only the term
  // `result` is read.
  const result = callResult(row) as Locator;
  await expect(result, `the ${TOOL} call's result carries the step's nonce`).toContainText(value, { timeout: 30_000 });
}

/** The line a finished turn that used tools leads its work with ("How it got there: used 1 tool"). */
export function turnSummary(scope: Page | Locator): Locator {
  return timelineSummary(scope) as Locator;
}

/** A conversation's id in a console address (`/sessions/<id>`). */
const SESSION_ADDRESS = /\/sessions\/(ses_[^/?#]+)/;

/**
 * Waits for a send in the side panel to start a conversation (the panel's
 * Open as a page moves to the conversation's address) and returns its id;
 * a send the console refuses fails naming what it said, a notice or the
 * panel's own alert, never a timeout on the link.
 */
export async function expectConversationStarted(page: Page): Promise<string> {
  const panel = sidePanel(page);
  const link = panel.getByRole("link", { name: "Open as a page" });
  const notice = page.locator("[data-sonner-toast]").or(panel.getByRole("alert")).first();
  const started = expect(link)
    .toHaveAttribute("href", SESSION_ADDRESS, { timeout: 60_000 })
    .then(async () => ({ sessionId: SESSION_ADDRESS.exec((await link.getAttribute("href")) ?? "")?.[1] ?? "" }));
  const refused = notice.waitFor({ state: "visible", timeout: 60_000 }).then(async () => (await notice.innerText()).trim());
  const outcome = await Promise.race([started, refused.catch(() => new Promise<never>(() => undefined))]);
  if (typeof outcome === "string") throw new Error(`the console did not start the conversation; it said: ${outcome}`);
  return outcome.sessionId;
}

/** One event of `stigmer run -o ndjson`, as far as a tool step reads it. */
export interface RunEvent {
  readonly type?: string;
  readonly id?: string;
  readonly name?: string;
  readonly mcp_server_name?: string;
  readonly mcp_tool_use_id?: string;
  readonly content?: readonly { readonly type?: string; readonly text?: string }[];
}

/**
 * The run's tool results that answer a call to the tool `toolAsCalled`
 * names (`mcp__<server>__<tool>`) and carry `value`: an
 * `agent.mcp_tool_result` whose `mcp_tool_use_id` names an
 * `agent.mcp_tool_use` of that tool on that server, its text holding the
 * value. The call's own input holds the value too, so it is never read.
 */
export function toolResults(ndjson: string, value: string, toolAsCalled: string = TOOL_AS_CALLED): RunEvent[] {
  const events = ndjson
    .split("\n")
    .filter((line) => line.trim().startsWith("{"))
    .map((line) => JSON.parse(line) as RunEvent);
  const server = toolAsCalled.slice("mcp__".length, -`__${TOOL}`.length);
  const calls = new Set(
    events.filter((event) => event.type === "agent.mcp_tool_use" && event.name === TOOL && event.mcp_server_name === server).map((event) => event.id),
  );
  return events.filter(
    (event) =>
      event.type === "agent.mcp_tool_result" &&
      calls.has(event.mcp_tool_use_id) &&
      (event.content ?? []).some((part) => part.type === "text" && (part.text ?? "").includes(value)),
  );
}

/** The agent a step's conversations must run: its slug, for the failure's words, and its id, which a conversation records. */
export interface JourneyAgent {
  readonly slug: string;
  readonly id: string;
}

/** The agent `slug` in the person's organization, read as the person. */
export async function journeyAgent(journey: Journey, slug: string = AGENT): Promise<JourneyAgent> {
  const person = await journey.asPerson();
  const agent = await person.agent.getByReference({ org: journey.found.org ?? "", slug });
  const id = agent.metadata?.id ?? "";
  expect(id, `the agent ${slug} the step talks to`).not.toBe("");
  return { slug, id };
}

/**
 * Clicks Send once the launcher frees it. A Send it keeps held fails
 * naming the line under the box that says why (the agent still loading,
 * a setup to finish, an error), never a timeout further on.
 */
export async function sendWhenFree(scope: Page | Locator, timeout = 60_000): Promise<void> {
  const send = scope.getByRole("button", { name: "Send message" });
  try {
    await expect(send).toBeEnabled({ timeout });
  } catch (error) {
    const held = await send.evaluate((button) =>
      (button.getAttribute("aria-describedby") ?? "")
        .split(/\s+/)
        .map((id) => document.getElementById(id)?.textContent ?? "")
        .join(" ")
        .trim(),
    );
    throw new Error(held === "" ? "Send stayed disabled, with no line saying why" : `Send stayed held: "${held}"`, { cause: error });
  }
  await send.click();
}

/**
 * Fails unless `session` runs `agent`. A conversation started without its
 * agent is answered by the default assistant, which has none of the
 * agent's tools: named as that, never left to a timeout on the tool call.
 */
function expectRunsAgent(session: Session, agent: JourneyAgent): void {
  const id = session.status?.agentId ?? "";
  const which = session.metadata?.id ?? "the conversation";
  if (id === "") throw new Error(`${which}: the conversation started without its agent (${agent.slug}); the default assistant answers it`);
  expect(id, `${which} runs ${agent.slug}`).toBe(agent.id);
}

/** Fails unless the conversation `sessionId` runs `agent`, read as the person. */
export async function expectConversationOfAgent(journey: Journey, sessionId: string, agent: JourneyAgent): Promise<void> {
  expectRunsAgent(await (await journey.asPerson()).session.get(sessionId), agent);
}

/** The ids of the conversations `user` holds in `org`. */
export async function conversationIds(user: Stigmer, org: string): Promise<ReadonlySet<string>> {
  return new Set((await user.session.list({ org, pageSize: 100 })).entries.map((session) => session.metadata?.id ?? ""));
}

/**
 * Fails unless every conversation `user` holds in `org` beyond `before`
 * runs `agent`, once the send has started at least one: an app's user,
 * whose conversations the person does not hold.
 */
export async function expectConversationsOfAgent(
  user: Stigmer,
  org: string,
  agent: JourneyAgent,
  before: ReadonlySet<string> = new Set(),
  timeout = 60_000,
): Promise<void> {
  let started: Session[] = [];
  await expect
    .poll(
      async () => {
        started = (await user.session.list({ org, pageSize: 100 })).entries.filter((session) => !before.has(session.metadata?.id ?? ""));
        return started.length;
      },
      { timeout, message: "the send started a conversation" },
    )
    .toBeGreaterThan(0);
  for (const session of started) expectRunsAgent(session, agent);
}

/**
 * A client as the tutorial app's user, on the Stigmer token its backend
 * mints: the tutorial's one user, or `user` when the app names its users
 * (`?user=`).
 */
export async function appUserClient(apiUrl: string, user?: { readonly id: string }): Promise<Stigmer> {
  const query = user === undefined ? "" : `?user=${user.id}`;
  const minted = await fetch(`http://localhost:${BACKEND_PORT}/api/stigmer-token${query}`);
  expect(minted.ok, "the app's backend mints its user's token").toBe(true);
  const { accessToken } = (await minted.json()) as { accessToken: string };
  return createNodeClient({ baseUrl: apiUrl, getAccessToken: () => accessToken });
}
