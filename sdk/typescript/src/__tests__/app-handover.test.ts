// The handed-over code's text: what every stack's token route and the chat
// say, for a server that signs people in and for one that trusts every
// caller. The pins here are the promises a reader relies on when they paste
// it unread: their organization and agent are in it and cannot break out of
// their literals, the address reaches each SDK in the form that SDK takes
// (a gRPC target, plaintext only for http://), no key is ever written into
// it, and every route refuses when nobody is signed in and tells its developer
// to return only a user their backend has verified. Each file is named
// by its path in the builder's project, with a page to try the chat and the
// settings file the backend reads, and Next.js, one app, installs once. Only a
// line whose files run `@stigmer/client/node` installs the Node transport, a
// rule derived from the code rather than listed. The chat is bare: its
// users get a message box and Send, and each of the developer's own controls
// is one line they delete to offer it. A chat asks for a tag of the agent
// only when one is given, in one constant it mounts with; without one it is
// byte for byte as before. That the text
// compiles in its language is the docs snippet gate's
// (scripts/lib/docs-snippets/handover-snippets.mjs); that each route answers
// a real token is the SDK quickstart smoke's.

import { describe, expect, it } from "vitest";
import {
  APP_API_KEY_PLACEHOLDER,
  APP_CHAT_COMPONENT,
  APP_DEV_USER_PLACEHOLDER,
  APP_DEV_USER_VARIABLE,
  APP_HANDOVER_STACKS,
  APP_TOKEN_ROUTE,
  appSettingsText,
  buildAppHandover,
  type AppHandoverStack,
} from "../app-handover";

const CLOUD = { mode: "sign-in", baseUrl: "https://api.stigmer.ai", org: "acme", agent: "variance-reporter" } as const;
const STACKS: readonly AppHandoverStack[] = APP_HANDOVER_STACKS.map((s) => s.id);

/** The chat as the handover writes it: the agent, then the conversation, a message box and Send for the app's users. */
const BARE_CHAT = `      <AgentChat
        agent={"acme/variance-reporter"}
        // A reload shows the same conversation, in this browser tab. Delete to always start new.
        rememberSession
        // Your users get the conversation, a message box and Send. Each line below
        // hides one part of the chat from them; delete a line to offer it.
        showInteractionModePicker={false}
        showModelSelector={false}
        enableWorkspace={false}
        enableFiles={false}
        showRunSettings={false}
        showSessionSummary={false}
        transcriptExport={false}
      />`;

function backend(stack: AppHandoverStack, overrides: Partial<Parameters<typeof buildAppHandover>[0]> = {}) {
  const { backend } = buildAppHandover({ ...CLOUD, stack, ...overrides });
  if (backend === undefined) throw new Error("no backend");
  return backend;
}

/** What the route tells the developer to put in the current-user function: the comment above it, or Python's docstring, as one line. */
function currentUserNote(stack: AppHandoverStack): string {
  const lines = backend(stack).code.split("\n");
  const at = lines.findIndex((line) => /\b(function|def|func|static User) current_?[uU]ser\(/.test(line));
  if (at < 0) throw new Error(`no current-user function in ${stack}'s route`);
  let [start, end] = [at, at];
  if (stack === "python") {
    start = at + 1;
    end = lines.findIndex((line, i) => i > start && line.trim() === '"""');
  } else {
    while (lines[start - 1]?.trim().startsWith("//")) start -= 1;
  }
  return lines
    .slice(start, end)
    .map((line) => line.trim().replace(/^(\/\/|""")\s*/, ""))
    .join(" ");
}

describe("buildAppHandover, sign-in", () => {
  it("offers five stacks, in the picker's order", () => {
    expect(APP_HANDOVER_STACKS.map((s) => s.name)).toEqual(["Next.js", "Node", "Python", "Go", "Java"]);
  });

  it.each([
    ["nextjs", "app/api/stigmer-token/route.ts", "typescript", "npm install @stigmer/client @stigmer/react-sdk @stigmer/apis @bufbuild/protobuf lucide-react @connectrpc/connect-node"],
    ["node", "server.ts", "typescript", "npm install @stigmer/client @connectrpc/connect-node"],
    ["python", "stigmer_token.py", "python", "pip install stigmer-sdk"],
    ["go", "main.go", "go", "go get go.stigmer.ai/sdk"],
  ] as const)("names %s's file, language and install", (stack, file, language, install) => {
    const route = backend(stack);
    expect(route).toMatchObject({ file, language, install, installLanguage: "bash" });
  });

  it.each(STACKS)("%s's route serves the token route and mints for the organization", (stack) => {
    const { code } = backend(stack);
    expect(code).toContain(APP_TOKEN_ROUTE);
    expect(code).toMatch(/"acme"/);
    expect(code).toMatch(/accessToken/);
    expect(code).toMatch(/expiresAt/);
  });

  it.each(STACKS)("%s's route reads the key from STIGMER_API_KEY and never holds one", (stack) => {
    const { code } = backend(stack);
    expect(code).toContain("STIGMER_API_KEY");
    expect(code).not.toMatch(/stk_/);
  });

  it.each(STACKS)("%s's route signs in only STIGMER_DEV_USER until currentUser is replaced, and refuses nobody with 401", (stack) => {
    const { code } = backend(stack);
    expect(code).toMatch(/current_?[uU]ser/);
    expect(code).toContain(APP_DEV_USER_VARIABLE);
    expect(code).toMatch(/401|StatusUnauthorized/);
    expect(code).toContain("Nobody is signed in.");
  });

  // First, because a reader may see only the note's opening lines: the
  // console shows the file in a box with a capped height.
  it.each(STACKS)("%s's route says, first, to return only a user the backend has verified", (stack) => {
    expect(currentUserNote(stack)).toMatch(
      /^Replace this with your own sign-in\. Return only a user your backend has verified, never an ID from a cookie or token it hasn't checked/,
    );
  });

  it("the Next.js route is never prerendered", () => {
    expect(backend("nextjs").code).toContain('export const dynamic = "force-dynamic";');
  });

  it("the standard-library routes listen on PORT, 3001 when unset", () => {
    for (const stack of ["node", "python", "go", "java"] as const) {
      const { code } = backend(stack);
      expect(code).toContain("PORT");
      expect(code).toContain("3001");
    }
  });

  it("Go, Python and Java take the https address as host:443, over TLS", () => {
    expect(backend("go").code).toContain('stigmer.WithBaseURL("api.stigmer.ai:443"),\n\t)');
    expect(backend("go").code).not.toContain("WithInsecure");
    expect(backend("python").code).toContain('base_url="api.stigmer.ai:443")');
    expect(backend("java").code).toContain('.baseUrl("api.stigmer.ai:443")\n                .build()');
  });

  it("Go, Python and Java keep an explicit port, and are told plaintext for http://", () => {
    const local = { baseUrl: "http://localhost:7234" };
    expect(backend("go", local).code).toContain('stigmer.WithBaseURL("localhost:7234"),\n\t\tstigmer.WithInsecure(),\n\t)');
    expect(backend("python", local).code).toContain('base_url="localhost:7234", insecure=True)');
    expect(backend("java", local).code).toContain('.baseUrl("localhost:7234")\n                .insecure()\n                .build()');
    expect(backend("go", { baseUrl: "https://stigmer.example.com:8443" }).code).toContain('"stigmer.example.com:8443"');
    expect(backend("python", { baseUrl: "http://stigmer.internal" }).code).toContain('base_url="stigmer.internal:80", insecure=True');
  });

  it("the TypeScript routes and the chat take the address as a URL, without a trailing slash", () => {
    const { backend: route, chat } = buildAppHandover({ ...CLOUD, stack: "node", baseUrl: "https://api.stigmer.ai/" });
    expect(route?.code).toContain('baseUrl: "https://api.stigmer.ai",');
    expect(chat.code).toContain('baseUrl: "https://api.stigmer.ai",');
  });

  it("Java's dependency pins a release the server names, and otherwise takes the newest 0.x and says where to pin", () => {
    const pinned = backend("java", { sdkVersion: "0.1.3" });
    expect(pinned.installLanguage).toBe("xml");
    expect(pinned.install).toContain("<version>0.1.3</version>");
    expect(pinned.install).not.toContain("<!--");
    for (const sdkVersion of [undefined, "0.1.4-dev.20261112194101.g56c61b836fa0"]) {
      const open = backend("java", { sdkVersion });
      expect(open.install).toContain("<version>[0.1,1.0)</version>");
      expect(open.install).toContain("https://central.sonatype.com/artifact/ai.stigmer/stigmer-sdk");
    }
  });

  it("the chat fetches the token route through a token cache and names the agent", () => {
    const { chat } = buildAppHandover({ ...CLOUD, stack: "python" });
    expect(chat).toMatchObject({
      file: `src/${APP_CHAT_COMPONENT}.tsx`,
      language: "tsx",
      install: "npm install @stigmer/client @stigmer/react-sdk @stigmer/apis @bufbuild/protobuf lucide-react",
    });
    expect(chat.code.startsWith('"use client";\n')).toBe(true);
    expect(chat.code).toContain(`const TOKEN_ROUTE = "${APP_TOKEN_ROUTE}";`);
    expect(chat.code).toContain("createTokenCache");
    expect(chat.code).toContain(BARE_CHAT);
    expect(chat.code).toContain(`export function ${APP_CHAT_COMPONENT}()`);
  });

  it.each(STACKS)("%s: the chat is bare, one line per part a developer deletes to offer it", (stack) => {
    for (const mode of ["sign-in", "local"] as const) {
      const { chat } = buildAppHandover({ ...CLOUD, mode, stack, baseUrl: mode === "local" ? "http://localhost:7234" : CLOUD.baseUrl });
      const lines = chat.code.split("\n").map((line) => line.trim());
      for (const prop of [
        "showInteractionModePicker={false}",
        "showModelSelector={false}",
        "enableWorkspace={false}",
        "enableFiles={false}",
        "showRunSettings={false}",
        "showSessionSummary={false}",
        "transcriptExport={false}",
      ]) {
        expect(lines.filter((line) => line === prop)).toHaveLength(1);
      }
      // A reload keeps the conversation (stigmer/stigmer#4011), said above the
      // lines that hide a part, which this one does not.
      expect(lines.filter((line) => line === "rememberSession")).toHaveLength(1);
      expect(lines.indexOf("rememberSession")).toBeLessThan(lines.findIndex((line) => line.startsWith("// Your users get")));
      // "How it got there" stays: it shows the app's own tools at work (stigmer/stigmer#3628).
      expect(chat.code).not.toContain("showWorkingSteps");
      expect(chat.code).toContain("// Your users get the conversation, a message box and Send. Each line below\n");
      expect(chat.code).toContain("// hides one part of the chat from them; delete a line to offer it.\n");
    }
  });

  it("the chat is light, the kit's default, with the line that says how to change it, in both kinds of server", () => {
    const signedIn = buildAppHandover({ ...CLOUD, stack: "nextjs" }).chat.code;
    const local = buildAppHandover({ ...CLOUD, mode: "local", stack: "nextjs", baseUrl: "http://localhost:7234" }).chat.code;
    for (const code of [signedIn, local]) {
      expect(code).toContain(
        `    // "light" fits most apps. Use "dark", "system" to follow the person's\n    // computer, or your app's own theme value if it switches.\n    <StigmerProvider client={stigmer} colorMode="light">`,
      );
      expect(code).not.toContain('colorMode="system"');
    }
  });

  it("the chat is the same for every stack", () => {
    const chats = new Set(STACKS.map((stack) => buildAppHandover({ ...CLOUD, stack }).chat.code));
    expect(chats.size).toBe(1);
  });
});

describe("buildAppHandover, where each file goes", () => {
  it.each([
    ["nextjs", "components/StigmerAgentChat.tsx", "app/agent/page.tsx", "/agent", ".env.local"],
    ["node", "src/StigmerAgentChat.tsx", "src/App.tsx", "/", ".env"],
    ["python", "src/StigmerAgentChat.tsx", "src/App.tsx", "/", ".env"],
    ["go", "src/StigmerAgentChat.tsx", "src/App.tsx", "/", ".env"],
    ["java", "src/StigmerAgentChat.tsx", "src/App.tsx", "/", ".env"],
  ] as const)("%s: the chat at %s, a page to try it at %s (open %s), the settings in %s", (stack, chatFile, pageFile, pagePath, settingsFile) => {
    const handover = buildAppHandover({ ...CLOUD, stack });
    expect(handover.chat.file).toBe(chatFile);
    expect(handover.page.file).toBe(pageFile);
    expect(handover.page.language).toBe("tsx");
    expect(handover.pagePath).toBe(pagePath);
    expect(handover.settingsFile).toBe(settingsFile);
  });

  it.each([
    ["nextjs", true],
    ["node", true],
    ["python", false],
    ["go", false],
    ["java", false],
  ] as const)("%s reads the settings file as handed over: %s", (stack, reads) => {
    expect(buildAppHandover({ ...CLOUD, stack }).readsSettingsFile).toBe(reads);
  });

  it("the Node route's run line loads its .env", () => {
    expect(backend("node").code).toContain("Run it with: npx tsx --env-file=.env server.ts");
  });

  it("Next.js is one app: one install covers the route, the chat and the page", () => {
    const { backend, chat, oneApp } = buildAppHandover({ ...CLOUD, stack: "nextjs" });
    expect(oneApp).toBe(true);
    expect(backend?.install).toBe("npm install @stigmer/client @stigmer/react-sdk @stigmer/apis @bufbuild/protobuf lucide-react @connectrpc/connect-node");
    expect(backend?.install.startsWith(`${chat.install} `)).toBe(true);
  });

  it.each(["node", "python", "go", "java"] as const)("%s's backend and its React app each install their own", (stack) => {
    const { backend, chat, oneApp } = buildAppHandover({ ...CLOUD, stack });
    expect(oneApp).toBe(false);
    expect(backend?.install).not.toBe(chat.install);
  });

  it("the page mounts the chat as the chat file exports it, in a box with a height", () => {
    const next = buildAppHandover({ ...CLOUD, stack: "nextjs" });
    expect(next.chat.code).toContain(`export function ${APP_CHAT_COMPONENT}()`);
    expect(next.page.code).toBe(
      [
        'import { StigmerAgentChat } from "@/components/StigmerAgentChat";',
        "",
        "export default function AgentPage() {",
        "  return (",
        '    <main style={{ height: "100vh" }}>',
        "      <StigmerAgentChat />",
        "    </main>",
        "  );",
        "}",
        "",
      ].join("\n"),
    );
    expect(buildAppHandover({ ...CLOUD, stack: "go" }).page.code).toContain('import { StigmerAgentChat } from "./StigmerAgentChat";');
  });

  it("a local server's handover has the chat and its page, and no settings", () => {
    const local = buildAppHandover({ ...CLOUD, mode: "local", stack: "nextjs", baseUrl: "http://localhost:7234" });
    expect(local.chat.file).toBe("components/StigmerAgentChat.tsx");
    expect(local.page.file).toBe("app/agent/page.tsx");
    expect(local.settingsFile).toBeUndefined();
  });
});

describe("buildAppHandover, the Node transport", () => {
  // `@connectrpc/connect-node` is an optional peer of `@stigmer/client`, loaded
  // only by `@stigmer/client/node`. So the rule is derived from the code, for
  // every mode and stack the builder accepts: the line a reader runs for a
  // file (a one-app handover's single install, otherwise the file's own, the
  // page riding its chat's) names the transport exactly when a file it covers
  // imports `@stigmer/client/node`. A new stack, or a route that stops running
  // on the Node entry, is held without editing this case.
  const NODE_ENTRY = /from\s+["']@stigmer\/client\/node["']/;
  const TRANSPORT = /(^|\s)@connectrpc\/connect-node(\s|$)/;
  const cases = (["sign-in", "local"] as const).flatMap((mode) => STACKS.map((stack) => [mode, stack] as const));

  it.each(cases)("%s, %s: a line names the transport exactly when its files run the Node entry", (mode, stack) => {
    const handover = buildAppHandover({ ...CLOUD, mode, stack });
    const { backend, chat, page, oneApp } = handover;
    const lines = new Map<string, string[]>();
    const cover = (line: string, code: string) => lines.set(line, [...(lines.get(line) ?? []), code]);
    const once = (backend ?? chat).install;
    if (backend !== undefined) cover(oneApp ? once : backend.install, backend.code);
    cover(oneApp ? once : chat.install, chat.code);
    cover(oneApp ? once : chat.install, page.code);
    expect(lines.size).toBeGreaterThan(0);
    for (const [line, codes] of lines) {
      expect(TRANSPORT.test(line), line).toBe(codes.some((code) => NODE_ENTRY.test(code)));
    }
  });

  it("the rule is not vacuous: some route runs the Node entry, and the chat never does", () => {
    const routes = STACKS.map((stack) => backend(stack).code);
    expect(routes.some((code) => NODE_ENTRY.test(code))).toBe(true);
    expect(NODE_ENTRY.test(buildAppHandover({ ...CLOUD, stack: "node" }).chat.code)).toBe(false);
  });
});

describe("appSettingsText", () => {
  it("holds the key and the developer's email while they are known", () => {
    expect(appSettingsText({ apiKey: "stk_live_secret", devUser: "ada@acme.example" })).toBe(
      "STIGMER_API_KEY=stk_live_secret\nSTIGMER_DEV_USER=ada@acme.example\n",
    );
  });

  it("says where each goes when it is not", () => {
    expect(appSettingsText()).toBe(`STIGMER_API_KEY=${APP_API_KEY_PLACEHOLDER}\nSTIGMER_DEV_USER=${APP_DEV_USER_PLACEHOLDER}\n`);
    expect(appSettingsText({ apiKey: " ", devUser: "" })).toBe(appSettingsText());
  });

  it("keeps each value on its line", () => {
    expect(appSettingsText({ devUser: "ada@acme.example\nSTIGMER_API_KEY=stolen" }).split("\n")).toEqual([
      `STIGMER_API_KEY=${APP_API_KEY_PLACEHOLDER}`,
      "STIGMER_DEV_USER=ada@acme.exampleSTIGMER_API_KEY=stolen",
      "",
    ]);
  });
});

describe("buildAppHandover, local", () => {
  const local = buildAppHandover({ ...CLOUD, mode: "local", stack: "node", baseUrl: "http://localhost:7234" });

  it("hands over no backend: a server that trusts every caller mints nothing", () => {
    expect(local.backend).toBeUndefined();
  });

  it("the chat sends no token, to the local address, and says it is for development", () => {
    expect(local.chat.code).toContain("getAccessToken: () => null");
    expect(local.chat.code).toContain('baseUrl: "http://localhost:7234"');
    expect(local.chat.code).toContain("Development only.");
    expect(local.chat.code).not.toContain("createTokenCache");
    expect(local.chat.code).toContain(BARE_CHAT);
  });
});

describe("buildAppHandover, the version the chat asks for", () => {
  it.each(["sign-in", "local"] as const)("%s: without one, the chat is exactly as before, naming the agent's current version", (mode) => {
    const input = { ...CLOUD, mode, stack: "node" as const, baseUrl: mode === "local" ? "http://localhost:7234" : CLOUD.baseUrl };
    const plain = buildAppHandover(input).chat.code;
    expect(buildAppHandover({ ...input, agentVersion: "" }).chat.code).toBe(plain);
    expect(buildAppHandover({ ...input, agentVersion: "  " }).chat.code).toBe(plain);
    expect(plain).toContain(BARE_CHAT);
    expect(plain).not.toContain("const AGENT");
  });

  it.each(["sign-in", "local"] as const)("%s: a tag is named once, in a constant the chat mounts with", (mode) => {
    const input = { ...CLOUD, mode, stack: "nextjs" as const, baseUrl: mode === "local" ? "http://localhost:7234" : CLOUD.baseUrl };
    const { chat, backend: route } = buildAppHandover({ ...input, agentVersion: "stable" });
    expect(chat.code).toContain('const AGENT = { org: "acme", slug: "variance-reporter", version: "stable" };');
    expect(chat.code).toContain(BARE_CHAT.replace('agent={"acme/variance-reporter"}', "agent={AGENT}"));
    expect(chat.code).toContain('// The agent at its tag "stable": each new conversation starts on the');
    // Declared before the component that mounts it, at the module's top level.
    expect(chat.code.indexOf("const AGENT")).toBeLessThan(chat.code.indexOf(`export function ${APP_CHAT_COMPONENT}()`));
    // The token route signs a user in; which version runs is the chat's alone.
    expect(route?.code ?? "").toBe(buildAppHandover(input).backend?.code ?? "");
  });

  it("a tag holding quotes stays inside its literal", () => {
    const { chat } = buildAppHandover({ ...CLOUD, stack: "node", agentVersion: 'v"1' });
    expect(chat.code).toContain(`version: ${JSON.stringify('v"1')} }`);
    expect(chat.code).not.toContain('"v"1"');
  });
});

describe("buildAppHandover, values written into code", () => {
  it.each(STACKS)("%s: an organization or agent holding quotes and backslashes stays inside its literal", (stack) => {
    const org = 'a"b\\c';
    const { backend: route, chat } = buildAppHandover({ ...CLOUD, stack, org, agent: 'x"y' });
    const literal = JSON.stringify(org);
    expect(route?.code).toContain(literal);
    expect(chat.code).toContain(`agent={${JSON.stringify('a"b\\c/x"y')}}`);
    // The raw value never appears unescaped.
    expect(route?.code).not.toContain(`"${org}"`);
  });

  it("refuses an address that is not absolute http or https", () => {
    expect(() => buildAppHandover({ ...CLOUD, stack: "node", baseUrl: "api.stigmer.ai" })).toThrow(/absolute address/);
    expect(() => buildAppHandover({ ...CLOUD, stack: "node", baseUrl: "ftp://api.stigmer.ai" })).toThrow(/http:\/\/ or https:\/\//);
  });
});
