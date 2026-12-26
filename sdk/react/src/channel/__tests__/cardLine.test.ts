// cardLine: the words a channel card's line is made of. Pins who made a
// channel and when (both, either, or nothing to say), that the line says
// only the parts it has and starts with a capital, who a chat link is for on
// each edition and audience, and who a Slack or WhatsApp channel is for:
// the workspace or the number by name once connected, the platform's words
// before, the organization's own serving app after, and nothing for a kind
// that isn't a vendor's.

import { describe, it, expect } from "vitest";
import { create } from "@bufbuild/protobuf";
import { timestampFromDate } from "@bufbuild/protobuf/wkt";
import {
  ChannelSchema,
  type Channel,
} from "@stigmer/apis/ai/stigmer/agentic/channel/v1/api_pb";
import {
  cardLine,
  chatLinkFor,
  madeWords,
  vendorChannelFor,
} from "../cardLine";

const NOW = new Date("2026-07-20T11:00:00Z");
const MAY_2 = timestampFromDate(new Date("2026-05-02T09:00:00Z"));

function made(
  createdBy?: { displayName?: string; email?: string },
  createdAt = MAY_2,
): Channel {
  return create(ChannelSchema, {
    status: {
      audit: {
        specAudit: {
          ...(createdBy !== undefined ? { createdBy } : {}),
          ...(createdAt !== undefined ? { createdAt } : {}),
        },
      },
    },
  });
}

describe("madeWords", () => {
  it("names the maker and the day", () => {
    expect(madeWords(made({ displayName: "Ada Lovelace" }), NOW)).toBe(
      "made by Ada Lovelace, May 2",
    );
  });

  it("names the maker by email when they have no name", () => {
    expect(madeWords(made({ email: "ada@acme.test" }), NOW)).toBe(
      "made by ada@acme.test, May 2",
    );
  });

  it("says only the day when the maker is gone", () => {
    expect(madeWords(made({}), NOW)).toBe("made May 2");
  });

  it("says only the maker when there is no day", () => {
    const channel = create(ChannelSchema, {
      status: {
        audit: { specAudit: { createdBy: { displayName: "Ada Lovelace" } } },
      },
    });
    expect(madeWords(channel, NOW)).toBe("made by Ada Lovelace");
  });

  it("says nothing for a channel with no audit", () => {
    expect(madeWords(create(ChannelSchema, {}))).toBe("");
  });
});

describe("cardLine", () => {
  it("joins the parts it has with a middle dot and starts with a capital", () => {
    expect(cardLine("anyone with the link", "", "made May 2")).toBe(
      "Anyone with the link \u00b7 made May 2",
    );
  });

  it("is empty when no part is said", () => {
    expect(cardLine("", "")).toBe("");
  });
});

describe("chatLinkFor", () => {
  it("says anyone with the link for a public link, on every edition", () => {
    expect(chatLinkFor("public", "cloud", "Acme")).toBe("anyone with the link");
    expect(chatLinkFor("public", "local", "")).toBe("anyone with the link");
  });

  it("says people signed in to this server for a members' link on the open-source edition", () => {
    expect(chatLinkFor("org", "local", "Acme")).toBe(
      "people signed in to this server",
    );
  });

  it("names the organization's members, or the organization's when its name isn't known", () => {
    expect(chatLinkFor("org", "cloud", "Acme")).toBe(
      "Acme\u2019s members who have the link",
    );
    expect(chatLinkFor("org", "cloud", "")).toBe(
      "the organization\u2019s members who have the link",
    );
  });
});

describe("vendorChannelFor", () => {
  it("names a connected Slack channel's workspace, then the organization's own app", () => {
    const channel = create(ChannelSchema, {
      spec: { type: { case: "slack", value: {} } },
      status: { typeStatus: { case: "slack", value: { teamName: "Acme HQ" } } },
    });
    expect(vendorChannelFor(channel, null)).toBe("Acme HQ\u2019s workspace");
    expect(vendorChannelFor(channel, "Ledger bot")).toBe(
      "Acme HQ\u2019s workspace, through Ledger bot",
    );
  });

  it("says its Slack workspace while the workspace's name isn't known", () => {
    const channel = create(ChannelSchema, {
      spec: { type: { case: "slack", value: {} } },
    });
    expect(vendorChannelFor(channel, null)).toBe("its Slack workspace");
  });

  it("names a WhatsApp channel's number with its verified name, or its number id", () => {
    const shown = create(ChannelSchema, {
      spec: { type: { case: "whatsapp", value: {} } },
      status: {
        typeStatus: {
          case: "whatsapp",
          value: {
            displayPhoneNumber: "+1 555 010 0199",
            verifiedName: "Acme",
          },
        },
      },
    });
    expect(vendorChannelFor(shown, "Acme WhatsApp")).toBe(
      "+1 555 010 0199 (Acme), through Acme WhatsApp",
    );
    const bare = create(ChannelSchema, {
      spec: { type: { case: "whatsapp", value: {} } },
      status: {
        typeStatus: {
          case: "whatsapp",
          value: { phoneNumberId: "1029384756" },
        },
      },
    });
    expect(vendorChannelFor(bare, null)).toBe("1029384756");
  });

  it("says its WhatsApp number while the number isn't known", () => {
    const channel = create(ChannelSchema, {
      spec: { type: { case: "whatsapp", value: {} } },
    });
    expect(vendorChannelFor(channel, null)).toBe("its WhatsApp number");
  });

  it("says nothing for a channel that isn't Slack or WhatsApp", () => {
    const channel = create(ChannelSchema, {
      spec: { type: { case: "web", value: {} } },
    });
    expect(vendorChannelFor(channel, "Ledger bot")).toBe("");
  });
});
