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
    if (!asks) reportMissingKey(providerKeyRequired(error), error);
  }, [asks, error]);
  if (!asks) {
    return (
      <Notice tone="paused" role="alert" icon={ALERT_ICON} headline={END_USER_LINE} className={className} />
    );
  }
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

/** What a reader who cannot add a key reads: the drawn sentence, the same for an app's user and a chat link's guest. */
const END_USER_LINE = "This assistant can't answer yet: whoever runs it needs to add a model key.";

const reported = new Set<string>();

/**
 * Write the developer's words to the browser's console once per cause in a
 * page, as the kit reports a chat that could not start (`reportSetupFailure`):
 * the reader's notice says only that the assistant can't answer, so the
 * developer hears which organization lacks which key here.
 */
function reportMissingKey(required: ProviderKeyRequired | null, error: Error): void {
  const provider = required !== null && required.provider !== "" ? providerName(required.provider) : "model";
  const message =
    required !== null && required.org !== ""
      ? `the organization ${required.org} has no ${provider} key, so its agents cannot answer; an admin adds one in the console's Models & providers`
      : `a run was refused for a missing model key: ${getUserMessage(error)}`;
  if (reported.has(message)) return;
  reported.add(message);
  console.error(`Stigmer: ${message}`);
}
