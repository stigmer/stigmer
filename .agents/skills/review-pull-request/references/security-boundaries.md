# The security boundaries

A stigmer pull request whose diff touches one of these gets a review while
`main`'s ruleset requires none ([../SKILL.md](../SKILL.md), "When a review is
needed"). A path here is a gate file like the brief itself (`test/README.md`,
rule 5): taking one out means its changes merge unread.

- the server's `backend/services/stigmer-server/src/authorization`,
  `backend/services/stigmer-server/src/identity`,
  `backend/services/stigmer-server/src/runnerauth`,
  `backend/services/stigmer-server/src/platformtoken`,
  `backend/services/stigmer-server/src/encryption`,
  `backend/services/stigmer-server/src/sandbox`,
  `backend/services/stigmer-server/src/transport` and
  `backend/services/stigmer-server/src/pipeline`;
- its domains `backend/services/stigmer-server/src/domain/apikey`,
  `backend/services/stigmer-server/src/domain/grant`,
  `backend/services/stigmer-server/src/domain/identityaccount`,
  `backend/services/stigmer-server/src/domain/channel`,
  `backend/services/stigmer-server/src/domain/organization`,
  `backend/services/stigmer-server/src/domain/vault`,
  `backend/services/stigmer-server/src/domain/oauthapp`,
  `backend/services/stigmer-server/src/domain/token`,
  `backend/services/stigmer-server/src/domain/plugin` and
  `backend/services/stigmer-server/src/domain/run/approval`;
- the authorization model, `backend/services/stigmer-server/fga/model`;
- the outbound guard, `backend/libs/ts/outbound`;
- the runner's credential proxy, `backend/services/runner/src/agent-proxy`, and
  its guards in `backend/services/runner/src/shared`:
  `backend/services/runner/src/shared/approval-canonicalize.ts`,
  `backend/services/runner/src/shared/approval-fingerprint.ts`,
  `backend/services/runner/src/shared/approval-policy.ts`,
  `backend/services/runner/src/shared/cost-guard.ts`,
  `backend/services/runner/src/shared/llm-proxy.ts`,
  `backend/services/runner/src/shared/mcp-transport-guard.ts`,
  `backend/services/runner/src/shared/plan-mode-permissions.ts`,
  `backend/services/runner/src/shared/run-credential-store.ts`,
  `backend/services/runner/src/shared/run-credential.ts`,
  `backend/services/runner/src/shared/runner-credential-keys.ts`,
  `backend/services/runner/src/shared/runner-credential-store.ts` and
  `backend/services/runner/src/shared/shell-env.ts`;
- the sandbox host, `crates/stigmer-runner-host`;
- sign-in in the clients: `client-apps/web/src/auth`,
  `client-apps/web/src/app/auth`, `client-apps/web/src/app/oauth` and
  `client-apps/desktop/src/auth`;
- the identity and vault APIs, `apis/ai/stigmer/iam` and
  `apis/ai/stigmer/agentic/vault`;
- the RPC authorization posture:
  `apis/ai/stigmer/commons/rpc/authorization_config.proto`, and any diff that
  adds, removes or changes a method's authorization option in a proto under
  `apis`.
