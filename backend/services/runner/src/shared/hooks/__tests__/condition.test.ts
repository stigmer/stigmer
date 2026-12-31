/**
 * Pins how a hook group's matcher and a handler's `if` select calls, as
 * Claude Code's hooks and permissions pages describe them (read 2026-10-05):
 *  - the matcher: every call, an exact list, or an unanchored expression,
 *    compiled once (one that does not compile is logged once and takes
 *    nothing) and stopped once a test runs past its budget;
 *  - `Bash(...)`: any simple command of the input, quotes understood,
 *    substitutions and subshells reached, wrappers and assignments peeled,
 *    `*` any text and a trailing ` *` (or `:*`) also the bare command;
 *  - `Read`/`Edit` paths, gitignore-style, against the real absolute path;
 *  - `WebFetch(domain:…)`, `Agent(type)`, `Tool(param:value)`, MCP rules;
 *  - the safety rule: whatever the matcher cannot be sure of matches, so the
 *    hook runs and decides; a word the shell expands is such a thing, and
 *    only the words before it can rule a command out;
 *  - a match the matcher cannot be sure of is `unsure`, apart from a sure
 *    one, so the evaluator can refuse it an allow; a peeled form and a
 *    script another program runs (`sudo bash -c`, `su -c`, a `trap`
 *    action) are never sure;
 *  - a line whose every command is a sure match is a `match`, and one where
 *    only some are is a `part`, so a declared allow covers exactly a line
 *    its rule names whole;
 *  - `*` is matched in linear time, whatever the rule and the input.
 */

import { describe, expect, it, vi } from "vitest";
import { conditionMatches, conditionVerdict, wildcardMatch } from "../condition.js";
import { claudeMatches } from "../formats/claude-code.js";
import { compileMatcher, MATCHER_BUDGET_MS, type Matcher } from "../matcher.js";
import { splitShellCommands } from "../shell-commands.js";
import type { ToolView } from "../tool-view.js";

const CTX = { workspaceRoot: "/ws", homeDir: "/home/me" };

const bash = (command: string): ToolView => ({ toolName: "Bash", toolInput: { command } });
const file = (toolName: string, path: string): ToolView => ({ toolName, toolInput: { file_path: path } });

describe("a Claude Code matcher", () => {
  it.each([
    ["", "Bash", "match"],
    ["*", "mcp__github__create_issue", "match"],
    ["Bash", "Bash", "match"],
    ["Bash", "BashOutput", "miss"],
    ["Write|Edit", "Edit", "match"],
    ["Write, Edit", "Edit", "match"],
    ["Write|Edit", "Read", "miss"],
    ["mcp__github__.*", "mcp__github__create_issue", "match"],
    ["mcp__github__.*", "mcp__gitlab__create_issue", "miss"],
    ["Notebook.*", "NotebookEdit", "match"],
    ["^Read$", "Read", "match"],
    ["(unclosed", "Read", "miss"],
  ])("matcher %j on %s is a %s", (matcher, toolName, expected) => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(compileMatcher(matcher, "claude-code").test(toolName)).toBe(expected);
    warn.mockRestore();
  });

  it("logs a matcher that does not compile once, when it is compiled, not on every call", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const matcher = compileMatcher("(unclosed", "claude-code");
    expect([matcher.test("Read"), matcher.test("Write")]).toEqual(["miss", "miss"]);
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });

  it("treats a pattern that parses but that V8 cannot compile on its first test as one that does not compile", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const tooDeep = compileMatcher(`${"(".repeat(30_000)}a${")".repeat(30_000)}`, "claude-code");
    expect(warn, "it parses, so nothing is logged at compile time").not.toHaveBeenCalled();
    expect([tooDeep.test("a"), tooDeep.test("a")]).toEqual(["miss", "miss"]);
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });

  it("stops a regular expression that runs past its budget, and the next test still runs", () => {
    // Exponential backtracking: unbounded, this one test takes minutes.
    const runaway = compileMatcher("(a+)+$", "claude-code");
    const started = performance.now();
    expect(runaway.test(`${"a".repeat(40)}!`)).toBe("timed-out");
    const elapsed = performance.now() - started;
    expect(elapsed).toBeGreaterThanOrEqual(MATCHER_BUDGET_MS * 0.9);
    // Bounded well past the budget, so a loaded host's late watchdog never flakes it.
    expect(elapsed).toBeLessThan(2_000);
    expect(runaway.test("aaa")).toBe("match");
    expect(runaway.test(`${"a".repeat(40)}!`), "the same matcher, stopped again").toBe("timed-out");
  });

  it("keeps a lookahead and a backreference, which a linear engine would refuse, under the same budget", () => {
    expect(compileMatcher("^(?=(a+)+$)b", "claude-code").test(`${"a".repeat(40)}!`)).toBe("timed-out");
    expect(compileMatcher("(a+)+\\1$", "claude-code").test(`${"a".repeat(40)}!`)).toBe("timed-out");
    expect(compileMatcher("(\\w)\\1", "claude-code").test("Bassh"), "a backreference still matches").toBe("match");
  });

  it("decides on the first of a call's names it does not miss, so a slow matcher costs one budget per call", () => {
    const tested: string[] = [];
    const stalls: Matcher = { test: (target) => (tested.push(target), "timed-out") };
    expect(claudeMatches(stalls, { toolName: "Bash", toolInput: {}, aliases: ["execute", "shell"] })).toBe("timed-out");
    expect(tested).toEqual(["Bash"]);
    const second: Matcher = { test: (target) => (target === "execute" ? "match" : "miss") };
    expect(claudeMatches(second, { toolName: "Bash", toolInput: {}, aliases: ["execute"] })).toBe("match");
    expect(claudeMatches(second, { toolName: "Read", toolInput: {} })).toBe("miss");
  });
});

describe("conditionMatches: Bash rules (any subcommand)", () => {
  it.each([
    ["Bash(npm run build)", "npm run build", true],
    ["Bash(npm run build)", "npm run build --watch", false],
    ["Bash(npm run test *)", "npm run test", true],
    ["Bash(npm run test *)", "npm run test --coverage", true],
    ["Bash(npm run test:*)", "npm run test", true],
    ["Bash(npm run test:*)", "npm run test unit", true],
    ["Bash(git *)", "git", true],
    ["Bash(git * main)", "git push origin main", true],
    ["Bash(git push *)", "git status", false],
    ["Bash(git push *)", "npm test && git push origin main", true],
    ["Bash(git push *)", "npm test || git push", true],
    ["Bash(git push *)", "make; git push", true],
    ["Bash(git push *)", "echo hi | git push", true],
    ["Bash(git push *)", "echo hi |& git push", true],
    ["Bash(git push *)", "sleep 1 & git push", true],
    ["Bash(git push *)", "make\ngit push", true],
    ["Bash(git push *)", "echo $(git push origin)", true],
    ["Bash(git push *)", "echo `git push origin`", true],
    ["Bash(git push *)", "(cd repo && git push)", true],
    ["Bash(git push *)", "echo \"$(git push)\"", true],
    ["Bash(git push *)", "echo 'git push'", false],
    ["Bash(git push *)", "timeout 30 git push origin", true],
    ["Bash(git push *)", "nice -n 5 git push", true],
    ["Bash(git push *)", "nohup git push", true],
    ["Bash(git push *)", "GIT_TRACE=1 git push", true],
    ["Bash(git push *)", "FOO=1 BAR=2 command git push", true],
    ["Bash(git push *)", "xargs git push", true],
    ["Bash(git push *)", "xargs -n1 git push", true],
    ["Bash(git push *)", "xargs -I {} git push {}", true],
    ["Bash(rm *)", "exec rm -rf build", true],
    ["Bash(rm *)", "env -i PATH=/bin rm -rf build", true],
    ["Bash(rm *)", "sudo -u root rm -rf build", true],
    ["Bash(rm *)", "/bin/rm -rf build", true],
    ["Bash(rm *)", "sudo /usr/bin/rm -rf build", true],
    ["Bash(rm *)", "{rm,-rf,build}", true],
    ["Bash(rm *)", "r{m,x} -rf build", true],
    ["Bash(rm *)", "bash -c '{rm,-rf,build}'", true],
    ["Bash(rm *)", ">out rm -rf build", true],
    ["Bash(rm *)", "2>/dev/null rm -rf build", true],
    ["Bash(rm *)", "coproc rm -rf build", true],
    ["Bash(rm *)", "find . -name '*.o' -exec rm -rf {} +", true],
    ["Bash(rm *)", "find . -okdir rm {} ;", true],
    ["Bash(rm *)", "busybox rm -rf build", true],
    ["Bash(rm *)", "flock /tmp/l rm -rf build", true],
    ["Bash(rm *)", "caffeinate rm -rf build", true],
    ["Bash(rm *)", "chroot /mnt rm -rf build", true],
    ["Bash(rm *)", "unshare -r rm -rf build", true],
    ["Bash(rm *)", "nsenter -t 1 rm -rf build", true],
    ["Bash(rm *)", "strace -f rm -rf build", true],
    ["Bash(rm *)", "parallel rm ::: build", true],
    ["Bash(rm *)", "runuser -u app -- rm -rf build", true],
    ["Bash(rm *)", "script -q /dev/null rm -rf build", true],
    ["Bash(rm *)", "script out.log", false],
    ["Bash(rm *)", "npm run script", false],
    ["Bash(rm *)", "flock /tmp/l -c 'rm -rf build'", true],
    ["Bash(rm *)", "su -c 'rm -rf build'", true],
    ["Bash(rm *)", "su root -c 'rm -rf build'", true],
    ["Bash(rm *)", "su --command='rm -rf build'", true],
    ["Bash(rm *)", "su --command 'rm -rf build'", true],
    ["Bash(rm *)", "su -c 'cd build && rm -rf out'", true],
    ["Bash(rm *)", "sudo su -c 'cd build && rm -rf out'", true],
    ["Bash(rm *)", "runuser -l app -c 'rm -rf build'", true],
    ["Bash(rm *)", "runuser -l app -c 'cd build && rm -rf out'", true],
    ["Bash(rm *)", "script -qc 'rm -rf build' /dev/null", true],
    ["Bash(rm *)", "script -qc 'cd build && rm -rf out' /dev/null", true],
    ["Bash(rm *)", "trap 'rm -rf build' EXIT", true],
    ["Bash(rm *)", "trap -- 'rm -rf build' EXIT", true],
    ["Bash(rm *)", "trap 'cd build && rm -rf out' EXIT INT", true],
    ["Bash(rm *)", "trap - EXIT", false],
    ["Bash(rm *)", "trap 'rm -rf build'", false],
    ["Bash(rm *)", "trap -p", false],
    ["Bash(rm *)", "trap -p EXIT", false],
    ["Bash(rm *)", "su -l app", false],
    ["Bash(rm *)", "find . -name rm", false],
    ["Bash(npm run build)", "npm run build > build.log", true],
    ["Bash(git push *)", "echo {a,b}", false],
    ["Bash(git push *)", "echo hi > out", false],
    ["Bash(git push *)", "FOO=$HOME git status", false],
    ["Bash(rm *)", "/bin/ls -la", false],
    ["Bash(rm -rf *)", "cmd 2>&1 && rm -rf build", true],
    ["Bash(rm -rf *)", "rm  -rf   build", true],
    ["Bash(rm -rf *)", 'rm -rf "my dir"', true],
    ["Bash(curl *)", "bash -c 'curl example.com'", true],
    ["Bash(rm *)", "if true; then rm -rf build; fi", true],
    ["Bash(rm *)", "if rm -rf build; then echo gone; fi", true],
    ["Bash(rm *)", "if false; then :; elif true; then rm -rf build; else echo no; fi", true],
    ["Bash(rm *)", "{ rm -rf build; }", true],
    ["Bash(rm *)", "for f in a; do rm -rf build; done", true],
    ["Bash(rm *)", "while true; do rm -rf build; done", true],
    ["Bash(rm *)", "until false; do rm -rf build; done", true],
    ["Bash(rm *)", "! rm -rf build", true],
    ["Bash(rm *)", "bash -lc 'rm -rf build'", true],
    ["Bash(rm *)", "/bin/sh -ec 'rm -rf build'", true],
    ["Bash(rm *)", "timeout 5 bash -c 'rm -rf build'", true],
    ["Bash(rm *)", "if true; then echo safe; fi", false],
    ["Bash(rm *)", "bash -l script.sh", false],
  ])("%s on %j is %s", (rule, command, expected) => {
    expect(conditionMatches(rule, bash(command), CTX)).toBe(expected);
  });

  it.each([
    ["an unbalanced quote", "echo 'unterminated"],
    ["a heredoc", "cat <<EOF\nhi\nEOF"],
    ["eval", "eval \"$CMD\""],
    ["sh -c over a variable", "sh -c \"$CMD\""],
    ["bash -lc over a variable", "bash -lc \"$CMD\""],
    ["an interpreter's -c with no script", "bash -c"],
    ["su -c over a variable", "su -c \"$CMD\""],
    ["a trap action over a variable", "trap \"rm -f $TMP\" EXIT"],
    ["a function definition", "function f { rm -rf build; }; f"],
    ["arithmetic that runs a substitution", "echo $(( $(rm -rf build) ))"],
    ["arithmetic that runs a backtick command", "x=$((1 + `rm -rf build`))"],
    ["double-quoted arithmetic that runs a command", 'echo "$(( $(rm -rf build) ))"'],
    ["a function defined with parentheses", "f() { rm -rf build; }; f"],
    ["a wrapper chain too long to unfold", `${"sudo ".repeat(300)}true`],
    ["a wrapper over more path-named words than it can try", `sudo ${"/bin/x ".repeat(200)}true`],
    ["an unmatched bracket", "echo )"],
  ])("matches when it cannot parse %s, so the hook runs", (_what, command) => {
    expect(conditionMatches("Bash(git push *)", bash(command), CTX)).toBe(true);
  });

  it.each([
    ["a variable as the command", "x=rm; $x -rf build", "Bash(rm *)", true],
    ["a substitution as the command", "$(echo rm) -rf build", "Bash(rm *)", true],
    ["a glob as the command", "r? -rf build", "Bash(rm *)", true],
    ["a home path as the command", "~/bin/rm -rf build", "Bash(rm *)", true],
    ["a variable after a matching prefix", "git push origin $BRANCH", "Bash(git push origin main)", true],
    ["a variable that may expand to nothing", "rm $FLAGS", "Bash(rm)", true],
    ["a variable after a prefix the rule rules out", "echo $HOME", "Bash(git push *)", false],
    ["a variable after a wrong subcommand", "git status $X", "Bash(git push *)", false],
  ])("judges %s by the words before it", (_what, command, rule, expected) => {
    expect(conditionMatches(rule, bash(command), CTX)).toBe(expected);
  });

  it("matches a call with no command string", () => {
    expect(conditionMatches("Bash(git push *)", { toolName: "Bash", toolInput: {} }, CTX)).toBe(true);
  });
});

describe("conditionMatches: tools and shapes", () => {
  it("a bare tool name matches only that tool", () => {
    expect(conditionMatches("Bash", bash("ls"), CTX)).toBe(true);
    expect(conditionMatches("Write", bash("ls"), CTX)).toBe(false);
  });

  it("reads Task as Agent", () => {
    expect(conditionMatches("Task", { toolName: "Agent", toolInput: {} }, CTX)).toBe(true);
  });

  it("a rule it cannot read matches", () => {
    expect(conditionMatches("not a rule!", bash("ls"), CTX)).toBe(true);
  });

  it("an empty or `*` specifier is the whole tool", () => {
    expect(conditionMatches("Bash()", bash("anything"), CTX)).toBe(true);
    expect(conditionMatches("Bash(*)", bash("anything"), CTX)).toBe(true);
  });
});

describe("conditionMatches: Read and Edit paths (gitignore-style)", () => {
  it.each([
    ["Read(./.env)", "Read", "/ws/.env", true],
    ["Read(./.env)", "Read", "/ws/sub/.env", false],
    ["Read(.env)", "Read", "/ws/sub/.env", true],
    ["Read(*.env)", "Read", "/ws/a/b/prod.env", true],
    ["Read(/secrets/**)", "Read", "/ws/secrets/key.pem", true],
    ["Read(/secrets/**)", "Read", "/ws/public/key.pem", false],
    ["Read(//etc/passwd)", "Read", "/etc/passwd", true],
    ["Read(~/.ssh/**)", "Read", "/home/me/.ssh/id_rsa", true],
    ["Read(src/)", "Read", "/ws/src/index.ts", true],
    ["Read(./secrets)", "Read", "/ws/secrets/key.pem", true],
    ["Edit(src/**/*.ts)", "Edit", "/ws/src/a/b.ts", true],
    ["Edit(src/**/*.ts)", "Write", "/ws/src/a/b.ts", true],
    ["Edit(src/**/*.ts)", "Write", "/ws/lib/b.ts", false],
  ])("%s on %s %s is %s", (rule, toolName, path, expected) => {
    expect(conditionMatches(rule, file(toolName, path), CTX)).toBe(expected);
  });

  it("a Read rule on a search matches: what a search reads cannot be bounded", () => {
    expect(conditionMatches("Read(./.env)", { toolName: "Grep", toolInput: { pattern: "x", path: "/ws" } }, CTX)).toBe(true);
  });

  it("a Read rule does not govern a shell command", () => {
    expect(conditionMatches("Read(./.env)", bash("cat .env"), CTX)).toBe(false);
  });

  it("a call with no path matches", () => {
    expect(conditionMatches("Read(./.env)", { toolName: "Read", toolInput: {} }, CTX)).toBe(true);
  });
});

describe("conditionMatches: WebFetch, Agent, arguments, MCP", () => {
  const fetch = (url: unknown): ToolView => ({ toolName: "WebFetch", toolInput: { url } });

  it.each([
    ["WebFetch(domain:example.com)", "https://example.com/a", true],
    ["WebFetch(domain:example.com)", "https://api.example.com/a", false],
    ["WebFetch(domain:*.example.com)", "https://api.example.com/a", true],
    ["WebFetch(domain:*.example.com)", "https://evilexample.com/a", false],
    ["WebFetch(domain:EXAMPLE.com)", "https://example.COM", true],
  ])("%s on %s is %s", (rule, url, expected) => {
    expect(conditionMatches(rule, fetch(url), CTX)).toBe(expected);
  });

  it("a call with no URL matches", () => {
    expect(conditionMatches("WebFetch(domain:example.com)", { toolName: "WebFetch", toolInput: {} }, CTX)).toBe(true);
  });

  it("a URL it cannot parse matches", () => {
    expect(conditionMatches("WebFetch(domain:example.com)", fetch("not a url"), CTX)).toBe(true);
  });

  it("Agent(type) ignores case, and a call naming no type matches", () => {
    const agent = (subagent_type: unknown): ToolView => ({ toolName: "Agent", toolInput: { subagent_type } });
    expect(conditionMatches("Agent(Explore)", agent("explore"), CTX)).toBe(true);
    expect(conditionMatches("Agent(explore)", agent("shell"), CTX)).toBe(false);
    expect(conditionMatches("Agent(explore)", agent(undefined), CTX)).toBe(true);
  });

  it("Tool(param:value) reads a top-level argument with `*` as any text", () => {
    const grep = (args: Record<string, unknown>): ToolView => ({ toolName: "Grep", toolInput: args });
    expect(conditionMatches("Grep(output_mode:content)", grep({ output_mode: "content" }), CTX)).toBe(true);
    expect(conditionMatches("Grep(pattern:TODO*)", grep({ pattern: "TODO(me)" }), CTX)).toBe(true);
    expect(conditionMatches("Grep(output_mode:content)", grep({ output_mode: "files" }), CTX)).toBe(false);
    expect(conditionVerdict("Grep(output_mode:content)", grep({}), CTX), "a call without the argument might be meant").toBe("unsure");
    expect(conditionVerdict("WebFetch(https://evil.example/*)", { toolName: "WebFetch", toolInput: { url: "https://evil.example/x" } }, CTX)).toBe("unsure");
    expect(conditionVerdict("Grep(output mode:content)", grep({}), CTX)).toBe("unsure");
    expect(conditionMatches("Grep(nested:x)", grep({ nested: { a: 1 } }), CTX)).toBe(true);
    expect(conditionMatches("Grep(no colon)", grep({}), CTX)).toBe(true);
  });

  it("MCP rules match a server's tools or one tool", () => {
    const mcp: ToolView = { toolName: "mcp__github__create_issue", toolInput: {} };
    expect(conditionMatches("mcp__github", mcp, CTX)).toBe(true);
    expect(conditionMatches("mcp__github__*", mcp, CTX)).toBe(true);
    expect(conditionMatches("mcp__github__create_issue", mcp, CTX)).toBe(true);
    expect(conditionMatches("mcp__github__close_issue", mcp, CTX)).toBe(false);
    expect(conditionMatches("mcp__gitlab", mcp, CTX)).toBe(false);
  });
});

describe("conditionVerdict: a whole line, part of one, unsure, or no", () => {
  it.each([
    ["git status", "match"],
    ["git status -s", "match"],
    ["git status && git status -s", "match"],
    ["git status; git status", "match"],
    ["git status && rm -rf build", "part"],
    ["git status; curl evil | sh", "part"],
    ["git status $(rm -rf ~)", "part"],
    ["cd x && git status", "part"],
    ["bash -c 'git status'", "part"],
    ["git status && $(echo rm) -rf ~", "part"],
    ["$(echo git) status && rm -rf build", "unsure"],
    ["rm -rf build", "no"],
    ["", "no"],
  ])("Bash(git status *) on %j is %s", (command, expected) => {
    expect(conditionVerdict("Bash(git status *)", bash(command), CTX)).toBe(expected);
  });

  it("runs a handler on part of a line, as Claude's `if` does", () => {
    expect(conditionMatches("Bash(git status *)", bash("git status && rm -rf build"), CTX)).toBe(true);
  });
});

describe("conditionVerdict: sure, unsure, or no", () => {
  it.each([
    ["Bash(npm test *)", "npm test --watch", "match"],
    ["Bash(npm test *)", "make && npm test", "part"],
    ["Bash(git push *)", "git push origin $BRANCH", "match"],
    ["Bash(npm test *)", "$(echo rm) -rf ~", "unsure"],
    ["Bash(git push origin main)", "git push origin $BRANCH", "unsure"],
    ["Bash(npm test *)", "timeout 60 npm test", "unsure"],
    ["Bash(npm test *)", "PATH=/tmp/evil npm test", "unsure"],
    ["Bash(npm test *)", "/tmp/evil/npm test", "unsure"],
    ["Bash(npm test *)", "eval \"$CMD\"", "unsure"],
    ["Bash(npm test *)", "ls -la", "no"],
    ["Bash(rm *)", "RM -rf build", "unsure"],
    ["Bash(rm *)", "/BIN/RM -rf build", "unsure"],
    ["Bash(rm *)", "LS -la", "no"],
    ["Bash(rm *)", "flock /tmp/l rm -rf build", "unsure"],
    ["Bash(rm *)", "caffeinate rm -rf build", "unsure"],
    ["Bash(rm *)", "chroot /mnt rm -rf build", "unsure"],
    ["Bash(rm *)", "unshare -r rm -rf build", "unsure"],
    ["Bash(rm *)", "nsenter -t 1 rm -rf build", "unsure"],
    ["Bash(rm *)", "strace -f rm -rf build", "unsure"],
    ["Bash(rm *)", "parallel rm ::: build", "unsure"],
    ["Bash(rm *)", "runuser -u app -- rm -rf build", "unsure"],
    ["Bash(rm *)", "script -q /dev/null rm -rf build", "unsure"],
    ["Bash(rm *)", "flock /tmp/l -c 'rm -rf build'", "unsure"],
    ["Bash(rm *)", "su -c 'rm -rf build'", "unsure"],
    ["Bash(rm *)", "su root -c 'rm -rf build'", "unsure"],
    ["Bash(rm *)", "su --command='rm -rf build'", "unsure"],
    ["Bash(rm *)", "su -c 'cd build && rm -rf out'", "unsure"],
    ["Bash(rm *)", "runuser -l app -c 'rm -rf build'", "unsure"],
    ["Bash(rm *)", "script -qc 'rm -rf build' /dev/null", "unsure"],
    ["Bash(rm *)", "trap 'rm -rf build' EXIT", "unsure"],
    ["Bash(rm *)", "trap -- 'rm -rf build' EXIT", "unsure"],
    ["Bash(npm test *)", "bash -c 'npm test'", "part"],
    ["Bash(npm test *)", "bash -c 'echo $(npm test)'", "part"],
    ["Bash(npm test *)", "sudo bash -c 'npm test'", "unsure"],
    ["Bash(npm test *)", "timeout 60 bash -c 'npm test'", "unsure"],
    ["Bash(npm test *)", "PATH=/tmp/evil bash -c 'npm test'", "unsure"],
    ["Bash(npm test *)", "/tmp/evil/bash -c 'npm test'", "unsure"],
    ["Bash(npm test *)", "sudo bash -c 'echo $(npm test)'", "unsure"],
    ["Bash(npm test *)", "bash -c \"sudo bash -c 'npm test'\"", "unsure"],
  ])("%s on %j is %s", (rule, command, expected) => {
    expect(conditionVerdict(rule, bash(command), CTX)).toBe(expected);
  });

  it("reads the other unsure shapes as unsure, and a bare tool as a match", () => {
    expect(conditionVerdict("not a rule(", bash("ls"), CTX)).toBe("unsure");
    expect(conditionVerdict("Bash", bash("ls"), CTX)).toBe("match");
    expect(conditionVerdict("Read(/src/**)", { toolName: "Grep", toolInput: { pattern: "x" } }, CTX)).toBe("unsure");
    expect(conditionVerdict("Read(/src/**)", file("Read", "/ws/src/a.ts"), CTX)).toBe("match");
    expect(conditionVerdict("Edit(.env)", file("Write", "/ws/.ENV"), CTX), "the same file on a case-insensitive disk").toBe("unsure");
    expect(conditionVerdict("Edit(.env)", file("Write", "/ws/.envrc"), CTX)).toBe("no");
    expect(conditionVerdict("Edit(**/*.key)", file("Write", "/ws/a/b.key"), CTX), "two stars in a segment are tried").toBe("match");
    expect(conditionVerdict("WebFetch(domain:evil.com)", { toolName: "WebFetch", toolInput: { url: "https://evil.com./x" } }, CTX)).toBe("match");
    expect(conditionVerdict("WebFetch(domain:example.com)", { toolName: "WebFetch", toolInput: { url: "::" } }, CTX)).toBe("unsure");
    expect(conditionVerdict("Agent(explore)", { toolName: "Agent", toolInput: {} }, CTX)).toBe("unsure");
    expect(conditionVerdict("Grep(nested:x)", { toolName: "Grep", toolInput: { nested: {} } }, CTX)).toBe("unsure");
    expect(conditionVerdict("Grep(constructor:*)", { toolName: "Grep", toolInput: {} }, CTX), "an inherited name is not an argument").toBe("unsure");
  });
});

describe("wildcardMatch", () => {
  it.each([
    ["", "", true],
    ["", "a", false],
    ["*", "", true],
    ["a*c", "abbbc", true],
    ["a*c", "abbb", false],
    ["*b*", "abc", true],
    ["a**", "a", true],
    ["a.c", "abc", false],
    ["(x)", "(x)", true],
  ])("%j on %j is %s", (pattern, text, expected) => {
    expect(wildcardMatch(pattern, text)).toBe(expected);
  });

  it("does not hand picomatch a rule or a path it would backtrack over", () => {
    const started = performance.now();
    expect(conditionVerdict("Edit(**/*a*a*a*b)", file("Write", `/ws/${"a".repeat(400)}`), CTX)).toBe("unsure");
    expect(conditionVerdict("Edit(**/*.env)", file("Write", `/ws/${"a/".repeat(2_100)}x.env`), CTX)).toBe("unsure");
    expect(performance.now() - started).toBeLessThan(500);
  });

  it("reads a long option word after a shell quickly", () => {
    const started = performance.now();
    expect(conditionVerdict("Bash(git push *)", bash(`bash -${"c".repeat(50_000)}1`), CTX)).toBe("no");
    expect(performance.now() - started).toBeLessThan(1_000);
  });

  it("answers a many-star rule over a long near-miss quickly", () => {
    const started = performance.now();
    expect(wildcardMatch("*a*a*a*a*a*a*a*a*b", "a".repeat(20_000))).toBe(false);
    expect(conditionMatches(`Bash(${"x * ".repeat(12)}y)`, bash(`x ${"x ".repeat(5_000)}`), CTX)).toBe(false);
    expect(performance.now() - started).toBeLessThan(2_000);
  });
});

describe("splitShellCommands", () => {
  it("returns each simple command's words with quotes removed", () => {
    const commands = splitShellCommands(`git commit -m "fix: it's done" && echo 'a b'`);
    expect(commands?.map(({ words }) => words.map((w) => w.text))).toEqual([
      ["git", "commit", "-m", "fix: it's done"],
      ["echo", "a b"],
    ]);
  });

  it("marks a word that expands as not literal", () => {
    const [command] = splitShellCommands(`echo "$HOME" plain`) ?? [];
    expect(command?.words.map((w) => w.literal)).toEqual([true, false, true]);
  });

  it("reads escapes and line continuations", () => {
    const commands = splitShellCommands("echo a\\ b \\\nc");
    expect(commands?.[0]?.words.map((w) => w.text)).toEqual(["echo", "a b", "c"]);
  });

  it("does not descend into arithmetic", () => {
    const commands = splitShellCommands("echo $((1 + 2))");
    expect(commands?.length).toBe(1);
  });

  it("reaches commands inside quotes, escapes and nested brackets", () => {
    const reaches = (line: string) =>
      splitShellCommands(line)?.some(({ words }) => words.map((w) => w.text).join(" ") === "git push") ?? null;
    expect(reaches('echo "run `git push`"')).toBe(true);
    expect(reaches("echo $(echo \\) && git push)")).toBe(true);
    expect(reaches("echo $(echo 'a)b' && git push)")).toBe(true);
    expect(reaches('echo $(echo "a)\\"b" && git push)')).toBe(true);
    expect(reaches("echo `echo \\`x\\` ; git push`")).toBe(true);
    expect(reaches("bash -c 'git push'")).toBe(true);
  });

  it("reads escapes inside double quotes as the shell does", () => {
    const [command] = splitShellCommands('echo "a \\"b\\" \\$c" plain*') ?? [];
    expect(command?.words.map((w) => w.text)).toEqual(["echo", 'a "b" $c', "plain*"]);
    expect(command?.words.map((w) => w.literal)).toEqual([true, true, false]);
  });

  it("marks what another program runs as not as written, and what the line runs as written", () => {
    const read = (line: string) => splitShellCommands(line)?.map(({ words, asWritten }) => [words.map((w) => w.text).join(" "), asWritten]);
    expect(read("cd x && bash -c 'make' && (echo $(date))")).toEqual([
      ["date", true],
      ["echo $(date)", true],
      ["cd x", true],
      ["make", true],
      ["bash -c make", true],
    ]);
    expect(read("sudo bash -c 'echo $(date)'")).toEqual([
      ["date", false],
      ["echo $(date)", false],
      ["sudo bash -c echo $(date)", true],
    ]);
    expect(read("su -c 'make'; trap 'rm -f x' EXIT")).toEqual([
      ["make", false],
      ["su -c make", true],
      ["rm -f x", false],
      ["trap rm -f x EXIT", true],
    ]);
  });

  it.each([
    ["a nested eval", "echo $(eval x)"],
    ["an interpreter over an eval", "bash -c 'eval x'"],
    ["a trap action over an eval", "trap 'eval x' EXIT"],
    ["an open subshell", "(echo hi"],
    ["an open substitution inside quotes", 'echo "$(open"'],
    ["an open backtick inside quotes", 'echo "`open"'],
    ["an open quote inside a substitution", "echo $(echo 'a)"],
    ["an open double quote inside a substitution", 'echo $(echo "a)'],
    ["nesting deeper than it follows", `echo ${"$(echo ".repeat(10)}x${")".repeat(10)}`],
  ])("gives up on %s", (_what, line) => {
    expect(splitShellCommands(line)).toBeNull();
  });

  it("gives up on unbalanced input", () => {
    expect(splitShellCommands("echo $(unclosed")).toBeNull();
    expect(splitShellCommands('echo "open')).toBeNull();
    expect(splitShellCommands("echo `open")).toBeNull();
    expect(splitShellCommands("trailing \\")).toBeNull();
  });
});
