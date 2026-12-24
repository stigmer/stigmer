/**
 * Every tab id lands where what it named now lives: the Overview's old
 * tabs on the Overview (Make it yours at its strip), Evals on Quality's
 * Cases, and In your app and Channels on their rooms of Where it runs. An
 * id the page still draws, or knows nothing of, lands on itself; each
 * tab's rooms are read only from its own place.
 */
import { describe, expect, it } from "vitest";
import { qualityRoomOf, resolveAgentTab, whereRoomOf, WHERE_ROOMS, isWhereRoom } from "../agent-tabs";

describe("resolveAgentTab", () => {
  it.each([
    ["make-it-yours", { tab: "overview", focus: "make-it-yours" }],
    ["dependencies", { tab: "overview" }],
    ["evals", { tab: "quality", room: "cases" }],
    ["in-app", { tab: "where-it-runs", room: "in-app" }],
    ["channels", { tab: "where-it-runs", room: "channels" }],
    ["where-it-runs", { tab: "where-it-runs" }],
    ["versions", { tab: "versions" }],
    ["no-such-tab", { tab: "no-such-tab" }],
  ])("%s lands on %j", (id, place) => {
    expect(resolveAgentTab(id)).toEqual(place);
  });

  it("reads Quality's room only from Quality's place, and Where it runs' only from its own", () => {
    expect(qualityRoomOf(resolveAgentTab("evals"))).toBe("cases");
    expect(whereRoomOf(resolveAgentTab("evals"))).toBeUndefined();
    expect(whereRoomOf(resolveAgentTab("channels"))).toBe("channels");
    expect(qualityRoomOf(resolveAgentTab("channels"))).toBeUndefined();
  });

  it("knows Where it runs' rooms in menu order", () => {
    expect(WHERE_ROOMS).toEqual(["everywhere", "in-app", "channels", "routines", "agents"]);
    expect(isWhereRoom("routines")).toBe(true);
    expect(isWhereRoom("cases")).toBe(false);
  });
});
