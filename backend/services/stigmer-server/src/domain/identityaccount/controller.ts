/**
 * IdentityAccount controller — the identity-account domain
 * served ONCE by @stigmer/server in every edition (`identity_account` is
 * open-source tier). The behavioural reference was the cloud's former
 * iam/account/handlers.ts, whose twelve direct handlers this module
 * replaced; the byte-pinned copy moved with it
 * (constants.ts). The cloud keeps only what differs per edition — its row
 * store as `drivers.identityAccountStore`, the federated arms as
 * `drivers.identityFederation`, the organization it creates at sign-up as a
 * gate on `identity-account-provision:post-persist`.
 *
 * Persistence is the IdentityAccountStore PORT, never the generic Store
 * (steps.ts explains); the storage-free shared steps are reused as they
 * are, so every chain reads onto the inventory unchanged.
 *
 * The ONE create path (`newCreateAccountPath`): the create RPC, the
 * provisioner and the trusted-local operator ensure all run the same
 * chain — DeriveAccountId, CheckDuplicate by subject, BuildNewState,
 * AssignBackendFields, Persist through the port, CreateAuthorizationTuples
 * (the lifecycle driver's SELF arm gives the account its self-owner grant
 * in the cloud) — so no account exists that skipped a step. The create
 * RPC's create gate stands in front of that path:
 * machine / internal / in-process callers only, in every edition. The
 * gate is the RPC's admission rule and deliberately NOT a step in the
 * path, because the provisioner runs the path as the idp-shaped wire user
 * (the account is created by the subject it is for) and the operator
 * ensure runs it as the trusted-local user.
 *
 * Direct handlers (no pipeline): whoAmI (the cloud's two primary-key
 * reads, stated once as resolve.ts accountForCaller; NOT_FOUND for the
 * unprovisioned), getByEmail and getByIdpId (lookup FIRST, then
 * authorizeDirect on the FOUND id — the cloud's order; the annotation's
 * `field_path = "value"` would otherwise hand the Authorizer an email as a
 * resource id), getActorInfo, and provisionMyAccount (PERMISSION_DENIED
 * first for a caller the platform's own sign-in did not vouch for,
 * resolve.ts `mayProvisionDirectAccount`; then the provisioner,
 * then — on the call that CREATED the row — the core AccountCreatedHook
 * (open source's membership rules), then the composed
 * post-persist gates; UNAUTHENTICATED with the cloud's copy for a
 * credential naming no subject; UNAVAILABLE with the cloud's copy when
 * userinfo fails).
 *
 * The four federation RPCs refuse UNIMPLEMENTED with the edition reason
 * when no unit composes the capability (never INTERNAL; the organization
 * directory's absent-method shape); present, the controller owns the
 * shared precondition (authorize on the org, ref-with-slug, org match,
 * IdP exists) and dispatches to the arm with the resolved ref.
 *
 * Proven by __tests__/identityaccount.test.ts (the composed trusted-local
 * server), boot/__tests__/auth-enabled-composition.test.ts (the OIDC
 * posture end to end) and identityaccount.conformance.test.ts.
 */
import { Code, ConnectError } from "@connectrpc/connect";
import type { ConnectRouter, HandlerContext } from "@connectrpc/connect";
import type { DescMessage, DescMethod, Message } from "@bufbuild/protobuf";
import { create } from "@bufbuild/protobuf";
import type { Empty } from "@bufbuild/protobuf/wkt";

import { ApiResourceKind } from "@stigmer/apis/ai/stigmer/commons/apiresource/apiresourcekind/api_resource_kind_pb";
import type { ApiResourceReference } from "@stigmer/apis/ai/stigmer/commons/apiresource/io_pb";
import type { ApiResourceAuditActor } from "@stigmer/apis/ai/stigmer/commons/apiresource/status_pb";
import type { IdentityAccount } from "@stigmer/apis/ai/stigmer/iam/identityaccount/v1/api_pb";
import { IdentityAccountSchema } from "@stigmer/apis/ai/stigmer/iam/identityaccount/v1/api_pb";
import { IdentityAccountCommandController } from "@stigmer/apis/ai/stigmer/iam/identityaccount/v1/command_pb";
import type {
  CreateServiceAccountInput,
  IdentityAccountEmail,
  IdentityAccountId,
  IdentityAccountsList,
  IdpId,
  ListServiceAccountsInput,
} from "@stigmer/apis/ai/stigmer/iam/identityaccount/v1/io_pb";
import { IdentityAccountQueryController } from "@stigmer/apis/ai/stigmer/iam/identityaccount/v1/query_pb";
import { ApiResourceRefSchema } from "@stigmer/apis/ai/stigmer/iam/grant/v1/spec_pb";
import type { UpdateIdentityAccountInput } from "@stigmer/apis/ai/stigmer/iam/identityaccount/v1/io_pb";

import type { Logger } from "../../boot/logger.js";
import type { Authorizer } from "../../extensions/authorizer.js";
import { stepsForSlot } from "../../extensions/gate-slots.js";
import type { ResolvedGateSteps } from "../../extensions/gate-slots.js";
import { isPlatformPipelineCaller } from "../../extensions/identity.js";
import type { CallerIdentity } from "../../extensions/identity.js";
import type { IdentityFederation } from "../../extensions/identity-federation.js";
import type { ResourceAuthorizationLifecycle } from "../../extensions/resource-authorization.js";
import { kindEnumName } from "../../pipeline/apiresource-meta.js";
import { internalError, invalidArgumentError } from "../../pipeline/errors.js";
import { apiResourceKindKey } from "../../pipeline/interceptors/apiresource.js";
import { callerIdentityOf } from "../../pipeline/interceptors/auth.js";
import { newPipeline } from "../../pipeline/pipeline.js";
import { RequestContext } from "../../pipeline/request-context.js";
import {
  newCleanupGrantsStep,
  newCreateAuthorizationTuplesStep,
} from "../../pipeline/steps/authorization-tuples.js";
import {
  authorizeDirect,
  newAuthorizeStep,
} from "../../pipeline/steps/authorize.js";
import { newBuildUpdateStateStep } from "../../pipeline/steps/build-update-state.js";
import { newBuildNewStateStep } from "../../pipeline/steps/defaults.js";
import { newExtractResourceIdStep } from "../../pipeline/steps/delete.js";
import { newGuardReservedLabelsStep } from "../../pipeline/steps/guard-reserved-labels.js";
import { EXISTING_RESOURCE_KEY } from "../../pipeline/steps/load-existing.js";
import { TARGET_RESOURCE_KEY } from "../../pipeline/steps/load-target.js";
import {
  newReleaseNamesStep,
  releaseNameOnFailure,
} from "../../pipeline/steps/names.js";
import {
  newRefuseServiceAccountCallerStep,
  refuseServiceAccountCaller,
} from "../../pipeline/steps/refuse-service-account.js";
import { newValidateProtoStep } from "../../pipeline/steps/validation.js";
import { resolveReferencesIn } from "../../pipeline/steps/references.js";
import type { Store } from "../../store/interface.js";
import { ownerNamesOf } from "../apikey/queries.js";
import type { GrantPath } from "../grant/grant-path.js";
import { auditActorOfAccount } from "./actor.js";
import {
  ACCOUNT_NOT_FOUND_FOR_CALLER_MESSAGE,
  CREATE_IS_INTERNAL_MESSAGE,
  NO_IDP_ID_MESSAGE,
  NOT_A_DIRECT_SIGN_IN_MESSAGE,
  USERINFO_UNAVAILABLE_PREFIX,
  federationUnimplementedMessage,
  idpIdOf,
} from "./constants.js";
import type {
  AccountCreatedHook,
  CreateAccount,
  AccountProvisioning,
  CreateAccountInput,
  DirectAccountProvisioner,
  ProvisionDirectAccountOptions,
} from "./provisioning.js";
import { UserInfoFetchError, owningOrganizationOf } from "./provisioning.js";
import { accountForCaller, mayProvisionDirectAccount } from "./resolve.js";
import {
  createServiceAccount as createServiceAccountHandler,
  listServiceAccounts as listServiceAccountsHandler,
} from "./service-accounts.js";
import type { ServiceAccountDeps } from "./service-accounts.js";
import {
  accountNotFoundError,
  newAssignBackendFieldsStep,
  newCheckDuplicateStep,
  newResolveAccountSlugStep,
  newDefaultAccountNameStep,
  newDeleteAccountStep,
  newDeriveAccountIdStep,
  newGuardImmutableSubjectStep,
  newLoadExistingAccountForDeleteStep,
  newLoadExistingAccountStep,
  newLoadTargetAccountStep,
  newPersistNewAccountStep,
  newCommitServiceAccountRenameStep,
  newPersistUpdatedAccountStep,
  newPreserveBackendFieldsStep,
  newClaimServiceAccountNameStep,
  newRenameServiceAccountStep,
  revertServiceAccountRenameOnFailure,
} from "./steps.js";
import type { IdentityAccountStore } from "./store.js";
import { runGuardedWrite } from "../../pipeline/guarded-write.js";
import { updateContext } from "../../pipeline/steps/update-input.js";

/** What the create path needs — the subset every caller of it composes. */
export interface CreateAccountPathDeps {
  readonly accounts: IdentityAccountStore;
  /** The store whose name table holds service accounts' slugs (pipeline/steps/names.ts). */
  readonly store: Store;
  readonly logger: Logger;
  /** The composed authorization seam — the Authorize step at position 1 of every chain calls it. */
  readonly authorizer: Authorizer;
  /** The composed tuple-lifecycle driver — undefined = the shared steps no-op. */
  readonly authorizationLifecycle: ResourceAuthorizationLifecycle | undefined;
}

export interface IdentityAccountControllerDeps extends CreateAccountPathDeps {
  readonly provisioner: DirectAccountProvisioner;
  /** The composed federation capability — undefined = the four RPCs refuse UNIMPLEMENTED. */
  readonly federation: IdentityFederation | undefined;
  /** The composed slot registrations — this domain's provision slot. */
  readonly gateSteps: ResolvedGateSteps;
  /**
   * The core first-provisioning rule — open source's membership rules
   * under the built-in authorization posture; undefined when a
   * composition brings its own Authorizer and so its own onboarding.
   */
  readonly membership: AccountCreatedHook | undefined;
  /**
   * Deletes every My vault the deleted person held (domain/vault/delete.ts
   * `deleteAllMyVaultsOf`): their logins and secrets leave with the
   * account, destroyed rather than left sealed until each organization is
   * purged. Runs before the account row is deleted, so its failure fails
   * the delete and a retry finishes it.
   */
  readonly deleteMyVaults: (person: string, caller: CallerIdentity) => Promise<number>;
  /**
   * Deletes every API key that speaks for the deleted account
   * (domain/apikey/account-keys.ts), by its id and, for a direct account,
   * its subject (domain/apikey/queries.ts `ownerNamesOf`). Runs before
   * the row goes, failing the delete on a fault, so a person who signs up
   * again under the same subject does not get their old keys back
   * (stigmer/stigmer#1771) and a deleted service account's keys end at once.
   */
  readonly deleteAccountKeys: (
    owners: ReadonlyArray<string>,
    caller: CallerIdentity,
  ) => Promise<number>;
  /**
   * The one grant path: the delete revokes every row naming the account
   * before its row goes (`cleanupResource`), and a service account's create
   * grants its role through it.
   */
  readonly grantPath: Pick<GrantPath, "grant" | "cleanupResource">;
  /** The domain's one create path, which createServiceAccount runs as the admin. */
  readonly createAccount: CreateAccount;
  /** Whether sign-in is on: a service account is refused without it (service-accounts.ts). */
  readonly signInRequired: boolean;
}

/** Registers both identityaccount services on the router (routes stage). */
export function registerIdentityAccountServices(
  router: ConnectRouter,
  deps: IdentityAccountControllerDeps,
): void {
  router.service(IdentityAccountCommandController, {
    create: (account, ctx) => createRpc(deps, account, ctx),
    update: (input, ctx) => update(deps, input, ctx),
    delete: (id, ctx) => deleteAccount(deps, id, ctx),
    createFederatedAccount: (input, ctx) =>
      federated(
        deps,
        ctx,
        IdentityAccountCommandController.method.createFederatedAccount,
        input,
        (federation, ref, caller) =>
          federation.createFederatedAccount(input, ref, caller),
      ),
    updateFederatedAccount: (input, ctx) =>
      federated(
        deps,
        ctx,
        IdentityAccountCommandController.method.updateFederatedAccount,
        input,
        (federation, ref, caller) =>
          federation.updateFederatedAccount(input, ref, caller),
      ),
    deprovisionFederatedAccount: (input, ctx) =>
      federated(
        deps,
        ctx,
        IdentityAccountCommandController.method.deprovisionFederatedAccount,
        input,
        (federation, ref, caller) =>
          federation.deprovisionFederatedAccount(input, ref, caller),
      ),
    provisionMyAccount: (_empty, ctx) =>
      provisionCaller(deps, ctx, { separate: false }),
    provisionMySeparateAccount: (_empty, ctx) =>
      provisionCaller(deps, ctx, { separate: true }),
    createServiceAccount: (input, ctx) =>
      createServiceAccount(deps, input, ctx),
  });
  router.service(IdentityAccountQueryController, {
    get: (id, ctx) => get(deps, id, ctx),
    whoAmI: (empty, ctx) => whoAmI(deps, empty, ctx),
    getByEmail: (email, ctx) => getByEmail(deps, email, ctx),
    getByIdpId: (idpId, ctx) => getByIdpId(deps, idpId, ctx),
    getByExternalSub: (lookup, ctx) =>
      federated(
        deps,
        ctx,
        IdentityAccountQueryController.method.getByExternalSub,
        lookup,
        (federation, ref, caller) =>
          federation.getByExternalSub(lookup, ref, caller),
      ),
    getActorInfo: (id, ctx) => getActorInfo(deps, id, ctx),
    listServiceAccounts: (input, ctx) => listServiceAccounts(deps, input, ctx),
  });
}

function kindOf(ctx: HandlerContext): ApiResourceKind {
  return ctx.values.get(apiResourceKindKey);
}

/** What a service account's own key is refused on update and delete. */
const CHANGE_ACCOUNTS_ACT = "change or delete identity accounts";

function serviceAccountDepsOf(
  deps: IdentityAccountControllerDeps,
): ServiceAccountDeps {
  return {
    accounts: deps.accounts,
    store: deps.store,
    logger: deps.logger,
    authorizer: deps.authorizer,
    authorizationLifecycle: deps.authorizationLifecycle,
    createAccount: deps.createAccount,
    grantPath: deps.grantPath,
    signInRequired: deps.signInRequired,
  };
}

function createServiceAccount(
  deps: IdentityAccountControllerDeps,
  input: CreateServiceAccountInput,
  ctx: HandlerContext,
): Promise<IdentityAccount> {
  return createServiceAccountHandler(serviceAccountDepsOf(deps), input, ctx);
}

function listServiceAccounts(
  deps: IdentityAccountControllerDeps,
  input: ListServiceAccountsInput,
  ctx: HandlerContext,
): Promise<IdentityAccountsList> {
  return listServiceAccountsHandler(serviceAccountDepsOf(deps), input, ctx);
}

// ---------------------------------------------------------------------------
// The one create path
// ---------------------------------------------------------------------------

/**
 * Runs the create chain AS `caller` and answers the persisted account.
 * `kind` is the service's kind tag for wire calls; the path callers with
 * no HandlerContext (the provisioner, the operator ensure) pass the kind
 * the controller serves.
 */
async function runCreateChain(
  deps: CreateAccountPathDeps,
  account: IdentityAccount,
  caller: CallerIdentity,
  kind: ApiResourceKind,
  provisioning: AccountProvisioning,
): Promise<IdentityAccount> {
  const reqCtx = new RequestContext(
    IdentityAccountSchema,
    account,
    caller,
    kind,
  );
  await newPipeline<typeof IdentityAccountSchema>(
    "identityaccount-create",
    deps.logger,
  )
    .addStep(
      newAuthorizeStep(
        IdentityAccountCommandController.method.create,
        deps.authorizer,
      ),
    )
    .addStep(newValidateProtoStep())
    .addStep(newDefaultAccountNameStep())
    .addStep(newResolveAccountSlugStep())
    .addStep(newDeriveAccountIdStep(provisioning))
    .addStep(newCheckDuplicateStep(deps.accounts))
    .addStep(newBuildNewStateStep())
    .addStep(newGuardReservedLabelsStep(deps.authorizer))
    .addStep(newAssignBackendFieldsStep(provisioning))
    .addStep(newClaimServiceAccountNameStep(deps.store, deps.accounts))
    .addStep(newPersistNewAccountStep(deps.accounts))
    .addStep(
      newCreateAuthorizationTuplesStep(
        deps.authorizationLifecycle,
        deps.logger,
      ),
    )
    .build()
    .execute(reqCtx)
    .catch(releaseNameOnFailure(deps.store, deps.logger, reqCtx));
  return reqCtx.newState;
}

/**
 * The create path as its in-process callers see it (provisioning.ts
 * `CreateAccount`): the input becomes the resource envelope the chain
 * expects, tagged with the kind this controller serves. An app-user
 * account and a service account carry their owning organization and a
 * federated account its provider's, as the cloud has always written the
 * first two; a direct account belongs to no organization.
 */
export function newCreateAccountPath(
  deps: CreateAccountPathDeps,
  kind: ApiResourceKind,
): CreateAccount {
  return (input: CreateAccountInput, caller: CallerIdentity) =>
    runCreateChain(
      deps,
      create(IdentityAccountSchema, {
        apiVersion: "iam.stigmer.ai/v1",
        kind: "IdentityAccount",
        metadata: {
          name: input.name,
          ...(input.slug !== undefined ? { slug: input.slug } : {}),
          org: owningOrganizationOf(input.provisioning),
        },
        spec: input.spec,
      }),
      caller,
      kind,
      input.provisioning,
    );
}

/**
 * The create RPC: the create gate, then the path AS the caller. FGA
 * cannot gate this RPC (the account being created IS the principal — the
 * bootstrap problem), so the gate is caller class: the platform's own
 * pipelines only.
 */
function createRpc(
  deps: IdentityAccountControllerDeps,
  account: IdentityAccount,
  ctx: HandlerContext,
): Promise<IdentityAccount> {
  const caller = callerIdentityOf(ctx);
  guardInternalRpc(caller);
  // The RPC creates the platform's own accounts only: an app-user account
  // is the mint's to provision, never a wire caller's.
  return runCreateChain(deps, account, caller, kindOf(ctx), { mode: "direct" });
}

function guardInternalRpc(caller: CallerIdentity): void {
  // The one definition of "the platform's own pipelines"
  // (extensions/identity.ts), shared with the Grant system RPCs.
  if (isPlatformPipelineCaller(caller)) {
    return;
  }
  throw new ConnectError(CREATE_IS_INTERNAL_MESSAGE, Code.PermissionDenied);
}

// ---------------------------------------------------------------------------
// Update / Delete
// ---------------------------------------------------------------------------

/**
 * Update: full-envelope replace with the cloud's writable surface —
 * BuildUpdateState preserves id/slug/org/visibility, GuardImmutableSubject
 * refuses a changed subject, AssignBackendFields preserves the rest of
 * what the backend owns from the existing row.
 */
async function update(
  deps: IdentityAccountControllerDeps,
  input: UpdateIdentityAccountInput,
  ctx: HandlerContext,
): Promise<IdentityAccount> {
  return runGuardedWrite(async () => {
    const reqCtx = updateContext(
      IdentityAccountSchema,
      input,
      callerIdentityOf(ctx),
      kindOf(ctx),
    );
    await newPipeline<typeof IdentityAccountSchema>(
      "identityaccount-update",
      deps.logger,
    )
      .addStep(
        newAuthorizeStep(
          IdentityAccountCommandController.method.update,
          deps.authorizer,
        input,
      ),
      )
      .addStep(newRefuseServiceAccountCallerStep(CHANGE_ACCOUNTS_ACT, deps.accounts))
      .addStep(newLoadExistingAccountStep(deps.accounts))
      .addStep(newBuildUpdateStateStep())
      .addStep(newValidateProtoStep({ of: "state" }))
      .addStep(newGuardImmutableSubjectStep())
      .addStep(newPreserveBackendFieldsStep())
      .addStep(newRenameServiceAccountStep(deps.store, deps.accounts))
      .addStep(newPersistUpdatedAccountStep(deps.accounts))
      .addStep(newCommitServiceAccountRenameStep(deps.store, deps.logger))
      .build()
      .execute(reqCtx)
      .catch(revertServiceAccountRenameOnFailure(deps.store, deps.logger, reqCtx));
    return reqCtx.newState;
  });
}

/** Delete — answers the pre-delete account (the canonical delete chain over the port). */
async function deleteAccount(
  deps: IdentityAccountControllerDeps,
  id: IdentityAccountId,
  ctx: HandlerContext,
): Promise<IdentityAccount> {
  const reqCtx = new RequestContext(
    IdentityAccountCommandController.method.delete.input,
    id,
    callerIdentityOf(ctx),
    kindOf(ctx),
  );
  await newPipeline<
    typeof IdentityAccountCommandController.method.delete.input
  >("identityaccount-delete", deps.logger)
    .addStep(
      newAuthorizeStep(
        IdentityAccountCommandController.method.delete,
        deps.authorizer,
      ),
    )
    .addStep(newRefuseServiceAccountCallerStep(CHANGE_ACCOUNTS_ACT, deps.accounts))
    .addStep(newValidateProtoStep())
    .addStep(newExtractResourceIdStep())
    .addStep(newLoadExistingAccountForDeleteStep(deps.accounts))
    // What the account holds goes before its row, each step failing the
    // delete on a fault: the delete fails with the account still in place,
    // so the same delete, retried, finishes the job, where a failure after
    // the row was gone would leave sealed values, live keys or grants
    // nobody could reach to delete. The person's My vaults first, then
    // every key that speaks for the account, then every row naming it
    // (its roles, its shares, a service account's organization link).
    .addStep({
      name: "DeleteMyVaults",
      async execute(ctx) {
        await deps.deleteMyVaults(ctx.input.value, ctx.callerIdentity);
      },
    })
    .addStep({
      name: "DeleteAccountKeys",
      async execute(ctx) {
        const account = ctx.get(EXISTING_RESOURCE_KEY) as
          | IdentityAccount
          | undefined;
        try {
          await deps.deleteAccountKeys(
            ownerNamesOf(ctx.input.value, account),
            ctx.callerIdentity,
          );
        } catch (error) {
          throw internalError(error, "failed to delete the account's API keys");
        }
      },
    })
    .addStep({
      name: "RevokeAccountGrants",
      async execute(ctx) {
        try {
          await deps.grantPath.cleanupResource(
            create(ApiResourceRefSchema, {
              kind: kindEnumName(ApiResourceKind.identity_account),
              id: ctx.input.value,
            }),
            ctx.callerIdentity,
          );
        } catch (error) {
          throw internalError(
            error,
            "failed to remove the account's grants",
          );
        }
      },
    })
    .addStep(newDeleteAccountStep(deps.accounts))
    .addStep(
      newReleaseNamesStep<typeof IdentityAccountCommandController.method.delete.input>(
        deps.store,
        deps.logger,
        ApiResourceKind.identity_account,
      ),
    )
    // The backstop the organization's delete keeps too: whatever a
    // concurrent write named the account with in between.
    .addStep(
      newCleanupGrantsStep(deps.authorizationLifecycle, deps.logger),
    )
    .build()
    .execute(reqCtx);

  const deleted = reqCtx.get(EXISTING_RESOURCE_KEY);
  if (deleted === undefined) {
    throw internalError(
      new Error("delete pipeline completed without a loaded resource"),
      "deleted identity account not found in context",
    );
  }
  return deleted as IdentityAccount;
}

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

/** Get — LoadTarget by id through the port; the domain's NOT_FOUND copy. */
async function get(
  deps: IdentityAccountControllerDeps,
  id: IdentityAccountId,
  ctx: HandlerContext,
): Promise<IdentityAccount> {
  return loadTarget(deps, IdentityAccountQueryController.method.get, id, ctx);
}

/**
 * getActorInfo — the contract-shaped actor: id, avatar, email, and the
 * display name every audit stamp built from this row carries
 * (`auditActorOfAccount`), so a console rendering a stamp's actor names
 * the person exactly as the stamp does.
 */
async function getActorInfo(
  deps: IdentityAccountControllerDeps,
  id: IdentityAccountId,
  ctx: HandlerContext,
): Promise<ApiResourceAuditActor> {
  const account = await loadTarget(
    deps,
    IdentityAccountQueryController.method.getActorInfo,
    id,
    ctx,
  );
  return auditActorOfAccount(account);
}

async function loadTarget(
  deps: IdentityAccountControllerDeps,
  method: DescMethod,
  id: IdentityAccountId,
  ctx: HandlerContext,
): Promise<IdentityAccount> {
  const reqCtx = new RequestContext(
    method.input,
    id,
    callerIdentityOf(ctx),
    kindOf(ctx),
  );
  await newPipeline<DescMessage>(
    `identityaccount-${method.localName}`,
    deps.logger,
  )
    .addStep(newAuthorizeStep(method, deps.authorizer))
    .addStep(newValidateProtoStep())
    .addStep(newLoadTargetAccountStep(deps.accounts))
    .build()
    .execute(reqCtx);
  return reqCtx.get(TARGET_RESOURCE_KEY) as IdentityAccount;
}

/**
 * whoAmI — the cloud's lookup verbatim: by the resolved identity, then by
 * the derived id of the caller's subject for a caller whose identity is
 * still idp-shaped (an unprovisioned OIDC subject), then NOT_FOUND with
 * the cloud's copy. Two primary-key reads at most; no scan.
 */
async function whoAmI(
  deps: IdentityAccountControllerDeps,
  _empty: Empty,
  ctx: HandlerContext,
): Promise<IdentityAccount> {
  const caller = callerIdentityOf(ctx);
  // The domain's one statement of "the caller's account" (resolve.ts):
  // by id, then by subject — shared with the built-in role lifecycle.
  const account = await read(
    () => accountForCaller(deps.accounts, caller),
    "failed to load identity account",
  );
  if (account === undefined) {
    throw new ConnectError(ACCOUNT_NOT_FOUND_FOR_CALLER_MESSAGE, Code.NotFound);
  }
  return account;
}

/** getByEmail — direct accounts only; lookup first, authorize on the FOUND id. */
async function getByEmail(
  deps: IdentityAccountControllerDeps,
  email: IdentityAccountEmail,
  ctx: HandlerContext,
): Promise<IdentityAccount> {
  return lookupThenAuthorize(
    deps,
    IdentityAccountQueryController.method.getByEmail,
    email,
    ctx,
    () => deps.accounts.findDirectByEmail(email.value),
    email.value,
  );
}

/** getByIdpId — any provisioning mode but federated (a federated subject is its provider's: getByExternalSub); lookup first, authorize on the FOUND id. */
async function getByIdpId(
  deps: IdentityAccountControllerDeps,
  idpId: IdpId,
  ctx: HandlerContext,
): Promise<IdentityAccount> {
  return lookupThenAuthorize(
    deps,
    IdentityAccountQueryController.method.getByIdpId,
    idpId,
    ctx,
    () => deps.accounts.findByIdpId(idpId.value),
    idpId.value,
  );
}

async function lookupThenAuthorize(
  deps: IdentityAccountControllerDeps,
  method: DescMethod,
  input: IdentityAccountEmail | IdpId,
  ctx: HandlerContext,
  lookup: () => Promise<IdentityAccount | undefined>,
  handle: string,
): Promise<IdentityAccount> {
  const account = await read(lookup, "failed to look up identity account");
  if (account === undefined) {
    throw accountNotFoundError(handle);
  }
  await authorizeDirect(method, deps.authorizer, callerIdentityOf(ctx), input, {
    resourceId: account.metadata?.id ?? "",
  });
  return account;
}

// ---------------------------------------------------------------------------
// Provisioning
// ---------------------------------------------------------------------------

/**
 * provisionMyAccount and provisionMySeparateAccount, one handler: they
 * differ only in whether a person whose email already has an account is
 * asked first (provisioning.ts, step 3). The subject from the caller's
 * credential, admitted only for a caller the platform's own sign-in vouched for
 * (`mayProvisionDirectAccount`), the provisioner's flow, then two
 * post-persist consumers with the caller
 * RE-STAMPED as the account: the position-1 identity was idp-shaped
 * because no row existed when the verifier ran, and anything that
 * attributes ownership must name the account, never a principal no later
 * request carries.
 *
 *   1. The core AccountCreatedHook (open source's membership rules), on
 *      the call that CREATED the row only (`created`): the slot below
 *      fires on the idempotent path by design, and a rule keyed on "holds
 *      no row" there would re-admit a member an administrator had just
 *      revoked. A throw fails the request INTERNAL with the row in place
 *      and the rule does not run again for that account — the store-fault
 *      mapping, and the one loud record of the window this design accepts:
 *      the rule's writes
 *      are idempotent, so a partial run is harmless, and the recovery is
 *      an administrator's grant.
 *   2. The composed post-persist gates (the cloud's first-organization
 *      step), on EVERY call — a step that could not finish on the creating
 *      call retries on the next one, which is why this is a slot rather
 *      than onResourceCreated (never fired for a row that already exists).
 *      Non-transactional in the `org-create:post-persist` sense: a gate
 *      failure fails the request, the row survives, the next call heals
 *      it.
 */
async function provisionCaller(
  deps: IdentityAccountControllerDeps,
  ctx: HandlerContext,
  options: ProvisionDirectAccountOptions,
): Promise<IdentityAccount> {
  const caller = callerIdentityOf(ctx);
  const idpId = idpIdOf(caller);
  if (idpId === "") {
    throw new ConnectError(NO_IDP_ID_MESSAGE, Code.Unauthenticated);
  }
  // Before any read of the subject: a credential another lane vouched for
  // names a subject that lane chose, and the direct account under it is a
  // platform person's to hold, never that lane's to provision or read.
  const admitted = await read(
    () => mayProvisionDirectAccount(deps.accounts, caller, idpId),
    "failed to resolve the caller's account",
  );
  if (!admitted) {
    throw new ConnectError(NOT_A_DIRECT_SIGN_IN_MESSAGE, Code.PermissionDenied);
  }
  let account: IdentityAccount;
  let created: boolean;
  try {
    ({ account, created } = await deps.provisioner.provisionDirectAccount(
      idpId,
      caller,
      options,
    ));
  } catch (error) {
    if (error instanceof UserInfoFetchError) {
      throw new ConnectError(
        `${USERINFO_UNAVAILABLE_PREFIX}${error.message}`,
        Code.Unavailable,
      );
    }
    throw error;
  }
  const asAccount: CallerIdentity = {
    ...caller,
    identityId: account.metadata?.id ?? "",
  };
  if (created && deps.membership !== undefined) {
    try {
      await deps.membership.onAccountCreated(account, asAccount);
    } catch (error) {
      throw internalError(error, "failed to record organization membership");
    }
  }
  // The provision slot (the gate-slots.ts header carries its semantics). Empty
  // in OSS — no pipeline is built for zero steps.
  const gates = stepsForSlot<typeof IdentityAccountSchema>(
    deps.gateSteps,
    "identity-account-provision:post-persist",
  );
  if (gates.length > 0) {
    const reqCtx = new RequestContext(
      IdentityAccountSchema,
      account,
      asAccount,
      kindOf(ctx),
    );
    const pipeline = newPipeline<typeof IdentityAccountSchema>(
      "identityaccount-provision-post-persist",
      deps.logger,
    );
    for (const step of gates) {
      pipeline.addStep(step);
    }
    await pipeline.build().execute(reqCtx);
  }
  return account;
}

// ---------------------------------------------------------------------------
// Federation
// ---------------------------------------------------------------------------

/**
 * The four federated RPCs' shared shape: refuse UNIMPLEMENTED when no
 * unit composes the capability; otherwise the cloud's precondition arms
 * verbatim — ref-with-slug required, org match, authorize on the org, IdP
 * exists — then the unit's arm with the resolved ref.
 */
interface FederatedInput extends Message {
  readonly org: string;
  readonly federationIssuerRef?: ApiResourceReference;
}

async function federated<Input extends FederatedInput>(
  deps: IdentityAccountControllerDeps,
  ctx: HandlerContext,
  method: DescMethod,
  input: Input,
  arm: (
    federation: IdentityFederation,
    ref: ApiResourceReference,
    caller: CallerIdentity,
  ) => Promise<IdentityAccount>,
): Promise<IdentityAccount> {
  // A service account makes, changes and removes no federated account,
  // asked before the edition's federation, so every edition answers the
  // same (pipeline/steps/refuse-service-account.ts).
  if (method.parent.typeName === IdentityAccountCommandController.typeName) {
    await refuseServiceAccountCaller(
      callerIdentityOf(ctx),
      "create, change or remove federated accounts",
      deps.accounts,
    );
  }
  const federation = deps.federation;
  if (federation === undefined) {
    throw new ConnectError(
      federationUnimplementedMessage(
        `${method.parent.typeName}.${method.localName}`,
      ),
      Code.Unimplemented,
    );
  }
  const caller = callerIdentityOf(ctx);
  const org = input.org;
  const ref = input.federationIssuerRef;
  if (ref === undefined || (ref.slug === "" && ref.id === "")) {
    throw invalidArgumentError(
      "federation_issuer_ref with a valid slug or id is required",
    );
  }
  if (ref.org !== "" && ref.org !== org) {
    throw invalidArgumentError(
      `federation_issuer_ref.org '${ref.org}' does not match input org '${org}'`,
    );
  }
  // The annotation's target is the org (`field_path = "org"`); resolved
  // from the input exactly as the pipeline step would.
  await authorizeDirect(method, deps.authorizer, caller, input);
  // The reference resolver every write chain runs (NormalizeReferences):
  // the org defaults to the input's, and a slug becomes the provider's id.
  const named = ref.slug;
  await resolveReferencesIn(deps.store, method.input, input, org);
  if (ref.id === "" || !(await federation.providerExists(ref.org, ref.id))) {
    throw new ConnectError(
      `FederationIssuer '${ref.org}/${named !== "" ? named : ref.id}' not found`,
      Code.NotFound,
    );
  }
  return arm(federation, ref, caller);
}

/** A direct handler's store read: a fault is INTERNAL with a static message, never "not found". */
async function read<T>(
  operation: () => Promise<T>,
  message: string,
): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    throw internalError(error, message);
  }
}
