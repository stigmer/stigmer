/**
 * Domain error constructors. Errors are API surface (guidelines §8): the
 * CLI, console, and SDK show these messages verbatim, so the FORMAT
 * STRINGS are byte-pinned wire contract.
 *
 * The sanitization contract (stigmer/stigmer#478): internalError's
 * wire-visible description is ONLY the static message — the cause's raw
 * text can carry storage-engine detail or filesystem paths, and on an
 * anonymous surface that is information disclosure. The cause rides
 * ConnectError.cause for server-side logs; it never crosses the wire. Its
 * readers are the pipeline executor's failure line and the logging
 * interceptor's, both through error-cause.ts.
 *
 * internalError is also the one store-to-wire seam for a failure that is
 * not the server's fault: every store failure on its way to the wire passes
 * it (the pipeline executor's fallback, the error boundary's net and each
 * direct handler's own wrap), so a database that could not hand out a
 * connection (`DatabaseUnavailableError` anywhere in the cause chain) is
 * answered Unavailable there, with the caller's copy, and no call site
 * changes (stigmer/stigmer#3086).
 *
 * A refusal a client should branch on, rather than parse its copy, also
 * carries a google.rpc.ErrorInfo detail (domain "stigmer.ai"), the
 * platform's structured-refusal contract that the SDK's getErrorReason
 * reads. Its reasons are documented on the refusing RPC's proto comment.
 * The detail rides beside the message and never changes it, so the copy
 * stays byte-pinned. A detail survives the pipeline and the transport
 * boundary; only the visitor sanitizer, which rewrites an anonymous
 * caller's error, drops it (interceptors/error-boundary.ts).
 */
import { create } from "@bufbuild/protobuf";
import { Code, ConnectError } from "@connectrpc/connect";
import { ErrorInfoSchema } from "@stigmer/apis/google/rpc/error_details_pb";

import { DatabaseUnavailableError } from "../store/interface.js";
import { findInCauseChain } from "./error-cause.js";

/**
 * Renders a name list as 'a', 'b', 'c' for an error message — the one way
 * new messages quote a list, so every refusal reads the same.
 */
export function quoteJoin(names: readonly string[]): string {
  return names.map((n) => `'${n}'`).join(", ");
}

/** The domain every structured refusal reason is issued under. */
export const ERROR_REASON_DOMAIN = "stigmer.ai";

/**
 * A machine-readable refusal reason: an UPPER_SNAKE code and the facts a
 * client needs to act on it, both documented on the refusing RPC.
 */
export interface RefusalReason {
  readonly reason: string;
  readonly metadata?: Readonly<Record<string, string>>;
}

/** NotFound: "%s not found: %s". */
export function notFoundError(resource: string, id: string): ConnectError {
  return new ConnectError(`${resource} not found: ${id}`, Code.NotFound);
}

/**
 * A NotFound a client acts on without parsing text: one of several things
 * a read looks for is missing, and the reason says which. The message is
 * notFoundError's, so a client that keys on the code alone reads it as
 * before.
 */
export function notFoundWithReasonError(resource: string, id: string, reason: RefusalReason): ConnectError {
  return new ConnectError(`${resource} not found: ${id}`, Code.NotFound, undefined, [reasonDetail(reason)]);
}

/** InvalidArgument (callers pre-format their message). */
export function invalidArgumentError(message: string): ConnectError {
  return new ConnectError(message, Code.InvalidArgument);
}

/** AlreadyExists: "%s already exists: %s". */
export function alreadyExistsError(resource: string, id: string): ConnectError {
  return new ConnectError(
    `${resource} already exists: ${id}`,
    Code.AlreadyExists,
  );
}

/**
 * An AlreadyExists refusal a client acts on without parsing text: the
 * authored message, and the reason carried as an ErrorInfo detail, exactly
 * as failedPreconditionError carries one. The code stays AlreadyExists, so
 * a caller that keys on the code alone (a retry with another name) keeps
 * working.
 */
export function alreadyExistsWithReasonError(
  message: string,
  reason: RefusalReason,
): ConnectError {
  return new ConnectError(message, Code.AlreadyExists, undefined, [
    reasonDetail(reason),
  ]);
}

/**
 * Message-only PermissionDenied, for a refusal a step decides after its
 * own Authorizer question (the reference rule's writer clause); the
 * Authorize step and authorizeResolvedResource build theirs from the
 * annotation's copy.
 */
export function permissionDeniedError(message: string): ConnectError {
  return new ConnectError(message, Code.PermissionDenied);
}

/**
 * FailedPrecondition — the system is not in a state required for
 * the operation (vs AlreadyExists, which tells the caller to stop). With a
 * reason, the refusal also carries it as an ErrorInfo detail.
 */
export function failedPreconditionError(
  message: string,
  reason?: RefusalReason,
): ConnectError {
  if (reason === undefined) {
    return new ConnectError(message, Code.FailedPrecondition);
  }
  return new ConnectError(message, Code.FailedPrecondition, undefined, [
    reasonDetail(reason),
  ]);
}

/**
 * An Unauthenticated refusal a client acts on without parsing text: a
 * credential that was recognised but authenticates nobody, for a reason
 * the caller can fix (stigmer/stigmer#1169, a key created before sign-in
 * was turned on). The code stays Unauthenticated, so a client that keys on
 * the code alone still treats it as a sign-in problem.
 */
export function unauthenticatedWithReasonError(
  message: string,
  reason: RefusalReason,
): ConnectError {
  return new ConnectError(message, Code.Unauthenticated, undefined, [
    reasonDetail(reason),
  ]);
}

/**
 * A PermissionDenied refusal a client acts on without parsing text: a
 * caller who lacks a right an edition's own policy grants, for a reason
 * the client can explain (Enterprise's operator list of who may create an
 * organization). The code stays PermissionDenied, so a client that keys on
 * the code alone still treats it as a refusal of this caller.
 */
export function permissionDeniedWithReasonError(
  message: string,
  reason: RefusalReason,
): ConnectError {
  return new ConnectError(message, Code.PermissionDenied, undefined, [
    reasonDetail(reason),
  ]);
}

/**
 * The reason a refusal carries (its stigmer.ai ErrorInfo), whatever its
 * code; undefined for an error with none. What a server caller of another
 * domain's RPC branches on, as a client does.
 */
export function errorReasonOf(error: ConnectError): string | undefined {
  return error.findDetails(ErrorInfoSchema).find((detail) => detail.domain === ERROR_REASON_DOMAIN)?.reason;
}

/** The ErrorInfo detail every reasoned refusal carries beside its message. */
function reasonDetail(reason: RefusalReason) {
  return {
    desc: ErrorInfoSchema,
    value: create(ErrorInfoSchema, {
      reason: reason.reason,
      domain: ERROR_REASON_DOMAIN,
      metadata: { ...reason.metadata },
    }),
  };
}

/**
 * Aborted — retryable conflict (e.g. an in-flight dedupe claim).
 * With a reason, the conflict also carries it as an ErrorInfo detail, so a
 * client (and the guarded-write runner, pipeline/guarded-write.ts) can tell
 * a write that lost a race from any other abort.
 */
export function abortedError(
  message: string,
  reason?: RefusalReason,
): ConnectError {
  if (reason === undefined) {
    return new ConnectError(message, Code.Aborted);
  }
  return new ConnectError(message, Code.Aborted, undefined, [
    reasonDetail(reason),
  ]);
}

/** Unavailable — a dependency is temporarily unreachable. */
export function unavailableError(message: string): ConnectError {
  return new ConnectError(message, Code.Unavailable);
}

/**
 * Internal: the wire carries ONLY `message`; `cause` stays server-side
 * (#478). Callers write internalError(err, "failed to <do thing>") — the
 * split between operator-visible detail and client-visible copy happens
 * here.
 *
 * One exception to the code, never to the copy: when the cause chain holds
 * a `DatabaseUnavailableError` (the database could not hand out a
 * connection, store/interface.ts), the code is Unavailable, which clients
 * read as "try again" (#3086). Same message, same server-side cause.
 */
export function internalError(cause: unknown, message: string): ConnectError {
  const code =
    findInCauseChain(cause, isDatabaseUnavailable) === undefined
      ? Code.Internal
      : Code.Unavailable;
  return new ConnectError(message, code, undefined, undefined, cause);
}

function isDatabaseUnavailable(
  link: unknown,
): link is DatabaseUnavailableError {
  return link instanceof DatabaseUnavailableError;
}

/**
 * The CamelCase gRPC code names, keyed by the connect Code enum.
 * Record<Code, string> keeps the map compile-time exhaustive: a new code
 * in the enum fails typecheck here instead of rendering "undefined" on
 * the wire.
 */
const GRPC_CODE_NAMES: Readonly<Record<Code, string>> = {
  [Code.Canceled]: "Canceled",
  [Code.Unknown]: "Unknown",
  [Code.InvalidArgument]: "InvalidArgument",
  [Code.DeadlineExceeded]: "DeadlineExceeded",
  [Code.NotFound]: "NotFound",
  [Code.AlreadyExists]: "AlreadyExists",
  [Code.PermissionDenied]: "PermissionDenied",
  [Code.ResourceExhausted]: "ResourceExhausted",
  [Code.FailedPrecondition]: "FailedPrecondition",
  [Code.Aborted]: "Aborted",
  [Code.OutOfRange]: "OutOfRange",
  [Code.Unimplemented]: "Unimplemented",
  [Code.Internal]: "Internal",
  [Code.Unavailable]: "Unavailable",
  [Code.DataLoss]: "DataLoss",
  [Code.Unauthenticated]: "Unauthenticated",
};

/**
 * The CamelCase gRPC code name for a connect Code — for surfaces
 * that persist the code NAME rather than raise it (McpServer
 * connect_status.failure_code copies the blocking RPC's classification in
 * CamelCase form per status.proto's field doc).
 */
export function grpcCodeName(code: Code): string {
  return GRPC_CODE_NAMES[code];
}

/**
 * A downstream in-process client error wrapped under a prefix: the INNER
 * code is kept, and the message is `<prefix>: rpc error: code =
 * <CodeName> desc = <message>`. This rendering is wire contract on the
 * arms that use it (a run create's session bootstrap and the planning of
 * its values); dropping the transport formatting from those messages is
 * stigmer/stigmer#852, a change for both editions at once.
 *
 * rawMessage is the code-prefix-free message — ConnectError.message
 * prepends "[code_name] ", which must not ride the manufactured desc.
 */
export function wrappedStatusError(
  prefix: string,
  error: ConnectError,
): ConnectError {
  return new ConnectError(`${prefix}: ${grpcErrorText(error)}`, error.code);
}

/**
 * A downstream error's text as `rpc error: code = <Name> desc =
 * <message>`, for sites that embed it under a DIFFERENT outer code.
 * wrappedStatusError above is the twin that also keeps the inner code.
 */
export function grpcErrorText(error: ConnectError): string {
  return `rpc error: code = ${GRPC_CODE_NAMES[error.code]} desc = ${error.rawMessage}`;
}

/**
 * Re-throws a downstream in-process client error UNWRAPPED: the inner
 * status reaches the wire verbatim (no prefix, no manufactured desc).
 *
 * A FRESH ConnectError is constructed on purpose: the router-transport
 * client's error instance carries the INNER response's metadata, and
 * serializing that metadata into the outer response's trailers produces
 * malformed HTTP/2 (the client surfaces NGHTTP2_PROTOCOL_ERROR instead of
 * the status — found by the local-execution roster on agent-execution
 * create's unknown-agent arm, which is unreachable while the engine gate
 * refuses first). Same code, same rawMessage, no inherited metadata.
 */
export function rethrownStatusError(error: ConnectError): ConnectError {
  return new ConnectError(error.rawMessage, error.code);
}
