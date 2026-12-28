/**
 * The module-boundary double for `shared/model-client.ts` — how a
 * `ScriptedModel` reaches the REAL Stigmer harness build.
 *
 * `buildChatModel` is the runner's single construction point for LangChain
 * chat models, and a Stigmer turn reaches it three ways: the primary model
 * (`turn-setup.ts` `buildEngine`), every sub-agent's `modelFactory` (the same
 * `buildModelFor`), and the runtime's tier-2 structured-output extractor
 * (`shared/extract-structured-output.ts`). None of them takes a model as an
 * argument, so the one seam a hermetic run has is this module: the vendor
 * engine doubled where the runner imports it, and nothing else.
 *
 * `vi.mock` is hoisted and must live in the test file; the factory can
 * `await import()` this module:
 *
 * ```ts
 * vi.mock("../../../../shared/model-client.js", async () =>
 *   (await import("../../__test-utils__/scripted-model-module.js")).scriptedModelClientModule(),
 * );
 * ```
 *
 * Every build the activity requests is recorded (`builds`) so a scenario can
 * assert WHAT production asked for — the registry id, the service tier, the
 * proxy posture — while the model handed back is the scenario's script. The
 * provider is inferred from the requested name exactly as the real module
 * does, so a golden's provider-labelled copy reads as in production.
 *
 * The model handed back states the build's `provider:model` name
 * (`ScriptedModel.named`), the Google model's idiom
 * (`shared/model-client.ts`): deepagents places a graph's harness profile by
 * the model's class, which a scripted model never is, and falls back to that
 * name. So every hermetic graph, parent, sub-agent and extractor alike,
 * resolves Stigmer's profile (`deepagents-profiles.ts`) by the build's own
 * provider, and offers the tools production's graph offers: no `delete`
 * (stigmer#3540).
 * The name carries the id the build was asked for, never the provider's API
 * id, so deepagents' exact per-model entries (a prompt add-on) still do not
 * apply to hermetic runs (stigmer#3623). An id with a colon of its own would
 * make a three-part name, which deepagents ignores, so the module refuses it.
 *
 * It also carries the build's callbacks and is on record with the build's
 * facts (`shared/model-facts.ts`), as the real module's models are: both say
 * which model a call ran on, and a hermetic sub-agent on its own model is
 * priced at that model's rates by them (stigmer#1121).
 *
 * A scenario binds ONE model (every build of every execution gets it) or a
 * RESOLVER over the build's options: production scopes every build to its
 * execution through `headerScope.executionId` (the proxy's attribution
 * header), so a test that runs several executions at once — the harness
 * contract kit's concurrency invariant — routes each build to that
 * execution's own engine through the id production already sends, and
 * through nothing added for the test.
 */

import { PROVIDER_GCP_GEMINI } from "../../../gen-ai-conventions.js";
import type { BuildChatModelOptions, BuiltChatModel } from "../../../shared/model-client.js";
import { stripProviderPrefix, tryInferProvider, type LlmProvider } from "../../../shared/llm-proxy.js";
import { recordChatModelFacts } from "../../../shared/model-facts.js";
import type { ScriptedModel } from "./scripted-model.js";

/** Which `ScriptedModel` answers one `buildChatModel` call. */
export type ScriptedModelResolver = (opts: BuildChatModelOptions) => ScriptedModel;

let resolve: ScriptedModelResolver | undefined;
const builds: BuildChatModelOptions[] = [];

/**
 * Bind the model every `buildChatModel` call hands back for the current
 * scenario — or a resolver that picks one per call — and forget the previous
 * scenario's build log. Called by the driver at `beginDeepAgentScenario`,
 * before the activity factory runs.
 */
export function bindScriptedModel(model: ScriptedModel | ScriptedModelResolver): void {
  resolve = typeof model === "function" ? model : () => model;
  builds.length = 0;
}

/** The `buildChatModel` requests the activity made in this scenario, in order. */
export function recordedModelBuilds(): readonly BuildChatModelOptions[] {
  return builds;
}

/**
 * The `provider:model` name deepagents places the build's harness profile by;
 * see the header. Throws for an id that would make a name of three parts.
 */
export function profileNameOf(provider: LlmProvider, apiModelId: string): string {
  if (apiModelId.includes(":")) {
    throw new Error(
      `scripted-model-module: model id "${apiModelId}" holds a colon, so "${provider}:${apiModelId}" ` +
        "would name no deepagents harness profile and the graph would lose Stigmer's",
    );
  }
  return `${provider}:${apiModelId}`;
}

/** The factory a test passes to `vi.mock(".../shared/model-client.js", ...)`. */
export function scriptedModelClientModule(): {
  buildChatModel: (opts: BuildChatModelOptions) => Promise<BuiltChatModel>;
} {
  return {
    buildChatModel: async (opts) => {
      if (!resolve) {
        throw new Error(
          "scripted-model-module: no ScriptedModel bound — call bindScriptedModel(model) " +
            "before constructing the activities",
        );
      }
      builds.push(opts);
      const provider = tryInferProvider(opts.modelName) ?? "anthropic";
      const apiModelId = stripProviderPrefix(opts.modelName);
      const model = resolve(opts).named(profileNameOf(provider, apiModelId), opts.callbacks);
      recordChatModelFacts(model, {
        provider,
        providerName: provider === "google" ? PROVIDER_GCP_GEMINI : provider,
        requestModel: opts.modelName,
        responseModel: apiModelId,
      });
      return { model, provider, apiModelId };
    },
  };
}
