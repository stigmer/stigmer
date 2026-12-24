"use client";

/**
 * A channel card's version line: which version of the agent each new
 * conversation in the channel starts on, how the channel picks it, and
 * Change version for someone the server lets edit the channel (the card's
 * own `can_edit` answer). A tag no version holds is said with what it
 * means: every conversation there would be refused.
 *
 * @internal Not part of the public `@stigmer/react-sdk` API.
 */

import type { Channel } from "@stigmer/apis/ai/stigmer/agentic/channel/v1/api_pb";
import { Button } from "../button/Button.js";
import { channelPlace } from "../agent/where/places.js";
import type { NamedVersions } from "../agent/where/useNamedVersions.js";
import { VersionLine } from "../agent/where/WhereParts.js";

/** Props for {@link ChannelVersionRow}. */
export interface ChannelVersionRowProps {
  readonly channel: Channel;
  readonly versions: NamedVersions;
  /** Opens Change version; offered only with it and `canEdit`. */
  readonly onChangeVersion?: () => void;
  readonly canEdit: boolean;
}

/** The version line under a channel card's row (the module header). */
export function ChannelVersionRow({ channel, versions, onChangeVersion, canEdit }: ChannelVersionRowProps) {
  const name = channel.metadata?.name || channel.metadata?.slug || "this channel";
  return (
    <div className="stg:mt-3 stg:border-t stg:border-border stg:pt-3">
      <VersionLine
        place={channelPlace(channel)}
        named={versions}
        act={
          canEdit && onChangeVersion !== undefined ? (
            <Button variant="outline" size="xs" onClick={onChangeVersion} aria-label={`Change the version ${name} runs`}>
              Change version
            </Button>
          ) : undefined
        }
      />
    </div>
  );
}
