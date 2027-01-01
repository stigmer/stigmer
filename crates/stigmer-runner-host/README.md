# stigmer-runner-host

Embed the [Stigmer](https://stigmer.ai) runner as a manager-mode subprocess and drive it
over its stdin/stdout JSON IPC — without hand-rolling the spawn, handshake, and lifecycle
plumbing.

`RunnerHost` is the framework-agnostic driver (no Tauri dependency in the default build).
A `tauri` feature adds the desktop binding (`RunnerState` + the `#[tauri::command]`
surface). The Stigmer desktop app is its first consumer.

## Usage

```rust
use stigmer_runner_host::{RunnerHost, RunnerConfig};

let host = RunnerHost::new();
host.start(RunnerConfig {
    // Absolute path to the Node binary. A packaged GUI app should ship its own
    // runtime and pass its path: an app launched from Finder, the Dock or the
    // Start menu does not inherit the shell's PATH, so a bare "node" usually
    // resolves to nothing (`NodeBinaryNotFound`).
    node_binary: "/path/to/resources/runtime/node".into(),
    // Absolute path. In a packaged app, resolve it from the resource directory
    // (e.g. Tauri's `app.path().resolve(.., BaseDirectory::Resource)`) — `node`
    // resolves a relative entry against the working directory, which is `/` for a
    // GUI app. A path that does not resolve fails fast with `RunnerEntryNotFound`.
    runner_entry: "/path/to/resources/runner/dist/main.js".into(),
    temporal_address: Some("localhost:7233".into()),
    stigmer_endpoint: "http://localhost:7234".into(),
    temporal_namespace: None,
    stigmer_token: None,
    anthropic_api_key: None,
    openai_api_key: None,
    gemini_api_key: None,
    workspace_root_dir: None,
    proxy_endpoint: None,
    // OSS/local mode: point at the same artifact dir the stigmer-server uses
    // (its ARTIFACT_LOCAL_BASE_PATH). None uses the aligned default
    // ~/.stigmer/data/artifacts. Ignored when proxy_endpoint is set.
    local_artifact_path: None,
    extra_env: Default::default(),
})
.await?;

host.add_session("ses_abc123").await?;
// ... later
host.remove_session("ses_abc123").await?;
host.stop().await?;
```

The crate drives the runner; it does not ship it. Your app supplies both halves: the
runner's JavaScript (`runner_entry`, the slim `@stigmer/runner-slim` build is made for
packaging) and the Node that runs it (`node_binary`). A bare name in `node_binary` is
looked up on the host process's PATH, which suits a host started from a shell; a desktop
app ships a pinned Node runtime and passes its absolute path. The runner embedding guide
(`docs/runners/embedding.mdx`, "Ship the runner and its Node runtime") has the recipe, and
the Stigmer desktop app (`client-apps/desktop/scripts/stage-node-runtime.sh`) is the
reference implementation. A missing engine fails with `NodeBinaryNotFound`, which names the
PATH a bare name was looked up on.

## LLM credentials (BYOK / direct mode)

The runner resolves model credentials in one of two modes, decided by `proxy_endpoint`:

- **Proxy mode** (`proxy_endpoint: Some(..)`) — model traffic routes through the Stigmer
  proxy, which injects provider keys server-side. The runner authenticates with
  `stigmer_token`; do not pass provider keys. This is how the Stigmer desktop app runs
  against Stigmer Cloud.
- **Direct mode** (`proxy_endpoint: None`) — the runner calls the providers itself with
  keys you supply: any of `anthropic_api_key`, `openai_api_key` and `gemini_api_key`.
  Without them, executions fail at model-call time with `LLM_MISSING_API_KEY`.

Pass credentials through these typed fields, not by mutating your own process
environment before `start()` — the spawn env is composed from the config, so the typed
fields are the supported channel (and the only discoverable one).

`extra_env` forwards any additional environment to the spawned runner (for example
`LOG_LEVEL`, or `STIGMER_RUNNER_HITL_SECRET` to pin a HITL fingerprint key across
replicas). Keys the host owns — everything the crate composes itself, including the
credential vars above — are **reserved**: `start()` rejects them with
`ReservedEnvKey`, pointing at the typed field to use instead.

## TLS to the proxy

The runner verifies the certificate of every `https://` endpoint, loopback ones included.
The host never sets `NODE_TLS_REJECT_UNAUTHORIZED`, and `extra_env` refuses it: the runner
sends its credential to the proxy, and every Node process its agents start inherits the
runner's environment. To reach a server whose certificate Node does not know, trust that
certificate through `extra_env`:

- `NODE_EXTRA_CA_CERTS`: the path of a PEM file with the certificate, or the CA that signed
  it. This is the way to use a local proxy with a self-signed certificate.
- `NODE_USE_SYSTEM_CA=1`: also trust what the operating system trusts, for a company's own
  CA. It needs Node 22.19 or newer in the 22 line, or 24.6 or newer. The Stigmer desktop app
  sets it.

## Tauri binding

```toml
stigmer-runner-host = { version = "0.1", features = ["tauri"] }
```

Manage a `RunnerState` and register the seven commands (`start_runner`, `stop_runner`,
`kill_runner`, `add_session`, `remove_session`, `update_runner_token`, `runner_status`) in
`tauri::generate_handler!`.

Reap the runner on app exit from your `RunEvent::Exit` handler with `RunnerState::kill()` —
relying on `kill_on_drop` alone is only a soft guarantee:

```rust
app.run(|app_handle, event| {
    if let tauri::RunEvent::Exit = event {
        tauri::async_runtime::block_on(app_handle.state::<RunnerState>().kill());
    }
});
```

Use `kill()`, **not** `stop()`, on the exit path. `stop()` is a *graceful* shutdown whose
bounded wait relies on the tokio time driver — which is not pumped at `RunEvent::Exit`.
With a mid-execution runner that never acks the shutdown, a `block_on(stop())` there parks
forever (issue #178). `kill()` is a timer-free SIGKILL-then-reap and cannot park. Reserve
`stop()` for an explicit in-app stop while the event loop is still healthy.

## Protocol version compatibility

The crate speaks `IPC_PROTOCOL_VERSION` (currently `1`). The `ready` handshake must carry
the runner's version, and the host reconciles it against its own: a runner advertising a
**higher** version is
rejected with `RunnerHostError::ProtocolVersionMismatch` (this host is too old to
understand it). The version bumps only on a breaking change; additive changes never bump
it, so equal or lower runner versions are accepted.

This crate is a hand-maintained mirror of
`backend/services/runner/src/ipc-protocol.ts`. The canonical contract is the
[manager-mode IPC protocol reference](https://stigmer.ai/docs/runners/ipc-protocol).
The mirror is kept honest by golden fixtures generated from that file: the conformance
tests in `src/protocol.rs` assert against the vendored
`fixtures/ipc-protocol.generated.json`, so a contract change that is not mirrored here
fails `cargo test`. Regenerate the fixtures with `make gen-ipc-fixtures` from the repo root.
