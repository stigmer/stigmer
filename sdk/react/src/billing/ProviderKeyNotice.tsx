"use client";

import { useEffect } from "react";
import { getUserMessage } from "@stigmer/client";
import { DEFAULT_MODELS_HUB_HREF, providerKeyRequired, type ProviderKeyRequired } from "./refusals.js";
import { ALERT_ICON, Notice } from "../internal/surface/Notice.js";
import { providerName } from "../models/provider-name.js";
import { asksForProviderKey, type SessionAudience } from "../session/audience.js";

export {
  DEFAULT_MODELS_HUB_HREF,
  PROVIDER_KEY_REQUIRED,
  providerKeyRequired,
  type ProviderKeyRequired,
} from "./refusals.js";

/** Props for {@link ProviderKeyNotice}. */
export interface ProviderKeyNoticeProps {
  /** The refusal: its message is the server's own copy, naming the provider, and the model when the run names one. */
  readonly error: Error;
  /** Where Models & providers is, in the host's routing. Defaults to {@link DEFAULT_MODELS_HUB_HREF}. */
  readonly modelsHubHref?: string;
  /**
   * Who reads the notice. The Console's people (`"integrator"`, the
   * default) are asked to add the key, with Open Models & providers. Anyone
   * else (an app's user, a chat link's guest, a reviewer) reads that the
   * assistant can't answer yet, with no link, and the developer reads the
   * cause once in the browser console (stigmer/stigmer#3633).
   *
   * @default "integrator"
   */
  readonly audience?: SessionAudience;
  /** Additional CSS class names. */
  readonly className?: string;
}

/**
 * Says a run was not started because nothing serves the provider it needs,
 * as the console's notice: the organization has no key for the provider
 * (or, where the refusal names no organization, the server's own words,
 * such as how a laptop's runner gets one), that the message stays in the
 * box, and Open Models & providers, in place of a bare refusal.
 *
 * @example
 * ```tsx
 * function RunError({ error }: { error: Error }) {
 *   if (providerKeyRequired(error) !== null) return <ProviderKeyNotice error={error} />;
 *   return <ErrorMessage error={error} />;
 * }
 * ```
 */
export function ProviderKeyNotice({
  error,
  modelsHubHref = DEFAULT_MODELS_HUB_HREF,
  audience = "integrator",
  className,
}: ProviderKeyNoticeProps) {
  const required = providerKeyRequired(error);
  const asks = asksForProviderKey(audience);
  useEffect(() => {
    if (!asks) reportToDeveloper(refusalCause(providerKeyRequired(error), error));
  }, [asks, error]);
  if (!asks) return <EndUserLine className={className} />;
  const provider = required !== null && required.provider !== "" ? providerName(required.provider) : "";
  const ofOrganization = required !== null && required.org !== "";
  return (
    <Notice
      tone="paused"
      role="alert"
      icon={ALERT_ICON}
      headline={ofOrganization ? `This organization has no ${provider === "" ? "model" : provider} key yet.` : getUserMessage(error)}
      act={{ label: "Open Models & providers", href: modelsHubHref }}
      actSize="xs"
      className={className}
    >
      <p className="stg:m-0">{ofOrganization ? "Add one on Models & providers, then send. Your message stays in the box." : "Your message stays in the box."}</p>
    </Notice>
  );
}

/** Props for {@link MissingKeyNotice}. */
export interface MissingKeyNoticeProps {
  /** Who lacks the key, for the developer's words: the organization, by its id, or the server's runners. */
  readonly holder: { readonly org: string } | "runners";
  /**
   * The provider the agent needs; empty when it cannot be told, and
   * `undefined` while the agent is still being read, which reports nothing yet.
   */
  readonly provider: string | undefined;
}

/**
 * The same sentence before anything is sent, for a launcher that already
 * knows nothing can run: an app's user reads it in the message box's place,
 * and the developer reads the missing provider once in the browser console
 * (stigmer/stigmer#4012).
 */
export function MissingKeyNotice({ holder, provider }: MissingKeyNoticeProps) {
  const cause = provider === undefined ? null : missingKeyCause(holder, provider);
  useEffect(() => {
    if (cause !== null) reportToDeveloper(cause);
  }, [cause]);
  return <EndUserLine />;
}

/** What a reader who cannot add a key reads: the drawn sentence, the same for an app's user and a chat link's guest. */
function EndUserLine({ className }: { readonly className?: string }) {
  return (
    <Notice
      tone="paused"
      role="alert"
      icon={ALERT_ICON}
      headline="This assistant can't answer yet: whoever runs it needs to add a model key."
      className={className}
    />
  );
}

const reported = new Set<string>();

/** The developer's words for a refused run: the missing key where the refusal names its organization, else the server's own copy. */
function refusalCause(required: ProviderKeyRequired | null, error: Error): string {
  return required !== null && required.org !== ""
    ? missingKeyCause({ org: required.org }, required.provider)
    : `a run was refused for a missing model key: ${getUserMessage(error)}`;
}

/** The developer's words for a missing key: who lacks it, for which provider, and who adds it. */
function missingKeyCause(holder: MissingKeyNoticeProps["holder"], provider: string): string {
  const key = `${provider === "" ? "model" : providerName(provider)} key`;
  return holder === "runners"
    ? `this server's runners have no ${key}, so its agents cannot answer; whoever runs them configures one`
    : `the organization ${holder.org} has no ${key}, so its agents cannot answer; an admin adds one in the console's Models & providers`;
}

/**
 * Write the developer's words to the browser's console once per cause in a
 * page, as the kit reports a chat that could not start (`reportSetupFailure`):
 * the reader's notice says only that the assistant can't answer, so the
 * developer hears who lacks which key here.
 */
function reportToDeveloper(message: string): void {
  if (reported.has(message)) return;
  reported.add(message);
  console.error(`Stigmer: ${message}`);
}
