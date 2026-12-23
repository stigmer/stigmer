/**
 * The Versions tab's words: a version's name; who saved it ("you" for the
 * viewer); "just now" or the day; and the agent's last save, read from its
 * own audit, so a going back (which writes no version) shows who did it.
 * Then how a version did: answers and problems, or why there are none
 * (a lone version, the last 90 days, a guest's organization); cases
 * passing, no case run, no cases; a row's short line; a guest's case words;
 * a read still out (blank) or failed (Quality's words, never "not used").
 */
import { describe, it, expect } from "vitest";
import { create } from "@bufbuild/protobuf";
import { timestampFromDate } from "@bufbuild/protobuf/wkt";
import { AgentSchema } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import type { VersionEntry } from "@stigmer/react-core";
import {
  lastSaveOf,
  lastSaveWords,
  savedByWords,
  versionName,
  whenWords,
} from "../version-words";
import {
  answersWords,
  casesWords,
  guestCasesWords,
  NO_RESULT,
  resultWords,
} from "../version-results";
import { deletedNote } from "../GoBackDialog";
import { pinFallback } from "../useSubagentReads";

const ENTRY: VersionEntry = {
  id: "a".repeat(64),
  label: "aaaaaaaaaaaa",
  timestamp: new Date("2026-07-14T10:00:00Z"),
  actor: { id: "ida_grace", displayName: "Grace Hopper" },
};

describe("version-words", () => {
  it("names a version by its number, else its code", () => {
    expect(versionName({ ...ENTRY, number: 8 })).toBe("Version 8");
    expect(versionName(ENTRY)).toBe("aaaaaaaaaaaa");
    expect(versionName(undefined)).toBe("");
  });

  it("says who saved a version: you, a name, or someone", () => {
    expect(savedByWords(ENTRY, "ida_grace")).toBe("you");
    expect(savedByWords(ENTRY, "ida_ada")).toBe("Grace Hopper");
    expect(savedByWords(ENTRY, "")).toBe("Grace Hopper");
    expect(savedByWords({ ...ENTRY, actor: undefined }, undefined)).toBe(
      "someone",
    );
  });

  it("says just now under a minute, else the day", () => {
    const now = new Date("2026-07-20T10:00:30Z");
    expect(whenWords(new Date("2026-07-20T10:00:00Z"), now)).toBe("just now");
    expect(whenWords(new Date("2026-07-14T10:00:00Z"), now)).toMatch(
      /Jul\s*14|14\s*Jul/,
    );
  });

  it("reads the agent's last save from its own audit, by name, email, id, or you", () => {
    const agentBy = (
      updatedBy:
        | { id: string; displayName?: string; email?: string }
        | undefined,
    ) =>
      create(AgentSchema, {
        status: {
          audit: {
            specAudit: {
              updatedAt: timestampFromDate(new Date("2026-07-20T09:00:00Z")),
              updatedBy,
            },
          },
        },
      });
    expect(
      lastSaveOf(
        agentBy({ id: "ida_grace", displayName: "Grace Hopper" }),
        "ida_me",
      )?.by,
    ).toBe("Grace Hopper");
    expect(
      lastSaveOf(
        agentBy({ id: "ida_grace", email: "grace@example.com" }),
        undefined,
      )?.by,
    ).toBe("grace@example.com");
    expect(lastSaveOf(agentBy({ id: "ida_grace" }), undefined)?.by).toBe(
      "ida_grace",
    );
    expect(
      lastSaveOf(agentBy({ id: "ida_me", displayName: "Me" }), "ida_me")?.by,
    ).toBe("you");
    expect(lastSaveOf(agentBy(undefined), undefined)?.by).toBe("someone");
    expect(lastSaveOf(create(AgentSchema, {}), undefined)).toBeUndefined();
    const save = lastSaveOf(agentBy({ id: "ida_me" }), "ida_me")!;
    expect(lastSaveWords(save, new Date("2026-07-20T09:00:20Z"))).toBe(
      "just now, by you",
    );
  });
});

describe("version-results", () => {
  const context = { versions: 3, hasCases: true };

  it("counts answers and problems, or says why there are none", () => {
    expect(answersWords({ answers: 12, problems: 3 }, context)).toBe(
      "12 answers, 3 with a problem",
    );
    expect(answersWords({ answers: 1, problems: 0 }, context)).toBe(
      "1 answer, 0 with a problem",
    );
    expect(answersWords(NO_RESULT, { ...context, versions: 1 })).toBe(
      "Nobody has used it yet",
    );
    expect(answersWords(NO_RESULT, context)).toBe(
      "Not used in the last 90 days",
    );
    expect(answersWords(NO_RESULT, { ...context, guestOrg: "Globex" })).toBe(
      "Not used in Globex in the last 90 days",
    );
  });

  it("words the cases: passing, none run, none at all, and nothing for a guest", () => {
    const ran = { answers: 0, problems: 0, cases: { passed: 4, ran: 6 } };
    expect(casesWords(ran, context, false)).toBe("4 of 6 cases pass");
    expect(casesWords(NO_RESULT, context, false)).toBe("No case ran on it");
    expect(
      casesWords({ ...ran, cases: { passed: 0, ran: 0 } }, context, false),
    ).toBe("No case ran on it");
    expect(casesWords(NO_RESULT, { ...context, hasCases: false }, false)).toBe(
      "No cases yet",
    );
    expect(casesWords(NO_RESULT, { ...context, hasCases: false }, true)).toBe(
      "",
    );
    expect(casesWords(ran, { ...context, guestOrg: "Globex" }, false)).toBe("");
  });

  it("joins a row's line, leaving out blank halves", () => {
    expect(
      resultWords(
        { answers: 2, problems: 1, cases: { passed: 1, ran: 2 } },
        context,
        true,
      ),
    ).toBe("2 answers, 1 with a problem · 1 of 2 cases pass");
    expect(resultWords(NO_RESULT, { ...context, hasCases: false }, true)).toBe(
      "Not used in the last 90 days",
    );
  });

  it("leaves a part blank while its read is out, and says so when it failed", () => {
    const ran = { answers: 12, problems: 3, cases: { passed: 4, ran: 6 } };
    expect(answersWords(ran, { ...context, answersRead: "loading" })).toBe("");
    expect(answersWords(NO_RESULT, { ...context, answersRead: "failed" })).toBe(
      "Couldn't be counted just now",
    );
    expect(casesWords(ran, { ...context, casesRead: "loading" }, false)).toBe(
      "",
    );
    // A failed read can't say the agent has no cases, so even a row says it.
    expect(
      casesWords(
        NO_RESULT,
        { ...context, hasCases: false, casesRead: "failed" },
        true,
      ),
    ).toBe("The cases couldn't be read just now");
    expect(
      casesWords(
        ran,
        { ...context, guestOrg: "Globex", casesRead: "failed" },
        false,
      ),
    ).toBe("");
    expect(
      resultWords(
        NO_RESULT,
        { ...context, answersRead: "failed", casesRead: "failed" },
        true,
      ),
    ).toBe(
      "Couldn't be counted just now · The cases couldn't be read just now",
    );
  });

  it("tells a guest whose cases they are", () => {
    expect(
      guestCasesWords({ ...context, guestOrg: "Globex", ownerOrg: "Acme" }),
    ).toBe("Its cases are Acme's, so they aren't shown in Globex.");
    expect(guestCasesWords({ ...context, guestOrg: "Globex" })).toBe(
      "Its cases are its organization's, so they aren't shown in Globex.",
    );
  });
});

describe("a deleted part and a pin, in words", () => {
  it("says a part this version names was deleted since, in the overview's words", () => {
    expect(deletedNote("skills", 1)).toBe(
      "A skill this version names was deleted since. Conversations on it run without it.",
    );
    expect(deletedNote("plugins", 2)).toBe(
      "2 plugins this version names were deleted since. Conversations on it run without them.",
    );
    expect(deletedNote("subagents", 1)).toBe(
      "An agent this version hands work to was deleted since. Conversations on it run without it.",
    );
  });

  it("words a pin whose number isn't known by its tag, short code, or latest", () => {
    const ref = (version: string) =>
      ({ id: "agt_1", slug: "helper", org: "acme", version }) as never;
    expect(pinFallback(ref(""))).toBe("latest");
    expect(pinFallback(ref("latest"))).toBe("latest");
    expect(pinFallback(ref("stable"))).toBe("stable");
    expect(pinFallback(ref("c".repeat(64)))).toBe("cccccccccccc");
  });
});
