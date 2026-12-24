/**
 * Which version each place gets, by the server's rule: a channel's or a
 * routine's reference resolves at each start (empty or `latest` the
 * current version, a tag the version holding it or none, a content hash
 * that version), and a listing agent keeps the version it was saved with.
 * The places group by the version they get, a tag no version holds first,
 * then the newest version, then those not known yet; and the history is
 * asked for exactly the tags and hashes the places name.
 */
import { describe, expect, it } from "vitest";
import { create } from "@bufbuild/protobuf";
import { AgentSchema } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import { ChannelSchema } from "@stigmer/apis/ai/stigmer/agentic/channel/v1/api_pb";
import { RoutineSchema } from "@stigmer/apis/ai/stigmer/agentic/routine/v1/api_pb";
import {
  channelPlace,
  countByRoom,
  groupByVersion,
  listerPlace,
  namedRefsOf,
  pickOf,
  routinePlace,
  versionOfPlace,
  type VersionFacts,
} from "../places";

const H5 = "5".repeat(64);
const H7 = "7".repeat(64);
const H8 = "8".repeat(64);
const NUMBERS = new Map([
  [H5, 5],
  [H7, 7],
  [H8, 8],
]);

function chat(id: string, version: string, kind: "web" | "slack" | "whatsapp" = "web") {
  return channelPlace(
    create(ChannelSchema, {
      metadata: { id, name: `Channel ${id}` },
      spec: { agentRef: { org: "org_acme", slug: "ledger", version }, type: { case: kind, value: {} } },
    }),
  );
}

function routine(id: string, version: string) {
  return routinePlace(
    create(RoutineSchema, {
      metadata: { id, name: `Routine ${id}` },
      spec: { agent: { agentRef: { org: "org_acme", slug: "ledger", version } } },
    }),
  );
}

function lister(id: string, pin: string) {
  return listerPlace(
    create(AgentSchema, {
      metadata: { id, name: `Agent ${id}` },
      spec: { subagents: [{ org: "org_acme", slug: "other", id: "agt_other", version: H5 }, { org: "org_acme", slug: "ledger", id: "agt_ledger", version: pin }] },
    }),
    "agt_ledger",
  );
}

const FACTS: VersionFacts = {
  current: H8,
  holderOf: (tag) => (tag === "stable" ? H7 : tag === "nightly" ? null : undefined),
};

describe("pickOf", () => {
  it("reads an empty reference and latest as the current version, 64 hex as one version, anything else as a tag", () => {
    expect(pickOf(undefined)).toEqual({ how: "current" });
    expect(pickOf("")).toEqual({ how: "current" });
    expect(pickOf(" latest ")).toEqual({ how: "current" });
    expect(pickOf(H7)).toEqual({ how: "hold", hash: H7 });
    expect(pickOf("stable")).toEqual({ how: "tag", tag: "stable" });
    // Not 64 hex: a tag, however hash-like.
    expect(pickOf("7".repeat(63))).toEqual({ how: "tag", tag: "7".repeat(63) });
  });
});

describe("the places", () => {
  it("name each channel's kind, and a listing agent's pin on this agent, not on another subagent", () => {
    expect(chat("c1", "", "slack")).toMatchObject({ room: "channels", kind: "slack", name: "Channel c1" });
    expect(chat("c2", "", "whatsapp").kind).toBe("whatsapp");
    expect(chat("c3", "").kind).toBe("chat");
    expect(lister("a1", H7).pick).toEqual({ how: "pin", hash: H7 });
  });
});

describe("versionOfPlace", () => {
  it("resolves each pick by the server's rule", () => {
    expect(versionOfPlace(chat("c1", ""), FACTS)).toEqual({ kind: "version", hash: H8 });
    expect(versionOfPlace(chat("c2", "stable"), FACTS)).toEqual({ kind: "version", hash: H7 });
    expect(versionOfPlace(routine("r1", "nightly"), FACTS)).toEqual({ kind: "none" });
    expect(versionOfPlace(routine("r2", "beta"), FACTS)).toEqual({ kind: "unknown" });
    expect(versionOfPlace(routine("r3", H5), FACTS)).toEqual({ kind: "version", hash: H5 });
    expect(versionOfPlace(lister("a1", H7), FACTS)).toEqual({ kind: "version", hash: H7 });
  });

  it("knows no version while the current one isn't read, or a lister names none", () => {
    expect(versionOfPlace(chat("c1", ""), { ...FACTS, current: "" })).toEqual({ kind: "unknown" });
    expect(versionOfPlace(lister("a1", ""), FACTS)).toEqual({ kind: "unknown" });
  });
});

describe("groupByVersion", () => {
  it("puts a tag no version holds first, then the newest version, then the places not known yet, each group in the places' order", () => {
    const places = [chat("c1", ""), routine("r1", H5), chat("c2", "stable"), routine("r2", "nightly"), lister("a1", H7), routine("r3", "beta")];
    const groups = groupByVersion(places, FACTS, (hash) => NUMBERS.get(hash));
    expect(groups.map((group) => group.key)).toEqual(["none", H8, H7, H5, "unknown"]);
    expect(groups.find((group) => group.key === H7)?.places.map((place) => place.id)).toEqual(["c2", "a1"]);
  });
});

describe("namedRefsOf and countByRoom", () => {
  it("asks the history for each named tag and hash once, and counts each room", () => {
    const places = [chat("c1", ""), chat("c2", "stable"), routine("r1", "stable"), routine("r2", H5), lister("a1", H5), lister("a2", "")];
    expect(namedRefsOf(places)).toEqual({ tags: ["stable"], hashes: [H5] });
    expect(countByRoom(places)).toEqual({ channels: 2, routines: 2, agents: 2 });
  });
});
