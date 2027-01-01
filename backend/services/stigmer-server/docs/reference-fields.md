# Reference fields

A field that names another resource names it in one of six ways, and this document is the inventory of which way each field of the contract takes. The rule this record of the contract serves: a reference a person writes is held by id. A reference written by name (`org` and `slug`) is resolved to its resource's id when the referring resource is written, the id is stored and the slug is not, and every response names the reference again with its target's current slug (`src/pipeline/steps/references.ts` and `src/pipeline/interceptors/resource-references.ts`). So a reference keeps meaning the resource it meant when that resource is renamed, and never means a new resource that takes a deleted one's name.

It is held equal to the contract by `src/pipeline/steps/__tests__/reference-fields-inventory.test.ts`, which reads every message the open-source server's methods can carry: a field that names a resource and has no row here fails that test with the row to write, and a row whose class does not fit the field's shape fails too. A composition's own services are not listed because the open-source server does not serve them.

## The classes

- **manifest reference**: an `ApiResourceReference` a person writes in a resource's spec. Resolved to the id at write, stored as `{org, kind, id, version}`, returned with the current slug.
- **request reference**: a reference a request carries to name the resource it acts on: the federated-account inputs' `federation_issuer_ref`, resolved the same way before the edition's arm runs, and the requests that name a resource by `org` and `slug` strings, which stay names a person types and resolve through the name table. Every `getByReference` takes an `ApiResourceReference` as its whole input: by `id` (a point read, then a check that the organization and kind agree) or by `org` and `slug`, and both must agree when both are given.
- **stamped reference**: an `ApiResourceReference` the server or the runner writes, never a person: held by id like any stored reference. A run's loaded versions (`LoadedVersions`) are the runner's, written through `updateStatus`, which whoever may edit the run can call too, so each new entry is admitted by the reference rule from the run's organization before it is stored (`src/domain/run/update-status.ts`).
- **stamped id**: a `<kind>_id` string the server writes or a request names the resource by: an id already.
- **display slug**: a slug kept beside an id for people to read, never resolved.
- **create-time selector**: names a person writes that choose among a resource's own references once, at create, after which the server stamps ids. None is left: an eval run names its case sources by reference (`EvalRunCaseSource.plugin`), each matched to a plugin a try loads.
- **not a resource**, with why: a field whose name reads like a resource's but names something else.

Rows read `| \`Message.field\` | class |`.

## `ai.stigmer.agentic.agent.v1`

| Field | Class |
|---|---|
| `ai.stigmer.agentic.agent.v1.AgentSpec.environment_ref` | manifest reference |
| `ai.stigmer.agentic.agent.v1.AgentSpec.plugins` | manifest reference |
| `ai.stigmer.agentic.agent.v1.AgentSpec.skill_refs` | manifest reference |
| `ai.stigmer.agentic.agent.v1.AgentSpec.subagents` | manifest reference |
| `ai.stigmer.agentic.agent.v1.CheckEmbeddingCoverageInput.agent` | request reference |
| `ai.stigmer.agentic.agent.v1.GetAgentVersionInput.agent_id` | stamped id |
| `ai.stigmer.agentic.agent.v1.ListAgentServerToolsInput.agent_id` | stamped id |
| `ai.stigmer.agentic.agent.v1.ListAgentsBySkillRequest.skill_id` | stamped id |
| `ai.stigmer.agentic.agent.v1.ListAgentsBySubagentRequest.agent_id` | stamped id |
| `ai.stigmer.agentic.agent.v1.ListAgentVersionsInput.slug` | request reference |
| `ai.stigmer.agentic.agent.v1.TagAgentVersionInput.agent_id` | stamped id |

## `ai.stigmer.agentic.channel.v1`

| Field | Class |
|---|---|
| `ai.stigmer.agentic.channel.v1.ChannelAgentProfile.agent_ref` | stamped reference |
| `ai.stigmer.agentic.channel.v1.ChannelAgentProfile.slug` | not a resource: the channel's own name, beside its org |
| `ai.stigmer.agentic.channel.v1.ChannelConversation.channel_id` | stamped id |
| `ai.stigmer.agentic.channel.v1.ChannelSpec.agent_ref` | manifest reference |
| `ai.stigmer.agentic.channel.v1.ChannelSpec.vaults` | manifest reference |
| `ai.stigmer.agentic.channel.v1.ConversationControlInput.channel_id` | stamped id |
| `ai.stigmer.agentic.channel.v1.CountChannelConversationsInput.channel_id` | stamped id |
| `ai.stigmer.agentic.channel.v1.GetChannelAgentProfileRequest.channel_id` | stamped id |
| `ai.stigmer.agentic.channel.v1.GetChannelConversationInput.channel_id` | stamped id |
| `ai.stigmer.agentic.channel.v1.GetConversationMediaDownloadUrlInput.channel_id` | stamped id |
| `ai.stigmer.agentic.channel.v1.ListChannelConversationsInput.channel_id` | stamped id |
| `ai.stigmer.agentic.channel.v1.ListChannelsByAgentRequest.agent_id` | stamped id |
| `ai.stigmer.agentic.channel.v1.ListConversationTimelineInput.channel_id` | stamped id |
| `ai.stigmer.agentic.channel.v1.ReplyToConversationInput.channel_id` | stamped id |
| `ai.stigmer.agentic.channel.v1.SlackChannelConfig.app_ref` | manifest reference |
| `ai.stigmer.agentic.channel.v1.SlackInstallStatus.channel_app_id` | stamped id |
| `ai.stigmer.agentic.channel.v1.SlackInstallStatus.team_id` | stamped id |
| `ai.stigmer.agentic.channel.v1.WhatsAppChannelConfig.app_ref` | manifest reference |
| `ai.stigmer.agentic.channel.v1.WhatsAppInstallStatus.channel_app_id` | stamped id |

## `ai.stigmer.agentic.eval.v1`

| Field | Class |
|---|---|
| `ai.stigmer.agentic.eval.v1.AddEvalCaseFromRunRequest.run_id` | stamped id |
| `ai.stigmer.agentic.eval.v1.AddEvalCaseRequest.agent` | request reference |
| `ai.stigmer.agentic.eval.v1.AgentEvalsRef.agent` | request reference |
| `ai.stigmer.agentic.eval.v1.BuildEvalCaseFromRunRequest.run_id` | stamped id |
| `ai.stigmer.agentic.eval.v1.CreateEvalArtifactUploadUrlRequest.agent` | request reference |
| `ai.stigmer.agentic.eval.v1.EvalCaseSource.run_id` | stamped id |
| `ai.stigmer.agentic.eval.v1.EvalCaseSource.session_id` | stamped id |
| `ai.stigmer.agentic.eval.v1.EvalSpec.agent_id` | stamped id |
| `ai.stigmer.agentic.eval.v1.GetRunEvalCaseArchiveInput.run_id` | stamped id |
| `ai.stigmer.agentic.eval.v1.ListEvalCasesBySessionRequest.session_id` | stamped id |
| `ai.stigmer.agentic.eval.v1.ListEvalVersionsInput.agent` | request reference |
| `ai.stigmer.agentic.eval.v1.PushEvalRequest.agent` | request reference |
| `ai.stigmer.agentic.eval.v1.RemoveEvalCaseRequest.agent` | request reference |
| `ai.stigmer.agentic.eval.v1.SessionEvalCase.eval_id` | stamped id |
| `ai.stigmer.agentic.eval.v1.SessionEvalCase.run_id` | stamped id |

## `ai.stigmer.agentic.evalrun.v1`

| Field | Class |
|---|---|
| `ai.stigmer.agentic.evalrun.v1.EvalRunCaseSource.plugin` | manifest reference |
| `ai.stigmer.agentic.evalrun.v1.EvalRunEval.eval_id` | stamped id |
| `ai.stigmer.agentic.evalrun.v1.EvalRunPlugin.plugin_id` | stamped id |
| `ai.stigmer.agentic.evalrun.v1.EvalRunPlugin.plugin_slug` | display slug |
| `ai.stigmer.agentic.evalrun.v1.EvalRunSpec.agent_id` | stamped id |
| `ai.stigmer.agentic.evalrun.v1.EvalRunSpec.plugin_id` | stamped id |
| `ai.stigmer.agentic.evalrun.v1.EvalRunSpec.vaults` | manifest reference |
| `ai.stigmer.agentic.evalrun.v1.EvalRunSubagentPlugin.plugin_id` | stamped id |
| `ai.stigmer.agentic.evalrun.v1.EvalRunSubagentPlugin.plugin_slug` | display slug |
| `ai.stigmer.agentic.evalrun.v1.EvalRunTry.run_id` | stamped id |
| `ai.stigmer.agentic.evalrun.v1.EvalRunTry.session_id` | stamped id |
| `ai.stigmer.agentic.evalrun.v1.ListEvalRunsByAgentRequest.agent_id` | stamped id |
| `ai.stigmer.agentic.evalrun.v1.ListEvalRunsByPluginRequest.plugin_id` | stamped id |

## `ai.stigmer.agentic.scoringrule.v1`

| Field | Class |
|---|---|
| `ai.stigmer.agentic.scoringrule.v1.ScoringRuleSpec.agent_id` | stamped id |
| `ai.stigmer.agentic.scoringrule.v1.GetScoringRuleByAgentRequest.agent_id` | stamped id |

## `ai.stigmer.agentic.file.v1`

| Field | Class |
|---|---|
| `ai.stigmer.agentic.file.v1.CreateFileUploadUrlInput.session_id` | stamped id |
| `ai.stigmer.agentic.file.v1.FileMount.file_id` | stamped id |
| `ai.stigmer.agentic.file.v1.FileStatus.run_id` | stamped id |
| `ai.stigmer.agentic.file.v1.FileStatus.session_id` | stamped id |
| `ai.stigmer.agentic.file.v1.CreateOutputUploadsInput.run_id` | stamped id |
| `ai.stigmer.agentic.file.v1.ListFilesRequest.run_id` | stamped id |
| `ai.stigmer.agentic.file.v1.ListFilesRequest.session_id` | stamped id |
| `ai.stigmer.agentic.file.v1.MountRunFilesInput.run_id` | stamped id |
| `ai.stigmer.agentic.file.v1.RegisterOutputsInput.run_id` | stamped id |
| `ai.stigmer.agentic.file.v1.UploadFileInput.session_id` | stamped id |

## `ai.stigmer.agentic.memory.v1`

| Field | Class |
|---|---|
| `ai.stigmer.agentic.memory.v1.MemoryProvenance.agent_id` | stamped id |
| `ai.stigmer.agentic.memory.v1.MemoryProvenance.run_id` | stamped id |
| `ai.stigmer.agentic.memory.v1.MemoryProvenance.session_id` | stamped id |

## `ai.stigmer.agentic.plugin.v1`

| Field | Class |
|---|---|
| `ai.stigmer.agentic.plugin.v1.ListPluginFilesInput.plugin_id` | stamped id |
| `ai.stigmer.agentic.plugin.v1.ListPluginToolsInput.plugin_id` | stamped id |
| `ai.stigmer.agentic.plugin.v1.ListPluginVersionsInput.slug` | request reference |
| `ai.stigmer.agentic.plugin.v1.PluginAgent.skills` | not a resource: the plugin's own skills, parts of its package, by name |
| `ai.stigmer.agentic.plugin.v1.ReadPluginFileInput.plugin_id` | stamped id |

## `ai.stigmer.agentic.routine.v1`

| Field | Class |
|---|---|
| `ai.stigmer.agentic.routine.v1.ListRoutineFiresRequest.routine_id` | stamped id |
| `ai.stigmer.agentic.routine.v1.ListRoutinesByAgentRequest.agent_id` | stamped id |
| `ai.stigmer.agentic.routine.v1.RoutineFire.routine_id` | stamped id |
| `ai.stigmer.agentic.routine.v1.RoutineFire.run_id` | stamped id |
| `ai.stigmer.agentic.routine.v1.RoutineFireResult.run_id` | stamped id |

## `ai.stigmer.agentic.run.v1`

| Field | Class |
|---|---|
| `ai.stigmer.agentic.run.v1.AgentFailureRank.agent_slug` | display slug |
| `ai.stigmer.agentic.run.v1.AgentInvocation.agent_ref` | manifest reference |
| `ai.stigmer.agentic.run.v1.AgentInvocation.environment_ref` | manifest reference |
| `ai.stigmer.agentic.run.v1.AgentInvocation.vaults` | manifest reference |
| `ai.stigmer.agentic.run.v1.AgentUsageSummary.agent_id` | stamped id |
| `ai.stigmer.agentic.run.v1.GetAgentUsageReportInput.agent_id` | stamped id |
| `ai.stigmer.agentic.run.v1.GetAgentUsageReportOutput.agent_id` | stamped id |
| `ai.stigmer.agentic.run.v1.GetArtifactContentRequest.run_id` | stamped id |
| `ai.stigmer.agentic.run.v1.GetArtifactDownloadUrlRequest.run_id` | stamped id |
| `ai.stigmer.agentic.run.v1.GetRunUsageReportInput.run_id` | stamped id |
| `ai.stigmer.agentic.run.v1.GetSessionUsageReportInput.session_id` | stamped id |
| `ai.stigmer.agentic.run.v1.GetSessionUsageReportOutput.session_id` | stamped id |
| `ai.stigmer.agentic.run.v1.ListRunsByAgentRequest.agent_id` | stamped id |
| `ai.stigmer.agentic.run.v1.ListRunsBySessionRequest.session_id` | stamped id |
| `ai.stigmer.agentic.run.v1.LoadedVersions.plugins` | stamped reference |
| `ai.stigmer.agentic.run.v1.LoadedVersions.skills` | stamped reference |
| `ai.stigmer.agentic.run.v1.EvalCaseContext.eval_id` | stamped id |
| `ai.stigmer.agentic.run.v1.EvalCaseContext.plugin_id` | stamped id |
| `ai.stigmer.agentic.run.v1.EvalMockAgentHome.agent_id` | stamped id |
| `ai.stigmer.agentic.run.v1.EvalMockPluginHome.plugin_id` | stamped id |
| `ai.stigmer.agentic.run.v1.RecalledMemoryFact.memory_id` | stamped id |
| `ai.stigmer.agentic.run.v1.RunSpec.file_ids` | stamped id |
| `ai.stigmer.agentic.run.v1.RunSpec.session_id` | stamped id |
| `ai.stigmer.agentic.run.v1.RunSpec.subagent_plugin_pins` | stamped reference |
| `ai.stigmer.agentic.run.v1.RunStatus.agent_id` | stamped id |
| `ai.stigmer.agentic.run.v1.RunUpdateStatusInput.run_id` | stamped id |
| `ai.stigmer.agentic.run.v1.RunUsageSummary.run_id` | stamped id |
| `ai.stigmer.agentic.run.v1.RunValueDeclarer.agent_id` | stamped id |
| `ai.stigmer.agentic.run.v1.RunValueDeclarer.plugin_id` | stamped id |
| `ai.stigmer.agentic.run.v1.RunValueSource.vault_id` | stamped id |
| `ai.stigmer.agentic.run.v1.SessionUsageSummary.session_id` | stamped id |

## `ai.stigmer.agentic.score.v1`

| Field | Class |
|---|---|
| `ai.stigmer.agentic.score.v1.GetAgentQualityReportRequest.agent_id` | stamped id |
| `ai.stigmer.agentic.score.v1.ListFlaggedScoresByAgentRequest.agent_id` | stamped id |
| `ai.stigmer.agentic.score.v1.ListScoresByRunRequest.run_id` | stamped id |
| `ai.stigmer.agentic.score.v1.ListScoresBySessionRequest.session_id` | stamped id |
| `ai.stigmer.agentic.score.v1.ScoreSpec.run_id` | stamped id |
| `ai.stigmer.agentic.score.v1.ScoreSpec.session_id` | stamped id |
| `ai.stigmer.agentic.score.v1.ScoreStatus.agent_id` | stamped id |

## `ai.stigmer.agentic.session.v1`

| Field | Class |
|---|---|
| `ai.stigmer.agentic.session.v1.AnswerCustomToolUseInput.session_id` | stamped id |
| `ai.stigmer.agentic.session.v1.AppendSessionEventsInput.run_id` | stamped id |
| `ai.stigmer.agentic.session.v1.Attention.run_id` | stamped id |
| `ai.stigmer.agentic.session.v1.Attention.session_id` | stamped id |
| `ai.stigmer.agentic.session.v1.ClaimSessionInputInput.run_id` | stamped id |
| `ai.stigmer.agentic.session.v1.ConfirmToolUseInput.session_id` | stamped id |
| `ai.stigmer.agentic.session.v1.ContentSource.file_id` | stamped id |
| `ai.stigmer.agentic.session.v1.FileResource.file_id` | stamped id |
| `ai.stigmer.agentic.session.v1.GrantPermissionInput.session_id` | stamped id |
| `ai.stigmer.agentic.session.v1.InterruptSessionInput.session_id` | stamped id |
| `ai.stigmer.agentic.session.v1.ListSessionEventsRequest.run_id` | stamped id |
| `ai.stigmer.agentic.session.v1.ListSessionEventsRequest.session_id` | stamped id |
| `ai.stigmer.agentic.session.v1.ListSessionsByAgentRequest.agent_id` | stamped id |
| `ai.stigmer.agentic.session.v1.ListSessionsByChannelRequest.channel_id` | stamped id |
| `ai.stigmer.agentic.session.v1.ReviewFileChangesInput.session_id` | stamped id |
| `ai.stigmer.agentic.session.v1.RunLiveness.run_id` | stamped id |
| `ai.stigmer.agentic.session.v1.SessionEvent.run_id` | stamped id |
| `ai.stigmer.agentic.session.v1.SessionEvent.session_id` | stamped id |
| `ai.stigmer.agentic.session.v1.StopBackgroundCommandInput.session_id` | stamped id |
| `ai.stigmer.agentic.session.v1.SessionSpec.agent_ref` | manifest reference |
| `ai.stigmer.agentic.session.v1.SessionSpec.environment_ref` | manifest reference |
| `ai.stigmer.agentic.session.v1.SessionSpec.plugins` | manifest reference |
| `ai.stigmer.agentic.session.v1.SessionSpec.skill_refs` | manifest reference |
| `ai.stigmer.agentic.session.v1.SessionSpec.vaults` | manifest reference |
| `ai.stigmer.agentic.session.v1.SessionStatus.agent_id` | stamped id |
| `ai.stigmer.agentic.session.v1.SessionStatus.environment` | stamped reference |
| `ai.stigmer.agentic.session.v1.SessionStatus.routine_id` | stamped id |
| `ai.stigmer.agentic.session.v1.StreamSessionEventsRequest.session_id` | stamped id |

## `ai.stigmer.agentic.skill.v1`

| Field | Class |
|---|---|
| `ai.stigmer.agentic.skill.v1.ListSkillFilesInput.skill_id` | stamped id |
| `ai.stigmer.agentic.skill.v1.ListSkillVersionsInput.slug` | request reference |
| `ai.stigmer.agentic.skill.v1.PushSkillFromFileRequest.file_id` | stamped id |
| `ai.stigmer.agentic.skill.v1.ReadSkillFileInput.skill_id` | stamped id |

## `ai.stigmer.agentic.vault.v1`

| Field | Class |
|---|---|
| `ai.stigmer.agentic.vault.v1.CreateConnectLinkInput.vault_id` | stamped id |
| `ai.stigmer.agentic.vault.v1.PluginValues.plugin_id` | stamped id |
| `ai.stigmer.agentic.vault.v1.ToolValues.agent_id` | stamped id |
| `ai.stigmer.agentic.vault.v1.ToolValues.plugin_id` | stamped id |

## `ai.stigmer.commons.apiresource`

| Field | Class |
|---|---|
| `ai.stigmer.commons.apiresource.ApiResourceMetadata.slug` | not a resource: the resource's own name |

## `ai.stigmer.iam.grant.v1`

| Field | Class |
|---|---|
| `ai.stigmer.iam.grant.v1.AccessHistoryEntry.resource` | stamped reference |
| `ai.stigmer.iam.grant.v1.RevokeOrgAccessInput.identity_account_id` | stamped id |

## `ai.stigmer.iam.identityaccount.v1`

| Field | Class |
|---|---|
| `ai.stigmer.iam.identityaccount.v1.CreateFederatedAccountInput.federation_issuer_ref` | request reference |
| `ai.stigmer.iam.identityaccount.v1.DeprovisionFederatedAccountInput.federation_issuer_ref` | request reference |
| `ai.stigmer.iam.identityaccount.v1.ExternalSubLookup.federation_issuer_ref` | request reference |
| `ai.stigmer.iam.identityaccount.v1.IdentityAccountSpec.federation_issuer_ref` | stamped reference |
| `ai.stigmer.iam.identityaccount.v1.UpdateFederatedAccountInput.federation_issuer_ref` | request reference |

## `ai.stigmer.iam.token.v1`

| Field | Class |
|---|---|
| `ai.stigmer.iam.token.v1.MintGuestTokenRequest.channel_id` | stamped id |

## `ai.stigmer.platform.v1`

| Field | Class |
|---|---|
| `ai.stigmer.platform.v1.GetRunnerScopedTokenInput.run_id` | stamped id |
| `ai.stigmer.platform.v1.LicenseClaims.license_id` | stamped id |

## `ai.stigmer.search.v1`

| Field | Class |
|---|---|
| `ai.stigmer.search.v1.SearchResult.qualified_slug` | display slug |
| `ai.stigmer.search.v1.SearchResult.slug` | not a resource: the hit's own name |

## `ai.stigmer.tenancy.organization.v1`

| Field | Class |
|---|---|
| `ai.stigmer.tenancy.organization.v1.OnboardingAgent.slug` | not a resource: the journey agent's own name, read from its live row each time the journey is answered and never stored, so a client can link to it |
| `ai.stigmer.tenancy.organization.v1.OrganizationEmbedding.vaults` | manifest reference |
| `ai.stigmer.tenancy.organization.v1.OrganizationPreferences.default_environment_ref` | manifest reference |
