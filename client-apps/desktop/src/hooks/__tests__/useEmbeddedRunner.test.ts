// ---------------------------------------------------------------------------
// useEmbeddedRunner — the desktop starts its embedded runner once, with the
// right configuration, and keeps it in step with the host
//
// Run over Tauri's IPC mock (src/__test-utils__/tauri.ts): the hook's real
// `invoke` and `resolveResource` calls reach handlers named by their wire
// commands, and the session is the token the sign-in holds in memory. Pinned here:
//
//   - getRunnerConfig: the control-plane endpoint, the proxy endpoint (only
//     with a session, always with a scheme), the Temporal override, the
//     runner entry (absolute, or the dev build's live tree), the bundled
//     Node runtime, the person's PATH for the tools agents start, and the
//     operating system's trusted certificates for the runner's connections;
//   - the lifecycle: the runner starts lazily, once, however many sessions
//     ask at the same moment; a failed start surfaces its error and can be
//     retried; a runner the host already runs is adopted, not restarted;
//   - the host's truth wins after a remove, and a token update reaches only a
//     running runner;
//   - the runner's state: a runner that was up and is gone reads as stopped,
//     and starting it again gives back every conversation the window holds.
// ---------------------------------------------------------------------------

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, renderHook } from "@testing-library/react";
import {
  mockTauri,
  type CommandArgs,
  type CommandHandlers,
  type TauriMock,
} from "../../__test-utils__/tauri";
import {
  getRunnerConfig,
  useEmbeddedRunner,
  type RunnerConfig,
  type RunnerTarget,
} from "../useEmbeddedRunner";

// What the desktop's `bundled_node_path` command answers in these tests: the absolute
// path of the Node runtime the build carries (src-tauri/src/runner.rs).
const BUNDLED_NODE = "/abs/resource/resources/runtime/node";

// What `user_tool_path` answers: the PATH the person's login shell builds
// (src-tauri/src/user_path.rs), with Homebrew's and nvm's directories on it.
const USER_PATH = "/Users/ada/.nvm/versions/node/v22/bin:/opt/homebrew/bin:/usr/bin:/bin";

interface HostState {
  running: boolean;
  activeSessions: string[];
}

/** A host that answers like src-tauri's runner commands, with a live state. */
function runnerHost(overrides: CommandHandlers = {}): {
  tauri: TauriMock;
  state: HostState;
} {
  const state: HostState = {
    running: false,
    activeSessions: [],
  };
  const tauri = mockTauri({
    runner_status: () => ({ ...state }),
    bundled_node_path: () => BUNDLED_NODE,
    user_tool_path: () => USER_PATH,
    "plugin:path|resolve_directory": (args: CommandArgs) =>
      `/abs/resource/${String(args.path)}`,
    start_runner: () => {
      state.running = true;
      return null;
    },
    // Idempotent, like the host's own sets (crates/stigmer-runner-host/src/host.rs).
    add_session: (args: CommandArgs) => {
      const id = String(args.sessionId);
      if (!state.activeSessions.includes(id)) state.activeSessions.push(id);
      return `session:${id}`;
    },
    remove_session: () => null,
    update_runner_token: () => null,
    ...overrides,
  });
  return { tauri, state };
}

// The server the app talks to in these tests, and the person's token on it.
const SERVER = "https://stigmer.acme.internal";
let target: RunnerTarget = { server: SERVER, accessToken: null };
const getAccessToken = () => target.accessToken;

function signIn(accessToken: string) {
  target = { ...target, accessToken };
}

function useRunnerOnServer() {
  return useEmbeddedRunner({ server: target.server, getAccessToken });
}

/** Start the runner through the hook, as the first session does, and read the config it was given. */
async function startedConfig(tauri: TauriMock): Promise<RunnerConfig> {
  const { result } = renderHook(() => useRunnerOnServer());
  await act(async () => {
    await result.current.addSession("test-session");
  });
  const [start] = tauri.callsTo("start_runner");
  expect(start).toBeDefined();
  return start?.config as RunnerConfig;
}

beforeEach(() => {
  target = { server: SERVER, accessToken: null };
  vi.unstubAllEnvs();
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("getRunnerConfig: the session and the proxy", () => {
  it("hands the runner the person's access token as its control-plane credential", async () => {
    const { tauri } = runnerHost();
    signIn("real-access-token");

    expect((await startedConfig(tauri)).stigmerToken).toBe("real-access-token");
  });

  it("gives no token and no proxy when nobody is signed in", async () => {
    runnerHost();

    const config = await getRunnerConfig(target);
    expect(config.stigmerToken).toBeUndefined();
    expect(config.proxyEndpoint).toBeUndefined();
  });

  it("treats an empty stored access token as no session", async () => {
    runnerHost();
    signIn("");

    const config = await getRunnerConfig(target);
    expect(config.stigmerToken).toBeUndefined();
    expect(config.proxyEndpoint).toBeUndefined();
  });

  it("points the control plane and the proxy at the server the app talks to", async () => {
    runnerHost();
    signIn("acme-token");

    const config = await getRunnerConfig(target);
    expect(config.stigmerEndpoint).toBe(SERVER);
    expect(config.proxyEndpoint).toBe(SERVER);
    expect(config.stigmerToken).toBe("acme-token");
  });
});

describe("getRunnerConfig: the proxy beside a sidecar", () => {
  it("points the proxy at the API, not at the dev sidecar the control plane goes through", async () => {
    vi.stubEnv("VITE_STIGMER_SIDECAR_ENDPOINT", "localhost:9090");
    vi.stubEnv("VITE_STIGMER_API_URL", "http://localhost:9090");
    runnerHost();
    signIn("token");

    const config = await getRunnerConfig({ server: "http://localhost:9090", accessToken: "token" });
    expect(config.stigmerEndpoint).toBe("localhost:9090");
    expect(config.proxyEndpoint).toBe("http://localhost:9090");
  });

  it("uses no sidecar when the build's own address is not one", async () => {
    vi.stubEnv("VITE_STIGMER_SIDECAR_ENDPOINT", "localhost:9090");
    vi.stubEnv("VITE_STIGMER_API_URL", "not an address");
    runnerHost();

    const config = await getRunnerConfig({ server: SERVER, accessToken: null });
    expect(config.stigmerEndpoint).toBe(SERVER);
  });

  it("goes straight to another server the person chose, past the build's sidecar", async () => {
    vi.stubEnv("VITE_STIGMER_SIDECAR_ENDPOINT", "localhost:9090");
    vi.stubEnv("VITE_STIGMER_API_URL", "http://localhost:9090");
    runnerHost();

    const config = await getRunnerConfig({ server: SERVER, accessToken: "token" });
    expect(config.stigmerEndpoint).toBe(SERVER);
  });
});

describe("getRunnerConfig: Temporal and the control-plane endpoint", () => {
  beforeEach(() => {
    signIn("cloud-token");
  });

  it("omits temporalAddress by default so the runner self-discovers it", async () => {
    vi.stubEnv("VITE_STIGMER_TEMPORAL_ADDRESS", "");
    runnerHost();

    expect("temporalAddress" in (await getRunnerConfig(target))).toBe(false);
  });

  it("honors an explicit VITE_STIGMER_TEMPORAL_ADDRESS override", async () => {
    vi.stubEnv("VITE_STIGMER_TEMPORAL_ADDRESS", "temporal.dev:7233");
    runnerHost();

    expect((await getRunnerConfig(target)).temporalAddress).toBe("temporal.dev:7233");
  });

  it("prefers the sidecar endpoint over the API URL when both are set (local dev)", async () => {
    vi.stubEnv("VITE_STIGMER_SIDECAR_ENDPOINT", "localhost:9090");
    vi.stubEnv("VITE_STIGMER_API_URL", "http://localhost:9090/");
    runnerHost();

    expect((await getRunnerConfig({ server: "http://localhost:9090", accessToken: "t" })).stigmerEndpoint).toBe(
      "localhost:9090",
    );
  });
});

describe("getRunnerConfig: the runner entry and the Node runtime", () => {
  it("passes an absolute runnerEntry resolved from the resource directory", async () => {
    // Regression guard for stigmer/stigmer#172: a relative entry resolves against the
    // process cwd (`/` for a packaged GUI app) and breaks. The hook must hand
    // start_runner an absolute path produced by resolveResource.
    const { tauri } = runnerHost();

    const config = await getRunnerConfig(target);
    expect(tauri.callsTo("plugin:path|resolve_directory")).toEqual([
      expect.objectContaining({ path: "resources/runner/dist/main.js" }),
    ]);
    expect(config.runnerEntry).toBe(
      "/abs/resource/resources/runner/dist/main.js",
    );
  });

  it("prefers VITE_STIGMER_RUNNER_ENTRY in dev and bypasses the staged copy", async () => {
    // Regression guard for stigmer/stigmer#181: Tauri's staged resource copy
    // drifts (fresh dist/ over stale src/) and trips the runner freshness guard.
    // In dev, setup-runner-dev.sh injects the live in-repo runner entry, which the
    // hook must use verbatim instead of resolving the drift-prone staged copy.
    vi.stubEnv(
      "VITE_STIGMER_RUNNER_ENTRY",
      "/repo/backend/services/runner/dist/main.js",
    );
    const { tauri } = runnerHost();

    const config = await getRunnerConfig(target);
    expect(tauri.callsTo("plugin:path|resolve_directory")).toEqual([]);
    expect(config.runnerEntry).toBe(
      "/repo/backend/services/runner/dist/main.js",
    );
  });

  it("ignores VITE_STIGMER_RUNNER_ENTRY in a packaged build", async () => {
    vi.stubEnv("DEV", false);
    vi.stubEnv(
      "VITE_STIGMER_RUNNER_ENTRY",
      "/repo/backend/services/runner/dist/main.js",
    );
    runnerHost();

    expect((await getRunnerConfig(target)).runnerEntry).toBe(
      "/abs/resource/resources/runner/dist/main.js",
    );
  });

  it("starts the runner with the bundled Node runtime, never a bare `node`", async () => {
    // Regression guard for stigmer/stigmer#1068: a bare `node` resolves against the GUI
    // session's PATH, which for an app launched from Finder, the Dock or the Start menu
    // holds no user-installed Node. The hook must hand start_runner the absolute path of
    // the engine the build carries, as the desktop's bundled_node_path command reports it.
    const { tauri } = runnerHost();

    const config = await startedConfig(tauri);
    expect(tauri.callsTo("bundled_node_path")).toHaveLength(1);
    expect(config.nodeBinary).toBe(BUNDLED_NODE);
  });
});

describe("DSK-03 the tools agents start see the person's own PATH", () => {
  it("hands the runner the PATH the person's login shell builds", async () => {
    // stigmer/stigmer#1347: an app opened from Finder sees only the session's
    // bare PATH, so an `npx` MCP server or a shell step calling `brew` failed
    // with "command not found". The host reads the login shell's PATH and the
    // runner passes it to the tools it starts.
    const { tauri } = runnerHost();

    const config = await startedConfig(tauri);
    expect(tauri.callsTo("user_tool_path")).toHaveLength(1);
    expect(config.extraEnv?.PATH).toBe(USER_PATH);
  });

  it("passes only PATH from the shell, nothing else", async () => {
    runnerHost();

    const config = await getRunnerConfig(target);
    expect(Object.keys(config.extraEnv ?? {}).sort()).toEqual(["NODE_USE_SYSTEM_CA", "PATH"]);
  });

  it("leaves the runner's environment alone when the host has no PATH to give", async () => {
    runnerHost({ user_tool_path: () => "" });

    expect((await getRunnerConfig(target)).extraEnv).toEqual({ NODE_USE_SYSTEM_CA: "1" });
  });

  it("has the runner trust the certificates the computer trusts, as the app's window does", async () => {
    // A server behind a company's own CA opens in the window, which asks the
    // operating system. The runner verifies the same server with Node, which
    // trusts only its built-in list unless it is told to ask too (stigmer/stigmer#2953).
    runnerHost();
    signIn("acme-token");

    const config = await getRunnerConfig(target);
    expect(config.proxyEndpoint).toBe(SERVER);
    expect(config.extraEnv?.NODE_USE_SYSTEM_CA).toBe("1");
    expect(config.extraEnv).not.toHaveProperty("NODE_TLS_REJECT_UNAUTHORIZED");
  });
});

describe("DSK-05 the runner's state", () => {
  it("reads idle before anything ran, then ready with the conversations it holds", async () => {
    runnerHost();
    const { result } = renderHook(() => useRunnerOnServer());
    expect(result.current.state).toEqual({ kind: "idle" });

    await act(async () => {
      await result.current.addSession("s1");
    });
    expect(result.current.state).toEqual({ kind: "ready", conversations: 1 });
  });

  it("reads starting while the runner starts", async () => {
    let finishStart: () => void = () => {};
    const { tauri, state } = runnerHost({
      start_runner: () =>
        new Promise<null>((resolve) => {
          finishStart = () => {
            state.running = true;
            resolve(null);
          };
        }),
    });
    const { result } = renderHook(() => useRunnerOnServer());

    let added: Promise<string> = Promise.resolve("");
    await act(async () => {
      added = result.current.addSession("s1");
      await vi.waitFor(() => expect(tauri.callsTo("start_runner")).toHaveLength(1));
    });
    expect(result.current.state).toEqual({ kind: "starting" });

    await act(async () => {
      finishStart();
      await added;
    });
    expect(result.current.state.kind).toBe("ready");
  });

  it("reads stopped when a status read finds gone a runner that was up", async () => {
    const { state } = runnerHost();
    const { result } = renderHook(() => useRunnerOnServer());
    await act(async () => {
      await result.current.addSession("s1");
    });

    state.running = false;
    state.activeSessions = [];
    await act(async () => {
      await result.current.refreshStatus();
    });

    expect(result.current.state).toEqual({ kind: "stopped" });
  });

  it("does not read a runner that never ran as stopped", async () => {
    runnerHost();
    const { result } = renderHook(() => useRunnerOnServer());

    await act(async () => {
      await result.current.refreshStatus();
    });

    expect(result.current.state).toEqual({ kind: "idle" });
  });

  it("restarts a stopped runner and gives it back every conversation the window holds", async () => {
    const { tauri, state } = runnerHost();
    const { result } = renderHook(() => useRunnerOnServer());
    await act(async () => {
      await result.current.addSession("s1");
      await result.current.addSession("s2");
      await result.current.addSession("closed");
    });
    // A conversation the window closed is not given back.
    state.activeSessions = ["s1", "s2"];
    await act(async () => {
      await result.current.removeSession("closed");
    });

    state.running = false;
    state.activeSessions = [];
    await act(async () => {
      await result.current.refreshStatus();
    });
    const addsBefore = tauri.callsTo("add_session").length;

    await act(async () => {
      await result.current.restart();
    });

    expect(tauri.callsTo("start_runner")).toHaveLength(2);
    expect(tauri.callsTo("add_session").slice(addsBefore)).toEqual([
      { sessionId: "s1" },
      { sessionId: "s2" },
    ]);
    expect(state.activeSessions).toEqual(["s1", "s2"]);
    expect(result.current.state).toEqual({ kind: "ready", conversations: 2 });
  });

  it("gives the held conversations back when another conversation starts a stopped runner", async () => {
    const { tauri, state } = runnerHost();
    const { result } = renderHook(() => useRunnerOnServer());
    await act(async () => {
      await result.current.addSession("s1");
    });
    state.running = false;
    state.activeSessions = [];
    await act(async () => {
      await result.current.refreshStatus();
    });

    await act(async () => {
      await result.current.addSession("s2");
    });

    expect(tauri.callsTo("start_runner")).toHaveLength(2);
    expect(state.activeSessions).toEqual(["s1", "s2"]);
    expect(result.current.state).toEqual({ kind: "ready", conversations: 2 });
  });

  it("reads failed with the host's reason, and Try again starts it", async () => {
    let failing = true;
    const { state } = runnerHost({
      start_runner: () => {
        if (failing) throw "node binary `/x/node` was not found";
        state.running = true;
        return null;
      },
    });
    const { result } = renderHook(() => useRunnerOnServer());
    await act(async () => {
      await expect(result.current.addSession("s1")).rejects.toBeDefined();
    });
    expect(result.current.state).toEqual({
      kind: "failed",
      reason: "node binary `/x/node` was not found",
    });

    failing = false;
    await act(async () => {
      await result.current.restart();
    });
    expect(result.current.state).toEqual({ kind: "ready", conversations: 1 });
  });

  it("keeps the failure when Restart fails again, and reads the host no further", async () => {
    const { tauri } = runnerHost({
      start_runner: () => {
        throw "spawn failed";
      },
    });
    const { result } = renderHook(() => useRunnerOnServer());

    await act(async () => {
      await result.current.restart();
    });
    expect(result.current.state).toEqual({ kind: "failed", reason: "spawn failed" });
    expect(tauri.callsTo("runner_status")).toHaveLength(1);
  });
});

describe("the runner lifecycle", () => {
  it("starts the runner lazily: nothing at mount, then on the first session", async () => {
    const { tauri } = runnerHost();
    const { result } = renderHook(() => useRunnerOnServer());
    expect(tauri.calls).toEqual([]);
    expect(result.current.isRunning).toBe(false);
    expect(result.current.activeSessions).toEqual([]);

    let queue = "";
    await act(async () => {
      queue = await result.current.addSession("s1");
    });

    expect(queue).toBe("session:s1");
    expect(tauri.callsTo("start_runner")).toHaveLength(1);
    expect(result.current.isRunning).toBe(true);
    expect(result.current.activeSessions).toEqual(["s1"]);
  });

  it("starts the runner once when several sessions ask at the same moment", async () => {
    // Regression guard for stigmer/stigmer#1505: the start guard was set only
    // after the status read, so two callers both started the runner and the
    // host refused the second.
    let finishStart: () => void = () => {};
    const { tauri, state } = runnerHost({
      start_runner: () =>
        new Promise<null>((resolve) => {
          finishStart = () => {
            state.running = true;
            resolve(null);
          };
        }),
    });
    const { result } = renderHook(() => useRunnerOnServer());

    let both: Promise<[string, string]> = Promise.resolve(["", ""]);
    await act(async () => {
      both = Promise.all([
        result.current.addSession("s1"),
        result.current.addSession("s2"),
      ]);
      await vi.waitFor(() =>
        expect(tauri.callsTo("start_runner")).toHaveLength(1),
      );
    });
    await act(async () => {
      finishStart();
      await both;
    });

    expect(tauri.callsTo("start_runner")).toHaveLength(1);
    expect(result.current.activeSessions).toEqual(["s1", "s2"]);
  });

  it("starts the runner again once it has exited since it was started", async () => {
    // The second half of stigmer/stigmer#1505: a start that succeeded is not
    // remembered forever, so a runner that later exited is started again.
    const { tauri, state } = runnerHost();
    const { result } = renderHook(() => useRunnerOnServer());
    await act(async () => {
      await result.current.addSession("s1");
    });

    state.running = false;
    state.activeSessions = [];
    await act(async () => {
      await result.current.addSession("s2");
    });

    expect(tauri.callsTo("start_runner")).toHaveLength(2);
    expect(result.current.isRunning).toBe(true);
  });

  it("gives every caller waiting on one failed start the same error", async () => {
    let fail: (reason: string) => void = () => {};
    const { tauri } = runnerHost({
      start_runner: () =>
        new Promise<null>((_resolve, reject) => {
          fail = reject;
        }),
    });
    const { result } = renderHook(() => useRunnerOnServer());

    let outcomes: Promise<PromiseSettledResult<string>[]> = Promise.resolve([]);
    await act(async () => {
      outcomes = Promise.allSettled([
        result.current.addSession("s1"),
        result.current.addSession("s2"),
      ]);
      await vi.waitFor(() =>
        expect(tauri.callsTo("start_runner")).toHaveLength(1),
      );
    });
    await act(async () => {
      fail("spawn failed");
      await outcomes;
    });

    expect((await outcomes).map((outcome) => outcome.status)).toEqual([
      "rejected",
      "rejected",
    ]);
    expect(tauri.callsTo("start_runner")).toHaveLength(1);
    expect(tauri.callsTo("add_session")).toEqual([]);
    expect(result.current.error).toBe("spawn failed");
  });

  it("surfaces a build without its runtime as the start error instead of spawning", async () => {
    const missing = "This build of Stigmer carries no Node runtime";
    const { tauri } = runnerHost({
      bundled_node_path: () => {
        throw missing;
      },
    });
    const { result } = renderHook(() => useRunnerOnServer());

    await act(async () => {
      await expect(result.current.addSession("test-session")).rejects.toBe(
        missing,
      );
    });

    expect(tauri.callsTo("start_runner")).toEqual([]);
    expect(result.current.error).toBe(missing);
    expect(result.current.isRunning).toBe(false);
  });

  it("lets a failed start be retried, and clears the error once it succeeds", async () => {
    let failing = true;
    const { tauri, state } = runnerHost({
      start_runner: () => {
        if (failing) throw "spawn failed";
        state.running = true;
        return null;
      },
    });
    const { result } = renderHook(() => useRunnerOnServer());

    await act(async () => {
      await expect(result.current.addSession("s1")).rejects.toBe(
        "spawn failed",
      );
    });
    expect(result.current.error).toBe("spawn failed");

    failing = false;
    await act(async () => {
      await result.current.addSession("s1");
    });

    expect(tauri.callsTo("start_runner")).toHaveLength(2);
    expect(result.current.error).toBeNull();
    expect(result.current.isRunning).toBe(true);
  });

  it("adopts a runner the host already runs, with its sessions, instead of starting another", async () => {
    const { tauri, state } = runnerHost();
    state.running = true;
    state.activeSessions = ["earlier"];
    const { result } = renderHook(() => useRunnerOnServer());

    await act(async () => {
      await result.current.addSession("s1");
    });

    expect(tauri.callsTo("start_runner")).toEqual([]);
    expect(result.current.activeSessions).toEqual(["earlier", "s1"]);
    expect(result.current.isRunning).toBe(true);
    expect(result.current.state).toEqual({ kind: "ready", conversations: 2 });
  });

  it("lists a session once, however many times it is added", async () => {
    runnerHost();
    const { result } = renderHook(() => useRunnerOnServer());

    await act(async () => {
      await result.current.addSession("s1");
      await result.current.addSession("s1");
    });
    expect(result.current.activeSessions).toEqual(["s1"]);
  });

  it("takes the host's word after a remove, keeping a session whose run continues in the background", async () => {
    const { tauri, state } = runnerHost();
    const { result } = renderHook(() => useRunnerOnServer());
    await act(async () => {
      await result.current.addSession("s1");
      await result.current.addSession("s2");
    });

    // The host defers s1's teardown (a run is in flight) and drops s2.
    state.activeSessions = ["s1"];
    await act(async () => {
      await result.current.removeSession("s2");
    });

    expect(tauri.callsTo("remove_session")).toEqual([{ sessionId: "s2" }]);
    expect(result.current.activeSessions).toEqual(["s1"]);
  });

  it("keeps the last known state when a status poll fails", async () => {
    const { tauri } = runnerHost();
    const { result } = renderHook(() => useRunnerOnServer());
    await act(async () => {
      await result.current.addSession("s1");
    });

    tauri.handle({
      runner_status: () => {
        throw "host busy";
      },
    });
    await act(async () => {
      await result.current.refreshStatus();
    });

    expect(result.current.isRunning).toBe(true);
    expect(result.current.activeSessions).toEqual(["s1"]);
  });
});

describe("updateRunnerToken", () => {
  it("sends the new token to a running runner", async () => {
    const { tauri, state } = runnerHost();
    state.running = true;
    const { result } = renderHook(() => useRunnerOnServer());

    await act(async () => {
      await result.current.updateRunnerToken("new-token");
    });
    expect(tauri.callsTo("update_runner_token")).toEqual([
      { token: "new-token" },
    ]);
  });

  it("sends nothing when the runner is not running", async () => {
    const { tauri } = runnerHost();
    const { result } = renderHook(() => useRunnerOnServer());

    await act(async () => {
      await result.current.updateRunnerToken("new-token");
    });
    expect(tauri.callsTo("runner_status")).toHaveLength(1);
    expect(tauri.callsTo("update_runner_token")).toEqual([]);
  });
});
