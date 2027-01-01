# The single-organization fill

A server composed to hold one organization (`ServerExtension.orgLimit: 1`, the open-source edition, `src/editions/open-source.ts`) fills that organization into every serving request that names none. A person on a laptop, a script and an agent calling back never pass `org`; an explicit `org` is always honoured and judged by authorization as on every server. `GetServerInfoOutput.single_org` tells clients the fill is on.

This document is the inventory of which field the fill sets, one row per method the open-source server serves that takes an organization. It is held equal to the rule by `src/pipeline/interceptors/__tests__/single-organization-inventory.test.ts`: a contract change that adds, moves or re-scopes an organization field fails that test with the row to write here. The rule is `fillRuleFor` in `src/pipeline/interceptors/single-organization.ts`; this document says it in words and lists what it answers.

## The rule

- **`org`**: the input has a top-level `string org`. Filled on every service but the Organization service's own.
- **`vault.org`**: otherwise, the input's `vault` is a `VaultTarget`: the vault entry writes (`setSecrets`, `removeSecrets`, `setConnection`, `removeConnections`) name the vault they change, and its organization, inside that target.
- **`metadata.org`**: otherwise, the input carries an `ApiResourceMetadata` and its service's `api_resource_kind` is scoped to an organization (`AUTHORIZATION_SCOPE_TYPE_ORGANIZATION`), or to a parent (`AUTHORIZATION_SCOPE_TYPE_PARENT`: an agent run's organization is its session's).
- **`<field>.org`**: otherwise, the input has exactly one top-level `ApiResourceReference` whose `reference_kind` is scoped to an organization: an agent's evals are reached through the agent they belong to (`agent.org`), so `--agent <slug>` alone names it.
- **Not filled**:
  - the Organization service's own methods, because an organization's own `metadata.org` stays empty;
  - the kinds that belong to no organization (`AUTHORIZATION_SCOPE_TYPE_OWNER_ONLY` and `AUTHORIZATION_SCOPE_TYPE_NONE`: identity accounts, API keys, the platform, plans and licences);
  - nested messages other than a `VaultTarget` or a top-level reference, because a spec reference with no organization takes its resource's own (`NormalizeReferences`, `src/pipeline/steps/references.ts`);
  - streams, because the fill reads unary requests only: a stream that takes an organization is sent one (`not filled: a stream`).
  - a request with no other organization field and two or more top-level references to organization-scoped kinds, because which organization it means would be ambiguous (`not filled: more than one reference`; no method has that shape today).

Why every plain `org` and not only the ones an authorization annotation names: on a server that holds one organization, every meaning an empty `org` has elsewhere gives the same answer as "the one organization". "The parent's organization", "every organization the caller can see" and "the one organization" are the same set, and the cross-organization probe an anti-enumeration refusal guards cannot exist. The two meanings that differ, a platform-scoped write and a resource that belongs to no organization, are excluded by kind. One read differs and is filled anyway: a search with no `org` that asks for organizations (`kinds` empty, the discover mode, or naming the organization kind) would, unfilled, answer the organization rows the caller can see, whose index entries carry no organization; filled, it answers none. On a server that holds one organization that row is the one nobody names, so leaving it out of search is what the console wants. In-process calls are never filled: server code names its organization, and three in-process lanes rely on an empty one's other meanings.

Rows read `| Service.method | org |`, `| Service.method | vault.org |`, `| Service.method | metadata.org |`, `| Service.method | <field>.org |` or `| Service.method | not filled: <reason> |`.


## `ai.stigmer.activity.v1`

| Method | Fills |
|---|---|
| ActivityQueryController.listRecentActivity | org |

## `ai.stigmer.agentic.agent.v1`

| Method | Fills |
|---|---|
| AgentCommandController.apply | metadata.org |
| AgentCommandController.create | metadata.org |
| AgentCommandController.listServerTools | org |
| AgentQueryController.getByReference | org |
| AgentQueryController.list | org |
| AgentQueryController.listBySubagent | org |
| AgentQueryController.listBySkill | org |
| AgentQueryController.listVersions | org |
| AgentQueryController.checkEmbeddingCoverage | org |

## `ai.stigmer.agentic.channel.v1`

| Method | Fills |
|---|---|
| ChannelCommandController.apply | metadata.org |
| ChannelCommandController.create | metadata.org |
| ChannelQueryController.listByAgent | org |
| ChannelQueryController.getByReference | org |
| ChannelQueryController.list | org |
| ChannelConversationQueryController.countConversations | org |
| ChannelConversationQueryController.list | org |
| ChannelMessageCommandController.sendMessage | org |
| ChannelMessageQueryController.listTemplates | org |

## `ai.stigmer.agentic.routine.v1`

| Method | Fills |
|---|---|
| RoutineCommandController.apply | metadata.org |
| RoutineCommandController.create | metadata.org |
| RoutineQueryController.listByAgent | org |
| RoutineQueryController.getByReference | org |
| RoutineQueryController.list | org |

## `ai.stigmer.agentic.run.v1`

| Method | Fills |
|---|---|
| RunCommandController.create | metadata.org |
| RunCommandController.sendMessage | metadata.org |
| RunQueryController.getAgentUsageReport | org |
| RunQueryController.getRunSummary | org |
| RunQueryController.getOrgUsageReport | org |
| RunQueryController.list | org |

## `ai.stigmer.agentic.channelapp.v1`

| Method | Fills |
|---|---|
| ChannelAppCommandController.apply | metadata.org |
| ChannelAppCommandController.create | metadata.org |
| ChannelAppQueryController.getByReference | org |
| ChannelAppQueryController.list | org |
| EnvironmentCommandController.apply | metadata.org |
| EnvironmentCommandController.create | metadata.org |
| EnvironmentQueryController.getByReference | org |
| EnvironmentQueryController.list | org |

## `ai.stigmer.agentic.eval.v1`

| Method | Fills |
|---|---|
| EvalCommandController.addCase | agent.org |
| EvalCommandController.createArtifactUploadUrl | agent.org |
| EvalCommandController.push | agent.org |
| EvalCommandController.removeCase | agent.org |
| EvalQueryController.download | agent.org |
| EvalQueryController.getByAgent | agent.org |
| EvalQueryController.getDownloadUrl | agent.org |
| EvalQueryController.listVersions | agent.org |

## `ai.stigmer.agentic.evalrun.v1`

| Method | Fills |
|---|---|
| EvalRunCommandController.create | metadata.org |

## `ai.stigmer.agentic.file.v1`

| Method | Fills |
|---|---|
| FileCommandController.createUploadUrl | org |
| FileCommandController.upload | org |
| FileQueryController.list | org |

## `ai.stigmer.agentic.scoringrule.v1`

| Method | Fills |
|---|---|
| ScoringRuleCommandController.create | metadata.org |

## `ai.stigmer.agentic.memory.v1`

| Method | Fills |
|---|---|
| MemoryCommandController.create | metadata.org |
| MemoryQueryController.list | org |

## `ai.stigmer.agentic.plugin.v1`

| Method | Fills |
|---|---|
| PluginCommandController.createArtifactUploadUrl | org |
| PluginCommandController.listTools | org |
| PluginCommandController.push | org |
| PluginQueryController.getByReference | org |
| PluginQueryController.list | org |
| PluginQueryController.listVersions | org |

## `ai.stigmer.agentic.score.v1`

| Method | Fills |
|---|---|
| ScoreCommandController.create | metadata.org |
| ScoreQueryController.getAgentQualityReport | org |
| ScoreQueryController.listFlaggedByAgent | org |

## `ai.stigmer.agentic.session.v1`

| Method | Fills |
|---|---|
| SessionCommandController.apply | metadata.org |
| SessionCommandController.create | metadata.org |
| SessionQueryController.list | org |
| SessionQueryController.streamAttention | not filled: a stream |

## `ai.stigmer.agentic.skill.v1`

| Method | Fills |
|---|---|
| SkillCommandController.createArtifactUploadUrl | org |
| SkillCommandController.push | org |
| SkillCommandController.pushFromFile | org |
| SkillQueryController.getByReference | org |
| SkillQueryController.list | org |
| SkillQueryController.listVersions | org |

## `ai.stigmer.agentic.vault.v1`

| Method | Fills |
|---|---|
| VaultCommandController.create | metadata.org |
| VaultCommandController.createConnectLink | org |
| VaultCommandController.removeConnections | vault.org |
| VaultCommandController.removeSecrets | vault.org |
| VaultCommandController.setConnection | vault.org |
| VaultCommandController.setSecrets | vault.org |
| VaultCommandController.startSignIn | vault.org |
| VaultQueryController.getByExternalId | org |
| VaultQueryController.getByReference | org |
| VaultQueryController.getMine | org |
| VaultQueryController.list | org |

## `ai.stigmer.iam.grant.v1`

| Method | Fills |
|---|---|
| GrantCommandController.bootstrapRevokeOrgAccess | org |
| GrantCommandController.revokeOrgAccess | org |
| GrantQueryController.getPrincipalsCount | org |
| GrantQueryController.listAccessHistory | org |

## `ai.stigmer.iam.oauthapp.v1`

| Method | Fills |
|---|---|
| OAuthAppCommandController.apply | metadata.org |
| OAuthAppCommandController.create | metadata.org |
| OAuthAppQueryController.getByReference | org |
| OAuthAppQueryController.list | org |

## `ai.stigmer.iam.token.v1`

| Method | Fills |
|---|---|
| TokenService.mintUserToken | org |

## `ai.stigmer.platform.github.v1`

| Method | Fills |
|---|---|
| GitHubQueryController.getFileContent | org |
| GitHubQueryController.getTree | org |
| GitHubQueryController.listBranches | org |
| GitHubQueryController.listRepositories | org |
| GitHubQueryController.searchRepositories | org |

## `ai.stigmer.platform.v1`

| Method | Fills |
|---|---|
| PlatformQueryController.getModelReadiness | org |

## `ai.stigmer.search.v1`

| Method | Fills |
|---|---|
| SearchService.search | org |

## Kinds that belong to no organization, whose request names one

These kinds are owned by a person, not an organization, yet these methods take a top-level `org` that names an organization the request acts in: the organization that owns the federation issuer a federated account belongs to (its authorization scope), or the organization a reference lives in. On a server that holds one organization, that is the one.

| Method | Fills |
|---|---|
| IdentityAccountCommandController.createFederatedAccount | org |
| IdentityAccountCommandController.createServiceAccount | org |
| IdentityAccountCommandController.deprovisionFederatedAccount | org |
| IdentityAccountCommandController.updateFederatedAccount | org |
| IdentityAccountQueryController.getByExternalSub | org |
| IdentityAccountQueryController.listServiceAccounts | org |

## Not filled

| Method | Fills |
|---|---|
| ApiKeyCommandController.create | not filled: kind belongs to no organization |
| IdentityAccountCommandController.create | not filled: kind belongs to no organization |
| OrganizationCommandController.apply | not filled: organization service |
| OrganizationCommandController.create | not filled: organization service |
| OrganizationQueryController.listChildOrgs | not filled: organization service |
