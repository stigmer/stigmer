"use client";

import { ArrowLeft } from "lucide-react";
import { FieldError } from "../internal/form/index.js";
import { type FormEvent, useCallback, useId, useMemo, useState } from "react";
import { cn } from "@stigmer/design-tokens";
import { buildChannelAppProto } from "@stigmer/client";
import { maskedEdit, saveErrorMessage } from "@stigmer/react-core/internal";
import type { ChannelApp } from "@stigmer/apis/ai/stigmer/agentic/channelapp/v1/api_pb";
import { usePublicBaseUrl } from "../public-base-url-context.js";
import { useUpdateChannelApp } from "./useUpdateChannelApp.js";
import { useDeleteChannelApp } from "./useDeleteChannelApp.js";
import type { ChannelAppCreateHandoff } from "./CreateChannelAppForm.js";
import {
  buildSlackChannelAppManifest,
  slackChannelAppRedirectUrl,
  slackChannelAppWebhookUrl,
} from "./slackAppSetup.js";
import {
  WHATSAPP_CHANNEL_APP_WEBHOOK_FIELDS,
  whatsappChannelAppWebhookUrl,
} from "./whatsappAppSetup.js";
import { CopyBlock } from "../internal/CopyBlock.js";
import { CopyRow, FormField, UnknownAddressRow } from "./internal.js";
import { PermissionGate } from "../grant/PermissionGate.js";
import { SpinnerIcon } from "../internal/SpinnerIcon.js";
import { ResourceSlugField } from "../resource-detail/RenameSlugField.js";
import { Button } from "../button/Button.js";
import { Section } from "../resource-detail/Section.js";
import { ConfirmDialog } from "../resource-detail/ConfirmDialog.js";
import { useConfirmAction } from "../resource-detail/useConfirmAction.js";

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/** Props for {@link ChannelAppDetailPanel}. */
export interface ChannelAppDetailPanelProps {
  /** The channel app to display and edit (secret fields arrive redacted). */
  readonly channelApp: ChannelApp;
  /**
   * Console origin used to derive the OAuth redirect URL shown in the
   * Slack setup guidance. Defaults to the current window's origin.
   */
  readonly consoleOrigin?: string;
  /**
   * Once-visible values threaded from the create flow (in memory only).
   * The WhatsApp verify token is entered at registration but answers
   * redacted from then on, and phase-two setup needs it *together with*
   * the webhook URL that only exists now — this handoff lets the panel
   * show both, exactly once. Absent on a later visit, the token renders
   * redacted (rotate to get a fresh one).
   */
  readonly createHandoff?: ChannelAppCreateHandoff;
  /** Fired with the updated app after a successful save. */
  readonly onUpdated?: (app: ChannelApp) => void;
  /** Fired after the app is deleted. */
  readonly onDeleted?: () => void;
  /** Fired when the user navigates back to the list. */
  readonly onBack?: () => void;
  /** Additional CSS class names for the root container. */
  readonly className?: string;
  /**
   * Draw the app's name and id as the panel's heading. `true` (the default)
   * where the panel stands alone; `false` where the page's own title
   * already names the app (the settings page while one is open).
   */
  readonly showName?: boolean;
}

/**
 * Detail view for one {@link ChannelApp}: the "finish setup at the
 * provider" values — phase two of the two-phase setup — plus credential
 * rotation and deletion.
 *
 * Provider-shaped bodies on a shared frame: a Slack app shows its
 * events webhook URL, OAuth redirect URL, and completed manifest; a
 * Meta (WhatsApp) app shows its webhook URL and verify token (no
 * manifest — Meta has no equivalent, so the guidance is a checklist).
 *
 * Secret fields are prefilled with the redaction marker; leaving them
 * untouched preserves the stored values (rotate one secret without
 * re-entering the others). Deletion is refused server-side while any
 * channel still installs through this app.
 *
 * The credentials form is offered to a caller who may edit the app
 * (`can_edit`), and the slug field (rename) and the deletion section to
 * one who may delete it (`can_delete`): the organization's admins. A
 * rename fires `onUpdated` with the renamed app; its webhook URLs name its
 * id, so nothing registered with the provider changes. Someone granted viewer on an
 * app sees its setup values with no actions.
 */
export function ChannelAppDetailPanel({
  channelApp,
  consoleOrigin,
  createHandoff,
  onUpdated,
  onDeleted,
  onBack,
  className,
  showName = true,
}: ChannelAppDetailPanelProps) {
  const { deleteApp } = useDeleteChannelApp();
  const { confirmState, confirm, handleConfirm, handleCancel } = useConfirmAction();

  const appId = channelApp.metadata?.id ?? "";
  const name = channelApp.metadata?.name ?? "";
  const providerCase = channelApp.spec?.providerConfig?.case;

  const askToDelete = useCallback(async () => {
    const label = name || "this channel app";
    const deleted = await confirm({
      title: `Delete ${label}?`,
      description: "Disconnect every channel that installs through it first; the server refuses while one still does.",
      confirmLabel: "Delete app",
      variant: "destructive",
      action: async () => {
        await deleteApp(appId);
      },
      failureTitle: `Couldn't delete ${label}.`,
    });
    if (deleted) onDeleted?.();
  }, [confirm, deleteApp, appId, name, onDeleted]);

  return (
    <div className={cn("stg:flex stg:flex-col stg:gap-4", className)}>
      <div className="stg:flex stg:items-center stg:justify-between">
        {showName ? (
          <div className="stg:min-w-0">
            <h3 className="stg:truncate stg:text-sm stg:font-semibold stg:text-foreground">{name}</h3>
            <p className="stg:font-mono stg:text-xs stg:text-muted-foreground">{appId}</p>
          </div>
        ) : (
          <span />
        )}
        {onBack && (
          <Button variant="ghost" size="xs" icon={<ArrowLeft className="stg:size-3" aria-hidden="true" />} onClick={onBack}>
            Back
          </Button>
        )}
      </div>

      <ResourceSlugField
        kind="channel_app"
        resourceId={appId || null}
        currentSlug={channelApp.metadata?.slug ?? ""}
        onRenamed={(renamed) => onUpdated?.(renamed as ChannelApp)}
        className="stg:max-w-md"
      />

      {providerCase === "slack" ? (
        <SlackAppDetail
          channelApp={channelApp}
          consoleOrigin={consoleOrigin}
          onUpdated={onUpdated}
        />
      ) : providerCase === "whatsapp" ? (
        <WhatsAppAppDetail
          channelApp={channelApp}
          createHandoff={createHandoff}
          onUpdated={onUpdated}
        />
      ) : null}

      {/* Deletion */}
      <PermissionGate
        fail="closed"
        resource={{ kind: "channel_app", id: appId }}
        relation="can_delete"
      >
        <Section title="Delete this app">
          <div className="stg:flex stg:flex-wrap stg:items-center stg:justify-between stg:gap-3">
            <p className="stg:m-0 stg:text-sm stg:text-muted-foreground">
              Disconnect every channel that installs through it first.
            </p>
            <Button variant="outline" size="sm" onClick={() => void askToDelete()}>
              Delete app
            </Button>
          </div>
        </Section>
      </PermissionGate>
      <ConfirmDialog state={confirmState} onConfirm={handleConfirm} onCancel={handleCancel} />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Slack — finish setup in Slack + credential rotation
// ---------------------------------------------------------------------------

function SlackAppDetail({
  channelApp,
  consoleOrigin,
  onUpdated,
}: {
  readonly channelApp: ChannelApp;
  readonly consoleOrigin?: string;
  readonly onUpdated?: (app: ChannelApp) => void;
}) {
  const baseId = useId();
  const publicBaseUrl = usePublicBaseUrl();
  const { update, isUpdating, error: updateError, clearError } = useUpdateChannelApp();

  const slack = channelApp.spec?.providerConfig?.case === "slack"
    ? channelApp.spec.providerConfig.value
    : undefined;

  const [clientId, setClientId] = useState(slack?.clientId ?? "");
  const [clientSecret, setClientSecret] = useState(slack?.clientSecret ?? "");
  const [signingSecret, setSigningSecret] = useState(slack?.signingSecret ?? "");

  const appId = channelApp.metadata?.id ?? "";
  const name = channelApp.metadata?.name ?? "";

  // `undefined` while the server's public address is unknown: the row
  // says so, and the manifest leaves out its event subscriptions.
  const webhookUrl = useMemo(
    () =>
      publicBaseUrl === null
        ? undefined
        : slackChannelAppWebhookUrl(publicBaseUrl, appId),
    [publicBaseUrl, appId],
  );
  const redirectUrl = useMemo(
    () => slackChannelAppRedirectUrl(consoleOrigin),
    [consoleOrigin],
  );
  const manifest = useMemo(
    () => buildSlackChannelAppManifest({ name, redirectUrl, webhookUrl }),
    [name, redirectUrl, webhookUrl],
  );

  const canSave =
    clientId.trim() !== "" &&
    clientSecret.trim() !== "" &&
    signingSecret.trim() !== "" &&
    !isUpdating;

  const handleSave = useCallback(
    async (e: FormEvent) => {
      e.preventDefault();
      if (!canSave) return;

      clearError();
      try {
        // The update names the slack arm this form owns; the app's other
        // fields keep their stored values.
        const { resource, paths } = maskedEdit(channelApp, buildChannelAppProto, {
          slack: {
            clientId: clientId.trim(),
            // The redaction marker means "keep the stored value" — the
            // server preserves per field.
            clientSecret: clientSecret.trim(),
            signingSecret: signingSecret.trim(),
          },
        });
        const updated = await update(resource, paths);
        onUpdated?.(updated);
      } catch {
        // error state is managed by useUpdateChannelApp
      }
    },
    [canSave, clearError, update, channelApp, clientId, clientSecret, signingSecret, onUpdated],
  );

  return (
    <>
      {/* Finish setup: the per-app webhook URL only exists after creation */}
      <Section title="Finish setup in Slack">
        <div className="stg:flex stg:flex-col stg:gap-3">
        <p className="stg:text-xs stg:text-muted-foreground">
          On the app&apos;s <span className="stg:font-medium">Event
          Subscriptions</span> page, enable events and set the request URL
          below (Slack verifies it immediately). The completed manifest is
          also available for review or re-paste.
        </p>
        {webhookUrl !== undefined ? (
          <CopyRow
            label="Events request URL"
            value={webhookUrl}
            copyTargetId="stgm-chapp-webhook-copy"
          />
        ) : (
          <UnknownAddressRow label="Events request URL" subject="the events request URL" />
        )}
        <CopyRow label="OAuth redirect URL" value={redirectUrl} />
        <CopyBlock label="Completed app manifest" value={manifest} />
      </div>
      </Section>

      {/* Credential rotation */}
      <PermissionGate
        fail="closed"
        resource={{ kind: "channel_app", id: appId }}
        relation="can_edit"
      >
        <Section title="Credentials">
          <form onSubmit={handleSave} className="stg:flex stg:flex-col stg:gap-3" aria-label="Credentials">
          <p className="stg:m-0 stg:text-xs stg:text-muted-foreground">
            Secrets show as <code className="stg:font-mono">***REDACTED***</code>;
            leave a field untouched to keep its stored value, or paste a new
            one to rotate it.
          </p>

          <FormField
            id={`${baseId}-client-id`}
            label="Client ID"
            value={clientId}
            onChange={setClientId}
            placeholder="1234567890.0987654321"
            disabled={isUpdating}
            required
          />
          <FormField
            id={`${baseId}-client-secret`}
            label="Client secret"
            value={clientSecret}
            onChange={setClientSecret}
            placeholder="Client secret"
            type="password"
            disabled={isUpdating}
            required
          />
          <FormField
            id={`${baseId}-signing-secret`}
            label="Signing secret"
            value={signingSecret}
            onChange={setSigningSecret}
            placeholder="Signing secret"
            type="password"
            disabled={isUpdating}
            required
          />

          {updateError && (
            <FieldError>
              {saveErrorMessage(updateError, "channel app")}
            </FieldError>
          )}

          <Button type="submit" size="sm" className="stg:self-start" disabled={!canSave} icon={isUpdating ? <SpinnerIcon size={14} /> : undefined}>
            Save credentials
          </Button>
        </form>
        </Section>
      </PermissionGate>
    </>
  );
}

// ---------------------------------------------------------------------------
// WhatsApp — finish setup in Meta + credential rotation
// ---------------------------------------------------------------------------

function WhatsAppAppDetail({
  channelApp,
  createHandoff,
  onUpdated,
}: {
  readonly channelApp: ChannelApp;
  readonly createHandoff?: ChannelAppCreateHandoff;
  readonly onUpdated?: (app: ChannelApp) => void;
}) {
  const baseId = useId();
  const publicBaseUrl = usePublicBaseUrl();
  const { update, isUpdating, error: updateError, clearError } = useUpdateChannelApp();

  const whatsapp = channelApp.spec?.providerConfig?.case === "whatsapp"
    ? channelApp.spec.providerConfig.value
    : undefined;

  const [metaAppId, setMetaAppId] = useState(whatsapp?.appId ?? "");
  const [appSecret, setAppSecret] = useState(whatsapp?.appSecret ?? "");
  const [accessToken, setAccessToken] = useState(whatsapp?.accessToken ?? "");
  const [verifyToken, setVerifyToken] = useState(whatsapp?.verifyToken ?? "");

  const appId = channelApp.metadata?.id ?? "";
  const name = channelApp.metadata?.name ?? "";

  // `undefined` while the server's public address is unknown: the row says so.
  const webhookUrl = useMemo(
    () =>
      publicBaseUrl === null
        ? undefined
        : whatsappChannelAppWebhookUrl(publicBaseUrl, appId),
    [publicBaseUrl, appId],
  );

  const canSave =
    metaAppId.trim() !== "" &&
    appSecret.trim() !== "" &&
    accessToken.trim() !== "" &&
    verifyToken.trim() !== "" &&
    !isUpdating;

  const handleSave = useCallback(
    async (e: FormEvent) => {
      e.preventDefault();
      if (!canSave) return;

      clearError();
      try {
        // The update names the whatsapp arm this form owns; the app's other
        // fields keep their stored values.
        const { resource, paths } = maskedEdit(channelApp, buildChannelAppProto, {
          whatsapp: {
            appId: metaAppId.trim(),
            // The redaction marker means "keep the stored value" — the
            // server preserves per field.
            appSecret: appSecret.trim(),
            accessToken: accessToken.trim(),
            verifyToken: verifyToken.trim(),
          },
        });
        const updated = await update(resource, paths);
        onUpdated?.(updated);
      } catch {
        // error state is managed by useUpdateChannelApp
      }
    },
    [canSave, clearError, update, channelApp, metaAppId, appSecret, accessToken, verifyToken, onUpdated],
  );

  return (
    <>
      {/* Finish setup: the per-app webhook URL only exists after creation,
          and the verify token is only visible in the create handoff. */}
      <Section title="Finish setup in Meta">
        <div className="stg:flex stg:flex-col stg:gap-3">
        <p className="stg:text-xs stg:text-muted-foreground">
          In the app&apos;s dashboard, open{" "}
          <span className="stg:font-medium">Use cases → Customize → Production
          setup → Configure Webhooks</span>, set the callback URL and verify
          token below, click <span className="stg:font-medium">Verify and save</span>{" "}
          (Meta verifies immediately), then subscribe to the{" "}
          <span className="stg:font-medium">
            {WHATSAPP_CHANNEL_APP_WEBHOOK_FIELDS.join(", ")}
          </span>{" "}
          webhook field.
        </p>
        {webhookUrl !== undefined ? (
          <CopyRow
            label="Callback URL"
            value={webhookUrl}
            copyTargetId="stgm-chapp-webhook-copy"
          />
        ) : (
          <UnknownAddressRow label="Callback URL" subject="the callback URL" />
        )}
        {createHandoff?.verifyToken ? (
          <CopyRow
            label="Verify token"
            value={createHandoff.verifyToken}
            copyTargetId="stgm-chapp-verify-token-copy"
          />
        ) : (
          <div className="stg:flex stg:flex-col stg:gap-1">
            <p className="stg:text-xs stg:font-medium stg:text-foreground">Verify token</p>
            <p className="stg:text-xs stg:text-muted-foreground">
              Shown once at registration. If you no longer have it, paste a
              new one below and update Meta&apos;s webhook configuration to
              match.
            </p>
          </div>
        )}
      </div>
      </Section>

      {/* Credential rotation */}
      <PermissionGate
        fail="closed"
        resource={{ kind: "channel_app", id: appId }}
        relation="can_edit"
      >
        <Section title="Credentials">
          <form onSubmit={handleSave} className="stg:flex stg:flex-col stg:gap-3" aria-label="Credentials">
          <p className="stg:m-0 stg:text-xs stg:text-muted-foreground">
            Secrets show as <code className="stg:font-mono">***REDACTED***</code>;
            leave a field untouched to keep its stored value, or paste a new
            one to rotate it.
          </p>

          <FormField
            id={`${baseId}-app-id`}
            label="App ID"
            value={metaAppId}
            onChange={setMetaAppId}
            placeholder="1234567890123456"
            disabled={isUpdating}
            required
          />
          <FormField
            id={`${baseId}-app-secret`}
            label="App secret"
            value={appSecret}
            onChange={setAppSecret}
            placeholder="App secret"
            type="password"
            disabled={isUpdating}
            required
          />
          <FormField
            id={`${baseId}-access-token`}
            label="Access token"
            value={accessToken}
            onChange={setAccessToken}
            placeholder="Long-lived system-user access token"
            type="password"
            disabled={isUpdating}
            required
          />
          <FormField
            id={`${baseId}-verify-token`}
            label="Verify token"
            value={verifyToken}
            onChange={setVerifyToken}
            placeholder="Verify token"
            type="password"
            hint="Rotating it? Update Meta's webhook configuration to the same value."
            disabled={isUpdating}
            required
          />

          {updateError && (
            <FieldError>
              {saveErrorMessage(updateError, "channel app")}
            </FieldError>
          )}

          <Button type="submit" size="sm" className="stg:self-start" disabled={!canSave} icon={isUpdating ? <SpinnerIcon size={14} /> : undefined}>
            Save credentials
          </Button>
        </form>
        </Section>
      </PermissionGate>
    </>
  );
}
