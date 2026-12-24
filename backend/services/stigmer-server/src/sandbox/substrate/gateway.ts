/**
 * The substrate driver's gateway: the ONLY surface that touches Agent
 * Substrate's Control API, so the driver's logic stays pure above it and a
 * test drives it with a fake.
 *
 * The client speaks native gRPC over HTTP/2 and TLS 1.3, because that is
 * all the Control API serves (a plain gRPC server, no Connect or gRPC-Web
 * handler), and sends `authorization: Bearer <token>` with every call, the
 * token read from a file and re-read when the file changes (a projected
 * ServiceAccount token rotates under a running server). The CA, like the
 * token, follows its file (pem-files.ts): a changed CA builds a new
 * connection under it, and the old one closes once its calls finish
 * (transportFollowingCa). The stubs are generated from one Substrate
 * release (../../../buf.gen.substrate.yaml), and the server runs against
 * a control plane at that minor release or the next (release.ts):
 * Substrate upgrades its clients last, and its API server refuses any
 * field it does not know, so the stubs never run ahead of the control
 * plane.
 *
 * An object read and written back keeps the fields these stubs do not
 * know, because Substrate requires it of an older client ("An older
 * client must not strip fields that a newer server still understands",
 * version-skew-policy.md, "API fields"): protobuf-es keeps unknown fields
 * through a binary read and write by default, and every write-back here
 * sends the stored message, nested messages included (the access policy's
 * bindings, the actor a move replaces). Two parts are not kept, on
 * purpose: an actor's status, which a move clears because it is
 * Substrate's to keep (a v1.0 replica refuses a status field it does not
 * know during a roll, and from v1.1 the API server ignores unknown fields
 * inside an update's status), and an egress policy's rules, which are the
 * driver's own lanes and are replaced whole.
 *
 * Errors are translated where the driver must act on them and passed on
 * otherwise: NOT_FOUND becomes "absent" on reads and success on deletes,
 * ALREADY_EXISTS success on creates, FAILED_PRECONDITION on a move a
 * refused move. ABORTED becomes SubstrateAbortedError and is never
 * retried here, because Substrate uses it both for a lease held by
 * another operation and for an actor that crashed while resuming; the
 * driver answers it by re-reading the actor, which handles both.
 * RESOURCE_EXHAUSTED (no free worker) becomes SubstrateNoWorkerError.
 * FAILED_PRECONDITION on a resume for an actor larger than every worker
 * (v1.1's answer; v1.0 answers RESOURCE_EXHAUSTED and the two read the
 * same there) becomes SubstrateDoesNotFitError, naming the settings that
 * size a sandbox. PERMISSION_DENIED is thrown with the grant the server
 * lacks named, because an operator meets it once, at the first sandbox.
 * UNIMPLEMENTED for a service or method the control plane does not know
 * ("unknown service ateapi.Control", "unknown method <m> for service
 * <s>", gRPC's own words, given before Substrate's interceptors run,
 * measured on v1.0.0) becomes SubstrateReleaseError, naming the releases
 * this server runs against (release.ts): every method this server calls
 * exists on its own release and on the next, and Substrate has no version
 * call, so an unknown one means the control plane runs a release outside
 * that range. INVALID_ARGUMENT for a field the API server does not know
 * (its RejectUnknownFields interceptor's "unknown field with protobuf tag
 * N") becomes the same error, for the same reason: every field this server
 * sets exists on its own release and the next, so a v1.0 control plane
 * refusing the precondition a v1.1 call carries is named, not dumped. Every
 * call has a deadline.
 *
 * A suspend, a resume and a revert can carry a precondition, Substrate's
 * own (store.Precondition, from v1.1): act only if the actor still has the
 * uid, and is still at the version, the caller read. Substrate checks it
 * under the actor's lease before any side effect and answers a mismatch
 * ABORTED, which the driver already answers by reading the actor again.
 * So a sweep that read a sandbox idle never puts it to sleep after another
 * server has put it to sleep and a turn has woken it again in between,
 * and two servers never both count one wake, or one revert, as theirs. A
 * resume or a revert given no precondition sends no options at all, and a
 * suspend none beyond its mode, so each reads to an older API server as it
 * always did. A move and a template's delete already act at the version
 * read.
 *
 * An actor's state is Substrate's, read as an enum. A crashed actor's
 * reason is Substrate's free text (`ActorCrash.message`, no field a program
 * can switch on), so the gateway reads one fact from it, in the driver's
 * words: whether the sandbox was killed for its memory (`crashOf`). It
 * matches the words Substrate's workers write at the end of the message,
 * because the control plane may put the failed operation's name in front.
 *
 * A suspend asks for
 * Substrate's asynchronous mode: the call returns once the snapshot is
 * captured on the actor's node, so a quick wake restores from there, and
 * Substrate copies it to storage in the background. Nothing here waits for
 * that copy or reads it: a wake takes the same call either way. A durable
 * suspend asks for the synchronous mode instead, which returns once the
 * snapshot is in storage: an asynchronous one can lose the snapshot if the
 * node goes away, so a sandbox on a worker that is leaving is suspended
 * durably (driver.ts, `draining`).
 *
 * Workers. An actor names the worker hosting it (its status's worker
 * assignment); a worker's state says whether it is leaving (DRAINING:
 * rolling, scaling down or draining, and final). Workers have no
 * atespace, so listing them needs Substrate's global viewer role, a grant
 * the driver does not require: a refusal is thrown naming that grant, and
 * the driver treats it as "no worker is known to be draining" (driver.ts).
 *
 * Substrate always enforces authorization (OpenFGA). The caller is its
 * token's subject, `system:serviceaccount:<namespace>:<name>`, and
 * everything the driver does inside its atespace needs `editor` there;
 * creating the atespace needs a global owner, so the atespace is read
 * first and created only when it is missing. The operator guide names
 * both grants.
 *
 * With the atespace, the gateway ensures the atespace's access policy:
 * `editor` for this server, its token's subject read from the token file,
 * the one grant the server's own calls need. Substrate's node agent reads
 * each actor's egress policy through a system role of its own, so the
 * atespace grants it nothing. A new atespace gets the policy at once; an
 * existing one gets only the binding it lacks, and no binding is ever
 * removed. Writing a policy needs an owner of the atespace (a global owner
 * is one, as a hosted install's bootstrap owners are), so a refusal is
 * reported, not thrown: an owner may have made the grant by hand.
 */
import { readFileSync, statSync } from "node:fs";

import { create, equals } from "@bufbuild/protobuf";
import { timestampDate } from "@bufbuild/protobuf/wkt";
import {
  Code,
  ConnectError,
  createClient,
  type Interceptor,
  type Transport,
} from "@connectrpc/connect";
import {
  createGrpcTransport,
  Http2SessionManager,
} from "@connectrpc/connect-node";

import {
  AccessPolicySchema,
  ActorSchema,
  ActorState,
  ActorTemplateSchema,
  type ActorStatus,
  AtespaceSchema,
  BindingSchema,
  Control,
  DurabilityMode,
  EgressPolicySchema,
  EgressRuleSchema,
  ObjectRefSchema,
  WorkerState,
  type Actor,
  type ActorTemplate,
  type Binding,
  type EgressRule,
  type Worker,
} from "./gen/api/ateapi/v1/ateapi_pb.js";
import type { SubstrateDriverSettings } from "./config.js";
import { caFromFile } from "./pem-files.js";
import { servedSubstrateReleases } from "./release.js";

const API_CA_FILE_VARIABLE = "STIGMER_SANDBOX_SUBSTRATE_API_CA_FILE";

/** Lease contention or a crash during resume; re-read the actor (module header). */
export class SubstrateAbortedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SubstrateAbortedError";
  }
}

/** No worker has room for the actor. */
export class SubstrateNoWorkerError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SubstrateNoWorkerError";
  }
}

/**
 * The sandbox is larger than every worker Substrate has, so no wait makes
 * room for it: the settings that size it are named for the operator
 * (module header).
 */
export class SubstrateDoesNotFitError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SubstrateDoesNotFitError";
  }
}

/** The grant the server lacks, named for the operator (module header). */
export class SubstratePermissionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SubstratePermissionError";
  }
}

/**
 * The control plane runs a Substrate release this server does not run
 * against; the releases it does are named for the operator (module
 * header).
 */
export class SubstrateReleaseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SubstrateReleaseError";
  }
}

/** An actor's state, in the platform's words: Substrate's (module header). */
export type SubstrateSandboxState =
  | "resuming"
  | "running"
  | "suspending"
  | "suspended"
  | "crashed"
  | "deleting"
  | "reverting"
  | "unknown";

/** One actor as the driver sees it. */
export interface SubstrateActorView {
  readonly name: string;
  readonly uid: string;
  readonly version: bigint;
  readonly state: SubstrateSandboxState;
  /** The template's name (always in this server's atespace). */
  readonly template: string;
  readonly createTime: Date | undefined;
  readonly updateTime: Date | undefined;
  /** The worker hosting it; absent while it has none (suspended, crashed). */
  readonly worker?: string;
  /** Why it crashed; present only while it is crashed (a revert clears it). */
  readonly crash?: SubstrateCrashView;
}

/** Why an actor crashed, in the platform's words (`crashOf`). */
export interface SubstrateCrashView {
  /**
   * `memory` when Substrate killed the sandbox for exceeding its memory
   * limit; `other` for every other crash (the sandbox exited, its worker
   * was lost).
   */
  readonly cause: "memory" | "other";
  /** Substrate's own words, for the log only. */
  readonly message: string;
}

/**
 * The words Substrate's workers write when the memory guard killed the
 * sandbox: `cmd/ateworker-gvisor/crash.go:62` and
 * `cmd/ateworker-microvm/crash.go:57` at v1.0.0 (the same at v1.0.1 and
 * v1.1.0). A
 * release that rewords them makes a memory kill read as `other`, which
 * reverts and wakes the sandbox as any crash does: safe, but the turn's
 * recovery then runs the same command again.
 */
export const SUBSTRATE_MEMORY_KILL_WORDS =
  "killed for exceeding its memory limit";

/** A worker's state, in the platform's words: Substrate's (module header). */
export type SubstrateWorkerState =
  | "active"
  | "draining"
  | "unavailable"
  | "unknown";

/** One worker as the driver sees it. */
export interface SubstrateWorkerView {
  readonly name: string;
  readonly state: SubstrateWorkerState;
}

/** How a suspend keeps its snapshot (module header). */
export interface SubstrateSuspendOptions {
  /** Return only once the snapshot is in storage, not just on the node. */
  readonly durable?: boolean;
}

/**
 * Act on the actor only if it is still the one read (module header): its
 * uid, and its version when given. Named after Substrate's own
 * store.Precondition. A SubstrateActorView satisfies it, so a caller that
 * holds the view it just read passes the view; a caller that knows the
 * version may move before its call for a reason of its own gives the uid
 * alone.
 */
export interface SubstrateActorPrecondition {
  readonly uid: string;
  readonly version?: bigint;
}

/** A suspend as the gateway makes it: how it keeps its snapshot, and on which actor. */
export interface SubstrateSuspendCall extends SubstrateSuspendOptions {
  readonly precondition?: SubstrateActorPrecondition;
}

/** One template as the driver sees it. */
export interface SubstrateTemplateView {
  readonly name: string;
  readonly uid: string;
  readonly version: bigint;
  readonly createTime: Date | undefined;
  /** The golden snapshot is published: actors may be created from it. */
  readonly goldenReady: boolean;
  /** Non-empty when publishing the golden snapshot failed; terminal. */
  readonly goldenError: string;
}

/** One binding the server wants on its atespace's access policy. */
export interface AtespaceGrant {
  readonly role: "editor";
  /** A policy member, `user:<principal id>`. */
  readonly member: string;
}

/**
 * What ensuring the atespace's access policy did: created it, added the
 * bindings it lacked, found every binding there, or was refused the write
 * (this server is no owner of the atespace).
 */
export type AtespacePolicyOutcome = "created" | "added" | "complete" | "denied";

export interface AtespaceOutcome {
  readonly policy: AtespacePolicyOutcome;
  /** The bindings asked for, so a refusal can name them. */
  readonly grants: readonly AtespaceGrant[];
}

export interface SubstrateGateway {
  /** Makes the atespace exist and its access policy hold the server's grants (module header). */
  ensureAtespace(): Promise<AtespaceOutcome>;
  getActor(name: string): Promise<SubstrateActorView | undefined>;
  listActors(): Promise<SubstrateActorView[]>;
  createActor(name: string, template: string): Promise<"created" | "exists">;
  /**
   * Repoint a SUSPENDED actor at another template, at the version read; the
   * actor as Substrate stored it after the move, or "refused" when
   * Substrate will not.
   */
  moveActor(
    actor: SubstrateActorView,
    template: string,
  ): Promise<SubstrateActorView | "refused">;
  /** Wakes the actor; with a precondition, only the actor read (module header). */
  resumeActor(
    name: string,
    precondition?: SubstrateActorPrecondition,
  ): Promise<void>;
  /**
   * Returns once the snapshot is on the actor's node, storage following in
   * the background; a durable suspend, once it is in storage. With a
   * precondition, only the actor read (module header).
   */
  suspendActor(name: string, options?: SubstrateSuspendCall): Promise<void>;
  /** Reverts a crashed actor; with a precondition, only the actor read (module header). */
  revertActor(
    name: string,
    precondition?: SubstrateActorPrecondition,
  ): Promise<void>;
  /** In any state; an absent actor is success. */
  deleteActor(name: string): Promise<void>;
  /**
   * Makes the actor's egress policy exactly `rules`: creates it, or, when one
   * exists with other rules, replaces it at the version read.
   */
  ensureEgressPolicy(
    name: string,
    rules: readonly EgressRule[],
  ): Promise<"created" | "unchanged" | "replaced">;
  getTemplate(name: string): Promise<SubstrateTemplateView | undefined>;
  listTemplates(): Promise<SubstrateTemplateView[]>;
  createTemplate(template: ActorTemplate): Promise<"created" | "exists">;
  /** Deletes the template at the version read; an absent one is success. */
  deleteTemplate(template: SubstrateTemplateView): Promise<void>;
  /** Every worker, across pages; a refusal names the global viewer grant (module header). */
  listWorkers(): Promise<SubstrateWorkerView[]>;
}

/** Deadline of an ordinary call. */
const CALL_TIMEOUT_MS = 30_000;
/**
 * Deadline of the calls that move an actor's memory or files: a resume
 * waits for the restore and the wakeup probe (30 s by Substrate's
 * default), a suspend for the snapshot on the node, and a delete for the
 * actor's worker to let go.
 */
const LIFECYCLE_TIMEOUT_MS = 120_000;
/**
 * Deadline of a durable suspend, which waits for the snapshot's upload to
 * storage too: atelet's own budget for that upload is 2 minutes plus the
 * snapshot's size at 100 MiB/s, so the lifecycle deadline would cut a
 * large workspace short and leave the actor suspending on a worker that is
 * leaving. Ten minutes covers about 60 GiB and stays well inside the 30 a
 * leaving worker gives (driver.ts, "Workers leaving").
 */
const DURABLE_SUSPEND_TIMEOUT_MS = 10 * 60_000;
/** The largest page Substrate serves. */
const PAGE_SIZE = 1000;
/** An actor has at most one egress policy, and it is named so. */
const EGRESS_POLICY_NAME = "default";
/** An atespace has at most one access policy, and it is named so. */
const ACCESS_POLICY_NAME = "default";
/** How often a policy write that lost a race is read and tried again. */
const POLICY_ATTEMPTS = 3;

/** A bearer-token interceptor over a file, re-read when its mtime moves. */
export function bearerFromFile(path: string): Interceptor {
  let cached: { mtimeMs: number; token: string } | undefined;
  const token = (): string => {
    const mtimeMs = statSync(path).mtimeMs;
    if (cached === undefined || cached.mtimeMs !== mtimeMs) {
      cached = { mtimeMs, token: readFileSync(path, "utf8").trim() };
    }
    return cached.token;
  };
  return (next) => (request) => {
    request.header.set("authorization", `Bearer ${token()}`);
    return next(request);
  };
}

/** The live gateway: gRPC over TLS 1.3 to the configured Control API. */
export function newSubstrateClientGateway(
  settings: SubstrateDriverSettings,
): SubstrateGateway {
  const url = new URL(settings.apiEndpoint);
  // One interceptor for every connection, so the token's cache outlives a
  // CA rotation.
  const interceptors = [bearerFromFile(settings.apiTokenFile)];
  const tls = {
    servername:
      settings.apiServerName !== "" ? settings.apiServerName : url.hostname,
    minVersion: "TLSv1.3" as const,
  };
  const transport =
    settings.apiCaFile === ""
      ? createGrpcTransport({
          baseUrl: settings.apiEndpoint,
          interceptors,
          nodeOptions: tls,
        })
      : transportFollowingCa(
          caFromFile(
            settings.apiCaFile,
            API_CA_FILE_VARIABLE,
            "the Control API's CA",
          ),
          (ca) => {
            // Given a session manager, the transport takes its TLS options
            // from it and ignores nodeOptions.
            const sessionManager = new Http2SessionManager(
              settings.apiEndpoint,
              undefined,
              { ...tls, ca },
            );
            return {
              sessionManager,
              transport: createGrpcTransport({
                baseUrl: settings.apiEndpoint,
                interceptors,
                sessionManager,
              }),
            };
          },
        );
  return newSubstrateGatewayOverTransport(transport, settings.atespace, {
    principal: () => subjectOfTokenFile(settings.apiTokenFile),
  });
}

/** One transport built under one CA, and the HTTP/2 session manager its connection lives in. */
export interface CaGeneration {
  readonly transport: Transport;
  readonly sessionManager: Pick<Http2SessionManager, "abort">;
}

/**
 * A transport that follows a CA: before each call it reads `ca`, and when
 * the CA changed (by identity) it builds a new generation under it and
 * retires the old one, whose connection was trusted under the replaced
 * CA. A retired generation's calls in flight finish on it, as the
 * router's requests do on a retired agent (push.ts), and its session is
 * closed when the last one settles, at once when none is in flight,
 * rather than at the session manager's own 15-minute idle timeout. A
 * unary call is in flight until it settles; a stream until its messages
 * end or the call rejects. A `ca` that throws fails the call, and the
 * next call reads it again.
 */
export function transportFollowingCa(
  ca: () => string,
  build: (ca: string) => CaGeneration,
): Transport {
  interface Live {
    readonly ca: string;
    readonly generation: CaGeneration;
    inFlight: number;
    retired: boolean;
  }
  let current: Live | undefined;
  const closeIfDone = (live: Live): void => {
    if (live.retired && live.inFlight === 0)
      live.generation.sessionManager.abort();
  };
  const begin = (): Live => {
    const pem = ca();
    if (current === undefined || current.ca !== pem) {
      const replaced = current;
      current = {
        ca: pem,
        generation: build(pem),
        inFlight: 0,
        retired: false,
      };
      if (replaced !== undefined) {
        replaced.retired = true;
        closeIfDone(replaced);
      }
    }
    current.inFlight += 1;
    return current;
  };
  const settle = (live: Live): void => {
    live.inFlight -= 1;
    closeIfDone(live);
  };
  return {
    async unary(method, signal, timeoutMs, header, input, contextValues) {
      const live = begin();
      try {
        return await live.generation.transport.unary(
          method,
          signal,
          timeoutMs,
          header,
          input,
          contextValues,
        );
      } finally {
        settle(live);
      }
    },
    async stream(method, signal, timeoutMs, header, input, contextValues) {
      const live = begin();
      let response;
      try {
        response = await live.generation.transport.stream(
          method,
          signal,
          timeoutMs,
          header,
          input,
          contextValues,
        );
      } catch (error) {
        settle(live);
        throw error;
      }
      const messages = response.message;
      return {
        ...response,
        message: (async function* () {
          try {
            yield* messages;
          } finally {
            settle(live);
          }
        })(),
      };
    },
  };
}

/** The subject of the token in `path`; undefined when the file cannot be read or names none. */
export function subjectOfTokenFile(path: string): string | undefined {
  try {
    return tokenSubject(readFileSync(path, "utf8"));
  } catch {
    return undefined;
  }
}

/**
 * A token's subject, the principal Substrate names its bearer by, read
 * from the JWT's payload without verifying it (Substrate verifies it);
 * undefined for a token that is no JWT or names no subject.
 */
export function tokenSubject(token: string): string | undefined {
  const payload = token.trim().split(".")[1];
  if (payload === undefined) return undefined;
  try {
    const claims: unknown = JSON.parse(
      Buffer.from(payload, "base64url").toString("utf8"),
    );
    const sub =
      typeof claims === "object" && claims !== null && "sub" in claims
        ? claims.sub
        : undefined;
    return typeof sub === "string" && sub !== "" ? sub : undefined;
  } catch {
    return undefined;
  }
}

/** A principal id as a policy member: `user:<id>`, as Substrate's policies name them. */
export function policyMember(principal: string): string {
  return principal.startsWith("user:") ? principal : `user:${principal}`;
}

/**
 * The bindings `bindings` gains from `grants`: every one it lacks added,
 * none removed; undefined when it lacks none. A member is added to the
 * stored binding of its role in place, and every stored binding is kept
 * as the message read, so the fields a newer Substrate stored in it, which
 * these stubs do not know, are written back with it (module header).
 */
export function withGrants(
  bindings: readonly Binding[],
  grants: readonly AtespaceGrant[],
): Binding[] | undefined {
  const merged = [...bindings];
  let changed = false;
  for (const grant of grants) {
    const binding = merged.find((candidate) => candidate.role === grant.role);
    if (binding === undefined) {
      merged.push(
        create(BindingSchema, { role: grant.role, members: [grant.member] }),
      );
      changed = true;
    } else if (!binding.members.includes(grant.member)) {
      binding.members.push(grant.member);
      changed = true;
    }
  }
  return changed ? merged : undefined;
}

/** The gateway over any transport: the live one above, or a test's in-process one. */
export function newSubstrateGatewayOverTransport(
  transport: Transport,
  atespace: string,
  access: {
    /** This server's principal id, or undefined when it cannot be known. */
    readonly principal: () => string | undefined;
  } = { principal: () => undefined },
): SubstrateGateway {
  const client = createClient(Control, transport);
  const ref = (name: string) => create(ObjectRefSchema, { atespace, name });
  const call = { timeoutMs: CALL_TIMEOUT_MS };
  const lifecycle = { timeoutMs: LIFECYCLE_TIMEOUT_MS };
  const durableSuspend = { timeoutMs: DURABLE_SUSPEND_TIMEOUT_MS };

  return {
    async ensureAtespace() {
      // An atespace is global: its reference names it and nothing else.
      const atespaceRef = create(ObjectRefSchema, { name: atespace });
      const principal = access.principal();
      const grants: AtespaceGrant[] =
        principal !== undefined
          ? [{ role: "editor", member: policyMember(principal) }]
          : [];
      const created = await translate(async () => {
        // Read first: under authorization, an atespace someone else created
        // and granted this server needs no global owner (module header).
        try {
          await client.getAtespace({ atespace: atespaceRef }, call);
          return false;
        } catch (error) {
          if (!hasCode(error, Code.NotFound)) throw error;
        }
        try {
          await client.createAtespace(
            {
              atespace: create(AtespaceSchema, {
                metadata: { name: atespace },
              }),
            },
            call,
          );
          return true;
        } catch (error) {
          if (!hasCode(error, Code.AlreadyExists)) throw error;
          return false;
        }
      });
      if (grants.length === 0) return { policy: "complete", grants };

      const createPolicy = async (): Promise<"created" | "exists"> => {
        try {
          await client.createAtespaceAccessPolicy(
            {
              atespace: atespaceRef,
              accessPolicy: create(AccessPolicySchema, {
                metadata: { name: ACCESS_POLICY_NAME },
                bindings: withGrants([], grants) ?? [],
              }),
            },
            call,
          );
          return "created";
        } catch (error) {
          if (hasCode(error, Code.AlreadyExists)) return "exists";
          throw error;
        }
      };
      const policy = await translate(
        async (): Promise<AtespacePolicyOutcome> => {
          try {
            if (created && (await createPolicy()) === "created") {
              return "created";
            }
            for (let attempt = 1; ; attempt += 1) {
              let stored;
              try {
                stored = await client.getAtespaceAccessPolicy(
                  { atespace: atespaceRef, name: ACCESS_POLICY_NAME },
                  call,
                );
              } catch (error) {
                if (!hasCode(error, Code.NotFound)) throw error;
                if ((await createPolicy()) === "created") return "created";
                continue;
              }
              const bindings = withGrants(stored.bindings, grants);
              if (bindings === undefined) return "complete";
              stored.bindings = bindings;
              try {
                await client.updateAtespaceAccessPolicy(
                  { atespace: atespaceRef, accessPolicy: stored },
                  call,
                );
                return "added";
              } catch (error) {
                // Another writer moved it since the read: read it again.
                if (!hasCode(error, Code.Aborted) || attempt >= POLICY_ATTEMPTS)
                  throw error;
              }
            }
          } catch (error) {
            if (hasCode(error, Code.PermissionDenied)) return "denied";
            throw error;
          }
        },
      );
      return { policy, grants };
    },

    getActor: (name) =>
      translate(async () => {
        try {
          return actorView(await client.getActor({ actor: ref(name) }, call));
        } catch (error) {
          if (hasCode(error, Code.NotFound)) return undefined;
          throw error;
        }
      }),

    listActors: () =>
      translate(async () => {
        const actors: SubstrateActorView[] = [];
        let pageToken = "";
        do {
          const page = await client.listActors(
            { atespace, options: { pageSize: PAGE_SIZE, pageToken } },
            call,
          );
          actors.push(...page.actors.map(actorView));
          pageToken = page.nextPageToken;
        } while (pageToken !== "");
        return actors;
      }),

    createActor: (name, template) =>
      translate(async () => {
        try {
          await client.createActor(
            {
              actor: create(ActorSchema, {
                metadata: { atespace, name },
                actorTemplate: ref(template),
              }),
            },
            call,
          );
          return "created";
        } catch (error) {
          if (hasCode(error, Code.AlreadyExists)) return "exists";
          throw error;
        }
      }),

    moveActor: (actor, template) =>
      translate(async () => {
        try {
          // A whole-object replace: what Substrate stored for this actor,
          // with only its template changed, under its uid and version.
          const stored = await client.getActor(
            { actor: ref(actor.name) },
            call,
          );
          if (
            stored.metadata?.uid !== actor.uid ||
            stored.metadata?.version !== actor.version
          ) {
            throw new SubstrateAbortedError(
              `actor ${actor.name} changed since it was read`,
            );
          }
          stored.actorTemplate = ref(template);
          stored.status = undefined;
          // Substrate's answer is the actor as stored, at its new version,
          // which the caller's next call on it acts at.
          return actorView(await client.updateActor({ actor: stored }, call));
        } catch (error) {
          if (hasCode(error, Code.FailedPrecondition)) return "refused";
          throw error;
        }
      }),

    resumeActor: (name, precondition) =>
      translate(async () => {
        try {
          await client.resumeActor(
            {
              actor: ref(name),
              ...(precondition !== undefined
                ? { options: guardOf(precondition) }
                : {}),
            },
            lifecycle,
          );
        } catch (error) {
          if (
            hasCode(error, Code.FailedPrecondition) &&
            (error as ConnectError).rawMessage.includes(DOES_NOT_FIT_WORDS)
          ) {
            throw new SubstrateDoesNotFitError(
              `Substrate cannot place sandbox ${name}: it is larger than every worker Substrate has (${(error as ConnectError).rawMessage}). A sandbox's size is ${SIZE_SETTINGS}; lower them, or give Substrate's workers more CPU and memory. While a worker pool is being resized to bigger machines this answer can last until the bigger workers register`,
            );
          }
          throw error;
        }
      }),
    suspendActor: (name, options) =>
      translate(async () => {
        await client.suspendActor(
          {
            actor: ref(name),
            options: {
              mode:
                options?.durable === true
                  ? DurabilityMode.SYNCHRONOUS
                  : DurabilityMode.ASYNCHRONOUS,
              ...(options?.precondition !== undefined
                ? guardOf(options.precondition)
                : {}),
            },
          },
          options?.durable === true ? durableSuspend : lifecycle,
        );
      }),
    revertActor: (name, precondition) =>
      translate(async () => {
        await client.revertActor(
          {
            actor: ref(name),
            ...(precondition !== undefined
              ? { options: guardOf(precondition) }
              : {}),
          },
          lifecycle,
        );
      }),

    deleteActor: (name) =>
      translate(async () => {
        try {
          await client.deleteActor({ actor: ref(name) }, lifecycle);
        } catch (error) {
          if (!hasCode(error, Code.NotFound)) throw error;
        }
      }),

    ensureEgressPolicy: (name, rules) =>
      translate(async () => {
        try {
          await client.createActorEgressPolicy(
            {
              actor: ref(name),
              egressPolicy: create(EgressPolicySchema, {
                metadata: { atespace, name: EGRESS_POLICY_NAME },
                rules: [...rules],
              }),
            },
            call,
          );
          return "created";
        } catch (error) {
          if (!hasCode(error, Code.AlreadyExists)) throw error;
        }
        // One exists: replace it only when its rules differ, at the version
        // read (a concurrent writer answers ABORTED, and the caller re-reads).
        const stored = await client.getActorEgressPolicy(
          { actor: ref(name), name: EGRESS_POLICY_NAME },
          call,
        );
        if (
          stored.rules.length === rules.length &&
          rules.every((rule, i) => {
            const current = stored.rules[i];
            return (
              current !== undefined && equals(EgressRuleSchema, current, rule)
            );
          })
        ) {
          return "unchanged";
        }
        // The rules are replaced whole, not merged: the policy is this
        // server's own singleton per actor, and its rules are exactly the
        // driver's lanes. The rest of the stored policy, unknown fields
        // included, is written back as read (module header).
        stored.rules = [...rules];
        await client.updateActorEgressPolicy(
          { actor: ref(name), egressPolicy: stored },
          call,
        );
        return "replaced";
      }),

    getTemplate: (name) =>
      translate(async () => {
        try {
          return templateView(
            await client.getActorTemplate({ actorTemplate: ref(name) }, call),
          );
        } catch (error) {
          if (hasCode(error, Code.NotFound)) return undefined;
          throw error;
        }
      }),

    listTemplates: () =>
      translate(async () => {
        const templates: SubstrateTemplateView[] = [];
        let pageToken = "";
        do {
          const page = await client.listActorTemplates(
            { atespace, options: { pageSize: PAGE_SIZE, pageToken } },
            call,
          );
          templates.push(...page.actorTemplates.map(templateView));
          pageToken = page.nextPageToken;
        } while (pageToken !== "");
        return templates;
      }),

    createTemplate: (template) =>
      translate(async () => {
        try {
          await client.createActorTemplate(
            { actorTemplate: create(ActorTemplateSchema, template) },
            call,
          );
          return "created";
        } catch (error) {
          if (hasCode(error, Code.AlreadyExists)) return "exists";
          throw error;
        }
      }),

    deleteTemplate: (template) =>
      translate(async () => {
        try {
          await client.deleteActorTemplate(
            {
              actorTemplate: ref(template.name),
              options: { uid: template.uid, version: template.version },
            },
            call,
          );
        } catch (error) {
          if (!hasCode(error, Code.NotFound)) throw error;
        }
      }),

    listWorkers: () =>
      translate(async () => {
        const workers: SubstrateWorkerView[] = [];
        let pageToken = "";
        try {
          do {
            const page = await client.listWorkers(
              { options: { pageSize: PAGE_SIZE, pageToken } },
              call,
            );
            workers.push(...page.workers.map(workerView));
            pageToken = page.nextPageToken;
          } while (pageToken !== "");
        } catch (error) {
          if (!hasCode(error, Code.PermissionDenied)) throw error;
          throw new SubstratePermissionError(
            `Substrate's Control API refused to list workers (${(error as ConnectError).rawMessage}); workers have no atespace, so reading them needs the global viewer role for the server's identity (its token's subject, system:serviceaccount:<namespace>:<name>). Without it the server cannot see a worker that is leaving, and a sandbox awake on one loses what it wrote since it last slept`,
          );
        }
        return workers;
      }),
  };
}

function hasCode(error: unknown, code: Code): boolean {
  return error instanceof ConnectError && error.code === code;
}

/**
 * A precondition in the fields Substrate's suspend, resume and revert
 * options share: an empty uid and a zero version each skip their check,
 * as Substrate reads them.
 */
function guardOf(precondition: SubstrateActorPrecondition): {
  uid: string;
  version: bigint;
} {
  return { uid: precondition.uid, version: precondition.version ?? 0n };
}

/**
 * gRPC's answer for a service or method the server does not serve, before
 * any interceptor runs: "unknown service <s>", "unknown method <m> for
 * service <s>" (measured against Substrate v1.0.0, 2026-11-06).
 */
const UNKNOWN_CALL = /^unknown (?:service \S+|method \S+ for service \S+)$/;

/**
 * An API server's refusal of a field it has no descriptor for, from its
 * RejectUnknownFields interceptor, under INVALID_ARGUMENT
 * (`internal/ateinterceptors/rejectunknown.go` and
 * `internal/resources/validate.go` at v1.0.1): "<path>: Invalid value:
 * …: unknown field with protobuf tag N", as v1.0 answers the precondition
 * a v1.1 suspend, resume or revert carries.
 */
const UNKNOWN_FIELD = "unknown field with protobuf tag";

/**
 * Substrate's words, from v1.1, for an actor larger than every eligible,
 * non-draining worker it has registered (`cmd/ateapi/internal/controlapi/
 * workflow_resume.go:593` at v1.1.0, under FAILED_PRECONDITION). It judges
 * the workers it has, not their pools' sizes, and answers an actor pinned
 * to a node RESOURCE_EXHAUSTED still.
 */
const DOES_NOT_FIT_WORDS = "larger than every eligible worker";

/** The settings that size every sandbox (config.ts). */
const SIZE_SETTINGS =
  "STIGMER_SANDBOX_SUBSTRATE_CPU_MILLICORES and STIGMER_SANDBOX_SUBSTRATE_MEMORY_MIB";

/** ABORTED, RESOURCE_EXHAUSTED, PERMISSION_DENIED and an unknown call or field into the driver's typed errors (module header). */
async function translate<T>(body: () => Promise<T>): Promise<T> {
  try {
    return await body();
  } catch (error) {
    const unknown = unknownToControlPlane(error);
    if (unknown !== undefined) {
      throw new SubstrateReleaseError(
        `Substrate's Control API ${unknown} (${(error as ConnectError).rawMessage}): the control plane at STIGMER_SANDBOX_SUBSTRATE_API_ENDPOINT runs an Agent Substrate release this server does not run against. This server runs against Agent Substrate ${servedSubstrateReleases()}; install one of those there, or run the Stigmer release that serves the installed one`,
      );
    }
    if (hasCode(error, Code.PermissionDenied)) {
      throw new SubstratePermissionError(
        `Substrate's Control API refused this server (${(error as ConnectError).rawMessage}); with authorization on, the server's identity (its token's subject, system:serviceaccount:<namespace>:<name>) needs the editor role on its atespace, and the atespace must exist unless the server is a global owner`,
      );
    }
    if (hasCode(error, Code.Aborted)) {
      throw new SubstrateAbortedError((error as ConnectError).rawMessage);
    }
    if (hasCode(error, Code.ResourceExhausted)) {
      throw new SubstrateNoWorkerError((error as ConnectError).rawMessage);
    }
    throw error;
  }
}

/**
 * What a control plane outside this server's range did not know, in the
 * release error's words, or undefined for any other error (module
 * header).
 */
function unknownToControlPlane(error: unknown): string | undefined {
  if (!(error instanceof ConnectError)) return undefined;
  if (error.code === Code.Unimplemented && UNKNOWN_CALL.test(error.rawMessage))
    return "does not serve a call this server makes";
  if (
    error.code === Code.InvalidArgument &&
    error.rawMessage.includes(UNKNOWN_FIELD)
  )
    return "does not know a field this server sends";
  return undefined;
}

function actorView(actor: Actor): SubstrateActorView {
  return {
    name: actor.metadata?.name ?? "",
    uid: actor.metadata?.uid ?? "",
    version: actor.metadata?.version ?? 0n,
    state: stateOf(actor.status),
    template: actor.actorTemplate?.name ?? "",
    createTime: actor.metadata?.createTime
      ? timestampDate(actor.metadata.createTime)
      : undefined,
    updateTime: actor.metadata?.updateTime
      ? timestampDate(actor.metadata.updateTime)
      : undefined,
    ...(actor.status?.workerAssignment?.worker?.name
      ? { worker: actor.status.workerAssignment.worker.name }
      : {}),
    ...withCrash(crashOf(actor.status)),
  };
}

function withCrash(
  crash: SubstrateCrashView | undefined,
): { crash?: SubstrateCrashView } {
  return crash === undefined ? {} : { crash };
}

/**
 * Why an actor crashed, in the driver's words (module header): undefined
 * unless Substrate recorded a crash. The memory words are matched at the
 * end of the message, which survives the control plane's
 * "<operation> failed: " prefix, and nowhere else.
 */
export function crashOf(
  status: ActorStatus | undefined,
): SubstrateCrashView | undefined {
  const crash = status?.crash;
  if (crash === undefined) {
    return undefined;
  }
  return {
    cause: crash.message.endsWith(SUBSTRATE_MEMORY_KILL_WORDS)
      ? "memory"
      : "other",
    message: crash.message,
  };
}

function workerView(worker: Worker): SubstrateWorkerView {
  return {
    name: worker.metadata?.name ?? "",
    state: workerStateOf(worker.status?.state ?? WorkerState.UNSPECIFIED),
  };
}

/** A worker's state in the driver's words (module header). */
function workerStateOf(state: WorkerState): SubstrateWorkerState {
  switch (state) {
    case WorkerState.ACTIVE:
      return "active";
    case WorkerState.DRAINING:
      return "draining";
    case WorkerState.UNAVAILABLE:
      return "unavailable";
    case WorkerState.UNSPECIFIED:
      return "unknown";
    default: {
      // Only a number outside the enum reaches here, from another release.
      const unexpected: never = state;
      void unexpected;
      return "unknown";
    }
  }
}

function templateView(template: ActorTemplate): SubstrateTemplateView {
  const golden = template.status?.goldenSnapshotStatus;
  return {
    name: template.metadata?.name ?? "",
    uid: template.metadata?.uid ?? "",
    version: template.metadata?.version ?? 0n,
    createTime: template.metadata?.createTime
      ? timestampDate(template.metadata.createTime)
      : undefined,
    goldenReady: (golden?.goldenTag?.name ?? "") !== "",
    goldenError: golden?.errorMessage ?? "",
  };
}

/** Substrate's state in the driver's words (module header). */
export function stateOf(status: ActorStatus | undefined): SubstrateSandboxState {
  const state = status?.state ?? ActorState.UNSPECIFIED;
  switch (state) {
    case ActorState.RESUMING:
      return "resuming";
    case ActorState.RUNNING:
      return "running";
    case ActorState.SUSPENDING:
      return "suspending";
    case ActorState.SUSPENDED:
      return "suspended";
    case ActorState.CRASHED:
      return "crashed";
    case ActorState.DELETING:
      return "deleting";
    case ActorState.REVERTING:
      return "reverting";
    case ActorState.UNSPECIFIED:
      return "unknown";
    default: {
      // Only a number outside the enum reaches here, from another release.
      const unexpected: never = state;
      void unexpected;
      return "unknown";
    }
  }
}
