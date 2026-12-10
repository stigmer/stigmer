/**
 * Pins the runner's path guard (path-normalization.ts) on both of its
 * promises. It repairs the paths a model writes for the built-in file tools:
 * a workspace-relative path, a real path under the workspace root, an interior
 * `..` that stays inside, a run of leading slashes, a glob pattern that opens
 * with the real root. And it never turns a refusal into an allowance: an
 * escape, a whole `~` segment and a non-string are left raw for the tool's own
 * refusal, a relative path is never resolved against the runner's own folder,
 * and a call with nothing to repair reaches the tool as the very same request.
 * Each case pins one of the two.
 */

import { dirname } from "node:path";
import { describe, it, expect, vi } from "vitest";
import { ToolMessage } from "@langchain/core/messages";
import {
  createPathNormalizationMiddleware,
  normalizeGlobPattern,
  normalizeWorkspacePathArg,
} from "../path-normalization.js";
import type { ToolCallRequest } from "../types.js";

const ROOT = "/workspace/session-1/repo";

function makeRequest(
  name: string,
  args: Record<string, unknown>,
): ToolCallRequest {
  return {
    toolCall: { id: "tc_1", name, args },
    tool: undefined,
    state: { messages: [] },
    runtime: {},
  };
}

/** Run the middleware and return the args the inner handler observed. */
async function argsSeenByHandler(
  name: string,
  args: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const mw = createPathNormalizationMiddleware({ rootDir: ROOT });
  const handler = vi.fn(async (req: ToolCallRequest) => {
    return new ToolMessage({ content: "ok", tool_call_id: req.toolCall.id, name });
  });
  await mw.wrapToolCall!(makeRequest(name, args), handler);
  expect(handler).toHaveBeenCalledTimes(1);
  return handler.mock.calls[0][0].toolCall.args;
}

describe("normalizeWorkspacePathArg", () => {
  it("maps a workspace-relative path to its virtual-absolute form", () => {
    expect(normalizeWorkspacePathArg("src/main.py", ROOT)).toBe("/src/main.py");
  });

  it("strips a leading ./ before rooting", () => {
    expect(normalizeWorkspacePathArg("./notes.md", ROOT)).toBe("/notes.md");
  });

  it("handles multi-workspace entry-relative paths", () => {
    expect(normalizeWorkspacePathArg("entry-1/src/main.py", ROOT)).toBe(
      "/entry-1/src/main.py",
    );
  });

  it("resolves interior .. segments that stay inside the root", () => {
    expect(normalizeWorkspacePathArg("src/../notes.md", ROOT)).toBe("/notes.md");
    // Same repair on an already-virtual path: the virtual resolver rejects
    // `..` outright, so the safe interior collapse happens at this seam.
    expect(normalizeWorkspacePathArg("/src/../notes.md", ROOT)).toBe("/notes.md");
  });

  it("maps a REAL-absolute in-root path to its virtual form (legacy-dialect compatibility)", () => {
    expect(normalizeWorkspacePathArg(`${ROOT}/src/main.py`, ROOT)).toBe("/src/main.py");
    // The root itself is the virtual root.
    expect(normalizeWorkspacePathArg(ROOT, ROOT)).toBe("/");
  });

  it("leaves canonical virtual-absolute paths untouched", () => {
    // In the virtual dialect these are already canonical names — "/etc/hosts"
    // means the WORKSPACE's etc/hosts, not the host file.
    expect(normalizeWorkspacePathArg("/etc/hosts", ROOT)).toBeUndefined();
    expect(normalizeWorkspacePathArg("/", ROOT)).toBeUndefined();
  });

  it("collapses a run of leading slashes", () => {
    expect(normalizeWorkspacePathArg("//src/main.py", ROOT)).toBe("/src/main.py");
    expect(normalizeWorkspacePathArg("///etc/hosts", ROOT)).toBe("/etc/hosts");
  });

  it("refuses to rewrite relatives that escape the workspace root", () => {
    // posix.normalize would silently swallow a leading ".." on an absolute
    // path — rewriting the call onto a DIFFERENT in-root file. The escape is
    // detected in relative form and left raw for the upstream refusal.
    expect(normalizeWorkspacePathArg("../sibling/secret.txt", ROOT)).toBeUndefined();
    expect(normalizeWorkspacePathArg("src/../../escape.txt", ROOT)).toBeUndefined();
    expect(normalizeWorkspacePathArg("/src/../../escape.txt", ROOT)).toBeUndefined();
    // A bare parent is an escape too, however it is spelled.
    expect(normalizeWorkspacePathArg("..", ROOT)).toBeUndefined();
    expect(normalizeWorkspacePathArg("src/../..", ROOT)).toBeUndefined();
  });

  it("never resolves a relative path against the runner's own folder", () => {
    // The root is the process folder's parent: the one layout in which
    // resolving "../x" against the process folder would land inside the root
    // and turn the escape into an allowed in-root path.
    const root = dirname(process.cwd());
    expect(normalizeWorkspacePathArg("../x", root)).toBeUndefined();
    expect(normalizeWorkspacePathArg("src/../../x", root)).toBeUndefined();
  });

  it("leaves ~-carrying paths untouched (upstream refuses them either way)", () => {
    expect(normalizeWorkspacePathArg("~/notes.md", ROOT)).toBeUndefined();
    expect(normalizeWorkspacePathArg("docs/~/x.md", ROOT)).toBeUndefined();
  });

  it("treats a ~ inside a name as an ordinary character", () => {
    // Upstream refuses only a whole `~` segment; an editor backup name such as
    // notes~.md is a plain file and gets the same repair as any other.
    expect(normalizeWorkspacePathArg("src/notes~.md", ROOT)).toBe("/src/notes~.md");
  });

  it("leaves the empty string untouched", () => {
    expect(normalizeWorkspacePathArg("", ROOT)).toBeUndefined();
  });
});

describe("createPathNormalizationMiddleware", () => {
  it("rewrites file_path on the file tools", async () => {
    for (const tool of ["read_file", "write_file", "edit_file"]) {
      const args = await argsSeenByHandler(tool, {
        file_path: "src/main.py",
        content: "x",
      });
      expect(args.file_path).toBe("/src/main.py");
      // Sibling args ride along untouched.
      expect(args.content).toBe("x");
    }
  });

  it("rewrites the base path on ls/glob/grep", async () => {
    for (const tool of ["ls", "glob", "grep"]) {
      const args = await argsSeenByHandler(tool, { path: "src", pattern: "**/*.py" });
      expect(args.path).toBe("/src");
      // The pattern is never a path — byte-untouched.
      expect(args.pattern).toBe("**/*.py");
    }
  });

  it("maps a glob pattern that opens with the real root to its virtual form", async () => {
    const args = await argsSeenByHandler("glob", { pattern: `${ROOT}/duration/*_test.go` });
    expect(args.pattern).toBe("/duration/*_test.go");
  });

  it("repairs the glob pattern and the base path of one call together", async () => {
    const args = await argsSeenByHandler("glob", { path: `${ROOT}/src`, pattern: `${ROOT}/src/**/*.go` });
    expect(args.path).toBe("/src");
    expect(args.pattern).toBe("/src/**/*.go");
  });

  it("rewrites a real-root prefix in glob's pattern only, never in grep's", async () => {
    // grep's pattern is literal text to find, which may well be a path.
    const args = await argsSeenByHandler("grep", { pattern: `${ROOT}/config` });
    expect(args.pattern).toBe(`${ROOT}/config`);
  });

  it("passes canonical virtual paths through byte-untouched", async () => {
    const args = await argsSeenByHandler("read_file", { file_path: "/etc/hosts" });
    expect(args.file_path).toBe("/etc/hosts");
  });

  it("hands a call with nothing to repair to the tool as the very same request", async () => {
    // "Byte-untouched" at its strongest: no copy is made when nothing changes.
    const mw = createPathNormalizationMiddleware({ rootDir: ROOT });
    for (const original of [
      makeRequest("read_file", { file_path: "/etc/hosts" }),
      makeRequest("ls", {}),
    ]) {
      const handler = vi.fn(async (req: ToolCallRequest) => {
        return new ToolMessage({ content: "ok", tool_call_id: req.toolCall.id, name: req.toolCall.name });
      });
      await mw.wrapToolCall!(original, handler);
      expect(handler).toHaveBeenCalledTimes(1);
      expect(handler.mock.calls[0][0]).toBe(original);
    }
  });

  it("leaves an omitted base path alone — the tools' '/' default IS the workspace root now", async () => {
    // Deliberate reversal of the #528 injection: under the legacy backend the
    // schema default "/" meant the OS ROOT, so the middleware had to fill the
    // omission. Under the virtual root (issue #754) the default already means
    // the workspace root — filling it would just duplicate the tool's own
    // behavior.
    for (const tool of ["ls", "glob", "grep"]) {
      const args = await argsSeenByHandler(tool, { pattern: "TOKEN" });
      expect(args.path).toBeUndefined();
      expect(args.pattern).toBe("TOKEN");
    }
  });

  it("does not fill an omitted file_path on the file tools", async () => {
    // An absent file_path is a genuine model error — the tool's own input
    // validation gives the better message than any path this seam could invent.
    const args = await argsSeenByHandler("read_file", {});
    expect(args.file_path).toBeUndefined();
  });

  it("never touches tools outside the built-in filesystem set", async () => {
    // An MCP tool could plausibly carry a same-named arg with different
    // semantics; only the six built-in names are rewritten.
    const args = await argsSeenByHandler("vendor_upload", { file_path: "src/main.py" });
    expect(args.file_path).toBe("src/main.py");
  });

  it("leaves non-string path args for the tool's own input validation", async () => {
    const args = await argsSeenByHandler("read_file", { file_path: 42 });
    expect(args.file_path).toBe(42);
  });

  it("preserves the original request identity fields on rewrite", async () => {
    const mw = createPathNormalizationMiddleware({ rootDir: ROOT });
    const handler = vi.fn(async (req: ToolCallRequest) => {
      return new ToolMessage({ content: "ok", tool_call_id: req.toolCall.id, name: req.toolCall.name });
    });
    const original = makeRequest("read_file", { file_path: "notes.md" });
    await mw.wrapToolCall!(original, handler);

    const seen = handler.mock.calls[0][0];
    expect(seen.toolCall.id).toBe("tc_1");
    expect(seen.toolCall.name).toBe("read_file");
    expect(seen.state).toBe(original.state);
    expect(seen.runtime).toBe(original.runtime);
    // The original request is never mutated in place.
    expect(original.toolCall.args.file_path).toBe("notes.md");
  });
});

describe("normalizeGlobPattern", () => {
  it("replaces a whole leading root, keeping every wildcard", () => {
    expect(normalizeGlobPattern(`${ROOT}/**/*.md`, ROOT)).toBe("/**/*.md");
    expect(normalizeGlobPattern(`${ROOT}/a/*.go`, `${ROOT}/`)).toBe("/a/*.go");
  });

  it("leaves a pattern that only resembles the root, or is the root itself", () => {
    expect(normalizeGlobPattern("**/*.go", ROOT)).toBeUndefined();
    expect(normalizeGlobPattern(`${ROOT}-other/*.go`, ROOT)).toBeUndefined();
    expect(normalizeGlobPattern(`${ROOT}/`, ROOT)).toBeUndefined();
    expect(normalizeGlobPattern(`/x${ROOT}/a`, ROOT)).toBeUndefined();
  });
});
