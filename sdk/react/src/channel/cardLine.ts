/**
 * A channel card's one line under its name: who the channel is for, then
 * who made it and when ("Acme's members who have the link · made by Ada
 * Lovelace, May 2"). The row above already says the channel's kind, so
 * the line doesn't repeat it. Who made it is the kit's maker rule
 * (`makerName`); with no maker the line says only when ("made May 2").
 *
 * @internal Not part of the public `@stigmer/react-sdk` API.
 */

import { timestampDate } from "@bufbuild/protobuf/wkt";
import type { Channel } from "@stigmer/apis/ai/stigmer/agentic/channel/v1/api_pb";
import type { DeploymentMode } from "@stigmer/client";
import type { ChatLinkAudience } from "../chat-link/webChannelDraft.js";
import { formatDay } from "../internal/format-date.js";
import { makerName } from "../internal/maker-name.js";

/** "made by Ada Lovelace, May 2", "made May 2", "made by Ada Lovelace", or "" when the channel carries neither. */
export function madeWords(channel: Channel, now?: Date): string {
  const audit = channel.status?.audit?.specAudit;
  const maker = makerName(audit?.createdBy);
  const day = audit?.createdAt !== undefined ? formatDay(timestampDate(audit.createdAt), now !== undefined ? { now } : {}) : "";
  if (maker !== "" && day !== "") return `made by ${maker}, ${day}`;
  if (maker !== "") return `made by ${maker}`;
  return day !== "" ? `made ${day}` : "";
}

/** The parts that are said, joined by " · ", the first word capitalised as a line's start. */
export function cardLine(...parts: readonly string[]): string {
  const line = parts.filter((part) => part !== "").join(" \u00b7 ");
  return line.charAt(0).toUpperCase() + line.slice(1);
}

/**
 * Who a chat link is for: "Acme's members who have the link" (the
 * organization's name when the page knows it), "people signed in to this
 * server" on the open-source edition, where every member is, or "anyone
 * with the link".
 */
export function chatLinkFor(audience: ChatLinkAudience, mode: DeploymentMode, orgName: string): string {
  if (audience !== "org") return "anyone with the link";
  if (mode === "local") return "people signed in to this server";
  return `${orgName !== "" ? `${orgName}\u2019s` : "the organization\u2019s"} members who have the link`;
}

/**
 * Who a connected Slack or WhatsApp channel is for: the Slack workspace
 * ("Acme's workspace"; Stigmer connects a whole workspace, not one of its
 * channels) or the WhatsApp number with its verified name, then the
 * serving app when it is the organization's own (", through Ledger bot").
 * The platform's Stigmer app goes unsaid. `""` while it isn't connected:
 * the card then says why in its own sentence.
 */
export function vendorChannelFor(channel: Channel, servingApp: string | null): string {
  const through = servingApp !== null ? `, through ${servingApp}` : "";
  const status = channel.status?.typeStatus;
  switch (channel.spec?.type?.case) {
    case "slack": {
      const team = status?.case === "slack" ? status.value.teamName : "";
      return `${team !== "" ? `${team}\u2019s workspace` : "its Slack workspace"}${through}`;
    }
    case "whatsapp": {
      const number = status?.case === "whatsapp" ? status.value.displayPhoneNumber || status.value.phoneNumberId : "";
      const named = status?.case === "whatsapp" && status.value.verifiedName !== "" ? ` (${status.value.verifiedName})` : "";
      return `${number !== "" ? `${number}${named}` : "its WhatsApp number"}${through}`;
    }
    default:
      return "";
  }
}
