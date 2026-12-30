/**
 * Pins which addresses the web Conversations area draws: the session zone
 * and every `/conversations…` address, never a run's or another area's.
 */
import { describe, it, expect } from "vitest";
import { isConversationsAreaPath } from "../conversations-area-path";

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
