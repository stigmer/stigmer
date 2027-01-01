//! Configuration for spawning the runner subprocess.
//!
//! Idiomatic snake_case Rust — no JS/camelCase shapes. A host loading config from
//! TOML/JSON or building it in code uses this directly; the Tauri binding maps its
//! camelCase JS input onto it (see the `tauri` module).

use std::collections::HashMap;

use serde::Deserialize;

/// Inputs the host supplies to launch the runner. The crate drives the runner but does not
/// ship it: the embedder points `runner_entry` at the runner's JavaScript (the slim
/// `@stigmer/runner-slim` build for a packaged app) and `node_binary` at the Node that runs
/// it, and supplies the endpoints its deployment needs. A bare `node_binary` is looked up on
/// the host's PATH; a GUI app does not inherit the shell's, so it ships its own runtime and
/// passes the absolute path (a missing engine is `RunnerHostError::NodeBinaryNotFound`).
#[derive(Debug, Clone, Deserialize)]
pub struct RunnerConfig {
    pub node_binary: String,
    pub runner_entry: String,
    /// Temporal frontend address. `None` enables token-only embedding: the runner
    /// self-discovers the address from the control plane during boot using
    /// `stigmer_token`. Provide it to bypass discovery — an explicit value wins.
    pub temporal_address: Option<String>,
    pub stigmer_endpoint: String,
    pub temporal_namespace: Option<String>,
    pub stigmer_token: Option<String>,
    /// Anthropic API key for BYOK direct mode (no `proxy_endpoint`), where the runner's
    /// Stigmer harness calls the provider itself. Unused in proxy mode — the proxy
    /// injects provider keys server-side.
    pub anthropic_api_key: Option<String>,
    /// OpenAI API key for BYOK direct mode. Same contract as `anthropic_api_key`.
    pub openai_api_key: Option<String>,
    /// Google (Gemini) API key for BYOK direct mode, set as `GEMINI_API_KEY`, the name
    /// Google AI Studio gives it. Same contract as `anthropic_api_key`.
    pub gemini_api_key: Option<String>,
    // Resolved working directory for the runner. The core forwards it as-is; deriving a
    // default (e.g. a desktop's ~/.stigmer path) is host policy and lives in the binding.
    pub workspace_root_dir: Option<String>,
    /// The server's model proxy. Its certificate is always verified; one Node does not know,
    /// such as a local proxy's self-signed one, is trusted by naming it in `extra_env` as
    /// `NODE_EXTRA_CA_CERTS`.
    pub proxy_endpoint: Option<String>,
    /// Local artifact store directory for OSS/local mode (no `proxy_endpoint`). When the
    /// runner reads and writes artifacts on the local filesystem, this must be the SAME
    /// directory the stigmer-server uses (its `ARTIFACT_LOCAL_BASE_PATH`), or
    /// storage-backed attachments and tool-output offloads fail to resolve
    /// (stigmer/stigmer#285). `None` lets the runner fall back to its default
    /// (`~/.stigmer/data/artifacts`), which already matches the server's default.
    #[serde(default)]
    pub local_artifact_path: Option<String>,
    /// Additional env vars for the spawned runner (e.g. `LOG_LEVEL`, or
    /// `STIGMER_RUNNER_HITL_SECRET` for a HITL fingerprint key stable across replicas).
    /// Keys the host owns (everything `build_env` emits) and the provider keys above are
    /// reserved: `start()` rejects them with `ReservedEnvKey` instead of letting an
    /// embedder shadow a typed field or break the manager-mode contract.
    #[serde(default)]
    pub extra_env: HashMap<String, String>,
}
