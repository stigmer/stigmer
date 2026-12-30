// Verb-support matrix — which verbs each resource kind supports.
//
// This is CLI-specific policy (not stored in proto), and it is a PROMISE:
// `stigmer list types` prints it, the docs type tables are written from it,
// and the command layer gates on it before dispatch. The conformance test in
// registry.test.ts holds every promised apply/get/list/delete verb to an
// actual dispatch entry — and every dispatch entry back to a promise — so a
// verb listed here either works or fails CI. "Advertised but not
// implemented" (stigmer/stigmer#353) is a rejected state, not a backlog;
// verbs deliberately withheld pending a real ops story are recorded in
// stigmer/stigmer#354, not here.

import { ApiResourceKind } from "@stigmer/apis/ai/stigmer/commons/apiresource/apiresourcekind/api_resource_kind_pb";
import { Verb } from "./verbs.js";

export const VERB_SUPPORT: ReadonlyMap<
  ApiResourceKind,
  ReadonlySet<Verb>
> = new Map([
  [
    ApiResourceKind.organization,
    new Set<Verb>([Verb.Apply, Verb.Validate, Verb.Get, Verb.List, Verb.Delete]),
  ],
  [
    ApiResourceKind.agent,
    new Set<Verb>([
      Verb.Apply,
      Verb.Validate,
      Verb.Get,
      Verb.List,
      Verb.Delete,
      Verb.Run,
      Verb.Search,
    ]),
  ],
  [
    ApiResourceKind.skill,
    new Set<Verb>([Verb.Get, Verb.List, Verb.Delete, Verb.Push]),
  ],
  // A plugin is installed from its folder (`push plugin <dir>`, or `apply`
  // pointed at one); it is never authored as YAML, so no Validate/Apply of a
  // document — `validate -f <dir>` reads the folder through the plugin route.
  [
    ApiResourceKind.plugin,
    new Set<Verb>([Verb.Get, Verb.List, Verb.Delete, Verb.Push]),
  ],
  // An agent's evals are an evals/ folder pushed whole (`push eval <folder>
  // --agent <agent>`), never a YAML document; `get eval --agent` shows them
  // and their versions, and `download eval --agent` gets any version of the
  // folder back. Every agent keeps one set, reached through it and deleted
  // with it, so there is nothing to list or delete on its own.
  [
    ApiResourceKind.eval,
    new Set<Verb>([Verb.Get, Verb.Push, Verb.Download]),
  ],
  [ApiResourceKind.api_key, new Set<Verb>([Verb.Get, Verb.List, Verb.Delete])],
  // run is special — uses dedicated RunQueryController
  // RPCs, not the unified SearchService. delete maps to cancel.
  [
    ApiResourceKind.run,
    new Set<Verb>([Verb.Get, Verb.List, Verb.Delete, Verb.Download]),
  ],
  // IAM apps are configured declaratively; read/ops verbs are deliberately
  // not promised (never wired, no demand — stigmer/stigmer#354). To add one:
  // dispatch entry + this line, in the same change.
  [ApiResourceKind.federation_issuer, new Set<Verb>([Verb.Apply, Verb.Validate])],
  [ApiResourceKind.oauth_app, new Set<Verb>([Verb.Apply, Verb.Validate])],
  // A vault holds secrets, which never belong in a manifest file, so it has
  // no apply; entries change through the `stigmer vault` group, and no verb
  // ever prints a saved value.
  [
    ApiResourceKind.vault,
    new Set<Verb>([Verb.Get, Verb.List, Verb.Delete]),
  ],
  // A Slack or WhatsApp channel's provider install flow is console-driven and
  // cloud-only; a web channel's chat link is made and switched by `stigmer
  // channel link`, and any channel is paused by `stigmer channel disable`.
  // The generic verbs cover the declarative path (apply a manifest,
  // inspect, tear down) for every type.
  [
    ApiResourceKind.channel,
    new Set<Verb>([Verb.Apply, Verb.Validate, Verb.Get, Verb.List, Verb.Delete]),
  ],
  // Secret fields round-trip as ***REDACTED***; applying a fetched manifest
  // preserves the stored secrets (the OAuthApp marker convention).
  [
    ApiResourceKind.channel_app,
    new Set<Verb>([Verb.Apply, Verb.Validate, Verb.Get, Verb.List, Verb.Delete]),
  ],
  // Firing on its schedule is the platform's job (Temporal Schedules); the
  // generic verbs cover the declarative path, and get/list surface the state
  // the dedicated `stigmer routine` commands act on — spec.enabled (the
  // owner's switch) versus status.paused_reason (the platform's failure
  // latch). The kind's own acts are that group's subcommands, not verbs
  // here: `routine fire` starts it now with an optional note, `routine
  // history` lists who started each run and how it went, and `routine resume`
  // clears the platform's pause.
  [
    ApiResourceKind.routine,
    new Set<Verb>([Verb.Apply, Verb.Validate, Verb.Get, Verb.List, Verb.Delete]),
  ],
  // An Environment is a manifest like an agent: applied, read, listed and
  // deleted by the generic verbs (a delete is refused while an agent, a
  // routine or the organization's default names it). It has no act of its
  // own, so no `stigmer environment` group: its only other door is
  // `run --environment`, which names one for a new conversation.
  [
    ApiResourceKind.environment,
    new Set<Verb>([Verb.Apply, Verb.Validate, Verb.Get, Verb.List, Verb.Delete]),
  ],
  // Session list is served by its dedicated query RPC (a LIST_HANDLERS
  // entry); stigmer/stigmer#469 promoted it into the matrix after it shipped
  // working-but-unadvertised through a pre-gate bypass. `get session <id>`
  // reads one conversation by id, with its newest runs (stigmer/stigmer#2502).
  // delete remains deliberately unpromised until a real ops story exists
  // (stigmer/stigmer#354). `download session` writes what the
  // conversation's turns saved in their outputs folder, newest per path.
  [ApiResourceKind.session, new Set<Verb>([Verb.Apply, Verb.Validate, Verb.Get, Verb.List, Verb.Download])],
  // A File is uploaded once and named by its id; its bytes never change, so
  // there is nothing to apply. `list files` shows the Files kept for reuse
  // (those of no conversation), and `list files --session <id>` one
  // conversation's. Uploading is `stigmer file upload`, the one act no verb
  // here names.
  [
    ApiResourceKind.file,
    new Set<Verb>([Verb.Get, Verb.List, Verb.Delete, Verb.Download]),
  ],
  // A score is written by a person rating a run in the console or by the
  // platform's checks, never as a manifest, and is read by id; a run's
  // scores are listed by `stigmer runs scores <run-id>`.
  [ApiResourceKind.score, new Set<Verb>([Verb.Get])],
  // AI grading is switched on in the console's Quality tab, never as a
  // manifest, so an agent's YAML carries no grading criteria; the CLI reads
  // a scoring rule by id and deletes it to switch grading off.
  [ApiResourceKind.scoring_rule, new Set<Verb>([Verb.Get, Verb.Delete])],
  // An eval run is one run of test cases, started by `stigmer eval run`,
  // the agent's Quality tab (under Cases and Runs) or a plugin's Evals tab,
  // never applied from a manifest; the
  // CLI reads one by id and deletes it with its tries.
  [ApiResourceKind.eval_run, new Set<Verb>([Verb.Get, Verb.Delete])],
]);

export function verbsForKind(kind: ApiResourceKind): ReadonlySet<Verb> {
  return VERB_SUPPORT.get(kind) ?? new Set<Verb>();
}
