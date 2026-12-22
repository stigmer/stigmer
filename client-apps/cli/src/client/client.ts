// Backend client façade.
//
// Builds a single transport (via the SDK's createNodeTransport +
// normalizeEndpoint) and exposes:
//   - `stigmer`: the high-level typed client, used by read verbs.
//   - `transport` + `controller(service)`: the raw Connect layer, so write
//     flows (a later wave) can drive generated controllers directly for full
//     YAML->proto fidelity rather than the high-level client's lossy inputs.
//   - `serverInfo()` + `isResourceAvailable(kind)`: what the connected server
//     IS and what it serves. The edition is the server's reported one, asked
//     once per process, and "does it serve this kind?" is the kind's tier
//     against that edition — the SDK's isResourceAvailable, the same answer
//     the console's useResourceAvailable gives. A command never infers a
//     tier question from the config's backend `type`: the
//     backend type says where the config file lives and which token is sent,
//     not which kinds a server serves.
//
// This module holds no business logic: backend selection, token precedence, and
// endpoint shape are delegated to the config layer; org resolution and verb
// dispatch live with the commands and the registry. It records the address
// it dials, and where that came from, in runtime.ts, so an error names the
// address actually tried (errors/classify.ts).

import type { DescService } from "@bufbuild/protobuf";
import { type Client, createClient, type Transport } from "@connectrpc/connect";
import type { ApiResourceKind } from "@stigmer/apis/ai/stigmer/commons/apiresource/apiresourcekind/api_resource_kind_pb";
import {
  isResourceAvailable,
  type ServerInfo,
  Stigmer,
  type TokenProvider,
} from "@stigmer/client";
import { createNodeTransport, normalizeEndpoint } from "@stigmer/client/node";
import {
  type Config,
  load,
  resolveServerAddress,
  resolveToken,
} from "../config/index.js";
import { cannotConnect, CliExitError, ExitCode } from "../errors/index.js";
import { isLocalStackAddress, versionMismatchLine } from "../local/version-warning.js";
import { type ServerAddress, setServerAddress, setServerHelpProbe } from "../runtime.js";
import { VERSION } from "../version.js";

/** The composed backend client returned by {@link createBackendClient}. */
export interface BackendClient {
  /** High-level typed client for reads (and high-level writes). */
  readonly stigmer: Stigmer;
  /** The shared underlying transport. */
  readonly transport: Transport;
  /** The config this client was built from (for org resolution by callers). */
  readonly config: Config;
  /** Create a raw Connect client for a generated service controller. */
  controller<Desc extends DescService>(service: Desc): Client<Desc>;
  /** Probe the server (unauthenticated) to fail fast on connectivity issues. */
  connect(timeoutMs?: number): Promise<void>;
  /**
   * The connected server's edition and version, as the server reports them.
   * Asked once per process and remembered; a failed probe is rethrown and
   * not remembered, so the next question asks again.
   */
  serverInfo(): Promise<ServerInfo>;
  /**
   * Whether the connected server serves `kind`: the kind's tier against the
   * server's reported edition. The CLI's counterpart to the console's
   * `useResourceAvailable`.
   */
  isResourceAvailable(kind: ApiResourceKind): Promise<boolean>;
}

export interface BackendClientOptions {
  /** Config to use; defaults to the on-disk config (or standalone default). */
  readonly config?: Config;
  /** Token-provider override (the auth module supplies a refreshing provider). */
  readonly getAccessToken?: TokenProvider;
  /**
   * Transport override; defaults to the SDK's Node transport over the resolved
   * endpoint. Mirrors `StigmerConfig.customTransport`: tests hand in an
   * in-memory router so the façade's behaviour is proven without a network.
   */
  readonly transport?: Transport;
  /** CLI version override; defaults to this build's {@link VERSION}. Tests name a release. */
  readonly cliVersion?: string;
  /**
   * Receives the local-stack version-mismatch line (stigmer#3919), once
   * per process; defaults to one line on stderr, never stdout, so
   * machine-read output is unchanged. Tests collect it instead.
   */
  readonly warn?: (line: string) => void;
}

const DEFAULT_CONNECT_TIMEOUT_MS = 10_000;

export function createBackendClient(
  options: BackendClientOptions = {},
): BackendClient {
  const config = options.config ?? load();
  const address = resolveServerAddress(config);
  setServerAddress(address);
  const baseUrl = normalizeEndpoint(address.address);

  // Dynamic provider: re-reads env/config on every request so a token refreshed
  // mid-session is picked up. STIGMER_API_KEY > config token precedence lives in
  // resolveToken; a caller-supplied provider (refresh-aware) takes over entirely.
  const tokenProvider: TokenProvider =
    options.getAccessToken ?? (() => resolveToken(config) || null);

  const transport =
    options.transport ??
    createNodeTransport({ baseUrl, getAccessToken: tokenProvider });
  const stigmer = new Stigmer({
    baseUrl,
    getAccessToken: tokenProvider,
    customTransport: transport,
  });

  // One probe per process. The pending promise is shared so concurrent askers
  // coalesce; a rejection clears it so a transient fault is not remembered.
  // The probe's answer also decides the version-mismatch line
  // (local/version-warning.ts): a local stack still serving the server it
  // started with, after the CLI was upgraded under it, is named once on
  // stderr. A failed probe warns about nothing; its own error says why.
  let serverInfo: Promise<ServerInfo> | undefined;
  let warned = false;
  const warn = options.warn ?? ((line: string) => process.stderr.write(`${line}\n`));
  const probeServerInfo = (): Promise<ServerInfo> => {
    serverInfo ??= stigmer.platform
      .getServerInfo()
      .then((info) => {
        if (!warned && isLocalStackAddress(address.address, address.source)) {
          const line = versionMismatchLine(info.version, options.cliVersion ?? VERSION);
          if (line !== null) {
            warned = true;
            warn(line);
          }
        }
        return info;
      })
      .catch((err: unknown) => {
        serverInfo = undefined;
        throw err;
      });
    return serverInfo;
  };
  // A failure this server answers ends with its help line (errors/handle.ts),
  // asked through the same probe so a run that already read it asks nothing.
  setServerHelpProbe(() => probeServerInfo().then((info) => info.help));

  return {
    stigmer,
    transport,
    config,
    controller(service) {
      return createClient(service, transport);
    },
    async connect(timeoutMs = DEFAULT_CONNECT_TIMEOUT_MS) {
      await withTimeout(probeServerInfo(), timeoutMs, address);
    },
    serverInfo: probeServerInfo,
    async isResourceAvailable(kind) {
      return isResourceAvailable(
        kind,
        (await probeServerInfo()).deploymentMode,
      );
    },
  };
}

// Soft timeout: races the RPC against a timer. It cannot cancel the underlying
// request, but the CLI exits immediately after, so the dangling call is moot.
// A server that does not answer in time could not be reached: the timeout
// says so in the same words, with the address and how long it waited.
async function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  address: ServerAddress,
): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      const failure = cannotConnect(address);
      reject(
        new CliExitError(failure.message, ExitCode.Connection, [
          `It did not answer within ${timeoutMs / 1000} seconds.`,
          ...failure.hints,
        ]),
      );
    }, timeoutMs);
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}
