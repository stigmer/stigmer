// Lifecycle manager for the local Temporal dev server.
//
// Built on the shared primitives (file lock, PID file, TCP readiness). It installs the
// `temporal` binary on demand, replacing one under ~/.stigmer/bin that reports
// a version other than the pin (stigmer#1319), starts the dev server in its own process group,
// and answers "is it really running?" with a layered check (the process recorded, by PID and start
// time, alive, a Temporal server, and started on this home's database -> port listening); stop
// signals the group only after the same check, so a PID the OS has handed to another program, or
// another project's Temporal, is never signalled (stigmer#2750, stigmer#4338). Start is
// idempotent: a healthy instance that Stigmer started is reused. A program Stigmer didn't start
// is never signalled or used: while one holds the port, start refuses.
// Stop returns only once the process itself has exited, not when its port
// closes: the dev server goes on writing its database for a moment after it
// stops listening, and a new one started meanwhile would open the same file
// (stigmer#1175).

import { existsSync, mkdirSync, openSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { spawn } from "node:child_process";
import { log } from "../../logger.js";
import { CliExitError } from "../../errors/cli-exit-error.js";
import { ExitCode } from "@stigmer/client/exit-codes";
import { tcpConnects, waitForTcp } from "../net/tcp.js";
import { binDir, logDir, temporalDataDir, temporalLockFile, temporalPidFile } from "../paths.js";
import { TEMPORAL_PORT, TEMPORAL_UI_PORT } from "../constants.js";
import { type FileLock, acquireLock } from "../state/lock.js";
import { readPidFile, recordedLiveProcess, removePidFile, writePidFile } from "../state/pidfile.js";
import { findProcessByPort, heldPortMessage, isOtherLiveProcess, killProcessGroup } from "../state/proc.js";
import {
  DEFAULT_TEMPORAL_VERSION,
  downloadTemporalCli,
  installedTemporalVersion,
  type TarballInstall,
  type TemporalDownloadTarget,
} from "./download.js";
import { isLikelyTemporal, isOwnTemporal, processCommandLine } from "./inspect.js";

const READY_TIMEOUT_MS = 10_000;
const STOP_POLL_MS = 500;
const STOP_TIMEOUT_MS = 10_000;

/**
 * Env var naming a pre-installed `temporal` binary to use instead of the one
 * the CLI downloads into ~/.stigmer/bin — the STIGMER_NODE_BIN precedent. The
 * all-in-one image bakes the binary read-only off its data volume and points
 * here; `ensureInstalled` then has nothing to download. A binary named here is
 * the operator's: one that reports another version is warned about and run,
 * never replaced.
 */
export const TEMPORAL_BIN_ENV = "STIGMER_TEMPORAL_BIN";

export interface TemporalManagerOptions {
  /** Path to the temporal binary (~/.stigmer/bin/temporal, or STIGMER_TEMPORAL_BIN). */
  binPath: string;
  /** Temporal dev-server data directory (~/.stigmer/temporal-data). */
  dataDir: string;
  /** Log file the dev server's output is appended to. */
  logFile: string;
  /** PID file (kept for debugging; the lock is the source of truth). */
  pidFile: string;
  /** Single-instance lock file. */
  lockFile: string;
  version?: string;
  port?: number;
  uiPort?: number;
  /**
   * Whether the binary at `binPath` is the CLI's own, so one reporting another
   * version is replaced. False for a STIGMER_TEMPORAL_BIN binary. Default true.
   */
  ownsBinary?: boolean;
  /** Installs the pinned binary; defaults to the release download (tests inject one). */
  install?: (target: TemporalDownloadTarget) => Promise<TarballInstall>;
}

export class TemporalManager {
  /** The `temporal` binary this manager runs (downloaded, or pre-installed via STIGMER_TEMPORAL_BIN). */
  readonly binPath: string;
  private readonly dataDir: string;
  private readonly logFile: string;
  private readonly pidFile: string;
  private readonly lockFile: string;
  private readonly version: string;
  private readonly port: number;
  private readonly uiPort: number;
  private readonly ownsBinary: boolean;
  private readonly install: (target: TemporalDownloadTarget) => Promise<TarballInstall>;
  private lock: FileLock | null = null;

  constructor(options: TemporalManagerOptions) {
    this.binPath = options.binPath;
    this.dataDir = options.dataDir;
    this.logFile = options.logFile;
    this.pidFile = options.pidFile;
    this.lockFile = options.lockFile;
    this.version = options.version ?? DEFAULT_TEMPORAL_VERSION;
    this.port = options.port ?? TEMPORAL_PORT;
    this.uiPort = options.uiPort ?? TEMPORAL_UI_PORT;
    this.ownsBinary = options.ownsBinary ?? true;
    this.install = options.install ?? downloadTemporalCli;
  }

  /**
   * Build a manager from the standard ~/.stigmer layout. The binary alone may
   * be relocated through STIGMER_TEMPORAL_BIN; the dev server's data, log,
   * PID and lock stay under the home, because they are state, not software.
   * `seams` carries the installer and the port tests inject.
   */
  static forHome(
    home: string = homedir(),
    env: NodeJS.ProcessEnv = process.env,
    seams: Pick<TemporalManagerOptions, "install" | "port"> = {},
  ): TemporalManager {
    const binOverride = env[TEMPORAL_BIN_ENV];
    const overridden = binOverride !== undefined && binOverride !== "";
    return new TemporalManager({
      ...seams,
      binPath: overridden ? binOverride : join(binDir(home), "temporal"),
      ownsBinary: !overridden,
      dataDir: temporalDataDir(home),
      logFile: join(logDir(home), "temporal.log"),
      pidFile: temporalPidFile(home),
      lockFile: temporalLockFile(home),
    });
  }

  /** host:port of the Temporal frontend. */
  get address(): string {
    return `127.0.0.1:${this.port}`;
  }

  // The dev server's database. Its path on a process's command line marks that
  // process as a server this home's stack started.
  private get dbFile(): string {
    return join(this.dataDir, "temporal.db");
  }

  /** PID of the running dev server, or null. */
  getPid(): number | null {
    return readPidFile(this.pidFile);
  }

  /**
   * Make the binary at `binPath` the pinned version, installing it on demand.
   * A present binary is asked its version, and one that reports the pin is
   * kept. The CLI's own binary is replaced when it reports another version or
   * none, so a pin bump reaches a machine that installed an older one; a
   * STIGMER_TEMPORAL_BIN binary is warned about and started as configured.
   */
  async ensureInstalled(): Promise<void> {
    if (existsSync(this.binPath)) {
      const found = installedTemporalVersion(this.binPath);
      if (found === this.version) {
        log.debug("temporal CLI already installed", { path: this.binPath, version: found });
        return;
      }
      if (!this.ownsBinary) {
        log.warn(
          `Temporal CLI at ${this.binPath} is ${found ?? "unknown"}, stigmer expects ${this.version}; starting it as configured`,
        );
        return;
      }
      log.info("replacing Temporal CLI", { from: found ?? "unknown", to: this.version });
    } else {
      log.info("downloading Temporal CLI", { version: this.version });
    }
    await this.install({ version: this.version, binPath: this.binPath });
    log.info("Temporal CLI installed", { path: this.binPath, version: this.version });
  }

  /**
   * Refuse when something Stigmer didn't start holds the port, naming the
   * holder where it can be named. A server left by an earlier `stigmer up`
   * passes: the recorded process (stigmer#4044), or the port's holder, must
   * be a Temporal started with this home's database file. start() reuses a
   * healthy recorded server rather than replacing it.
   */
  async refuseForeignHolder(): Promise<void> {
    // The record first (stigmer#4044): a recorded process of this home's
    // passes without `lsof`, which a slim Linux machine may not have, and
    // then the port lookup below can only answer "nobody I can name". A
    // record without this home's database on its command line is not a
    // recorded process at all (stigmer#4316, stigmer#4338).
    if (this.recordedTemporal() !== null) return;
    if (!(await tcpConnects(this.port, "127.0.0.1", 1000))) return;
    const holder = findProcessByPort(this.port);
    if (holder !== null && isOwnTemporal(holder, this.dbFile)) return;
    const command = holder === null ? null : processCommandLine(holder);
    throw new CliExitError(heldPortMessage(this.port, holder, command), ExitCode.General, [
      "Stigmer didn't start it, so it was left running. Stop it, then run stigmer up again.",
    ]);
  }

  /**
   * Start the dev server. Idempotent: reuses a healthy instance, reclaims a lock
   * left by a dead daemon, and refuses to start when something Stigmer didn't
   * start holds the port, or when another live process holds the lock without a
   * responding server.
   */
  async start(): Promise<void> {
    if (await this.isRunning()) {
      log.info("Temporal already running and healthy — reusing", { address: this.address });
      return;
    }

    await this.refuseForeignHolder();

    // A lock we still hold means Temporal died under us; drop it so we can
    // re-acquire cleanly.
    if (this.lock !== null) {
      log.info("releasing stale Temporal lock (server died while we held it)");
      this.lock.release();
      this.lock = null;
      removePidFile(this.pidFile);
    }

    this.cleanupStaleProcesses();

    const lock = acquireLock(this.lockFile);
    if (lock === null) {
      // Another live process owns the lock. If its server answers, reuse it;
      // otherwise we cannot safely start a competing instance.
      if (await this.isPortInUse()) {
        log.info("Temporal lock held by another process and port is active — reusing");
        return;
      }
      throw new CliExitError("Temporal lock held by another process but the service is not responding", ExitCode.General);
    }
    this.lock = lock;

    try {
      await this.ensureInstalled();
      mkdirSync(this.dataDir, { recursive: true });
      mkdirSync(dirname(this.logFile), { recursive: true });

      const pid = this.spawnServer();
      writePidFile(this.pidFile, pid);
      log.info("Temporal dev server started", { pid, port: this.port });

      await waitForTcp({ port: this.port, timeoutMs: READY_TIMEOUT_MS, label: "temporal dev server" });
      log.info("Temporal is ready", { address: this.address });
    } catch (err) {
      const pid = this.getPid();
      if (pid !== null) killProcessGroup(pid, "SIGKILL");
      removePidFile(this.pidFile);
      this.lock?.release();
      this.lock = null;
      throw err;
    }
  }

  /**
   * Stop the dev server gracefully (SIGTERM, then SIGKILL), releasing the lock.
   * The process group is signalled only once the recorded PID is proven to be
   * the process recorded, a Temporal server, and started on this home's
   * database; a record naming anything else is released with no signal sent
   * (stigmer#2750, stigmer#4338).
   */
  async stop(): Promise<void> {
    const pid = this.recordedTemporal();
    if (pid === null) {
      this.finishStop();
      return;
    }

    killProcessGroup(pid, "SIGTERM");
    log.info("sent SIGTERM to Temporal process group", { pid });

    const deadline = Date.now() + STOP_TIMEOUT_MS;
    while (Date.now() < deadline) {
      if (this.hasExited(pid)) {
        this.finishStop();
        log.info("Temporal stopped");
        return;
      }
      await sleep(STOP_POLL_MS);
    }

    log.warn("Temporal did not stop gracefully — force killing process group", { pid });
    killProcessGroup(pid, "SIGKILL");
    this.finishStop();
  }

  /** Layered liveness: a recorded process that is this home's, still alive -> actually Temporal -> port open. */
  async isRunning(): Promise<boolean> {
    if (this.recordedTemporal() === null) return false;
    return this.isPortInUse();
  }

  // The recorded PID while it is the process recorded (same PID, same start
  // time), still looks like the Temporal server, and runs on this home's
  // database file — another project's Temporal on the record is not ours
  // (stigmer#4338); null otherwise.
  private recordedTemporal(): number | null {
    const pid = recordedLiveProcess(this.pidFile);
    return pid !== null && isLikelyTemporal(pid, this.binPath) && isOwnTemporal(pid, this.dbFile) ? pid : null;
  }

  // Gone, or the PID no longer names a Temporal process: a PID reused by
  // something else is never waited on, nor force-killed.
  private hasExited(pid: number): boolean {
    return !isOtherLiveProcess(pid) || !isLikelyTemporal(pid, this.binPath);
  }

  private isPortInUse(): Promise<boolean> {
    return tcpConnects(this.port, "127.0.0.1", 100);
  }

  private finishStop(): void {
    removePidFile(this.pidFile);
    this.lock?.release();
    this.lock = null;
  }

  // Start the dev server detached in its own process group so the whole tree can
  // later be signaled, with output appended to the Temporal log file.
  private spawnServer(): number {
    const out = openSync(this.logFile, "a");
    const child = spawn(
      this.binPath,
      [
        "server",
        "start-dev",
        "--port",
        String(this.port),
        "--db-filename",
        this.dbFile,
        "--ui-port",
        String(this.uiPort),
        "--log-format",
        "json",
      ],
      { detached: true, stdio: ["ignore", out, out] },
    );
    child.unref();
    if (child.pid === undefined) {
      throw new CliExitError("failed to start Temporal process", ExitCode.General);
    }
    return child.pid;
  }

  // Remove a stale PID file, or kill a Temporal that an earlier `stigmer up`
  // left on our port.
  private cleanupStaleProcesses(): void {
    if (this.getPid() !== null) {
      if (this.recordedTemporal() === null) removePidFile(this.pidFile);
      return;
    }
    const orphan = findProcessByPort(this.port);
    if (orphan !== null && isOwnTemporal(orphan, this.dbFile)) {
      log.warn("killing orphaned Temporal found via port", { pid: orphan, port: this.port });
      killProcessGroup(orphan, "SIGKILL");
    }
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}
