import { useCallback, useMemo, type ReactNode } from "react";
import { useNavigate, useOutletContext, useParams } from "react-router-dom";
import {
  ConversationsWorkbench,
  ManageAccessButton,
  type ConversationIdentity,
  useActiveOrgId,
  useOrgSlugForId,
} from "@stigmer/react-sdk";
import { isDeletedReference } from "@stigmer/client";
import { ApiResourceKind } from "@stigmer/apis/ai/stigmer/commons/apiresource/apiresourcekind/api_resource_kind_pb";
import type { ConversationsOutletContext } from "./ConversationsArea";

/**
 * The `/conversations` routes' element, under the Conversations area: From
 * channels with the head the area hands it. Loaded on demand, so the
 * workbench stays out of the first bundle.
 */
export default function ChannelConversationsRoute() {
  const { listHeader } = useOutletContext<ConversationsOutletContext>();
  return <ChannelConversations listHeader={listHeader} />;
}

/**
 * Conversations' From channels half, the desktop twin of web's
 * `domain/conversations/ChannelConversations`: a thin shell over the SDK's
 * `ConversationsWorkbench`, with the area's column head drawn above its
 * list (`listHeader`). It owns only the router mapping
 * (`/conversations/:channelId/:key`), the CHANNEL access trigger mount
 * (participant grants are per channel, never per conversation), and the
 * header's channel link to the owning agent's Where it runs → Channels.
 */
export function ChannelConversations({ listHeader }: { readonly listHeader?: ReactNode }) {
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
          : // Back to this list, named, so the area does not choose again.
            "/conversations?list=channels",
      );
    },
    [navigate],
  );

  return (
    <div className="flex h-full min-h-0 flex-col">
      <ConversationsWorkbench
        org={org}
        selected={selected}
        onSelectionChange={handleSelectionChange}
        listHeader={listHeader}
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
