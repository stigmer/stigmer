"use client";

// One model provider as a card: whether it serves the organization and by
// what, the key's details where the key list is readable (Stigmer Cloud),
// where to get a key, the models it unlocks on each engine (left out on the
// launcher's key step, where only the key matters), and the one act
// the person looking can take. The act follows the server's report and who
// is looking, never a guess: an admin of an organization missing a key gets
// the form, a member the line naming who connects it, a laptop's runner the
// command that gives it a key, a server's runners the person who runs them,
// and a server that cannot see its runners nothing to do here.

import { useId, useState, type ReactNode } from "react";
import { cn } from "@stigmer/design-tokens";
import { timestampDate } from "@bufbuild/protobuf/wkt";
import { ProviderKeyCheck, type ProviderKey } from "@stigmer/apis/ai/stigmer/billing/providerkey/v1/api_pb";
import { ArrowUpRight } from "lucide-react";
import { Button } from "../../button/index.js";
import { ConfirmDialog } from "../../resource-detail/ConfirmDialog.js";
import { useConfirmAction } from "../../resource-detail/useConfirmAction.js";
import { CopyButton, useCopy } from "../../internal/CopyBlock.js";
import { CodeBlock } from "../../internal/CodeBlock.js";
import { UNSTYLED_LIST } from "../../internal/element-resets.js";
import { cardClasses } from "../../internal/surface/Card.js";
import { tagClasses } from "../../internal/surface/Tag.js";
import type { StatusPhase } from "../../resource-workbench/types.js";
import { StatusBadge } from "../../status/StatusBadge.js";
import { PROVIDER_KEY_PROVIDERS, useProviderKeyActions, type ProviderKeyProvider } from "../../billing/useProviderKeys.js";
import { HARNESS_META, HARNESS_OPTIONS } from "@stigmer/react-core/internal";
import { presentationOf } from "../provider-presentation.js";
import type { ModelReadiness, ProviderAvailability, ProviderReadiness } from "../readiness.js";
import { ProviderKeyForm } from "./ProviderKeyForm.js";
import { ProviderMark } from "./ProviderMark.js";

/**
 * A model's readiness with the name the registry gives it, and whether the
 * registry features it (its curated list, the one the model picker opens on).
 */
export type NamedModelReadiness = ModelReadiness & { readonly displayName: string; readonly featured?: boolean };

/**
 * What a card offers for its provider, from the server's report and who is
 * looking:
 *
 * - `served`: nothing to fix (an admin may still replace or remove an own key).
 * - `admin-form`: missing from the organization, and the person may manage
 *   its keys: the key form.
 * - `member-line`: missing from the organization, and the person may not:
 *   who connects it.
 * - `local-command`: missing from the runners of a server on this machine:
 *   the command that gives the runner its key.
 * - `runners-line`: missing from the runners of a server elsewhere: whoever
 *   runs them gives them one.
 * - `unknown`: the server cannot see its runners; the key is configured
 *   where the runner runs, and nothing is refused here.
 */
export type ProviderFace = "served" | "admin-form" | "member-line" | "local-command" | "runners-line" | "unknown";

/** Who is looking, for {@link providerFace}. */
export interface ProviderViewer {
  /** Whether the person may save and remove the organization's keys (`can_manage_billing`). */
  readonly canManage: boolean;
  /** Whether the server runs on this machine (the open-source edition's local mode). */
  readonly local: boolean;
  /**
   * The check of who may manage the organization's keys failed: neither the
   * form nor a member's line is offered, since either could be wrong. The
   * page says the failure with a retry.
   */
  readonly unconfirmed?: boolean;
}

/** The act a card offers for a provider in `availability`, for `viewer`. */
export function providerFace(availability: ProviderAvailability, viewer: ProviderViewer): ProviderFace {
  if (availability.state === "served") return "served";
  if (availability.state === "unknown") return "unknown";
  if (availability.scope === "runners") return viewer.local ? "local-command" : "runners-line";
  // Unknown who may connect it: no act, as for a provider the server cannot see.
  if (viewer.unconfirmed === true) return "unknown";
  return viewer.canManage ? "admin-form" : "member-line";
}

/**
 * Whether the person looking adds the key themselves: an admin through the
 * form, or a laptop's owner through the setup command. On these faces the
 * key is the reader's own, so the card says where to get one.
 */
export function keyingFace(face: ProviderFace): boolean {
  return face === "admin-form" || face === "local-command";
}

/** Whether the kit can save a key for `provider` (the key slots the contract names). */
export function isKeyProvider(provider: string): provider is ProviderKeyProvider {
  return (PROVIDER_KEY_PROVIDERS as readonly string[]).includes(provider);
}

/** Props for {@link ProviderCard}. */
export interface ProviderCardProps {
  readonly org: string;
  /** The organization's name, for the member's line and the removal's warning. */
  readonly orgName: string;
  readonly report: ProviderReadiness;
  /** The key that serves it, own or inherited, when the key list is readable (Stigmer Cloud). */
  readonly storedKey?: ProviderKey;
  /** The parent organization's name when its key serves; the report's own id otherwise. */
  readonly parentOrgName?: string;
  readonly viewer: ProviderViewer;
  /** The models this provider serves, every engine, with their names. */
  readonly models: readonly NamedModelReadiness[];
  /** Open with the key form showing, with no Cancel (the launcher's first step). */
  readonly initiallyEditing?: boolean;
  /**
   * Drawn as the one card that stands before a run (the launcher's key
   * step): more room, its name as a second-level heading, and no models
   * it unlocks, since the person there needs only the key; Models &
   * providers draws them.
   */
  readonly prominent?: boolean;
  /** Called after a key is saved or removed; the caller asks the server again. */
  readonly onChanged?: () => void;
  readonly className?: string;
}

/**
 * One model provider: whether it serves this organization, by what, where
 * to get a key, the models it unlocks on each engine, and the act the
 * person looking can take.
 *
 * @example
 * ```tsx
 * function ProviderCards() {
 *   const hub = useModelsHubData("acme");
 *   const models = hub.models ?? [];
 *   return hub.providers?.map((report) => (
 *     <ProviderCard
 *       key={report.provider}
 *       org={hub.org}
 *       orgName={hub.orgName}
 *       report={report}
 *       viewer={hub.viewer}
 *       models={models.filter((model) => model.provider === report.provider)}
 *     />
 *   ));
 * }
 * ```
 */
export function ProviderCard({
  org,
  orgName,
  report,
  storedKey,
  parentOrgName,
  viewer,
  models,
  initiallyEditing = false,
  prominent = false,
  onChanged,
  className,
}: ProviderCardProps) {
  const presentation = presentationOf(report.provider);
  const headingId = useId();
  const face = providerFace(report.availability, viewer);
  const keyProvider = isKeyProvider(report.provider) ? report.provider : null;
  const canEdit = face === "admin-form" && keyProvider !== null;
  // Until the person opens or closes the form, `initiallyEditing` decides,
  // once the permission check has said the form is theirs.
  const [editingChoice, setEditing] = useState<boolean | null>(null);
  const editing = editingChoice ?? (initiallyEditing && canEdit);
  const { confirmState, confirm, handleConfirm, handleCancel } = useConfirmAction();
  const actions = useProviderKeyActions();
  const { availability } = report;
  const served = availability.state === "served";
  const ownKey = served && availability.source === "organization" && storedKey !== undefined && storedKey.inheritedFromOrg === "";
  const canReplace = viewer.canManage && ownKey && keyProvider !== null;
  const Heading = prominent ? "h2" : "h3";

  // Removing asks in the dialog that does it: the dialog waits while the
  // server removes the key and says a refusal there, so the key is only
  // ever shown gone once it is.
  const askToRemove = async (provider: ProviderKeyProvider) => {
    const removed = await confirm({
      title: `Remove the ${presentation.name} key?`,
      description: `Runs that need ${presentation.name} are refused until a key serves ${orgName} again.`,
      confirmLabel: "Remove key",
      variant: "destructive",
      failureTitle: "Couldn't remove the key.",
      failureComfort: "The key is still connected.",
      action: () => actions.removeKey(org, provider).then(() => undefined),
    });
    if (removed) onChanged?.();
  };

  const showBody = editing || face !== "served";

  return (
    <article
      aria-labelledby={headingId}
      className={cn(cardClasses({ flush: true }), className)}
    >
      {/* The actions sit beside the name where there is room, and wrap to
          their own row below it on a phone, so the name never squeezes. */}
      <div className={cn("stg:flex stg:flex-wrap stg:items-start stg:gap-3", prominent ? "stg:p-5" : "stg:p-4")}>
        <div className="stg:flex stg:min-w-0 stg:flex-1 stg:basis-64 stg:items-start stg:gap-3">
          <ProviderMark provider={report.provider} served={served} />
          <div className="stg:min-w-0 stg:flex-1">
            <div className="stg:flex stg:flex-wrap stg:items-center stg:gap-x-2 stg:gap-y-1">
              <Heading id={headingId} className="stg:text-sm stg:font-semibold stg:text-foreground">
                {presentation.name}
              </Heading>
              <StateLabel availability={availability} local={viewer.local} parentOrgName={parentOrgName} />
            </div>
            <p className="stg:mt-0.5 stg:text-xs stg:text-muted-foreground">
              {detailLine(availability, storedKey, presentation.name, viewer.local, parentOrgName)}
            </p>
          </div>
        </div>
        {!editing && (canEdit || canReplace) && (
          <div className="stg:flex stg:shrink-0 stg:flex-wrap stg:gap-2">
            {canEdit && (
              <Button size="sm" onClick={() => setEditing(true)}>
                Connect {presentation.name}
              </Button>
            )}
            {canReplace && (
              <>
                <Button size="sm" variant="outline" onClick={() => setEditing(true)}>
                  Replace key
                </Button>
                <Button size="sm" variant="ghost" onClick={() => keyProvider !== null && void askToRemove(keyProvider)}>
                  Remove
                </Button>
              </>
            )}
          </div>
        )}
      </div>

      {showBody && (
        <div
          className={cn(
            "stg:flex stg:flex-col stg:gap-3 stg:border-t stg:border-border",
            prominent ? "stg:px-5 stg:py-4" : "stg:px-4 stg:py-3",
          )}
        >
          {editing && keyProvider !== null ? (
            <ProviderKeyForm
              org={org}
              provider={keyProvider}
              initialBaseUrl={ownKey ? (storedKey?.baseUrl ?? "") : ""}
              submitLabel={ownKey ? "Replace key" : `Connect ${presentation.name}`}
              onSaved={() => {
                setEditing(false);
                onChanged?.();
              }}
              onCancel={initiallyEditing ? undefined : () => setEditing(false)}
            />
          ) : (
            <ProviderAct face={face} provider={report.provider} orgName={orgName} />
          )}
          {/* Where to get a key, wherever this person can add one: beside
              the Connect button on Stigmer Cloud, and for the setup command
              on a laptop. The open form says it in its own row. */}
          {!(editing && keyProvider !== null) && keyingFace(face) && presentation.keysUrl !== null && (
            // A block around the link keeps its line.
            <div>
              <a
                href={presentation.keysUrl}
                target="_blank"
                rel="noreferrer"
                className="stg:inline-flex stg:items-center stg:gap-1 stg:text-xs stg:text-muted-foreground stg:hover:text-foreground"
              >
                Get a key at {presentation.keysUrlLabel}
                <ArrowUpRight aria-hidden className="stg:size-3" />
              </a>
            </div>
          )}
        </div>
      )}

      {!prominent && <Unlocks models={models} served={served} />}
      <ConfirmDialog state={confirmState} onConfirm={handleConfirm} onCancel={handleCancel} />
    </article>
  );
}

/** The provider's state in a few words, on the status pill: ready when it serves, grey when it does not or the server cannot see. */
function StateLabel({
  availability,
  local,
  parentOrgName,
}: {
  readonly availability: ProviderAvailability;
  readonly local: boolean;
  readonly parentOrgName: string | undefined;
}) {
  return <StatusBadge phase={STATE_PHASES[availability.state]} label={stateWords(availability, local, parentOrgName)} />;
}

/** The status pill's phase for each availability state. */
const STATE_PHASES: Readonly<Record<ProviderAvailability["state"], StatusPhase>> = {
  served: "ready",
  missing: "disabled",
  unknown: "pending",
};

/** What serves a provider, in the server's report. */
type ServedSource = Extract<ProviderAvailability, { readonly state: "served" }>["source"];

/** A served provider's state label, by what serves it; keyed by every source, so a new one cannot be left without words. */
const SERVED_WORDS: Readonly<Record<ServedSource, (served: { readonly local: boolean; readonly parentName: string }) => string>> = {
  organization: () => "Connected",
  parent: ({ parentName }) => `Connected through ${parentName || "the parent organization"}`,
  runners: ({ local }) => (local ? "Set on this machine" : "Set on this server's runners"),
};

/** The state label's words. */
export function stateWords(availability: ProviderAvailability, local: boolean, parentOrgName?: string): string {
  if (availability.state === "missing") return "Not connected";
  if (availability.state === "unknown") return "Configured where the runner runs";
  return SERVED_WORDS[availability.source]({ local, parentName: parentOrgName || availability.parentOrg });
}

/** What {@link ProviderAct} draws an act for. */
interface ActSubject {
  readonly name: string;
  readonly provider: string;
  readonly orgName: string;
}

/**
 * The act for a provider that does not serve, by who is looking; a provider
 * that serves, or one the server cannot see, offers none. Keyed by every
 * face, so a new one cannot be left without its act.
 */
const PROVIDER_ACTS: Readonly<Record<ProviderFace, ((subject: ActSubject) => ReactNode) | null>> = {
  "admin-form": ({ name, orgName }) => (
    <p className="stg:text-sm stg:text-foreground">
      Paste {/^[AEIOU]/.test(name) ? "an" : "a"} {name} API key, and every member of {orgName} can run these
      models. {name} bills {orgName} directly.
    </p>
  ),
  "member-line": ({ name, orgName }) => (
    <p className="stg:text-sm stg:text-foreground">
      An admin of {orgName} connects {name}. Ask one to add its key in Models &amp; providers, and these models
      are ready for everyone in {orgName}.
    </p>
  ),
  "local-command": ({ provider }) => <SetupCommand provider={provider} />,
  "runners-line": ({ name }) => (
    <p className="stg:text-sm stg:text-foreground">
      This server&apos;s runners have no {name} key; whoever runs them gives them one.
    </p>
  ),
  unknown: null,
  served: null,
};

/** The act for a provider that does not serve, by who is looking. */
function ProviderAct({ face, provider, orgName }: { readonly face: ProviderFace; readonly provider: string; readonly orgName: string }) {
  return PROVIDER_ACTS[face]?.({ name: presentationOf(provider).name, provider, orgName }) ?? null;
}

/** Props for {@link SetupCommand}. */
export interface SetupCommandProps {
  /** The server's name for the provider the runner needs a key for. */
  readonly provider: string;
}

/** How a person gives their own machine's runner a provider's key: the commands, with a Copy button. */
export function SetupCommand({ provider }: SetupCommandProps) {
  const setup = presentationOf(provider).runnerSetup;
  const commands = setup?.commands.join("\n") ?? "";
  const { copied, copy } = useCopy(commands);
  if (setup === null) {
    return (
      <p className="stg:text-sm stg:text-foreground">
        This machine&apos;s runner has no {presentationOf(provider).name} key.
      </p>
    );
  }
  return (
    <div className="stg:flex stg:flex-col stg:gap-1.5">
      <p className="stg:text-sm stg:text-foreground">{setup.lead}</p>
      <div className="stg:flex stg:items-start stg:gap-2 stg:rounded-md stg:border stg:border-border stg:bg-muted-subtle stg:px-3 stg:py-2">
        <CodeBlock className="stg:min-w-0 stg:flex-1">
          {commands}
        </CodeBlock>
        <CopyButton copied={copied} onCopy={copy} />
      </div>
    </div>
  );
}

/** How many models a card names per engine before it counts the rest. */
const MODELS_NAMED = 5;

/** Version numbers compare as numbers ("Sonnet 5.5" after "Sonnet 5", "4.10" after "4.9"). */
const BY_NAME = new Intl.Collator("en", { numeric: true, sensitivity: "base" });

/**
 * The order a card names a provider's models in, so the five it shows are
 * the ones a person adding a key came for (stigmer#3631): the registry's
 * featured models first, then the rest; within each, names in descending
 * order with their version numbers compared as numbers, so each family's
 * newest leads (Sonnet 5.5, Sonnet 5, Sonnet 4.6, then Opus 5.5, …). The
 * registry lists models alphabetically by id and carries no release date,
 * so a name's version is the newest-first signal it has. Pure.
 *
 * @internal
 */
export function unlocksOrder(models: readonly NamedModelReadiness[]): NamedModelReadiness[] {
  return [...models].sort(
    (a, b) => Number(b.featured === true) - Number(a.featured === true) || BY_NAME.compare(b.displayName, a.displayName),
  );
}

/** The models a provider unlocks, by engine. */
function Unlocks({
  models,
  served,
}: {
  readonly models: readonly NamedModelReadiness[];
  readonly served: boolean;
}) {
  const engines = HARNESS_OPTIONS.map((harness) => ({
    harness,
    models: unlocksOrder(models.filter((model) => model.harness === harness)),
  })).filter((engine) => engine.models.length > 0);
  if (engines.length === 0) return null;
  const named = MODELS_NAMED;
  return (
    <div className="stg:rounded-b-xl stg:border-t stg:border-border stg:bg-muted-faint stg:px-4 stg:py-3">
      <p className="stg:mb-2 stg:text-xs stg:font-medium stg:text-muted-foreground">
        {served ? "Ready to run" : "Unlocks"}
      </p>
      <dl className="stg:flex stg:flex-col stg:gap-1.5">
        {engines.map(({ harness, models: engineModels }) => (
          // On a phone the engine's name sits above its models, so the
          // models get the card's whole width.
          <div key={harness} className="stg:flex stg:flex-col stg:gap-1 stg:sm:flex-row stg:sm:items-baseline stg:sm:gap-3">
            <dt className="stg:shrink-0 stg:text-xs stg:text-muted-foreground stg:sm:w-24">{HARNESS_META[harness].label}</dt>
            <dd className="stg:m-0 stg:min-w-0 stg:flex-1">
              <ul className={cn(UNSTYLED_LIST, "stg:flex stg:flex-wrap stg:gap-1.5")}>
                {engineModels.slice(0, named).map((model) => (
                  <li
                    key={model.modelId}
                    className={cn(tagClasses(), !served && "stg:text-muted-foreground")}
                  >
                    {model.displayName}
                  </li>
                ))}
                {engineModels.length > named && (
                  <li className="stg:whitespace-nowrap stg:px-1 stg:py-0.5 stg:text-xs stg:text-muted-foreground">
                    and {engineModels.length - named} more
                  </li>
                )}
              </ul>
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

/** The check's words by its value; keyed by every value the contract names, so a new one in this build cannot be left without words. */
const CHECK_WORDS: Readonly<Record<ProviderKeyCheck, ((name: string) => string) | null>> = {
  [ProviderKeyCheck.checked]: (name) => `Checked with ${name}`,
  [ProviderKeyCheck.unchecked]: (name) => `Saved, not checked: ${name} did not answer`,
  [ProviderKeyCheck.provider_key_check_unspecified]: null,
};

/** The words for the save's check with the provider; nothing when the server says nothing. */
export function checkWords(check: ProviderKeyCheck, name: string): string | null {
  // A value newer than this build has no entry, and says nothing either.
  return CHECK_WORDS[check]?.(name) ?? null;
}

/** One line about how the provider serves, or does not serve, this organization. */
function detailLine(
  availability: ProviderAvailability,
  key: ProviderKey | undefined,
  name: string,
  local: boolean,
  parentOrgName: string | undefined,
): string {
  if (availability.state === "missing") {
    if (availability.scope === "organization") return `Runs that need ${name} are refused until a key is added.`;
    return local
      ? `Runs that need ${name} are refused until this machine's runner has a key.`
      : `Runs that need ${name} are refused until this server's runners have a key.`;
  }
  if (availability.state === "unknown") {
    return `This server cannot see its runners' settings: ${name} works if the runner has a key, and a run without one fails there.`;
  }
  if (availability.source === "runners") {
    return local ? `The runner on this machine reaches ${name}.` : `This server's runners reach ${name}.`;
  }
  const parent = parentOrgName || availability.parentOrg;
  if (key === undefined) {
    return availability.source === "parent"
      ? `${parent || "The parent organization"}'s key serves this organization.`
      : "This organization's own key serves it.";
  }
  const parts = [`Key ending in ${key.keyHint}`];
  if (key.inheritedFromOrg !== "") parts.push(`from ${parent || key.inheritedFromOrg} (parent organization)`);
  const checked = checkWords(key.check, name);
  if (checked !== null) parts.push(checked);
  if (key.baseUrl !== "") parts.push(`on ${endpointHost(key.baseUrl)}`);
  if (key.inheritedFromOrg === "" && key.updatedAt !== undefined) {
    const saver = key.savedBy?.displayName || key.savedBy?.email || "";
    parts.push(`saved ${formatDay(timestampDate(key.updatedAt))}${saver ? ` by ${saver}` : ""}`);
  }
  parts.push(key.lastUsedAt === undefined ? "not used yet" : `last used ${formatDay(timestampDate(key.lastUsedAt))}`);
  return parts.join(" · ");
}

function endpointHost(baseUrl: string): string {
  try {
    return new URL(baseUrl).host;
  } catch {
    return baseUrl;
  }
}

function formatDay(date: Date): string {
  return date.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
}
