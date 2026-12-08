/**
 * The @stigmer/server library contract.
 *
 * This file IS the blessed surface: the package.json exports map resolves
 * the bare package name here and nowhere else, so everything a consumer
 * (the cloud composition, or any composition built on the published
 * package) may import appears below — and nothing else does. Deep imports
 * into dist/ internals are unsupported; anything a consumer needs that is
 * not exported is a seam request to OSS, never a reach-around. Additions
 * to this file are owner-visible surface changes, extended only through
 * gates (a surface change is a one-file diff, which keeps it reviewable).
 *
 * One data file is published beside it, through its own exports entry:
 * `@stigmer/server/authorization-model.json`, the compiled authorization
 * model (OpenFGA's JSON, generated from fga/model, whose README states the
 * file's contract). Every edition reads those bytes: this server
 * evaluates them, and an edition that runs OpenFGA applies them.
 *
 * The surface is exactly the entries below and the parameter types those
 * entries force:
 *   - the compose entry and config loading (composeServer + its options'
 *     required types: ServerConfig via loadConfig, Logger via createLogger)
 *   - the process body (runServer: config, logger, operator identity,
 *     compose, start, the ready line and the signal-driven shutdown), for
 *     an entry that composes its own units and should boot a process the
 *     way the shipped server does, and the open-source edition's unit such
 *     an entry composes when it has no license
 *   - the extension-point types (the whole src/extensions contract)
 *   - the pipeline primitives extensions build gates AND extension-
 *     registered services from (PipelineStep, RequestContext, the semantic
 *     error helpers, and the typed store not-found errors the store-fault
 *     mapping keys on; the dispatch-policy configs and the
 *     loaded-execution context key capacity gates consume; the executor,
 *     the identity read idiom, and the two chain-front steps so extension
 *     services run the SAME request idiom OSS controllers run)
 *   - the driver interfaces (Store, ArtifactStorage, ModelCatalogProvider,
 *     RunnerCredentialProvider, SandboxProvisioner and its
 *     factory/registration types)
 *   - the worker factory types extension workers implement
 *   - the Postgres driver constructor, for a composition that shares ONE
 *     database with this chain
 *   - the page loop every paged lane runs (readPage, listPageFingerprint,
 *     LIST_PAGE_MAX_SIZE and their types), for an extension that pages
 *     its own table, and the label filter every list applies
 *     (matchesAllLabels, sortedLabels)
 *
 * The package publishes to npm in lockstep with every other @stigmer/*
 * package: this file
 * is the versioned contract a consumer pins by exact version. Everything
 * below the barrel is internal and may change between releases without
 * notice; everything on it changes only through a gate. The same server
 * also ships as @stigmer/server-slim — the bundled deployable `stigmer up`
 * launches — which exports nothing and is not a library.
 */

// The compose entry and config loading.
export { composeServer } from "./boot/compose.js";
export type {
  BoundPorts,
  ComposeOptions,
  ComposedServer,
} from "./boot/compose.js";
// The shape of a lane the composed server hands out for a composition's
// own HTTP listener (`ComposedServer.runnerArtifactLane`): a handler over
// Node's HTTP/1.1 or HTTP/2 request and response.
export type { LaneHandler, LaneRequest, LaneResponse } from "./transport/lanes.js";
// The two exact paths the runner artifact lane serves: a composition that
// mounts the handler on its own listener names them from here, never from a
// second spelling of the runner's wire.
export {
  RUNNER_ARTIFACT_DOWNLOAD_PATH,
  RUNNER_ARTIFACT_UPLOAD_PATH,
} from "./transport/constants.js";
export { loadConfig } from "./boot/config.js";
export type { ServerConfig } from "./boot/config.js";
export { createLogger } from "./boot/logger.js";
export { NO_INTERNAL_ACCOUNTS, isInternalAccount, parseInternalAccounts } from "./boot/internal-accounts.js";
export type { InternalAccounts } from "./boot/internal-accounts.js";
// The process body every entry boots through: the shipped server's, the
// test harness's, and an edition's own entry that composes other units.
export { runServer } from "./boot/run.js";
export type {
  ProcessHost,
  RunServerOptions,
  ServerBoot,
} from "./boot/run.js";
// The open-source edition's one unit (one organization), for an edition's
// entry that composes it when its own license is absent, so a keyless
// server is exactly the shipped one.
export { openSourceEdition } from "./editions/open-source.js";
export type {
  LogEntry,
  LogFields,
  Logger,
  LoggerOptions,
  LogLevel,
  LogSink,
} from "./boot/logger.js";

// The extension-point types (the seven-point registry).
export type {
  ExtensionServiceRegistration,
  NativeSignInDeclaration,
  ResolvedExtensions,
  ResolvedServiceRegistration,
  ResolvedUnitHook,
  ServerExtension,
} from "./extensions/registry.js";
// What the composition hands a unit (ServerExtension.onComposed): its one
// Authorizer and list read scope (bound by the credential binding), the
// binding itself, the grant check, tuple lifecycle, in-process transport
// and the identity accounts' store binding and create path, whichever
// posture built them, the policy store's reads, and which organization a
// resource belongs to.
export type {
  ComposedGrants,
  ComposedIdentityAccounts,
  ComposedServices,
  ResourceOrganizations,
} from "./extensions/composed-services.js";
// The identity-account create path's input, as a unit hands it: the spec,
// the name, and how the account was provisioned (a federated account names
// the federation issuer that vouches for it).
export type {
  AccountProvisioning,
  CreateAccount,
  CreateAccountInput,
  FederatedIssuer,
} from "./domain/identityaccount/provisioning.js";
export type {
  CallerClass,
  CallerIdentity,
  IdentityVerifier,
} from "./extensions/identity.js";
// The organization a caller's credential is bound to (CallerIdentity
// .boundOrg), read the one way every consumer shares: a composition's
// verifier sets the field, and its own lanes read it through this.
export { boundOrgOf } from "./extensions/identity.js";
// An organization's service account: its caller class, the one predicate
// that reads it, and the refusal every edition's membership and credential
// lanes splice (pipeline/steps/refuse-service-account.ts), so a
// composition's own lanes (its invitations) hold the same rule.
export {
  SERVICE_ACCOUNT_CALLER_CLASS,
  isServiceAccountCaller,
} from "./extensions/identity.js";
export {
  newRefuseServiceAccountCallerStep,
  refuseServiceAccountCaller,
  serviceAccountRefusedMessage,
  speaksForServiceAccount,
} from "./pipeline/steps/refuse-service-account.js";
export type { ServiceAccountLookup } from "./pipeline/steps/refuse-service-account.js";
// The credential binding (ComposedServices.credentialBinding): the rule
// that a credential naming an organization works there only, for a
// composition's own lane that acts on an organization without asking the
// Authorizer, and the denial the bound Authorizer answers with.
export type {
  BindingTarget,
  BindingVerdict,
  CredentialBinding,
} from "./extensions/credential-binding.js";
export { BOUND_ELSEWHERE_DENY_REASON } from "./authorization/credential-binding.js";
// Post-authentication caller guards
// (ServerExtension.callerGuards) — enforcement of the MINTING CLIENT's
// contract, run by the serving chassis after the position-1 identity
// stamp and never by the in-process chain (the structural exemption).
// The composition owns WHO is exempt and WHAT refuses (skip sets,
// byte-pinned copy, liveness reads); OSS owns the walk, the fault
// mapping (ConnectError = the guard's wire shape; any other throw =
// INTERNAL), and the ordering.
export type { CallerGuard } from "./extensions/caller-guards.js";
// The caller-identity read idiom for extension-registered services:
// extension RPC handlers traverse the same
// interceptor chain as OSS controllers, so the identity stamped at chain
// position 1 is already on the HandlerContext — the exported accessor
// below (with the in-process propagation surface) is the ONE sanctioned way to
// read it.
export type {
  Authorizer,
  AuthzCheck,
  AuthzDecision,
} from "./extensions/authorizer.js";
export type { GateSlotName } from "./extensions/gate-slots.js";
export type {
  RunResponseDecorator,
  RunStatusHooks,
  RunStatusObserver,
  RunStatusTransition,
} from "./extensions/status-hooks.js";
export type { ExtensionDrivers } from "./extensions/drivers.js";
export type { ResolvedExtensionDrivers } from "./extensions/registry.js";
// The authorization seams: the tuple-lifecycle driver point and the
// organization query directory, plus the shape-policy helpers a driver's
// tests pin against.
export type {
  ChildOrganizationLinkedEvent,
  ServiceAccountLinkedEvent,
  AppUserLinkedEvent,
  OrganizationAffiliationEvent,
  OrganizationPoliciesChangedEvent,
  GrantedEvent,
  RevokedEvent,
  ResourceAuthorizationLifecycle,
  ResourceCreatedEvent,
  ResourceDeletedEvent,
  VisibilityChangedEvent,
  VisibilityTupleShape,
  ResolvedParentLink,
} from "./extensions/resource-authorization.js";
export type { OrganizationDirectory } from "./extensions/organization-directory.js";
// Who a web channel's chat link reaches: the one predicate every edition's
// guest lane asks (an omitted audience means the organization; only public
// admits anyone; a Slack or WhatsApp channel admits no guest).
export { channelAdmitsAnyone } from "./domain/channel/audience.js";
// The child-organization lookups (ComposedServices.childOrganizations): a
// composition's sign-in routing by external id and its billing roll-up.
export type { ChildOrganizations } from "./extensions/child-organizations.js";
// The organization purge point (extensions/organization-purge.ts): what a
// unit removes when an organization is deleted, and what it keeps.
export type {
  OrganizationPurgeContext,
  OrganizationPurgeContribution,
  OrganizationPurgeProgress,
  OrganizationPurgeStage,
  OrganizationPurgeTarget,
  OrganizationRowPage,
  OrganizationRows,
  RetainedRows,
} from "./extensions/organization-purge.js";
export type {
  OrganizationDeletion,
  OrganizationDeletionPhase,
} from "./store/interface.js";
export { ALL_ORGANIZATIONS } from "./extensions/organization-directory.js";
// The license-status seam (drivers.licenseStatus): the provider an
// Enterprise composition registers so getLicenseStatus answers from its
// configured ticket. The built-in `absent` default is the composition
// root's and is not exported.
export type {
  LicenseStatusProvider,
  LicenseStatusReport,
} from "./extensions/license-status.js";
// The provider-availability seam (drivers.providerAvailability): which
// model providers serve an organization, which Stigmer Cloud answers from
// its provider keys. The rule for which provider a run needs is exported
// with it, so an edition's own gates judge a run exactly as core does.
export type {
  ProviderAvailabilityProvider,
  ProviderAvailabilityReport,
} from "./extensions/provider-availability.js";
export {
  MODEL_PROVIDERS,
  MODEL_PROVIDER_LABELS,
  isModelProvider,
  providerNeededBy,
} from "./modelcatalog/provider-need.js";
export type {
  ModelProvider,
  ProviderNeed,
  ProviderNeedCatalog,
} from "./modelcatalog/provider-need.js";
export {
  PROVIDER_KEY_REQUIRED,
  runProviderNeed,
} from "./domain/run/require-model-provider.js";
// The outbound-egress seam (drivers.outboundEgress): which addresses the
// control plane may dial when it reaches a URL a user supplied. Both
// postures are exported so a composition registers one line and owns no
// copy of the address ranges (the classification lives in
// @stigmer/outbound/egress, shared with the runner's web_fetch guard).
export type { OutboundEgressPolicy } from "./extensions/outbound-egress.js";
export {
  relaxedEgressPolicy,
  strictEgressPolicy,
} from "./extensions/outbound-egress.js";
// The identity-account seams: the store PORT a
// composition drives the domain through (drivers.identityAccountStore;
// a driver throws DuplicateAccountError for a held id), the federation
// capability (drivers.identityFederation), and the ONE subject →
// identityId rule both OSS verifiers already apply, exported so a
// composition's own verifier converges on it instead of restating it.
export type { IdentityAccountStore } from "./domain/identityaccount/store.js";
export { DuplicateAccountError } from "./domain/identityaccount/store.js";
// The port's contract as a vitest-free kit: a driver's own test iterates
// the same cases the OSS adapter passes, so the port is proven per
// driver, never restated per repository.
export type {
  IdentityAccountStoreContractCase,
  IdentityAccountStoreContractFixture,
} from "./domain/identityaccount/store-contract.js";
export { identityAccountStoreContract } from "./domain/identityaccount/store-contract.js";
// The runner every kit is built on, for a composition whose own ports need
// kits of the same shape: a fresh fixture per case, the body over it, the
// cleanup after, and a failing body reported over a failing cleanup.
export type {
  PortContractBody,
  PortContractCase,
  PortContractDeclaration,
  PortContractFixture,
} from "./store/port-contract.js";
export { portContractCases } from "./store/port-contract.js";
// The guarded write a port of a kind kept outside the shared store offers
// (store/guarded-port.ts): its two members, and the contract lines every
// driver of such a port runs, bound to the port's fields.
export type {
  GuardedPortBinding,
  GuardedRead,
  GuardedWritePort,
} from "./store/guarded-port.js";
export { guardedPortDeclarations } from "./store/guarded-port.js";
// A session's ordered event log (store/session-events.ts): the sub-store a
// Store carries and the atomic resource write that appends with a row, the
// shapes they speak, and their vitest-free contract kit, so a composition
// proves the log holds on the database it serves with. The kit hands its
// fixture factory the options to open the store with.
export type {
  ResourceEventWrite,
  ResourceEventWriteResult,
  ResourceEventWriter,
  SessionEventAppend,
  OpenSessionEventGate,
  SessionEventDraft,
  SessionEventGateDeclaration,
  SessionEventGates,
  SessionEventGuard,
  SessionEventQuery,
  SessionEventRecord,
  SessionEventScope,
  SessionEventStore,
} from "./store/session-events.js";
export { SessionEventConflictError } from "./store/session-events.js";
export type {
  SessionEventStoreContractCase,
  SessionEventStoreContractFixture,
} from "./store/session-events-contract.js";
export { sessionEventStoreContract } from "./store/session-events-contract.js";
// The Grant seams: the store PORT a
// composition drives the domain's grant path through (drivers.grantStore;
// a driver throws DuplicateGrantError for a held id) and its vitest-free
// contract kit; the grant scope (drivers.grantScope — which kinds an
// edition grants on, with which roles; open source's default is the
// organization alone); and the tuple-half query engine
// (drivers.authorizationQueries — the three graph questions only an
// authorization backend answers). The grant path itself is NOT exported: a
// composition reaches it as in-process RPCs, the doctrine.
export type { GrantStore } from "./domain/grant/store.js";
export { DuplicateGrantError } from "./domain/grant/store.js";
// The one derivation of a grant's id from its triple. A driver refuses to
// save a row under any other id (the port contract), and builds its own
// test rows with it, so no edition writes a second copy.
export { grantIdFor } from "./domain/grant/constants.js";
// What the grant path hands the store beside every access row it writes or
// deletes (who, through which door, in which organization), so an edition
// that keeps a permission history writes it atomically with the row; and
// what the store's `listChanges` reads back.
export type {
  GrantActor,
  GrantChange,
  GrantChangeCause,
  GrantChangePage,
  GrantChangeRecord,
} from "./domain/grant/change.js";
export type {
  GrantStoreContractCase,
  GrantStoreContractFixture,
  GrantStoreContractOptions,
} from "./domain/grant/store-contract.js";
export { grantStoreContract } from "./domain/grant/store-contract.js";
// The owner rule's refusal, the one sentence every door that grants the
// owner role answers when its caller is no owner: the Grant lanes here,
// and an edition's own lanes that grant a role on a person's behalf (an
// owner invitation).
export { OWNER_ASSIGNMENT_DENIED_MESSAGE } from "./domain/grant/constants.js";
export type { GrantScope } from "./extensions/grant-scope.js";
export type { AuthorizationQueryEngine } from "./extensions/authorization-queries.js";
// How an access list names a grantee that is not a person
// (drivers.principalDisplay): a team, in the editions that serve teams.
export type { PrincipalDisplay } from "./extensions/principal-display.js";
// Where the built-in authorizer reads the rows of a kind a unit keeps in a
// store of its own (drivers.resourceRowReaders).
export type { ResourceRowReader } from "./extensions/resource-row-reader.js";
export type { IdentityFederation } from "./extensions/identity-federation.js";
// Which principal an issuer subject stands for: the account, named by the
// email and display name its row carries, or the subject itself before it
// is provisioned. An edition's own sign-in lane stamps its caller with it,
// so a resource a person creates names them whichever lane admitted them.
export type { DisplayClaims } from "./domain/identityaccount/actor.js";
export type {
  AccountsBySubject,
  SubjectPrincipal,
} from "./domain/identityaccount/resolve.js";
export type { AccountsByCaller } from "./domain/identityaccount/resolve.js";
export { principalForSubject } from "./domain/identityaccount/resolve.js";
// The account id a caller stands for, or the one provisionMyAccount will give
// a person the platform's own sign-in admitted before their account exists:
// a write that names a person at their first request (an invitation's
// redemption) names the account they will have.
export { accountIdForCaller } from "./domain/identityaccount/resolve.js";
// The derived id of the account under a subject. An edition's own per-org
// system accounts take the id of their own subject, so the primary key holds
// one row per subject there as it does for every account the library mints.
export { accountIdFor } from "./domain/identityaccount/constants.js";
// A slug fitted to metadata.slug's rules for a name the server chooses (an
// account's email, a managed resource's name): an edition that writes its
// own account rows derives it the same way.
export { fittedSlug } from "./pipeline/steps/slug.js";
// The guest-token capability (drivers.guestTokenMinting — the one token
// method only an edition that hosts shared-agent pages serves).
export type { GuestTokenMinting } from "./extensions/guest-token-minting.js";
// The platform-token envelope and its key ring: the RS256 JWT every token
// the server signs for itself rides. A composition supplies its ring
// (drivers.platformTokenKeys, built from its PEMs), signs its own typed
// lanes through the envelope — each with its own lifetime when it is not
// the ring's default, the expiry handed back — and verifies them with the
// same function and refusal copy open source's user-token lane uses.
export type {
  PlatformTokenClaimValue,
  PlatformTokenRefusal,
  PlatformTokenSigningOptions,
  PlatformTokenVerification,
  SignedPlatformToken,
  VerifiedPlatformToken,
} from "./platformtoken/envelope.js";
export {
  PLATFORM_TOKEN_ISSUER,
  PLATFORM_TOKEN_REFUSAL_MESSAGES,
  TOKEN_TYPE_CLAIM,
  decodeVerifiedPlatformTokenPayload,
  platformTokenRefusalError,
  signPlatformToken,
  stringClaim,
  verifyPlatformToken,
} from "./platformtoken/envelope.js";
export type {
  PlatformTokenKeyMaterial,
  PlatformTokenKeyRing,
  PlatformTokenSigner,
  SigningPlatformTokenKeyRing,
} from "./platformtoken/key-ring.js";
export {
  DEFAULT_PLATFORM_TOKEN_TTL_SECONDS,
  canSign,
  platformTokenKeyRingFromPem,
} from "./platformtoken/key-ring.js";
// Open source's own ring, on its key ladder (STIGMER_PLATFORM_TOKEN_KEY,
// else ~/.stigmer/platform-token.key, else generated and kept there): for
// a self-hosted edition above open source that signs its tokens the way
// the open-source server does. The library generates it unasked for open
// source alone, so such an edition registers it as its driver, by choice.
export { openSourcePlatformTokenKeyRing } from "./platformtoken/key-ring.js";
export type { KeyLoaderOptions } from "./encryption/key-manager.js";
// The kinds whose missing row the built-in authorizer denies instead of
// answering not-found: exported so a composition that authorizes with its
// own engine and probes existence itself pins its exemptions to this set.
// The model the authorizer evaluates is not exported as code: it is the
// data subpath `@stigmer/server/authorization-model.json` (this file's
// header).
export { NOT_FOUND_EXEMPT_KINDS } from "./authorization/authorizer.js";
export type {
  ListReadScope,
  ListEntryMeta,
} from "./extensions/list-read-scope.js";
// The one consumption idiom of the list read scope for post-scan list lanes:
// exported so a list lane a composition serves from its own table narrows
// its rows exactly as the library's lanes do, instead of building each
// candidate's authorization facts by hand.
export { restrictListByReadScope } from "./extensions/list-read-scope.js";
// The seam's refusal of the `internal` caller class on the restrict verb,
// which that idiom answers before any driver is asked: exported so a
// composition's driver refuses the class exactly as the built-in one does.
export { InternalCallerOfferedError } from "./extensions/list-read-scope.js";
// The credential a routine's fire presents for its owner
// (drivers.routineFireCaller) — core resolves the owner, every edition's
// fires act as them; the composition turns that owner into its identity per
// fire, and the RunStarter propagates it through the in-process caller
// header with the routine on it. A fire that can act as nobody throws the
// seam's typed refusal, which the RunStarter counts against the routine
// instead of retrying.
export type {
  RoutineFireCaller,
  RoutineFireCallerInput,
} from "./extensions/routine-fire-caller.js";
export { RoutineFireRefusedError } from "./extensions/routine-fire-caller.js";
// The lane a message waiting in a session's queue was sent through
// (drivers.queuedSenderLane): kept as data beside it, and turned back into
// the caller the turn the queue starts with it is admitted as, so a guest's
// or a channel sender's turn meets its lane's gates and run profile again.
export type { QueuedSenderLane } from "./extensions/queued-sender-lane.js";
// Core's identity for an account the server acts as (a routine's owner, a
// grading or eval run's), the default fire caller's answer: an edition's
// fire caller starts from it, so a fire's creator stamps carry the owner's
// email and name, and a service account keeps its class and organization,
// exactly as open source's own fires do.
export { accountAsCaller } from "./domain/identityaccount/actor.js";
// The actor an account row answers for (id, avatar, display name, email),
// named by core's one rule: an edition serving a record that names a person
// by account id (the cloud's provider keys, who saved each) resolves it to
// this, so every client renders that person as it renders an audit stamp.
export { auditActorOfAccount } from "./domain/identityaccount/actor.js";
// The identity an AI judge run acts as (drivers.gradingCaller) — the
// composition mints it per judge run; the grading workflow propagates it
// through the in-process caller header. A mint that can act as nobody throws
// the seam's typed refusal, which records the run as not graded instead of
// retrying.
export type { GradingCallerMint } from "./extensions/grading-caller.js";
export { GradingCallerRefusedError } from "./extensions/grading-caller.js";
// The identity an eval run's tries and AI-graded checks act as
// (drivers.evalRunCaller) — the composition mints it per try and per
// vote; the eval run's workflow propagates it through the in-process caller
// header. A mint that can act as nobody throws the seam's typed refusal,
// which records the try as not graded instead of retrying.
export type { EvalRunCallerMint } from "./extensions/eval-run-caller.js";
export { EvalRunCallerRefusedError } from "./extensions/eval-run-caller.js";
// The predicate and label that tell an eval run's runs apart, which eval
// run a run belongs to, and what an eval run is about, for a composition
// that treats them differently (the hosted edition's lane).
export { EVAL_RUN_LABEL } from "./domain/eval-run/constants.js";
export { evalRunOfRun, isEvalRun } from "./domain/eval-run/run-label.js";
export { subjectOf } from "./domain/eval-run/subject.js";
export type { EvalRunSubject } from "./domain/eval-run/subject.js";
// The one predicate that tells an AI judge run apart (its reserved label),
// for a composition that treats judge runs differently.
export { GRADES_RUN_LABEL, isJudgeRun } from "./domain/score/judge/judge-run.js";
// The visitor-sanitization policy the serving
// chain's error boundary consumes (drivers.visitorErrorPolicy) — the
// composition supplies WHO is on the anonymous surface and WHAT copy
// replaces a leak-prone description; the boundary owns the mechanism
// (code set, code preservation, ref format, details-drop). The factory
// rides the callerIdentityKey precedent: production wiring stays
// compose.ts's job, but a composition's OWN tests must drive its policy
// through the REAL boundary mechanism, never a re-derivation.
export type { VisitorErrorPolicy } from "./pipeline/interceptors/error-boundary.js";
export { createErrorBoundaryInterceptor } from "./pipeline/interceptors/error-boundary.js";
// Which callers are visitors (drivers.visitorClassifier): admitted to the
// organization's agents without belonging to it, so their runs never carry
// the organization's standing context (stigmer/stigmer#1401).
export type { VisitorClassifier } from "./extensions/visitor-classifier.js";
// Which callers are never runners (drivers.neverRunnerClassifier), whatever
// they are permitted on: the runner artifact lane refuses them before the
// authorizer is asked (stigmer/stigmer#3444).
export type { NeverRunnerClassifier } from "./extensions/never-runner-classifier.js";
// The meter's token counts per run (drivers.meteredUsageProvider): the usage
// reports count a run it answers for from them, any other run from its
// runner's own report, marked estimated.
export type {
  MeteredRunUsage,
  MeteredUsageProvider,
  MeteredUsageRow,
} from "./extensions/metered-usage.js";
// The lanes an edition's visitors' turns come through (drivers.runLanes):
// their saved settings, operator profile and approval mode, read by the
// server's one settings resolution; and that resolution's rule, for an
// edition's own tests.
export type { RunLane, RunLanes } from "./extensions/run-lanes.js";
export { resolveRunConfig } from "./domain/run/resolve-run-config.js";
// What ResolveRunConfig decided for a turn, read by a gate on the
// agent-execution create slot: the engine the conversation runs on and the
// settings it runs with (a gate that must know which provider a run's model
// needs reads both here rather than re-deriving the engine), and the key it
// rides under, for an edition's tests of such a gate.
export {
  RUN_CONFIG_PLACEMENT_KEY,
  runConfigPlacementOf,
} from "./domain/run/resolve-run-config.js";
export type { RunConfigPlacement } from "./domain/run/resolve-run-config.js";
// The tuple lifecycle's resolution, for a kind a composition serves outside
// the generic chains (a cloud-served create): `resolveResourceCreatedEvent`
// derives the creation event from the kind's `kind_meta` exactly as the
// shared CreateAuthorizationTuples step does, so the driver sees one shape
// whichever chain created the row.
export {
  diffVisibilityShapes,
  resolveResourceCreatedEvent,
  visibilityShapesFor,
} from "./pipeline/steps/authorization-tuples.js";

// The pipeline primitives extensions build gate steps from.
export type { PipelineStep } from "./pipeline/pipeline.js";
export { RequestContext } from "./pipeline/request-context.js";
export {
  abortedError,
  alreadyExistsError,
  alreadyExistsWithReasonError,
  ERROR_REASON_DOMAIN,
  failedPreconditionError,
  internalError,
  invalidArgumentError,
  notFoundError,
  permissionDeniedWithReasonError,
  rethrownStatusError,
  unauthenticatedWithReasonError,
  unavailableError,
} from "./pipeline/errors.js";
export type { RefusalReason } from "./pipeline/errors.js";
// The shared slug derivation: extension-registered resource
// kinds derive slugs with the SAME generator both editions pin — the
// semantics live exactly once.
export { generateSlug } from "./pipeline/steps/slug.js";
// The in-process caller-propagation surface: extension code
// composing requests through the in-process transport AS a caller rides
// the same header the OSS asCaller adapters use. (callerIdentityOf and
// callerIdentityKey ride the request-idiom export block below.)
// serverActingFor is the one construction of "the server acting for" a
// principal: an extension that writes on a person's behalf (an invitation,
// a deleted team's cleanup) sends it so the write names that person while
// the server's own admission rules apply.
export {
  encodeInProcessCaller,
  IN_PROCESS_CALLER_HEADER,
  serverActingFor,
} from "./pipeline/interceptors/auth.js";

// The request idiom for extension-REGISTERED services: a
// service contributed through ServerExtension.services runs the same
// chain shape every OSS controller runs — identity read once
// (callerIdentityOf), then Authorize (descriptor-driven from the
// `(ai.stigmer.commons.rpc.config)` method options, owning the
// three-arm decision mapping and the `internal`-caller skip) and
// ValidateProto at the chain front, executed by the pipeline (which owns
// the sanitized-Internal error contract). Blessing these keeps
// authorization and validation semantics single-definition: an extension
// hand-rolling either would re-derive pinned wire behavior.
// callerIdentityKey is the stamp side of the same contract — production
// stamping stays the interceptors' job, but an extension's OWN service
// tests must stamp what the serving chain stamps (the auth.test.ts
// idiom) to exercise their chains over a router transport.
export {
  callerIdentityKey,
  callerIdentityOf,
} from "./pipeline/interceptors/auth.js";
// The serving chassis factory (on the error boundary's precedent): a
// composition's OWN tests must drive its caller guards
// through the REAL stamp→guard mechanism — the walk order, the fault
// mapping, the refusal pass-through — never a re-derivation. Production
// wiring stays compose.ts's job.
export { createVerifierChainInterceptor } from "./pipeline/interceptors/auth.js";
// The interceptor's inner identity walk on its own (stigmer#991): a
// composition's extension-owned HTTP lanes are not Connect requests and
// cannot ride the interceptor, but they must authenticate a presented
// bearer with the SAME composed chain — one walk, two edges, never a
// re-instantiated verifier list. Identity only; caller guards stay the
// serving interceptor's (RPC-shaped by contract).
export {
  authenticateBearerToken,
  parseBearerToken,
} from "./pipeline/interceptors/auth.js";
export { newPipeline } from "./pipeline/pipeline.js";
export { newAuthorizeStep } from "./pipeline/steps/authorize.js";
// The run gate's check set: an edition's Authorizer keys its lane
// admission on this predicate — the runtime lanes it mints (a chat-link
// guest, a Slack or WhatsApp sender, a schedule fire) were admitted upstream by their own
// gate steps and are not re-asked here.
// OSS defines the gate, so OSS defines which checks are the gate; a
// composition never re-derives the set.
export { isRunGateCheck } from "./pipeline/steps/authorize-run-target.js";
export { newValidateProtoStep } from "./pipeline/steps/validation.js";
// The create-shaping steps, for an envelope kind a composition serves
// itself (a cloud_only kind has no OSS controller to run them): between
// ValidateProto and its own domain step the composition runs the SAME
// ResolveSlug and BuildNewState every OSS create runs, so how a slug is
// derived from a name, how an id is spelled, how status.audit is stamped
// for the caller and how visibility defaults live exactly once and move
// together. The RequestContext must carry the kind (its fourth
// constructor argument) for BuildNewState to pick the id prefix.
// CheckDuplicate is deliberately not here: it reads this server's Store,
// and a composition's own table answers that question in a step of the
// same name over its own repo. BuildNewState replaces any id a request
// carries (stigmer/stigmer#1266); a composition step that derives a
// create's id before it runs claims that id with assignServerId, the one
// way an id survives the step.
export {
  assignServerId,
  newBuildNewStateStep,
  SERVER_ASSIGNED_ID_KEY,
} from "./pipeline/steps/defaults.js";
export { newResolveSlugStep } from "./pipeline/steps/slug.js";
// The update and reference-read steps for the same kinds, on the same
// terms. An update runs BuildUpdateState after the composition's own
// loader has stashed the stored row under EXISTING_RESOURCE_KEY, so which
// fields a client may change, how status carries over and how the audit
// slots are stamped stay the OSS step's. A read by reference runs
// AuthorizeResolvedTarget with `loadedTargetAsMethod(get)` after the
// loader has stashed the row under TARGET_RESOURCE_KEY, so the kind's
// `get` annotation owns the permission and the refusal copy for both
// reads. The loaders stay the composition's for CheckDuplicate's reason:
// they read its own table.
export { newBuildUpdateStateStep } from "./pipeline/steps/build-update-state.js";
export type { BuildUpdateStateOptions } from "./pipeline/steps/build-update-state.js";
// An update's wire shape (Update<Kind>Input: the resource, named by its
// metadata.id, and an update_mask) unwrapped for a chain typed on the
// resource, and the mask's rules (pipeline/steps/update-input.ts,
// update-mask.ts): a composition's update lane runs its chain on
// `updateContext`, passes its kind's refused paths to BuildUpdateState,
// and reaches the update from apply through `everyPathUpdate`.
export { everyPathUpdate, updateContext } from "./pipeline/steps/update-input.js";
export type { UpdateRequestShape } from "./pipeline/steps/update-input.js";
export {
  EVERY_UPDATABLE_PATH,
  UPDATABLE_METADATA_PATHS,
  UPDATE_MASK_KEY,
  applyUpdateMask,
  checkUpdateMask,
  updateMaskOf,
} from "./pipeline/steps/update-mask.js";
export type { RefusedUpdatePath } from "./pipeline/steps/update-mask.js";
// A resource's etag (store/etag.ts): a port that stores a kind outside the
// shared store stamps it on every write, as the shared store's drivers do.
export { etagOf, stampEtag, storedEtagOf } from "./store/etag.js";
export {
  EXISTING_RESOURCE_BYTES_KEY,
  EXISTING_RESOURCE_KEY,
} from "./pipeline/steps/load-existing.js";
// The guarded write of such an update (pipeline/guarded-write.ts): the
// loader keeps the row's stored bytes under EXISTING_RESOURCE_BYTES_KEY,
// the persist swaps through the port on them, and the handler runs the
// chain under runGuardedWrite, so a write that lands between the read and
// the swap is never undone.
export { swapOntoLoadedPortRow } from "./pipeline/steps/persist.js";
export {
  changeThroughGuardedPort,
  ETAG_MISMATCH_REASON,
  etagMismatchError,
  GUARDED_WRITE_ATTEMPTS,
  isWriteConflict,
  runGuardedWrite,
  WRITE_CONFLICT_REASON,
  writeConflictError,
} from "./pipeline/guarded-write.js";
export {
  loadedTargetAsMethod,
  newAuthorizeResolvedTargetStep,
} from "./pipeline/steps/authorize-resolved-target.js";
export { TARGET_RESOURCE_KEY } from "./pipeline/steps/load-target.js";

// The driver interfaces and the store-fault classes the store-fault mapping
// keys on (typed not-found → NotFound; a database that could not hand out
// a connection → Unavailable, through internalError; anything else
// rethrows as an infrastructure fault — the guidelines' instanceof idiom).
export type { Store, StoreOpenOptions } from "./store/interface.js";
// What a write hands `Store.insertResource` and `Store.deleteResource` to
// record a change to an access row in the permission history.
export type {
  PermissionChange,
  PermissionHistoryPage,
  PermissionHistoryRecord,
} from "./store/permission-history.js";
export {
  AuditNotFoundError,
  DatabaseUnavailableError,
  ResourceNotFoundError,
} from "./store/interface.js";
// The resource-name table (`Store.resourceNames`): the names a resource
// answers to, an organization's slug among them, each resolving to the id
// the resource is filed under. A create or rename of a slug another
// organization recently left carries the reason below.
export type {
  ResourceNameClaim,
  ResourceNameEntry,
  ResourceNameHolder,
  ResourceNameKey,
  ResourceNameRename,
  ResourceNameState,
  ResourceNameStore,
  ResourceNameUndo,
} from "./store/interface.js";
export { ORGANIZATION_SLUG_RESERVED } from "./domain/organization/names.js";
// Every named kind's slug is a name in that table (pipeline/steps/names.ts):
// a composition that keeps a named kind's rows in its own table (a team, an
// federation issuer) claims the slug through these steps before its row,
// releases it after its delete, and looks a slug up by name, so one table
// answers "taken" and resolves names for every kind in every edition.
export {
  NAMED_KINDS,
  SLUG_RENAMED,
  SLUG_RESERVED,
  claimName,
  findResourceByName,
  findResourceForWrite,
  kindClaimsNames,
  nameTakenError,
  newClaimNameStep,
  newReleaseNamesStep,
  portHolder,
  releaseNameAfterFailure,
  releaseNameOnFailure,
  resolveName,
  resolveNameEntry,
  resourceNameKey,
  slugRenamedError,
} from "./pipeline/steps/names.js";
export type { NameHolder, NameTable, NamedKind, WriteTarget } from "./pipeline/steps/names.js";
// A rename moves a name (pipeline/steps/rename.ts): a composition that
// keeps a renamable kind's rows in its own table (a team, an identity
// provider) runs the same chain over its port, so a rename holds the old
// slug for the same 30 days and writes only the slug, in every edition.
export {
  RENAMED_NAME_HOLD_MS,
  RENAMED_RESOURCE_KEY,
  moveName,
  portRenameRows,
  renameResource,
  storeRenameRows,
} from "./pipeline/steps/rename.js";
export type { NewSlugRule, RenameChain, RenameRows } from "./pipeline/steps/rename.js";
// A rename's table move holds what it sets aside until the rename commits
// or is undone, at most this long, with the stamp both drivers write
// (store/resource-names.ts): a composition that keeps its own
// ResourceNameStore (a test's in-memory table) stamps the same.
export { UNCOMMITTED_RENAME_HOLD_MS, provisionalHoldOf } from "./store/resource-names.js";
// A reference holds the id of the resource it means (pipeline/steps/
// references.ts): a composition's code that reads a stored reference reads
// its target by that id, names it in copy by the target's current slug,
// and resolves a reference it is handed (by id, or by org and slug) the
// one way every chain does.
export {
  findByReference,
  loadReferenced,
  referenceDisplayName,
  referenceDisplayNames,
  resolveReferences,
  resolveReferencesIn,
} from "./pipeline/steps/references.js";
export type { HeldReference } from "./pipeline/steps/references.js";
export { fillReferenceNames } from "./pipeline/interceptors/resource-references.js";
// The API-key verifier's refusal of a key created before sign-in was
// turned on (stigmer/stigmer#1169): a client branches on the reason, not
// the copy.
export { API_KEY_CREATED_BEFORE_SIGN_IN } from "./domain/apikey/verifier.js";
// The list index's read shapes, which `Store.queryResources` and
// `Store.queryResourcesForSweep` speak (store/list-index.ts). Declaring an
// index stays internal: the list is the composition root's
// (boot/list-indexes.ts), one per server.
export type {
  ListIndexCursor,
  ListIndexDeclaration,
  ListIndexQuery,
  ListIndexRow,
  ListIndexSweep,
} from "./store/list-index.js";
// The page loop every paged lane runs (pipeline/steps/list-page.ts), over a
// row source: an extension that keeps its own table pages its list by the
// same default and maximum size, examination budget, scope order and token
// as every lane here, instead of writing a second loop; readEveryPage walks
// a list's tokens for an in-process reader that needs the whole set.
export {
  LIST_PAGE_DEFAULT_SIZE,
  LIST_PAGE_MAX_SIZE,
  READ_EVERY_PAGE_DEFAULT_CAP,
  listPageFingerprint,
  listPageSizeOf,
  readEveryPage,
  readPage,
} from "./pipeline/steps/list-page.js";
export type {
  ListPage,
  ListPageRequest,
  ListPageSource,
  ReadPageParams,
} from "./pipeline/steps/list-page.js";
// The label filter every list of resources applies: an exact AND match as
// the lane's per-row keep, and the filter as a page token's fingerprint
// holds it, so an extension's list filters the same way.
export { matchesAllLabels, sortedLabels } from "./pipeline/steps/helpers.js";
// The maintenance-surface row shape:
// what findResourcesRawOrderedAfter pages and what
// replaceResourceDataIfUnchanged guards on — the secret-convergence
// sweep's storage contract.
export type { RawResourceDocument } from "./store/interface.js";
// The Postgres driver constructor (blessed on the newS3ArtifactStorage
// precedent for exporting a driver constructor).
// A composition that runs its own schema chain in the SAME database as
// this chain needs the OSS tables provisioned in its DB-backed tests
// exactly as production provisions them: PostgresStore.open runs the
// versioned chain under its advisory lock. The migrations themselves stay
// internal — a consumer gets the driver, never the DDL — so the chain's
// shape is not a contract and nothing outside this package can replay it
// piecemeal. Not for production wiring: compose.ts selects the driver from
// config, and a composition never opens a second store.
export { PostgresStore } from "./store/postgres/store.js";
export type { PostgresStoreOpenOptions } from "./store/postgres/store.js";
// The one constructor for a bounded Postgres pool (stigmer/stigmer#3086):
// the store's own pool and every pool a composition owns share its size,
// its checkout deadline and its failure type, `DatabaseUnavailableError`,
// which every RPC answers as Unavailable (pipeline/errors.ts).
export {
  BoundedPool,
  DEFAULT_POOL_CHECKOUT_TIMEOUT_MS,
  DEFAULT_POOL_MAX,
  newBoundedPool,
} from "./store/postgres/pool.js";
export type { BoundedPoolOptions, PoolStats } from "./store/postgres/pool.js";
// The one runner for every Postgres schema chain in a shared database: a
// composition's own chain (its schema, its lock key, its steps as data) runs
// through it, with the same ledger, digest check and refusals as the store's
// chain, so the migration discipline lives once. The digest and the sum
// file, the snapshot a chain's test compares with a fresh replay, and the
// review that refuses a step unsafe during a roll come with it
// (store/README.md, "Schema migrations").
export { runSchemaChain, currentSchemaVersion } from "./store/postgres/schema-chain.js";
export type { PostgresSchemaChain, PostgresSchemaMigration } from "./store/postgres/schema-chain.js";
export { migrationChecksum, renderMigrationSum } from "./store/schema-checksum.js";
export { reviewSchemaChain } from "./store/schema-review.js";
export type { ReviewedSchemaStep } from "./store/schema-review.js";
export { snapshotPostgresSchema } from "./store/postgres/schema-snapshot.js";
export type {
  ArtifactStorage,
  ArtifactStorageDriverFactory,
  PresignedUpload,
  SignedUrlReader,
  StagedUploadLane,
} from "./artifactstorage/artifact-storage.js";
export { ArtifactStorageNotFoundError } from "./artifactstorage/artifact-storage.js";
// The S3 driver constructor: compositions register per-domain bucket
// drivers with their own bucket/credential config while the S3 plumbing
// lives exactly once in OSS.
export { newS3ArtifactStorage } from "./artifactstorage/s3-storage.js";
export type { S3StorageConfig } from "./artifactstorage/s3-storage.js";
export type {
  PrefixRemoval,
  PresignedRunnerUpload,
} from "./artifactstorage/artifact-storage.js";

// The model-catalog and runner-credential driver seams: the model-catalog
// read surface, and the per-lane runner-credential
// seam with its OSS lane constant (an extension's verify callers name the
// lane they accept).
export type { ModelCatalogProvider } from "./modelcatalog/model-catalog-provider.js";
// The document-driven provider constructor: a
// composition whose catalog source is its own (the cloud's DB-resident
// baseline) builds providers from documents with the SAME interpretation
// ModelRegistryStore uses — the semantics live exactly once in OSS.
export { newModelCatalogProviderFromDocument } from "./modelcatalog/document-catalog.js";
// Each harness's one word, the server's one statement of it: an edition's
// catalog sections, usage stamps and configuration read it here rather than
// keep a copy.
export {
  HARNESS_WORDS,
  HARNESS_WORD_LIST,
  harnessName,
  harnessOfWord,
} from "./modelcatalog/pin-validation.js";
export type { HarnessWord } from "./modelcatalog/pin-validation.js";
export type {
  RunnerCredentialProvider,
  // The runner artifact lane's three answers, for a composition that
  // decides its own runner credentials there (authorizeRunnerArtifactAccess).
  RunnerArtifactDecision,
  // The runner-credential capability shapes: the optional methods'
  // domain-shaped request/result types — a composition implementing the
  // exchange, bootstrap, sandbox-mint, or EC-read capabilities types
  // against these, never against wire messages.
  RunnerBootstrapCredentials,
  RunnerScopedTokenExchange,
  RunnerScopedTokenRequest,
  SandboxCredentialRequest,
  // The memory capability shape: the capture-eligibility verdict
  // (admit carries the token's proved subject + session claims for the
  // defaults step's derivation).
  MemoryCaptureDecision,
} from "./runnerauth/runner-credential-provider.js";
export type { MintedToken } from "./runnerauth/runnerauth.js";
export {
  InvalidTokenError,
  MintingDisabledError,
  TOKEN_TYPE_EXECUTION_SCOPED,
} from "./runnerauth/runnerauth.js";

// The secret-sealing seam (widening the original enc:v1 block): the
// SecretService facade over the
// versioned-codec registry (async, scoped, batched, with reencrypt as the
// sweep's one upgrade door), the SecretCodec contract an extension's
// vault-backed formats implement (drivers.secretCodecs), the
// EncryptionScope tenancy/location record every seal site threads, and
// the TWO-ARMED error taxonomy the skip/propagate policies branch on
// (value-scoped InvalidCiphertextError family vs infrastructure
// EncryptionUnavailableError family). The service and its contract types,
// not the crypto primitives — each wire format stays defined exactly
// once. The maintenance-surface store verbs this seam blessed ride the
// Store interface above; RawResourceDocument is their row shape.
export {
  DecryptionFailedError,
  EncryptionDisabledError,
  EncryptionScope,
  EncryptionUnavailableError,
  InvalidCiphertextError,
  SecretService,
} from "./encryption/encryption.js";
export type { SecretCodec } from "./encryption/codec.js";

// The sandbox driver seam: the sandbox-provisioner contract an extension
// implements to register its own isolation driver (selected through the
// SANDBOX_PROVISIONER_TYPE knob), the error a driver throws when its fleet
// has no room for a sandbox now (a turn then waits for room), plus the
// reserved built-in names its registrations may never shadow.
export type {
  EnvironmentFacts,
  EnvironmentHost,
  EnvironmentPackageSet,
  EnvironmentSupport,
  SandboxBackgroundContext,
  SandboxBackgroundHandle,
  SandboxDriverConfig,
  SandboxFacts,
  SandboxProbeState,
  SandboxProvisioner,
  SandboxProvisionerFactory,
  SandboxScope,
  SessionActivity,
  SessionActivityReader,
} from "./sandbox/provisioner.js";
export {
  BUILT_IN_SANDBOX_PROVISIONER_TYPES,
  isSandboxNoRoom,
  isSandboxNotCarried,
  isSandboxOutOfMemory,
  SandboxNoRoomError,
  SandboxNotCarriedError,
  SandboxOutOfMemoryError,
} from "./sandbox/provisioner.js";
// The run phases a composition's own idle sweep reads: whether a run keeps
// its session's sandbox awake (working), and whether it is alive at all
// (a parked turn is alive but lets its sandbox sleep). Exported so the
// sweep reads the core's rule, never a copy (stigmer#3122).
export {
  isActiveExecutionPhase,
  isWorkingPhase,
  keepsSandboxAwake,
} from "./domain/run/phases.js";

// The substrate driver (Agent Substrate actors that sleep and wake with
// their files) for a composition that builds it itself: its provisioner,
// its lifecycle operations for a composition's own idle sweep, and the
// settings it reads from STIGMER_SANDBOX_SUBSTRATE_*.
export type {
  SubstrateDriverSettings,
  SubstrateHttpDestination,
  SubstrateHttpsEgress,
} from "./sandbox/substrate/config.js";
export { newSubstrateSettingsFromEnv } from "./sandbox/substrate/config.js";
export type {
  SubstrateActorSummary,
  SubstrateDrainingSandbox,
  SubstrateMaintenance,
  SubstrateSandboxLifecycle,
  SubstrateSandboxState,
  SubstrateReattachResult,
  SubstrateSandboxFailure,
  SubstrateSleepGuard,
  SubstrateSleepOutcome,
  SubstrateSuspendGuard,
  SubstrateSuspendOptions,
} from "./sandbox/substrate/driver.js";
// How long a sweep lets a turn run on a draining worker before it stores
// the sandbox anyway, counted from the driver's first sight of the drain.
export { DRAIN_DEADLINE_MS as SUBSTRATE_DRAIN_DEADLINE_MS } from "./sandbox/substrate/limits.js";
// Which idle sandbox yields its seat to a run waiting for one: a
// composition's own `makeRoom` orders its sandboxes with the core's rule
// (busy never, a leaving worker never, plain idle before parked, longest
// idle first), never a copy.
export type { MakeRoomCandidate } from "./sandbox/make-room.js";
export {
  MAKE_ROOM_MAX_TRIES,
  orderSandboxesToFree,
} from "./sandbox/make-room.js";
export type { SubstrateRunnerMode } from "./sandbox/substrate/template.js";
// The one queue a sandbox serves, for a composition that pushes to it
// outside a turn (a renewed token).
export { sandboxTaskQueue } from "./sandbox/naming.js";
// How a sandbox image's runner is started: a composition's own driver
// launches the runner with this command, as this user, keeping only these
// capabilities, with this home and with the server's release in this
// variable, so they move with the release that names the image.
export {
  RUNNER_CAPABILITIES,
  RUNNER_ENTRY,
  RUNNER_HOME,
  RUNNER_NODE,
  RUNNER_RELEASE_FILE,
  RUNNER_START,
  RUNNER_UID,
  SANDBOX_ENVIRONMENT_ENV,
  SERVER_RELEASE_ENV,
  WAITER_ENTRY,
  runnerCommand,
  waiterCommand,
} from "./sandbox/runner-launch.js";
// A composition's own image driver hands the runner its sandbox's
// Environment as this value, in SANDBOX_ENVIRONMENT_ENV.
export { runnerEnvironmentValue } from "./sandbox/environment.js";
export type { PushResult as SubstrateAttachPushResult } from "./sandbox/substrate/push.js";
export type { SubstrateSandboxDriverHandle } from "./sandbox/substrate/builtin.js";
export { newSubstrateSandboxDriver } from "./sandbox/substrate/builtin.js";

// The capacity-gate seams: the dispatch-policy config a capacity gate
// reads — the UNSPECIFIED-resolution rules and routing modes are single
// definitions by doctrine (oss#397), and its own header names "a future
// policy consumer" as the reason they must be consumed, never re-derived.
// Plus the lifecycle chains' loaded-execution context key: recover-chain
// gate steps read the loaded resource through it (ctx.newState on those
// chains is the input message, not the resource).
export {
  AgentExecutionTemporalConfig,
  ROUTING_SESSION,
  newConfigFromEnv as newAgentExecutionTemporalConfigFromEnv,
} from "./domain/run/temporal/config.js";
// Which runner serves a turn (own, sandbox, shared): the one placement rule
// every gate that asks "does a sandbox serve this turn" reads.
export { placeTurn, sharedRunnerFor, SHARED_RUNNERS_OFF_MESSAGE } from "./domain/run/placement.js";
export type { PlacementConfig, PlacementFacts, SharedRunnerFacts, TurnPlacement } from "./domain/run/placement.js";
// The shared-turn admission point (ExtensionDrivers.sharedTurnAdmission).
export type { SharedTurnAdmission, SharedTurnFacts } from "./extensions/shared-turn-admission.js";
// The run-credential mint's view of the turn it mints for.
export type { RunCredentialTurn } from "./runnerauth/runner-credential-provider.js";
export { LOADED_EXECUTION_KEY } from "./pipeline/request-context.js";
// The answer to a waiting tool use, as the steps of the
// `agent-execution-submit-approval:gate` slot read it, whichever method
// carried it (confirmToolUse, grantPermission;
// domain/session/hitl/answer.ts). A replayed answer never reaches the slot.
export type { ApprovalAnswer } from "./domain/session/hitl/answer.js";
export { APPROVAL_ANSWER_KEY, approvalAnswerOf } from "./domain/session/hitl/answer.js";

// The channel driver seam: the channel
// delivery runtime a composition registers to SERVE the install,
// messaging, and conversation arms the storing posture refuses — plus
// the write-constraints and delete-teardown hooks that carry the two
// edition-split CRUD sites. One driver, grouped by the surfaces it takes
// over; with none composed the byte-pinned refusals serve unchanged.
export type {
  ChannelRuntime,
  ChannelRuntimeConversations,
  ChannelRuntimeInstalls,
  ChannelRuntimeMessaging,
} from "./domain/channel/channel-runtime.js";

// The worker factory seam extension workers implement. Factories
// construct workers ONLY through deps.createWorker — this package's
// @temporalio/worker instance — so a composition never loads a second
// native bridge for its extension workers (see
// WorkerFactoryDeps.createWorker in temporal/manager.ts).
export type {
  CreateWorkerOptions,
  WorkerFactory,
  WorkerFactoryDeps,
  WorkerWorkflowSource,
} from "./temporal/manager.js";
// The SDK's pure-JS workflow bundler, re-exported so factories that
// prebuild a shared bundle (the channel sweeps' pattern) need no runtime
// dependency on @temporalio/worker of their own.
export { bundleWorkflowCode } from "@temporalio/worker";
