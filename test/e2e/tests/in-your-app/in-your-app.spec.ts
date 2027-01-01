// CON-10 end to end: a scratch app built from exactly what the agent page's
// Where it runs → In your app hands over shows the agent's chat, and the
// console says when the app's first user arrived.
//
// On the open-source server that signs its callers in, with the mock model:
// the console's owner opens the variance reporter's In your app (its old
// `?tab=in-app` link, which lands on Where it runs → In your app) on a
// fresh organization (no admin service account, account creation off, no
// app user), picks Node, makes the service account there (its key read from
// the settings file the page hands over while the key is on screen), turns
// account creation on there, and copies the route, the chat and the page
// that tries it from the page's own code blocks. A Vite app is built from
// that text alone (test/e2e/helpers/embed-tutorial.ts `runHandedOverApp`),
// its route started with the run line its own comment names, which reads
// the handed-over .env (the key, and STIGMER_DEV_USER set to the person the
// app signs in). The chat is bare, as handed over: a person in the app has a
// message box and Send, none of the developer's controls (the mode toggle,
// the model picker, folders and repositories, attaching files, the settings
// menu). They send, and see the report among what the turn made.
// Back in the console, the tab's last row names that person, and the
// dashboard's card marks "Put it in your app" done.
//
// Then Next.js: the owner picks it, makes another service account, and
// copies the one install line and every block the tab hands over (the
// route, the chat, the page, and the `.env.local` that holds the key and
// the development user) at the paths the tab names them by. A stock
// create-next-app is built from exactly that (`runHandedOverNextApp`), with
// nothing about Stigmer in its environment. Opened at /agent in a browser
// whose system is dark, on the template's own near-black page, the chat is
// as bare and stays light, the look the handover writes (stigmer/stigmer#3627:
// it cannot see the app, and the setup guide sets an app's own mode), and its
// first-message heading and the agent's answer read at 4.5:1 or better
// against what is painted behind them. The answer is longer than the page:
// the chat stays as tall as the page's box and the answer scrolls inside it.
//
// Then the same files in an app that already exists (helpers/existing-app.ts:
// Tailwind 3, its own sign-in, a top bar over an area that clips), with the
// two edits the setup guide has a developer make. It builds; its token route
// answers nobody without a session the app signed; and a person who signs in
// through the app's own form reads a long answer to its end and back with the
// mouse wheel, the message box in view throughout.
//
// In that app a reload shows the same conversation; New conversation gives an
// empty box, and the next conversation is the one a reload shows then. When
// another person signs in on the same tab they get a new chat, never the last
// person's. And with the agent moved to a Gemini model nothing here can run,
// they read one plain sentence, while the browser console tells the developer
// it is Google's key that is missing (stigmer/stigmer#4011, #4012).
//
// The agent is applied over the API, as the embedding tutorial applies it:
// the console's own way of making one is the first question's, proven
// elsewhere. Stack shape: STIGMER_E2E_OIDC=1 and STIGMER_E2E_MOCK_LLM=1
// (`make test-e2e-console-login`). Its project runs after console-login
// and before embed-tutorial (playwright.config.ts): the tutorial turns
// account creation on and signs a person in through its own backend, which
// would leave nothing here to wait for.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, expect, type BrowserContext, type Page } from "@playwright/test";
import { create } from "@bufbuild/protobuf";
import { createNodeClient } from "@stigmer/client/node";
import { parseManifest } from "@stigmer/client";
import { ListMyOrganizationsInputSchema } from "@stigmer/apis/ai/stigmer/tenancy/organization/v1/io_pb";
import { OIDC_STACK } from "../../fixtures/oidc";
import { MockControl, getMockControlUrl } from "../../helpers/approval";
import { anthropicText, anthropicToolUses } from "../../fixtures/mock-llm";
import {
  APP_PORT,
  NEXT_APP_PORT,
  contrastOf,
  packKit,
  quickstartFile,
  runHandedOverApp,
  runHandedOverNextApp,
  type TutorialRun,
} from "../../helpers/embed-tutorial";
import {
  EXISTING_APP,
  EXISTING_APP_COOKIE,
  EXISTING_APP_NEXT_PERSON,
  EXISTING_APP_PAGE,
  EXISTING_APP_PERSON,
  wireChat,
} from "../../helpers/existing-app";

const API_PORT = process.env.STIGMER_E2E_API_PORT ?? "7234";
const API_URL = `http://localhost:${API_PORT}`;
const mockUrl = getMockControlUrl();
const REPORT = "variance-report.md";
/** The person the handed-over route signs in until its builder wires their own sign-in. */
const DEV_USER = "dana@app.example";
/** How the console names that person: the server names an account made from an email alone by its local part. */
const APP_USER_NAME = "dana";

/** Signs in to the console as the issuer's person and returns the bearer its RPCs carry. */
async function ownerBearer(page: Page): Promise<string> {
  let bearer: string | undefined;
  page.on("request", (request) => {
    const authorization = request.headers()["authorization"];
    if (new URL(request.url()).port === API_PORT && authorization?.startsWith("Bearer ")) bearer = authorization.slice(7);
  });
  await page.goto("/");
  await expect(page.getByRole("navigation").first()).toBeVisible({ timeout: 30_000 });
  await expect.poll(() => bearer, { timeout: 15_000 }).toBeDefined();
  return bearer!;
}

/** How the agent's answer in the Next.js apps opens and ends; between the two it is longer than any page. */
const NEXT_ANSWER = "Fourteen invoices were a cent off.";
const NEXT_ANSWER_END = "That was the last invoice.";
const LONG_NEXT_ANSWER = [NEXT_ANSWER, ...Array.from({ length: 150 }, (_, at) => `${at + 1}: invoice INV-${1000 + at} adds up.`), NEXT_ANSWER_END].join("\n\n");

const EXISTING_APP_URL = `http://localhost:${NEXT_APP_PORT}`;

/** Signs `person` in through the app's own form, by its address, as a full page load; lands on the page with the chat. */
async function signInToExistingApp(app: Page, person: { readonly email: string; readonly password: string; readonly name: string }): Promise<void> {
  await app.goto(`${EXISTING_APP_URL}/login`);
  await app.getByLabel("Email").fill(person.email);
  await app.getByLabel("Password").fill(person.password);
  await app.getByRole("button", { name: "Sign in" }).click();
  await expect(app.getByRole("banner")).toContainText(person.name);
}

/** The chat shows a new conversation: its heading, and a message box with nothing in it. */
async function expectNewChat(app: Page): Promise<void> {
  await expect(app.getByRole("heading", { name: "What would you like to work on?" })).toBeVisible({ timeout: 60_000 });
  await expect(app.getByRole("textbox").first()).toHaveValue("");
}

/** The chat is exactly as tall as the app's `<main>`, the box it was put in. */
async function expectChatFillsMain(app: Page): Promise<void> {
  const main = await app.locator("main").boundingBox();
  const chat = await app.locator("[data-stgm-root] > *").first().boundingBox();
  expect(chat?.y).toBeCloseTo(main?.y ?? Number.NaN, 0);
  expect(chat?.height).toBeCloseTo(main?.height ?? Number.NaN, 0);
}

/** The key in a settings file the tab handed over. */
function keyIn(settings: string): string {
  return /^STIGMER_API_KEY=(.*)$/m.exec(settings)?.[1]?.trim() ?? "";
}

/**
 * The handed-over chat offers its person a message box and Send alone: none
 * of the controls the handover switches off is drawn.
 */
async function expectBareChat(chat: Page): Promise<void> {
  const composer = chat.getByRole("form", { name: "Start a new session" });
  await expect(composer.getByRole("button", { name: "Send message" })).toBeVisible();
  await expect(composer.getByRole("button")).toHaveCount(1);
  await expect(composer.locator('input[type="file"]')).toHaveCount(0);
}

/** The tab's row whose title is `title` (a done row's title also says so to a screen reader). */
function row(page: Page, title: string) {
  return page.getByRole("listitem").filter({ hasText: title });
}

test.describe("CON-10 a scratch app built from exactly what Where it runs → In your app hands over shows the agent's chat, and the console says its first user arrived", () => {
  test.skip(!OIDC_STACK || mockUrl === null, "needs the OIDC stack with the mock model — run `make test-e2e-console-login`");
  test.describe.configure({ mode: "serial", timeout: 900_000 });

  let app: TutorialRun | null = null;
  let nextApp: TutorialRun | null = null;
  let existingApp: TutorialRun | null = null;
  /** What the tab handed a Next.js app, read once: its key is on screen once. */
  let nextHandover: { readonly tarballs: readonly string[]; readonly install: string; readonly files: Readonly<Record<string, string>> } | null = null;
  let folder = "";

  test.afterAll(() => {
    app?.stop();
    nextApp?.stop();
    existingApp?.stop();
    if (folder !== "") rmSync(folder, { recursive: true, force: true });
  });

  test("the owner takes the route and the chat from the tab; a person in the app gets the report; the tab and the card tick", async ({ page, browser }) => {
    const bearer = await ownerBearer(page);
    const owner = createNodeClient({ baseUrl: API_URL, getAccessToken: () => bearer });
    const [org] = (await owner.organization.listMine(create(ListMyOrganizationsInputSchema, {}))).entries;
    const orgSlug = org?.metadata?.slug ?? "";
    expect(orgSlug, "the server made its one organization").not.toBe("");
    for (const document of parseManifest(quickstartFile("variance-reporter.yaml").replace("metadata:\n", `metadata:\n  org: ${orgSlug}\n`))) {
      await owner.manifest.apply(document);
    }

    // The tab, on a fresh organization: everything still to do.
    await page.goto(`/library/agents/${orgSlug}/variance-reporter?tab=in-app`);
    await expect(page.getByRole("heading", { name: /^Put .+ in your app$/ })).toBeVisible({ timeout: 30_000 });
    const first = row(page, "Your first user from your app");
    await expect(first).toContainText("Waiting for the first person your app signs in", { timeout: 30_000 });
    const account = row(page, "A service account for your backend");
    const embedding = row(page, "Your users get accounts the first time your app signs them in");
    await expect(account.getByRole("button", { name: "Make it" })).toBeVisible();
    await expect(embedding.getByRole("switch")).toHaveAttribute("aria-checked", "false");

    // Node; the service account made in place, its key read once from the
    // settings file the page hands over while the key is on screen.
    await page.getByRole("radio", { name: "Node" }).click();
    await account.getByRole("button", { name: "Make it" }).click();
    const settings = account.getByRole("alert").getByRole("region", { name: ".env" });
    await expect(settings).toBeVisible({ timeout: 15_000 });
    const settingsFile = (await settings.textContent()) ?? "";
    const apiKey = keyIn(settingsFile);
    expect(apiKey, "the key is shown once").not.toBe("");
    expect(apiKey).not.toContain("<");
    await embedding.getByRole("switch").click();
    await expect(embedding).toContainText("On for this organization", { timeout: 15_000 });

    // Exactly what the page hands over.
    const route = (await page.getByRole("region", { name: "server.ts" }).textContent()) ?? "";
    const chat = (await page.getByRole("region", { name: "src/StigmerAgentChat.tsx" }).textContent()) ?? "";
    const tryIt = (await page.getByRole("region", { name: "src/App.tsx" }).textContent()) ?? "";
    const installs = {
      route: ((await row(page, "Add a token route to your backend").getByRole("region", { name: "Install" }).textContent()) ?? "").trim(),
      chat: ((await row(page, "Show the chat in your app").getByRole("region", { name: "Install" }).textContent()) ?? "").trim(),
    };
    expect(route).toContain(`const ORG = "${orgSlug}";`);
    expect(route).toContain("Run it with: npx tsx --env-file=.env server.ts");
    expect(chat).toContain(`agent={"${orgSlug}/variance-reporter"}`);

    folder = mkdtempSync(join(tmpdir(), "stigmer-in-your-app-"));
    app = await runHandedOverApp(folder, packKit(join(folder, "tarballs")), { route, chat, page: tryIt, settings: settingsFile, installs }, { devUser: DEV_USER });

    // The model: the report into the outputs folder, then a closing line.
    const control = new MockControl(mockUrl!);
    await control.reset();
    await control.enqueue(
      anthropicToolUses([
        {
          toolCallId: "toolu_report",
          toolName: "write_file",
          toolInput: { file_path: `/.stigmer/outputs/${REPORT}`, content: "# Q3 variance report\n\nMarketing ran over budget.\n" },
        },
      ]),
    );
    await control.enqueue(anthropicText("The report is saved."));

    // A person in the builder's app: a message box and Send, send, receive.
    const builderApp = await browser.newPage();
    await builderApp.goto(`http://localhost:${APP_PORT}`);
    const message = builderApp.getByRole("textbox").first();
    await expect(message).toBeVisible({ timeout: 60_000 });
    await expectBareChat(builderApp);
    await message.fill("Review this quarter's ledger.");
    await expect(builderApp.getByRole("button", { name: "Send message" })).toBeEnabled({ timeout: 30_000 });
    await message.press("Enter");
    const outcome = builderApp.getByRole("region", { name: "What this turn produced" });
    await expect(outcome).toBeVisible({ timeout: 120_000 });
    await expect(outcome).toContainText(REPORT);

    // Back in the console: the tab's last row ticks by itself, and so does the card.
    await expect(first).toContainText(`${APP_USER_NAME} signed in from your app`, { timeout: 30_000 });
    await page.goto("/dashboard");
    const card = page.getByRole("region", { name: "From first agent to your users" });
    const step = card.getByRole("listitem").filter({ hasText: "Put it in your app" });
    await expect(step).toContainText(`${APP_USER_NAME} signed in from your app`, { timeout: 30_000 });
    await expect(step).toContainText("(done)");
  });

  test("a stock Next.js app built from exactly what the tab hands over shows the chat, readable on the template's dark page", async ({ page, browser }) => {
    const bearer = await ownerBearer(page);
    const owner = createNodeClient({ baseUrl: API_URL, getAccessToken: () => bearer });
    const [org] = (await owner.organization.listMine(create(ListMyOrganizationsInputSchema, {}))).entries;
    const slug = org?.metadata?.slug ?? "";

    // Next.js; another service account, its settings copied while its key is on screen.
    await page.goto(`/library/agents/${slug}/variance-reporter?tab=in-app`);
    await page.getByRole("radio", { name: "Next.js" }).click();
    const account = row(page, "A service account for your backend");
    await account.getByRole("button", { name: /^Make (it|another)$/ }).click();
    const settingsBlock = account.getByRole("alert").getByRole("region", { name: ".env.local" });
    await expect(settingsBlock).toBeVisible({ timeout: 15_000 });
    const settings = (await settingsBlock.textContent()) ?? "";
    expect(settings).toMatch(/^STIGMER_API_KEY=[^<\s]+\nSTIGMER_DEV_USER=[^<\s]+@[^<\s]+\n$/);

    // One install line, and every file under the path the tab names.
    const install = ((await row(page, "Add a token route to your backend").getByRole("region", { name: "Install, once" }).textContent()) ?? "").trim();
    const chatRow = row(page, "Show the chat in your app");
    await expect(chatRow.getByRole("region", { name: "Install" })).toHaveCount(0);
    await expect(chatRow).toContainText("Start your app and open /agent. To put the chat elsewhere, give it a box with a height.");
    const files: Record<string, string> = { ".env.local": settings };
    for (const path of ["app/api/stigmer-token/route.ts", "components/StigmerAgentChat.tsx", "app/agent/page.tsx"]) {
      files[path] = (await page.getByRole("region", { name: path }).textContent()) ?? "";
      expect(files[path], path).not.toBe("");
    }
    expect(files["components/StigmerAgentChat.tsx"]).toContain('colorMode="light"');

    nextHandover = { tarballs: packKit(join(folder, "next-tarballs")), install, files };
    nextApp = await runHandedOverNextApp(folder, nextHandover.tarballs, install, files);

    const control = new MockControl(mockUrl!);
    await control.reset();
    await control.enqueue(anthropicText(LONG_NEXT_ANSWER));

    // A person on the app's page, on a computer whose system is dark.
    const dark = await browser.newContext({ colorScheme: "dark" });
    try {
      const chat = await dark.newPage();
      await chat.goto(`http://localhost:${NEXT_APP_PORT}/agent`);
      const message = chat.getByRole("textbox").first();
      await expect(message).toBeVisible({ timeout: 60_000 });
      // The template's own page is near-black under the chat.
      expect(await chat.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe("rgb(10, 10, 10)");
      expect(await contrastOf(chat, "What would you like to work on?")).toBeGreaterThanOrEqual(4.5);
      await expectBareChat(chat);

      await message.fill("Audit last month's invoices.");
      await expect(chat.getByRole("button", { name: "Send message" })).toBeEnabled({ timeout: 30_000 });
      await message.press("Enter");
      await expect(chat.getByText(NEXT_ANSWER)).toBeVisible({ timeout: 120_000 });
      expect(await contrastOf(chat, NEXT_ANSWER)).toBeGreaterThanOrEqual(4.5);
      // The answer is longer than the page, and the chat is not.
      await expect(chat.getByText(NEXT_ANSWER_END)).toBeInViewport({ timeout: 30_000 });
      await expectChatFillsMain(chat);
      // A conversation, not a run screen: no made-up title, status pill or
      // download above it (stigmer/stigmer#3628).
      await expect(chat.getByRole("heading", { level: 1 })).toHaveCount(0);
      await expect(chat.getByRole("button", { name: "Export transcript" })).toHaveCount(0);
    } finally {
      await dark.close();
    }
  });

  test("an app that already exists, with Tailwind 3, its own sign-in and a top bar, builds with the same files, and a long answer scrolls inside its page", async ({ browser }) => {
    if (nextHandover === null) throw new Error("the test before this one reads the files from the tab, and it did not");
    nextApp?.stop();
    existingApp = await runHandedOverNextApp(folder, nextHandover.tarballs, nextHandover.install, wireChat(nextHandover.files), EXISTING_APP);

    const tokenRouteStatus = async (cookie?: string) =>
      (await fetch(`${EXISTING_APP_URL}/api/stigmer-token`, cookie === undefined ? {} : { headers: { cookie: `${EXISTING_APP_COOKIE}=${cookie}` } })).status;
    expect(await tokenRouteStatus(), "nobody is signed in").toBe(401);

    const control = new MockControl(mockUrl!);
    await control.reset();
    await control.enqueue(anthropicText(LONG_NEXT_ANSWER));

    const context = await browser.newContext();
    try {
      // The app's own sign-in, then its own page.
      const app = await context.newPage();
      await app.goto(`${EXISTING_APP_URL}${EXISTING_APP_PAGE}`);
      await expect(app, "the app sends a stranger to its own sign-in").toHaveURL(/\/login$/);
      await signInToExistingApp(app, EXISTING_APP_PERSON);

      const [session] = (await context.cookies()).filter((cookie) => cookie.name === EXISTING_APP_COOKIE);
      const [value = "", signature = ""] = (session?.value ?? "").split(".");
      expect(await tokenRouteStatus(`${value}.${signature}`), "the session the app signed").toBe(200);
      const forged = `${signature.startsWith("A") ? "B" : "A"}${signature.slice(1)}`;
      expect(await tokenRouteStatus(`${value}.${forged}`), "a session the app did not sign").toBe(401);

      const message = app.getByRole("textbox").first();
      await expect(message).toBeVisible({ timeout: 60_000 });
      await expectBareChat(app);
      await expectChatFillsMain(app);
      await message.fill("Audit last month's invoices.");
      await expect(app.getByRole("button", { name: "Send message" })).toBeEnabled({ timeout: 30_000 });
      await message.press("Enter");

      // The end of the answer is on screen, and so is the message box.
      const start = app.getByText(NEXT_ANSWER);
      const end = app.getByText(NEXT_ANSWER_END);
      await expect(end).toBeInViewport({ timeout: 120_000 });
      const reply = app.getByRole("textbox").first();
      await expect(reply).toBeInViewport({ ratio: 1 });
      await expectChatFillsMain(app);

      // The wheel, as a person scrolls: a script can move a clipped area that they can't.
      await app.getByRole("log").hover();
      const wheelTo = async (target: typeof end, deltaY: number) => {
        await expect(async () => {
          await app.mouse.wheel(0, deltaY);
          await expect(target).toBeInViewport({ timeout: 500 });
        }).toPass({ timeout: 30_000 });
        await expect(reply).toBeInViewport({ ratio: 1 });
      };
      await wheelTo(start, -2_000);
      await expect(end).not.toBeInViewport();
      await wheelTo(end, 2_000);
    } finally {
      await context.close();
    }
  });

  test("in that app a reload keeps the conversation, New conversation starts another, and the next person to sign in on the tab gets a new chat", async ({ browser }) => {
    if (existingApp === null) throw new Error("the test before this one builds the app, and it did not");
    const control = new MockControl(mockUrl!);
    await control.reset();

    const context: BrowserContext = await browser.newContext();
    try {
      const app = await context.newPage();
      await signInToExistingApp(app, EXISTING_APP_PERSON);
      const ask = async (question: string, answer: string) => {
        await control.enqueue(anthropicText(answer));
        const message = app.getByRole("textbox").first();
        await message.fill(question);
        // The composer swallows Enter while it cannot send (Send disabled, e.g.
        // still loading the agent), so the message would sit unsent in the box
        // (stigmer/stigmer#4273). Send only once Send is enabled.
        await expect(app.getByRole("button", { name: "Send message" })).toBeEnabled({ timeout: 30_000 });
        await message.press("Enter");
        await expect(app.getByText(answer)).toBeVisible({ timeout: 120_000 });
      };

      const first = "October closed two euros over budget.";
      await expectNewChat(app);
      await ask("How did October close?", first);
      await app.reload();
      await expect(app.getByText(first), "a reload shows the same conversation").toBeVisible({ timeout: 60_000 });

      await app.getByRole("button", { name: "New conversation" }).click();
      await expectNewChat(app);
      await expect(app.getByText(first)).toHaveCount(0);

      const second = "November closed on budget.";
      await ask("And November?", second);
      await app.reload();
      await expect(app.getByText(second), "a reload shows the newer conversation").toBeVisible({ timeout: 60_000 });
      await expect(app.getByText(first)).toHaveCount(0);

      // Someone else signs in on the same tab.
      await signInToExistingApp(app, EXISTING_APP_NEXT_PERSON);
      await expectNewChat(app);
      await expect(app.getByText(second)).toHaveCount(0);
    } finally {
      await context.close();
    }
  });

  test("in that app a Gemini agent with no Google key says one plain sentence, and the browser console names Google", async ({ page, browser }) => {
    if (existingApp === null) throw new Error("the test before these builds the app, and it did not");
    const bearer = await ownerBearer(page);
    const owner = createNodeClient({ baseUrl: API_URL, getAccessToken: () => bearer });
    const [org] = (await owner.organization.listMine(create(ListMyOrganizationsInputSchema, {}))).entries;
    const asWritten = quickstartFile("variance-reporter.yaml").replace("metadata:\n", `metadata:\n  org: ${org?.metadata?.slug ?? ""}\n`);
    const applyAgent = async (manifest: string) => {
      for (const document of parseManifest(manifest)) await owner.manifest.apply(document);
    };

    // A model belongs to the engine beside it: the agent names both, or the model is ignored.
    await applyAgent(asWritten.replace("spec:\n", "spec:\n  harness: HARNESS_STIGMER\n  run_config:\n    model_name: gemini-4-hydrogen\n"));
    const context = await browser.newContext();
    try {
      const app = await context.newPage();
      const consoleLines: string[] = [];
      app.on("console", (line) => consoleLines.push(line.text()));
      await signInToExistingApp(app, EXISTING_APP_PERSON);

      await expect(app.getByRole("main")).toContainText("This assistant can't answer yet: whoever runs it needs to add a model key.", { timeout: 60_000 });
      await expect(app.getByRole("main")).not.toContainText(/Google|Connect/);
      await expect(app.getByRole("link")).toHaveCount(0);
      await expect.poll(() => consoleLines.filter((line) => line.startsWith("Stigmer: ") && line.includes("Google key"))).toHaveLength(1);
    } finally {
      await context.close();
      // The embedding tutorial reads the same agent next.
      await applyAgent(asWritten);
    }
  });
});
