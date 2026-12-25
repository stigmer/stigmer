/**
 * `@stigmer/client/node`: the client for a Node.js process (a server route,
 * the CLI, a script), over `@connectrpc/connect-node`'s native transport
 * instead of the browser transport the `.` entry uses.
 *
 * The transport is an optional peer of the client, and this is the only module
 * that loads it: a browser app installs the client without it, and a Node app
 * that imports this entry installs it beside the client
 * (`npm install @stigmer/client @connectrpc/connect-node`). Without it, Node's
 * own resolution error names the missing package; no guard here restates it.
 * The transport needs Node 22, which is the client's declared floor.
 */
import { createGrpcTransport, createGrpcWebTransport } from "@connectrpc/connect-node";
import type { Transport, Interceptor } from "@connectrpc/connect";
import { Stigmer, type TokenProvider } from "./index.js";
import {
  createAuthInterceptor,
  rpcMetadataInterceptor,
  errorStripInterceptor,
  noCredentialHintInterceptor,
  cancellationInterceptor,
} from "./internal/interceptors.js";

import { trimTrailing } from "./internal/trim.js";
import * as fs from "node:fs";
import { basename } from "node:path";
import type { File } from "@stigmer/apis/ai/stigmer/agentic/file/v1/api_pb";
import type { RoutedFileClient, UploadFileOptions } from "./file.js";

export { ExitCode, exitCodeOf, type ExitSource } from "./exit-codes.js";

/**
 * Configuration for creating a Node.js-compatible Stigmer client.
 *
 * Uses `@connectrpc/connect-node` for native HTTP/2 transport instead
 * of the browser-oriented `@connectrpc/connect-web` that the default
 * `Stigmer` constructor uses.
 */
export interface NodeClientConfig {
  /** Stigmer API server URL (e.g., "https://api.stigmer.ai"). */
  readonly baseUrl: string;

  /** Static API key for authentication. */
  readonly apiKey?: string;

  /** Dynamic token provider for authentication. */
  readonly getAccessToken?: TokenProvider;

  /**
   * gRPC wire protocol to speak to the backend. Defaults to `"grpc-web"`.
   *
   * - `"grpc-web"` (default) traverses HTTP/1.1 proxies and browser-grade
   *   edges, so it is the safe choice for the CLI and Ink apps that may
   *   sit behind arbitrary corporate proxies or an ingress that only
   *   understands gRPC-Web.
   * - `"grpc"` is native gRPC over HTTP/2. Use it for in-cluster,
   *   server-to-server callers that dial a gRPC endpoint directly — a
   *   Java gRPC server (like stigmer-service on its internal address)
   *   rejects gRPC-Web content types with HTTP 415, and the OSS server
   *   serves native gRPC on the same listener, so `"grpc"` is correct
   *   against both. This mirrors the runner's own backend client
   *   (`backend/services/runner/src/client/stigmer-client.ts`), the other
   *   in-cluster Node caller.
   *
   * @default "grpc-web"
   */
  readonly protocol?: "grpc" | "grpc-web";
}

/**
 * Create a Node.js transport (gRPC-web by default, native gRPC opt-in).
 *
 * The interceptor chain matches the browser transport for consistent
 * behavior across runtimes:
 * 1. Auth — attaches `Authorization: Bearer <token>`
 * 2. RPC metadata — annotates errors with method name and service path
 * 3. Error strip — removes gRPC status-code prefixes from messages
 * 4. No-credential hint — explains how to pass credentials on code 16 (if neither `apiKey` nor `getAccessToken` is set)
 * 5. Cancellation — reports an error of an aborted request as code 1, with the abort reason's message
 *
 * The browser-specific auth-redirect interceptor (`onUnauthenticated`)
 * is intentionally omitted — Node.js consumers handle auth failures
 * through error handling, not UI redirects.
 *
 * The wire protocol is chosen by {@link NodeClientConfig.protocol}
 * (default `"grpc-web"` over HTTP/2); pass `"grpc"` for native gRPC when
 * dialing a gRPC endpoint directly.
 */
export function createNodeTransport(config: NodeClientConfig): Transport {
  const tokenProvider: TokenProvider = config.apiKey
    ? () => config.apiKey!
    : config.getAccessToken ?? (() => null);

  const interceptors: Interceptor[] = [
    createAuthInterceptor(tokenProvider),
    rpcMetadataInterceptor,
    errorStripInterceptor,
  ];

  if (!config.apiKey && !config.getAccessToken) {
    interceptors.push(noCredentialHintInterceptor);
  }

  interceptors.push(cancellationInterceptor);

  if (config.protocol === "grpc") {
    // Native gRPC is HTTP/2-only; the transport does not take an
    // httpVersion knob (unlike gRPC-web).
    return createGrpcTransport({
      baseUrl: config.baseUrl,
      interceptors,
    });
  }

  return createGrpcWebTransport({
    baseUrl: config.baseUrl,
    httpVersion: "2",
    interceptors,
  });
}

/**
 * Create a Stigmer client configured for Node.js environments.
 *
 * Uses `@connectrpc/connect-node` for native HTTP/2 transport with the
 * full SDK interceptor chain (auth, RPC metadata, error stripping).
 * Suitable for CLI tools, server-side scripts, and Ink terminal apps.
 *
 * @example
 * ```typescript
 * import { createNodeClient } from "@stigmer/client/node";
 *
 * const stigmer = createNodeClient({
 *   baseUrl: "https://api.stigmer.ai",
 *   apiKey: process.env.STIGMER_API_KEY, // "stk_…"
 * });
 *
 * const agent = await stigmer.agent.get("my-agent");
 * ```
 */
export function createNodeClient(config: NodeClientConfig): Stigmer {
  const transport = createNodeTransport(config);

  return new Stigmer({
    baseUrl: config.baseUrl,
    apiKey: config.apiKey,
    getAccessToken: config.getAccessToken,
    customTransport: transport,
  });
}

/**
 * Normalize a user-supplied gRPC endpoint into a `baseUrl` for
 * {@link createNodeTransport} / {@link createNodeClient}.
 *
 * Stigmer backends are configured with a bare `host:port` (e.g.
 * `localhost:7234`) or a full URL, but the Connect transport requires a URL
 * with a scheme. This helper applies the endpoint rule — loopback is
 * plaintext, an explicit `:443` is TLS, any other host without a port gets
 * `:443` + TLS — and emits the resulting URL.
 *
 * It deliberately derives TLS from the *port*, not the input scheme (so
 * `https://host:8080` resolves to `http://`), so that every client given one
 * configured endpoint dials the same address. It returns a URL because the
 * Connect transport is URL-based, not dial-based.
 *
 * @example
 * normalizeEndpoint("localhost:7234")      // "http://localhost:7234"
 * normalizeEndpoint("api.stigmer.ai")      // "https://api.stigmer.ai:443"
 * normalizeEndpoint("api.stigmer.ai:443")  // "https://api.stigmer.ai:443"
 * normalizeEndpoint("http://internal:8080")// "http://internal:8080"
 * normalizeEndpoint("https://internal:80") // "http://internal:80" (TLS from port, not scheme)
 */
export function normalizeEndpoint(raw: string): string {
  let endpoint = raw.trim();
  if (endpoint === "") {
    throw new Error("normalizeEndpoint: endpoint must not be empty");
  }

  // gRPC targets are host:port; the scheme (if any) is informational and is
  // stripped so the TLS decision derives solely from the resolved port.
  endpoint = trimTrailing(endpoint.replace(/^https?:\/\//i, ""), "/");
  if (endpoint === "") {
    throw new Error("normalizeEndpoint: endpoint has no host");
  }

  const { host, port } = splitHostPort(endpoint);

  if (port !== "") {
    return `${port === "443" ? "https" : "http"}://${endpoint}`;
  }

  // No explicit port: loopback stays plaintext as-is; everything else is
  // assumed to be a public TLS endpoint on :443.
  if (isLoopbackHost(host)) {
    return `http://${endpoint}`;
  }
  return `https://${endpoint}:443`;
}

/**
 * Split a `host:port` authority, tolerating bracketed IPv6 (`[::1]:443`) and
 * bare IPv6 (`::1`, treated as host-only). Mirrors the parsing intent of Go's
 * `net.SplitHostPort` for the cases the endpoint rule cares about.
 */
function splitHostPort(authority: string): { host: string; port: string } {
  if (authority.startsWith("[")) {
    const close = authority.indexOf("]");
    if (close === -1) return { host: authority, port: "" };
    const host = authority.slice(0, close + 1);
    const rest = authority.slice(close + 1);
    return rest.startsWith(":") ? { host, port: rest.slice(1) } : { host, port: "" };
  }

  const lastColon = authority.lastIndexOf(":");
  // No colon, or multiple colons without brackets (a bare IPv6 literal) → no port.
  if (lastColon === -1 || authority.indexOf(":") !== lastColon) {
    return { host: authority, port: "" };
  }
  return { host: authority.slice(0, lastColon), port: authority.slice(lastColon + 1) };
}

function isLoopbackHost(host: string): boolean {
  return host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "[::1]";
}

/** What {@link uploadFileFromPath} uploads: a file on disk, and where to. */
export interface UploadFileFromPathOptions extends Omit<UploadFileOptions, "content" | "filename"> {
  /** Path of the file to upload. */
  readonly path: string;
  /** The File's name. Omitted, the path's last segment. */
  readonly filename?: string;
}

/**
 * Upload a file on disk as a File, without reading it into memory when it
 * is large: the file is opened as a file-backed `Blob` (`fs.openAsBlob`),
 * which the staging PUT streams from disk. Small files travel inline, as
 * {@link RoutedFileClient.uploadFile} routes them.
 *
 * Needs Node 19.8 or later, where `fs.openAsBlob` exists.
 *
 * @example
 * ```typescript
 * const file = await uploadFileFromPath(stigmer.file, {
 *   org: "acme",
 *   sessionId: session.metadata!.id,
 *   path: "./q3-ledger.xlsx",
 * });
 * ```
 */
export async function uploadFileFromPath(
  files: RoutedFileClient,
  options: UploadFileFromPathOptions,
): Promise<File> {
  // Read off the namespace, not imported by name: a Node without
  // openAsBlob would otherwise fail to load this whole module.
  const openAsBlob: typeof fs.openAsBlob | undefined = fs.openAsBlob;
  if (typeof openAsBlob !== "function") {
    throw new Error("uploadFileFromPath needs fs.openAsBlob (Node 19.8 or later)");
  }
  const { path, filename, ...target } = options;
  const content = await openAsBlob(path);
  return files.uploadFile({ ...target, filename: filename ?? basename(path), content });
}
