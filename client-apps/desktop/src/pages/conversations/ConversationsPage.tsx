import { useCallback, useMemo } from "react";
import { useNavigate, useParams } from "react-router-dom";
import {
  ConversationsWorkbench,
  PageHeader,
  ManageAccessButton,
  type ConversationIdentity,
  useActiveOrgId,
  useOrgSlugForId,
} from "@stigmer/react-sdk";
import { isDeletedReference } from "@stigmer/client";
import { ApiResourceKind } from "@stigmer/apis/ai/stigmer/commons/apiresource/apiresourcekind/api_resource_kind_pb";

/**
 * The Conversations area — the desktop twin of web's
 * `domain/conversations/ConversationsPage`: a
 * thin shell over the SDK's `ConversationsWorkbench`, owning only the
 * router mapping (`/conversations/:channelId/:key`), the CHANNEL access
 * trigger mount (participant grants are per channel, never per
 * conversation), and the header's channel link to
 * the owning agent's Where it runs → Channels.
 */
export default function ConversationsPage() {
  const org = useActiveOrgId();
  const slugForOrg = useOrgSlugForId();
  const navigate = useNavigate();
  const { channelId, key } = useParams<{ channelId: string; key: string }>();

  const selected = useMemo<ConversationIdentity | null>(
    () =>
      channelId && key
        ? {
            channelId: decodeURIComponent(channelId),
            conversationKey: decodeURIComponent(key),
          }
        : null,
    [channelId, key],
  );

  const handleSelectionChange = useCallback(
    (selection: ConversationIdentity | null) => {
      navigate(
        selection
          ? `/conversations/${encodeURIComponent(selection.channelId)}/${encodeURIComponent(selection.conversationKey)}`
          : "/conversations",
      );
    },
    [navigate],
  );

  return (
    <div className="flex h-full min-h-0 flex-col">
      <PageHeader
        className="border-b border-border px-4 py-4 sm:px-6"
        headingLevel={1}
        title="Conversations"
        description="Your customers' chats on Slack, WhatsApp and your chat links. Step in when one asks for a person."
      />
      <ConversationsWorkbench
        org={org}
        selected={selected}
        onSelectionChange={handleSelectionChange}
        headerAccessory={
          selected
            ? ({ channel }) => (
                <ManageAccessButton
                  resource={{
                    kind: ApiResourceKind.channel,
                    kindString: "channel",
                    id: selected.channelId,
                    org,
                    // The dialog's subtitle names the channel — the
                    // scope every grant covers.
                    name: channel?.metadata?.name || channel?.metadata?.slug,
                  }}
                  label="Channel access"
                />
              )
            : undefined
        }
        // A plain-anchor hash URL, the sessionHref convention: the hash
        // router picks it up without a reload. The agent page opens on
        // its default tab (desktop reads no ?tab= param yet); Channels
        // is one click away there.
        channelHref={(channel) =>
          // An agent deleted since the channel was made has no slug and
          // no page: the channel links nowhere.
          channel.spec?.agentRef && !isDeletedReference(channel.spec.agentRef)
            ? `#/library/agents/${slugForOrg(channel.spec.agentRef.org || org)}/${channel.spec.agentRef.slug}?tab=channels`
            : null
        }
      />
    </div>
  );
}
