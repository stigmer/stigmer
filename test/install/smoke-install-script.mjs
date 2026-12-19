#!/usr/bin/env node

/**
 * The install script leaves `stigmer` ready to type in a new terminal
 * (stigmer#3622). A reader runs the quickstart's install line and types
 * `stigmer up` next; on a fresh Mac that answered "command not found", because
 * the launcher went into ~/.local/bin, which macOS never puts on PATH. Calling
 * the launcher by its full path cannot see that, so every case here meets the
 * installer as the reader does: `sh install.sh` in an empty home, then a new
 * terminal's shell, started with nothing inherited but a system PATH, types
 * `stigmer version` by name.
 *
 * The cases, for each shell named on the command line (zsh, bash, fish, sh):
 *   1. An empty home, $SHELL naming that shell: a new terminal of that shell
 *      finds `stigmer` (a login shell, and for zsh and bash also the
 *      non-login one a Linux terminal starts); the output names the file it
 *      changed. For the first shell, a second run leaves one block per file
 *      and the uninstall advice still names them.
 * And once, with `--shared`:
 *   2. bash with an existing ~/.bash_profile (a Mac's usual bash home): the
 *      block goes there and into ~/.bashrc, and no ~/.profile is made, which
 *      bash would then never read.
 *   3. bash with only ~/.profile (Ubuntu's skeleton): the block goes there and
 *      into ~/.bashrc, and no ~/.bash_profile is made, which would stop bash
 *      reading ~/.profile.
 *   4. A launcher folder outside $HOME whose name holds a space and a quote:
 *      the block quotes it, and a new bash finds `stigmer`.
 *   5. A start-up file that cannot be written (~/.bashrc is a folder, which
 *      even root cannot append to): the install still succeeds, writes the
 *      login file, prints no raw shell error, and says which file to edit by
 *      hand with the line to add.
 *   6. STIGMER_NO_MODIFY_PATH=1: no start-up file is written, and the line to
 *      add is printed.
 *
 * Every case installs for real (Node and @stigmer/cli from their registries),
 * sharing one STIGMER_HOME so Node downloads once; the workflow's npm retry
 * settings (npm_config_*) pass through. It never touches the caller's home.
 *
 * Usage:
 *   node test/install/smoke-install-script.mjs [--installer <path>] [--shared] <shell>...
 * In the Node-less Linux lane it runs on the Node the lane's own install
 * vendored (~/.stigmer/node/bin/node); `make smoke-install-script` runs it
 * locally for the shells found here.
 */

import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const repoRoot = fileURLToPath(new URL("../..", import.meta.url));
const MARKER = "# Added by the Stigmer installer";
// The PATH a new terminal starts from before any start-up file runs; the
// system's own start-up (macOS's path_helper, Ubuntu's /etc/profile) adds to it.
const SYSTEM_PATH = "/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin";
const INSTALL_TIMEOUT_MS = 600_000;
const SHELL_TIMEOUT_MS = 60_000;

/** How a new terminal of each shell starts: the flags a terminal app uses. */
const TERMINALS = {
  zsh: [["-l", "-i"], ["-i"]],
  bash: [["-l", "-i"], ["-i"]],
  fish: [["-l"]],
  sh: [["-l"]],
};

function parseArgs(argv) {
  const args = {
    installer: join(repoRoot, "site", "public", "install.sh"),
    shared: false,
    shells: [],
  };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--installer") args.installer = resolve(argv[++i]);
    else if (argv[i] === "--shared") args.shared = true;
    else if (argv[i] in TERMINALS) args.shells.push(argv[i]);
    else
      throw new Error(
        `unknown argument ${argv[i]}; shells are ${Object.keys(TERMINALS).join(", ")}`,
      );
  }
  if (args.shells.length === 0 && !args.shared)
    throw new Error("name at least one shell, or --shared");
  return args;
}

function shellPath(name) {
  const found = spawnSync("/bin/sh", ["-c", `command -v ${name}`], {
    encoding: "utf8",
  });
  const path = found.stdout.trim();
  if (found.status !== 0 || path === "")
    throw new Error(`${name} is not installed here`);
  return path;
}

/** A case's refusal; the run reports it once, after its scratch folder is gone. */
class SmokeFailure extends Error {}

function fail(message) {
  throw new SmokeFailure(message);
}

/** The npm retry settings the workflow sets, passed through to the installer. */
function npmConfig() {
  return Object.fromEntries(
    Object.entries(process.env).filter(([key]) =>
      key.startsWith("npm_config_"),
    ),
  );
}

const work = mkdtempSync(join(tmpdir(), "install-script-"));
const sharedStigmerHome = join(work, "stigmer-home");
let homes = 0;

function newHome() {
  const home = join(work, `home-${++homes}`);
  mkdirSync(home);
  return home;
}

/** `sh install.sh` as the reader runs it, in a clean environment; its output. */
function install(home, shell, extraEnv = {}) {
  const run = spawnSync("sh", [installerPath], {
    env: {
      ...npmConfig(),
      HOME: home,
      PATH: SYSTEM_PATH,
      SHELL: shell,
      TERM: "dumb",
      STIGMER_HOME: sharedStigmerHome,
      ...extraEnv,
    },
    encoding: "utf8",
    timeout: INSTALL_TIMEOUT_MS,
  });
  const output = `${run.stdout}${run.stderr}`;
  if (run.status !== 0)
    fail(`the installer exited ${run.status ?? run.signal}:\n${output}`);
  return output;
}

/** A new terminal's shell typing `stigmer version` by name; null when it answered, else what it said. */
function byName(home, shell, flags) {
  const run = spawnSync(shell, [...flags, "-c", "stigmer version"], {
    env: { HOME: home, PATH: SYSTEM_PATH, SHELL: shell, TERM: "dumb" },
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    timeout: SHELL_TIMEOUT_MS,
  });
  return run.status === 0 ? null : `${run.stdout}${run.stderr}`.trim();
}

function expectFound(home, shell, flags, label) {
  const said = byName(home, shell, flags);
  if (said !== null)
    fail(`${label}: a new \`${shell} ${flags.join(" ")}\` answered: ${said}`);
  console.log(
    `   ${label}: \`${shell.split("/").pop()} ${flags.join(" ")}\` finds stigmer`,
  );
}

function blocks(file) {
  return existsSync(file) && statSync(file).isFile()
    ? readFileSync(file, "utf8").split(MARKER).length - 1
    : 0;
}

function expectBlocks(file, count, label) {
  const found = blocks(file);
  if (found !== count)
    fail(
      `${label}: ${file} carries the block ${found} times, expected ${count}`,
    );
}

function expectSays(output, text, label) {
  if (!output.includes(text))
    fail(`${label}: the installer did not say "${text}":\n${output}`);
}

/** The start-up file each shell's block lands in, in an empty home. */
function startupFiles(home, name) {
  switch (name) {
    case "zsh":
      return [join(home, ".zshrc")];
    case "bash":
      return [join(home, ".bashrc"), join(home, ".profile")];
    case "fish":
      return [join(home, ".config", "fish", "conf.d", "stigmer.fish")];
    default:
      return [join(home, ".profile")];
  }
}

const args = parseArgs(process.argv.slice(2));
const installerPath = args.installer;

try {
  args.shells.forEach((name, index) => {
    const shell = shellPath(name);
    const label = `${name}, an empty home`;
    console.log(`== ${label}`);
    const home = newHome();
    const output = install(home, shell);
    for (const flags of TERMINALS[name]) expectFound(home, shell, flags, label);
    const files = startupFiles(home, name);
    for (const file of files) {
      expectBlocks(file, 1, label);
      expectSays(
        output,
        `Added ${join(home, ".local", "bin")} to your PATH in ${file}`,
        label,
      );
    }
    if (output.includes(MARKER) && !output.includes(`"${MARKER}"`))
      fail(`${label}: the output printed the block itself`);
    if (index === 0) {
      console.log(`== ${name}, a second run`);
      const again = install(home, shell);
      for (const file of files) {
        expectBlocks(file, 1, `${name}, a second run`);
        expectSays(
          again,
          `and remove the two lines under "${MARKER}" in ${file}`,
          `${name}, a second run`,
        );
      }
      console.log(`   one block per file, still named in the uninstall advice`);
    }
  });

  if (args.shared) {
    const bash = shellPath("bash");

    console.log("== bash, an existing ~/.bash_profile");
    let home = newHome();
    writeFileSync(join(home, ".bash_profile"), "# the person's own\n");
    install(home, bash);
    expectBlocks(join(home, ".bash_profile"), 1, "bash_profile");
    expectBlocks(join(home, ".bashrc"), 1, "bash_profile");
    if (existsSync(join(home, ".profile")))
      fail("bash_profile: the installer made a ~/.profile bash never reads");
    expectFound(home, bash, ["-l", "-i"], "bash_profile");

    console.log("== bash, only ~/.profile");
    home = newHome();
    writeFileSync(join(home, ".profile"), "# the person's own\n");
    install(home, bash);
    expectBlocks(join(home, ".profile"), 1, "profile");
    if (existsSync(join(home, ".bash_profile")))
      fail(
        "profile: the installer made a ~/.bash_profile, which stops bash reading ~/.profile",
      );
    expectFound(home, bash, ["-l", "-i"], "profile");

    console.log("== a launcher folder outside $HOME, with a space and a quote");
    home = newHome();
    const oddDir = join(work, "odd place", "it's bin");
    install(home, bash, { STIGMER_BIN_DIR: oddDir });
    expectBlocks(join(home, ".bashrc"), 1, "odd folder");
    expectFound(home, bash, ["-l", "-i"], "odd folder");
    expectFound(home, bash, ["-i"], "odd folder");

    console.log("== a start-up file that cannot be written");
    home = newHome();
    mkdirSync(join(home, ".bashrc"));
    const blocked = install(home, bash);
    expectBlocks(join(home, ".profile"), 1, "unwritable");
    expectSays(
      blocked,
      `Could not write ${join(home, ".bashrc")}. Add this line to it yourself:`,
      "unwritable",
    );
    expectSays(
      blocked,
      `export PATH="${join(home, ".local", "bin")}:$PATH"`,
      "unwritable",
    );
    if (/Is a directory|Permission denied|cannot create/.test(blocked))
      fail(`unwritable: the shell's raw error reached the output:\n${blocked}`);
    if (blocked.includes("A new terminal finds stigmer"))
      fail("unwritable: it promised a new terminal finds stigmer");
    console.log("   the login file written, the other named with its line");

    console.log("== STIGMER_NO_MODIFY_PATH=1");
    home = newHome();
    const optedOut = install(home, bash, { STIGMER_NO_MODIFY_PATH: "1" });
    for (const name of [".bashrc", ".profile", ".bash_profile", ".zshrc"]) {
      if (existsSync(join(home, name))) fail(`opt-out: ${name} was written`);
    }
    expectSays(optedOut, "is not in your PATH", "opt-out");
    console.log("   no start-up file written; the line to add printed");
  }

  console.log(
    `PASS: ${[...args.shells, ...(args.shared ? ["shared cases"] : [])].join(", ")}`,
  );
} catch (err) {
  if (!(err instanceof SmokeFailure)) throw err;
  console.error(`FAIL: ${err.message}`);
  process.exitCode = 1;
} finally {
  rmSync(work, { recursive: true, force: true });
}
