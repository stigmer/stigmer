/**
 * Proves `sessionChrome` and `asksForProviderKey` (../audience.ts): which of
 * the three parts around a conversation's messages its view draws (the
 * summary, the download, the "How it got there" line), each starting from
 * the audience's preset (every part, for every audience: today's view) and
 * taken away only by a host's `false`; and which readers a missing model key
 * asks to add one: the Console's people alone (stigmer/stigmer#3628, #3633).
 */
import { describe, expect, it } from "vitest";
import { asksForProviderKey, sessionChrome, type SessionAudience, type SessionChromePart } from "../audience";

const AUDIENCES: readonly SessionAudience[] = ["integrator", "endUser", "observer", "guest"];
const PARTS: readonly SessionChromePart[] = ["summary", "transcriptExport", "workingSteps"];
const EVERY = { summary: true, transcriptExport: true, workingSteps: true };

describe("sessionChrome", () => {
  it.each(AUDIENCES)("%s: draws every part when the host says nothing, or says true", (audience) => {
    expect(sessionChrome(audience)).toEqual(EVERY);
    expect(sessionChrome(audience, EVERY)).toEqual(EVERY);
  });

  describe.each(AUDIENCES)("%s: each false takes its own part away and no other", (audience) => {
    it.each(PARTS)("%s", (part) => {
      expect(sessionChrome(audience, { [part]: false })).toEqual({ ...EVERY, [part]: false });
    });
  });
});

describe("asksForProviderKey", () => {
  it("asks the Console's people to add the key, and no one else", () => {
    expect(AUDIENCES.filter(asksForProviderKey)).toEqual(["integrator"]);
  });
});
