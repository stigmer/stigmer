// `stigmer app-handover` (commands/app-handover.ts): the stack words it
// takes, the address a browser reaches a backend at, and the handover
// printed or written. The code itself is `buildAppHandover`'s, the console's
// In your app tab's one writer, so these tests hold what the command adds:
// the development chat alone on a server that trusts every caller, the files
// at the handover's own paths, one install for a Next.js app (one app) and
// one per file otherwise, the settings file the key goes in, and no file
// overwritten without `--force`. On a server that signs people in, both the
// printed and the written handover say so first, and the written one says
// whether the env file sets the key yet, by `stigmer apikey create`'s own rule
// (any STIGMER_API_KEY line, the SDK's placeholder included), so it never asks
// for a key that command would refuse to save; the key's value is never shown.

import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { APP_API_KEY_PLACEHOLDER, buildAppHandover } from "@stigmer/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CliExitError, UsageError } from "../../errors/index.js";
import { browserBaseUrl, parseStack, printedHandover, writeHandover } from "../app-handover.js";

const signIn = buildAppHandover({ mode: "sign-in", stack: "nextjs", baseUrl: "https://api.stigmer.ai", org: "acme", agent: "invoice-matcher" });
const local = buildAppHandover({ mode: "local", stack: "nextjs", baseUrl: "http://localhost:7234", org: "stigmer", agent: "invoice-matcher" });
const SIGNS_IN = "This server signs people in: your backend's route mints each user's token with an admin service account's key.";
const notSet = (envFile: string): string =>
  `No STIGMER_API_KEY in ${envFile} yet: make the admin service account's key there with stigmer apikey create --service-account <the app's admin account> --name <your app> --save-to-env ${envFile} (stigmer service-account list names the account), and keep that file out of git.`;

describe("parseStack", () => {
  it.each([["nextjs", "nextjs"], ["Next.js", "nextjs"], ["next", "nextjs"], ["PYTHON", "python"], ["go", "go"]])("%s -> %s", (word, stack) => {
    expect(parseStack(word)).toBe(stack);
  });
  it("refuses a stack it has no route for, naming the ones it has", () => {
    expect(() => parseStack("rails")).toThrow(UsageError);
    expect(() => parseStack("rails")).toThrow(/nextjs, node, python, go, java/);
  });
});

describe("browserBaseUrl", () => {
  it.each([
    ["api.stigmer.ai:443", "https://api.stigmer.ai"],
    ["stigmer.example.com:7234", "http://stigmer.example.com:7234"],
    ["localhost:7234", "http://localhost:7234"],
    ["127.0.0.1:7234", "http://127.0.0.1:7234"],
    ["https://api.stigmer.ai/", "https://api.stigmer.ai"],
    ["stigmer.example.com", "https://stigmer.example.com"],
  ])("%s -> %s", (endpoint, url) => {
    expect(browserBaseUrl(endpoint)).toBe(url);
  });
});

describe("printedHandover", () => {
  it("prints each file under its path with what to install", () => {
    const text = printedHandover(signIn, "sign-in");
    expect(text).toContain(`# ${signIn.backend!.file}`);
    expect(text).toContain(`# ${signIn.chat.file}`);
    expect(text).toContain(signIn.backend!.code.trimEnd());
  });
  it("prints one install for a Next.js app, and one per file for a backend and its React app", () => {
    const text = printedHandover(signIn, "sign-in");
    expect(text.match(/^# install/gm)).toEqual(["# install"]);
    expect(text).toContain("# install, once: npm install @stigmer/client @stigmer/react-sdk @stigmer/apis @bufbuild/protobuf lucide-react @connectrpc/connect-node");
    const node = buildAppHandover({ mode: "sign-in", stack: "node", baseUrl: "https://api.stigmer.ai", org: "acme", agent: "invoice-matcher" });
    expect(printedHandover(node, "sign-in").match(/^# install: .*/gm)).toEqual([
      "# install: npm install @stigmer/client @connectrpc/connect-node",
      "# install: npm install @stigmer/client @stigmer/react-sdk @stigmer/apis @bufbuild/protobuf lucide-react",
    ]);
  });
  it("says first that a server signs people in, before the route", () => {
    const text = printedHandover(signIn, "sign-in");
    expect(text.startsWith("This server signs people in: your backend's route mints each user's token with an admin service account's key.\n")).toBe(true);
  });
  it("says the local handover is the development chat, with no route", () => {
    const text = printedHandover(local, "local");
    expect(text.startsWith("This server trusts every caller, so this is the development chat")).toBe(true);
    expect(text).not.toContain("stigmer-token");
  });
});

describe("writeHandover", () => {
  it("writes the route and the chat at the handover's paths", () => {
    const root = mkdtempSync(join(tmpdir(), "stigmer-handover-"));
    const result = writeHandover(signIn, "sign-in", root, false);
    expect(readFileSync(join(root, signIn.backend!.file), "utf8")).toBe(signIn.backend!.code);
    expect(readFileSync(join(root, signIn.chat.file), "utf8")).toBe(signIn.chat.code);
    expect(signIn.chat.file).toBe("components/StigmerAgentChat.tsx");
    expect(result.hints).toContain(
      "Replace currentUser in the route with your app's own sign-in: return only a user your backend has verified, never an ID from a cookie or token it hasn't checked.",
    );
    expect(result.hints).toContain("Install, once: npm install @stigmer/client @stigmer/react-sdk @stigmer/apis @bufbuild/protobuf lucide-react @connectrpc/connect-node");
    expect(result.hints.filter((hint) => hint.startsWith("For "))).toEqual([]);
    expect(result.hints).toContain(notSet(join(root, ".env.local")));
  });
  it("tells a Python, Go or Java backend how its settings reach it, and a Next.js or Node one nothing", () => {
    const how = "Your backend reads these from its environment: load .env the way your framework does, or export them in the shell you start it from.";
    for (const [stack, says] of [["node", false], ["python", true], ["go", true], ["java", true]] as const) {
      const handover = buildAppHandover({ mode: "sign-in", stack, baseUrl: "https://api.stigmer.ai", org: "acme", agent: "invoice-matcher" });
      const result = writeHandover(handover, "sign-in", mkdtempSync(join(tmpdir(), "stigmer-handover-")), false);
      expect(result.hints.includes(how), stack).toBe(says);
    }
    expect(writeHandover(signIn, "sign-in", mkdtempSync(join(tmpdir(), "stigmer-handover-")), false).hints.some((hint) => hint.includes("from its environment"))).toBe(false);
  });
  it("writes only the chat on a server that trusts every caller", () => {
    const root = mkdtempSync(join(tmpdir(), "stigmer-handover-"));
    writeHandover(local, "local", root, false);
    expect(existsSync(join(root, local.chat.file))).toBe(true);
    expect(existsSync(join(root, "app", "api"))).toBe(false);
  });
  it("refuses to overwrite a file already there, and overwrites with force", () => {
    const root = mkdtempSync(join(tmpdir(), "stigmer-handover-"));
    writeHandover(signIn, "sign-in", root, false);
    writeFileSync(join(root, signIn.chat.file), "the builder's edit\n");
    expect(() => writeHandover(signIn, "sign-in", root, false)).toThrow(CliExitError);
    expect(readFileSync(join(root, signIn.chat.file), "utf8")).toBe("the builder's edit\n");
    writeHandover(signIn, "sign-in", root, true);
    expect(readFileSync(join(root, signIn.chat.file), "utf8")).toBe(signIn.chat.code);
  });
});

describe("writeHandover on a server that signs people in", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("says first that the server signs people in, and that the env file has no key yet", () => {
    const root = mkdtempSync(join(tmpdir(), "stigmer-handover-"));
    const result = writeHandover(signIn, "sign-in", root, false);
    expect(result.hints[0]).toBe(SIGNS_IN);
    expect(result.hints).toContain(notSet(join(root, ".env.local")));
    expect(result.hints.some((hint) => hint.includes("is set in"))).toBe(false);
    expect(result.data).toEqual(expect.objectContaining({ mode: "sign-in", keySet: false }));
  });
  it("says the key is set when the env file sets it, and never shows its value", () => {
    const root = mkdtempSync(join(tmpdir(), "stigmer-handover-"));
    writeFileSync(join(root, ".env.local"), "OTHER=1\nSTIGMER_API_KEY=sk_test_x\n");
    const result = writeHandover(signIn, "sign-in", root, false);
    expect(result.hints).toContain(`STIGMER_API_KEY is set in ${join(root, ".env.local")}: keep that file out of git.`);
    expect(result.hints.some((hint) => hint.startsWith("No STIGMER_API_KEY"))).toBe(false);
    expect(result.data).toEqual(expect.objectContaining({ keySet: true }));
    expect(JSON.stringify({ hints: result.hints, data: result.data })).not.toContain("sk_test_x");
  });
  it("counts the SDK's placeholder line as set, as stigmer apikey create's refusal does", () => {
    const root = mkdtempSync(join(tmpdir(), "stigmer-handover-"));
    writeFileSync(join(root, ".env.local"), `STIGMER_API_KEY=${APP_API_KEY_PLACEHOLDER}\n`);
    expect(writeHandover(signIn, "sign-in", root, false).data).toEqual(expect.objectContaining({ keySet: true }));
  });
  it("names the env file from the working folder, so its command pastes as printed", () => {
    const folder = mkdtempSync(join(tmpdir(), "stigmer-handover-"));
    const root = join(folder, "app");
    mkdirSync(root);
    vi.spyOn(process, "cwd").mockReturnValue(folder);
    const result = writeHandover(signIn, "sign-in", root, false);
    expect(result.hints).toContain(notSet(join("app", ".env.local")));
  });
  it("says none of it for the development chat", () => {
    const result = writeHandover(local, "local", mkdtempSync(join(tmpdir(), "stigmer-handover-")), false);
    expect(result.hints.some((hint) => hint.includes("STIGMER_API_KEY") || hint.startsWith("This server signs people in"))).toBe(false);
    expect(result.data).toEqual({ mode: "local", files: [expect.any(String)] });
  });
});
