/**
 * Pins which addresses the Conversations area draws and which list each
 * names: a new session and a session name Yours, a channel conversation
 * names From channels, a plain `/conversations` names what its `?list=`
 * says or nothing (the area then chooses), and a run's or another area's
 * address is not the area's.
 */
import { describe, it, expect } from "vitest";
import { isConversationsAreaPath, namedConversationsList } from "../conversations-area-path";

describe("isConversationsAreaPath", () => {
  it.each([
    ["/", true, true],
    ["/sessions/ses_1", true, true],
    ["/conversations", false, true],
    ["/conversations/", false, true],
    ["/conversations/chn_1/1712.0001", false, true],
    ["/conversationsx", false, false],
    ["/runs/run_1", false, false],
    ["/library", false, false],
  ])("%s (session zone %s) is the area's: %s", (path, zone, expected) => {
    expect(isConversationsAreaPath(path, zone)).toBe(expected);
  });
});

describe("namedConversationsList", () => {
  it("names Yours for a new session and a session, whatever the query says", () => {
    expect(namedConversationsList("/", "", true)).toBe("yours");
    expect(namedConversationsList("/sessions/ses_1", "?list=channels", true)).toBe("yours");
  });

  it("names From channels for a channel conversation", () => {
    expect(namedConversationsList("/conversations/chn_1/k", "", false)).toBe("channels");
  });

  it("follows ?list= on a plain address, and names nothing without one or with a stray value", () => {
    expect(namedConversationsList("/conversations", "?list=yours", false)).toBe("yours");
    expect(namedConversationsList("/conversations/", "?list=channels", false)).toBe("channels");
    expect(namedConversationsList("/conversations", "", false)).toBeNull();
    expect(namedConversationsList("/conversations", "?list=all", false)).toBeNull();
  });
});
