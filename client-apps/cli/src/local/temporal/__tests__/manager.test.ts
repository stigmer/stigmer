import { spawn } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { freePort } from "../../../__test-utils__/ports.js";
import { waitForTcp } from "../../net/tcp.js";
import { temporalDataDir, temporalPidFile } from "../../paths.js";
import { readPidFile, writePidFile } from "../../state/pidfile.js";
import { findProcessByPort, isProcessAlive, processStartTime } from "../../state/proc.js";
import { DEFAULT_TEMPORAL_VERSION, installedTemporalVersion, type TarballInstall, type TemporalDownloadTarget } from "../download.js";
import { TemporalManager } from "../manager.js";

// The real port lookup needs lsof, which many Linux images lack. Keep the rest
// of the module real and let tests stand in for the lookup.
vi.mock("../../state/proc.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../state/proc.js")>();
  return { ...actual, findProcessByPort: vi.fn(actual.findProcessByPort) };
});

function tempHome(): string {
  return mkdtempSync(join(tmpdir(), "stigmer-home-"));
}

describe("TemporalManager", () => {
  it("exposes the frontend address", () => {
    const manager = TemporalManager.forHome(tempHome());
    expect(manager.address).toBe("127.0.0.1:7233");
  });

  it("reads the PID from the ~/.stigmer/temporal.pid location", () => {
    const home = tempHome();
    const manager = TemporalManager.forHome(home);
    expect(manager.getPid()).toBeNull();
    writePidFile(temporalPidFile(home), 5151);
    expect(manager.getPid()).toBe(5151);
  });

  it("reports not-running when there is no PID file", async () => {
    const manager = TemporalManager.forHome(tempHome());
    expect(await manager.isRunning()).toBe(false);
  });

  // A stale PID file naming THIS process (the restarted container's fresh PID
  // namespace reused it) can never be a running Temporal.
  it("reports not-running when the PID file names the current process", async () => {
    const home = tempHome();
    writePidFile(temporalPidFile(home), process.pid);
    expect(await TemporalManager.forHome(home).isRunning()).toBe(false);
  });

  // stigmer#1175: stopped means the process has exited, not only that its port
  // closed; the dev server goes on writing its database for a moment after.
  it("returns from stop only once the Temporal process itself has exited", async () => {
    const home = tempHome();
    // Named like the dev server, on this home's database, in its own process
    // group, and slow to exit.
    const child = spawn(
      process.execPath,
      [
        "-e",
        `process.on("SIGTERM", () => setTimeout(() => process.exit(0), 300)); process.stdout.write("ready\\n"); setInterval(() => {}, 1000);`,
        "temporal",
        "server",
        "start-dev",
        "--db-filename",
        join(temporalDataDir(home), "temporal.db"),
      ],
      { detached: true, stdio: ["ignore", "pipe", "ignore"] },
    );
    await new Promise<void>((resolve) => child.stdout.once("data", () => resolve()));
    const pid = child.pid!;
    writePidFile(temporalPidFile(home), pid);
    try {
      const manager = TemporalManager.forHome(home);
      await manager.stop();

      expect(isProcessAlive(pid)).toBe(false);
      expect(manager.getPid()).toBeNull();
    } finally {
      try {
        process.kill(pid, "SIGKILL");
      } catch {
        // already gone
      }
    }
  });

  // stigmer#2750: stop signals Temporal's whole process group, so the record
  // is checked first; a PID the OS gave to another program is never signalled.
  describe("beside a record that is not our Temporal", () => {
    async function detachedProcess(argv: string[]): Promise<number> {
      const child = spawn(process.execPath, ["-e", `process.stdout.write("ready\\n"); setInterval(() => {}, 1000);`, ...argv], {
        detached: true,
        stdio: ["ignore", "pipe", "ignore"],
      });
      await new Promise<void>((resolve) => child.stdout.once("data", () => resolve()));
      return child.pid!;
    }

    async function expectStopLeavesAlone(home: string, pid: number): Promise<void> {
      try {
        const manager = TemporalManager.forHome(home);
        await manager.stop();
        await new Promise((resolve) => setTimeout(resolve, 300));
        expect(isProcessAlive(pid)).toBe(true);
        expect(manager.getPid()).toBeNull();
        expect(await manager.isRunning()).toBe(false);
      } finally {
        try {
          process.kill(-pid, "SIGKILL");
        } catch {
          // already gone
        }
      }
    }

    it("leaves a Temporal-shaped process recorded with another start time alone", async () => {
      const home = tempHome();
      const pid = await detachedProcess(["temporal", "server", "start-dev"]);
      mkdirSync(dirname(temporalPidFile(home)), { recursive: true });
      writeFileSync(temporalPidFile(home), `${pid}\nstarted=another life\n`);
      await expectStopLeavesAlone(home, pid);
    });

    // A stand-in `temporal` binary: it reports the pinned version, so the
    // manager keeps it; it listens on the --port it is given, as the dev
    // server's frontend does; and its command line names Temporal.
    function fakeTemporal(dir: string): string {
      const bin = join(dir, "temporal");
      writeFileSync(
        bin,
        `#!${process.execPath}\nconst args = process.argv.slice(2);\n` +
          `if (args[0] === "--version") { console.log("temporal version ${DEFAULT_TEMPORAL_VERSION} (Server 1.32.2, UI 2.56.1)"); process.exit(0); }\n` +
          `require("node:net").createServer().listen(Number(args[args.indexOf("--port") + 1]), "127.0.0.1");\n`,
      );
      chmodSync(bin, 0o755);
      return bin;
    }

    it("starts its own server beside a record naming another program now, leaving that program alone", async () => {
      const home = tempHome();
      const stranger = await detachedProcess(["temporal", "server", "start-dev"]);
      const pidFile = join(home, "temporal.pid");
      writeFileSync(pidFile, `${stranger}\nstarted=another life\n`);
      const manager = new TemporalManager({
        binPath: fakeTemporal(home),
        dataDir: join(home, "temporal-data"),
        logFile: join(home, "logs", "temporal.log"),
        pidFile,
        lockFile: join(home, "temporal.lock"),
        port: await freePort(),
        uiPort: await freePort(),
      });
      try {
        await manager.start();
        const started = manager.getPid();
        expect(started).not.toBeNull();
        expect(started).not.toBe(stranger);
        expect(await manager.isRunning()).toBe(true);
        expect(isProcessAlive(stranger)).toBe(true);

        await manager.stop();
        // Our own child: gone once this process has reaped it.
        await expect.poll(() => isProcessAlive(started!)).toBe(false);
        expect(isProcessAlive(stranger)).toBe(true);
      } finally {
        await manager.stop();
        try {
          process.kill(-stranger, "SIGKILL");
        } catch {
          // already gone
        }
      }
    });

    // stigmer#4017: 7233 is Temporal's own default port, so a server there may
    // be another project's. Only the database on its command line tells.
    describe("with a Temporal already on the port", () => {
      async function startBesideHolder(dbFile: (home: string) => string[]) {
        const home = tempHome();
        const port = await freePort();
        const binPath = fakeTemporal(home);
        const holder = spawn(binPath, ["server", "start-dev", "--port", String(port), ...dbFile(home)], { detached: true, stdio: "ignore" });
        vi.mocked(findProcessByPort).mockImplementation((asked) => (asked === port ? holder.pid! : null));
        await waitForTcp({ port, timeoutMs: 5_000, label: "stand-in Temporal" });
        const manager = new TemporalManager({
          binPath,
          dataDir: join(home, "temporal-data"),
          logFile: join(home, "logs", "temporal.log"),
          pidFile: join(home, "temporal.pid"),
          lockFile: join(home, "temporal.lock"),
          port,
          uiPort: await freePort(),
        });
        const cleanUp = async () => {
          await manager.stop();
          try {
            process.kill(-holder.pid!, "SIGKILL");
          } catch {
            // already gone
          }
        };
        return { manager, port, holder: holder.pid!, pidFile: join(home, "temporal.pid"), cleanUp };
      }

      it("refuses, leaving a server Stigmer didn't start running", async () => {
        // The very binary Stigmer runs, started for a project of the user's own.
        const { manager, port, holder, cleanUp } = await startBesideHolder(() => []);
        try {
          await expect(manager.start()).rejects.toThrow(`port ${port} is already in use by pid ${holder} (`);
          expect(isProcessAlive(holder)).toBe(true);
          expect(manager.getPid()).toBeNull();
        } finally {
          await cleanUp();
        }
      });

      // stigmer#4044: without `lsof` the port lookup names nobody, so the
      // record is the only proof the holder is Stigmer's own Temporal.
      // Reuses the #4196 stand-in: override its answer to nobody.
      it("lets its own recorded server through when the port lookup finds nobody", async () => {
        const { manager, holder, pidFile, cleanUp } = await startBesideHolder((home) => [
          "--db-filename",
          join(home, "temporal-data", "temporal.db"),
        ]);
        writePidFile(pidFile, holder);
        vi.mocked(findProcessByPort).mockImplementation(() => null);
        try {
          await expect(manager.refuseForeignHolder()).resolves.toBeUndefined();
          expect(await manager.isRunning()).toBe(true);
          expect(isProcessAlive(holder)).toBe(true);
        } finally {
          await cleanUp();
        }
      });

      // stigmer#4316: a record from a CLI without the start-time line names
      // only a PID; it must still be this home's Temporal (its database file).
      it("refuses a recorded server started without this home's database", async () => {
        const { manager, port, holder, pidFile, cleanUp } = await startBesideHolder(() => []);
        writeFileSync(pidFile, `${holder}\n`);
        vi.mocked(findProcessByPort).mockImplementation(() => null);
        try {
          await expect(manager.refuseForeignHolder()).rejects.toThrow(`port ${port} is already in use`);
          expect(await manager.isRunning(), "another project's Temporal is not ours to run").toBe(false);
          expect(isProcessAlive(holder)).toBe(true);
        } finally {
          await cleanUp();
        }
      });

      // stigmer#4338: nor may stop() signal it, or isRunning() read it as ours.
      it("signals nothing and reads not running when the record names a server started without this home's database", async () => {
        const { manager, holder, pidFile, cleanUp } = await startBesideHolder(() => []);
        writeFileSync(pidFile, `${holder}\n`);
        try {
          expect(await manager.isRunning(), "another project's Temporal is not ours to run").toBe(false);
          await manager.stop();
          await new Promise((resolve) => setTimeout(resolve, 300));
          expect(isProcessAlive(holder), "stop sends it no signal").toBe(true);
        } finally {
          await cleanUp();
        }
      });

      it("replaces a server left by an earlier stigmer up", async () => {
        const { manager, holder, cleanUp } = await startBesideHolder((home) => ["--db-filename", join(home, "temporal-data", "temporal.db")]);
        try {
          await manager.start();
          await expect.poll(() => isProcessAlive(holder)).toBe(false);
          expect(manager.getPid()).not.toBe(holder);
          expect(await manager.isRunning()).toBe(true);
        } finally {
          await cleanUp();
        }
      });
    });

    // stigmer#2900: the lock names the daemon that held it; after a reboot or
    // an untidy exit the OS may give that number to any other program.
    it("starts its own server when the lock names another program now", async () => {
      const home = tempHome();
      const stranger = await detachedProcess([]);
      const lockFile = join(home, "temporal.lock");
      writeFileSync(lockFile, `${stranger}\nstarted=another life\n`);
      const manager = new TemporalManager({
        binPath: fakeTemporal(home),
        dataDir: join(home, "temporal-data"),
        logFile: join(home, "logs", "temporal.log"),
        pidFile: join(home, "temporal.pid"),
        lockFile,
        port: await freePort(),
        uiPort: await freePort(),
      });
      try {
        await manager.start();
        expect(await manager.isRunning()).toBe(true);
        expect(isProcessAlive(stranger)).toBe(true);

        await manager.stop();
        expect(isProcessAlive(stranger)).toBe(true);
      } finally {
        await manager.stop();
        try {
          process.kill(-stranger, "SIGKILL");
        } catch {
          // already gone
        }
      }
    });

    // stigmer#2993: today's lock carries a one-time token line after the
    // record; `up` still judges it by its owner.
    it("starts its own server over a tokened lock its dead owner left", async () => {
      const home = tempHome();
      const lockFile = join(home, "temporal.lock");
      writeFileSync(lockFile, `${2 ** 31 - 1}\nstarted=long ago\nlock=0123456789abcdef\n`);
      const manager = new TemporalManager({
        binPath: fakeTemporal(home),
        dataDir: join(home, "temporal-data"),
        logFile: join(home, "logs", "temporal.log"),
        pidFile: join(home, "temporal.pid"),
        lockFile,
        port: await freePort(),
        uiPort: await freePort(),
      });
      try {
        await manager.start();
        expect(await manager.isRunning()).toBe(true);
        expect(readPidFile(lockFile)).toBe(process.pid);
        expect(readFileSync(lockFile, "utf8")).not.toContain("lock=0123456789abcdef");
      } finally {
        await manager.stop();
      }
      expect(existsSync(lockFile)).toBe(false);
    });

    it("starts no second server beside a tokened lock a live owner holds", async () => {
      const home = tempHome();
      const holder = await detachedProcess([]);
      const lockFile = join(home, "temporal.lock");
      const held = `${holder}\nstarted=${processStartTime(holder)}\nlock=0123456789abcdef\n`;
      writeFileSync(lockFile, held);
      const pidFile = join(home, "temporal.pid");
      const manager = new TemporalManager({
        binPath: fakeTemporal(home),
        dataDir: join(home, "temporal-data"),
        logFile: join(home, "logs", "temporal.log"),
        pidFile,
        lockFile,
        port: await freePort(),
        uiPort: await freePort(),
      });
      try {
        await expect(manager.start()).rejects.toThrow("Temporal lock held by another process but the service is not responding");
        expect(existsSync(pidFile)).toBe(false);
        expect(await manager.isRunning()).toBe(false);
        expect(readFileSync(lockFile, "utf8")).toBe(held);
      } finally {
        try {
          process.kill(-holder, "SIGKILL");
        } catch {
          // already gone
        }
      }
    });

    it("leaves a process that is not Temporal alone, even recorded with its own start time", async () => {
      const home = tempHome();
      const pid = await detachedProcess([]);
      writePidFile(temporalPidFile(home), pid);
      await expectStopLeavesAlone(home, pid);
    });
  });

  describe("STIGMER_TEMPORAL_BIN", () => {
    it("relocates only the binary; data, log, PID and lock stay under the home", async () => {
      const home = tempHome();
      const binPath = join(tempHome(), "opt", "temporal");
      mkdirSync(join(binPath, ".."), { recursive: true });
      writeFileSync(binPath, "#!/bin/sh\n");

      const manager = TemporalManager.forHome(home, { STIGMER_TEMPORAL_BIN: binPath });
      expect(manager.binPath).toBe(binPath);

      // Nothing to download: the pre-installed binary is what ensureInstalled checks for.
      await manager.ensureInstalled();
      expect(existsSync(join(home, ".stigmer", "bin", "temporal"))).toBe(false);
      // State still lives in the home layout.
      writePidFile(temporalPidFile(home), 5151);
      expect(manager.getPid()).toBe(5151);
    });

    it("is ignored when empty, keeping the ~/.stigmer/bin default", () => {
      const home = tempHome();
      const manager = TemporalManager.forHome(home, { STIGMER_TEMPORAL_BIN: "" });
      expect(manager.binPath).toBe(join(home, ".stigmer", "bin", "temporal"));
    });
  });

  // stigmer#1319: a pin bump reaches a laptop that already has a binary only if
  // `up` asks that binary its version. The installer is injected, so these cases
  // replace binaries without the network; the fakes print the line the real CLI
  // prints (`temporal version 1.10.0 (Server 1.32.2, UI 2.56.1)`).
  describe("installing", () => {
    const PIN = DEFAULT_TEMPORAL_VERSION;

    function fakeTemporal(binPath: string, versionLine: string | null): void {
      mkdirSync(dirname(binPath), { recursive: true });
      const body = versionLine === null ? "#!/bin/sh\nexit 0\n" : `#!/bin/sh\necho '${versionLine}'\n`;
      writeFileSync(binPath, body, { mode: 0o755 });
      chmodSync(binPath, 0o755);
    }

    function versionLine(version: string): string {
      return `temporal version ${version} (Server 1.32.2, UI 2.56.1)`;
    }

    // An installer that writes a fake binary of the requested version and records each call.
    function recordingInstaller(): { install: (t: TemporalDownloadTarget) => Promise<TarballInstall>; calls: TemporalDownloadTarget[] } {
      const calls: TemporalDownloadTarget[] = [];
      const install = async (target: TemporalDownloadTarget): Promise<TarballInstall> => {
        calls.push(target);
        fakeTemporal(target.binPath, versionLine(target.version));
        return { source: "network", cache: "unused" };
      };
      return { install, calls };
    }

    function homeBin(home: string): string {
      return join(home, ".stigmer", "bin", "temporal");
    }

    // The lines the CLI's logger writes to stderr while `fn` runs.
    async function stderrOf(fn: () => Promise<void>): Promise<string[]> {
      const lines: string[] = [];
      vi.spyOn(process.stderr, "write").mockImplementation((chunk: string | Uint8Array) => {
        lines.push(String(chunk).trimEnd());
        return true;
      });
      await fn();
      return lines;
    }

    afterEach(() => {
      vi.restoreAllMocks();
    });

    it("keeps an installed binary that reports the pinned version, installing nothing", async () => {
      const home = tempHome();
      fakeTemporal(homeBin(home), versionLine(PIN));
      const installer = recordingInstaller();

      await TemporalManager.forHome(home, {}, { install: installer.install }).ensureInstalled();

      expect(installer.calls).toEqual([]);
    });

    it("replaces an installed binary of another version with the pinned one", async () => {
      const home = tempHome();
      fakeTemporal(homeBin(home), versionLine("1.5.1"));
      const installer = recordingInstaller();

      const lines = await stderrOf(() => TemporalManager.forHome(home, {}, { install: installer.install }).ensureInstalled());

      expect(installer.calls).toEqual([{ version: PIN, binPath: homeBin(home) }]);
      expect(installedTemporalVersion(homeBin(home))).toBe(PIN);
      expect(lines).toContain(`info replacing Temporal CLI from=1.5.1 to=${PIN}`);
    });

    it("replaces an installed binary that does not say its version", async () => {
      const home = tempHome();
      fakeTemporal(homeBin(home), null);
      const installer = recordingInstaller();

      const lines = await stderrOf(() => TemporalManager.forHome(home, {}, { install: installer.install }).ensureInstalled());

      expect(installer.calls).toEqual([{ version: PIN, binPath: homeBin(home) }]);
      expect(lines).toContain(`info replacing Temporal CLI from=unknown to=${PIN}`);
    });

    it("installs the pinned version when no binary is present", async () => {
      const home = tempHome();
      const installer = recordingInstaller();

      const lines = await stderrOf(() => TemporalManager.forHome(home, {}, { install: installer.install }).ensureInstalled());

      expect(installer.calls).toEqual([{ version: PIN, binPath: homeBin(home) }]);
      expect(lines).toContain(`info downloading Temporal CLI version=${PIN}`);
    });

    it("keeps a STIGMER_TEMPORAL_BIN binary of another version, and starts it as configured", async () => {
      const home = tempHome();
      const binPath = join(tempHome(), "opt", "temporal");
      fakeTemporal(binPath, versionLine("1.5.1"));
      const installer = recordingInstaller();

      const lines = await stderrOf(() =>
        TemporalManager.forHome(home, { STIGMER_TEMPORAL_BIN: binPath }, { install: installer.install }).ensureInstalled(),
      );

      expect(installer.calls).toEqual([]);
      expect(installedTemporalVersion(binPath)).toBe("1.5.1");
      expect(lines).toContain(`warn Temporal CLI at ${binPath} is 1.5.1, stigmer expects ${PIN}; starting it as configured`);
    });

    it("installs to a STIGMER_TEMPORAL_BIN path that holds no binary yet", async () => {
      const home = tempHome();
      const binPath = join(tempHome(), "opt", "temporal");
      const installer = recordingInstaller();

      await TemporalManager.forHome(home, { STIGMER_TEMPORAL_BIN: binPath }, { install: installer.install }).ensureInstalled();

      expect(installer.calls).toEqual([{ version: PIN, binPath }]);
    });
  });
});
