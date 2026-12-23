/**
 * Pins what a chat with `rememberSession` keeps in the browser tab
 * (../rememberedSession.ts): one entry per organization and agent, in
 * `sessionStorage` alone, forgotten on request, and "nothing remembered"
 * for blocked storage or a value of any other shape.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { REMEMBERED_SESSION_STORAGE_KEY, readRememberedSession, writeRememberedSession } from "../rememberedSession";

const AGENT = { org: "acme", slug: "billing-agent" };
const KEY = `${REMEMBERED_SESSION_STORAGE_KEY}:acme:acme/billing-agent`;

beforeEach(() => {
  window.sessionStorage.clear();
  window.localStorage.clear();
});
afterEach(() => vi.restoreAllMocks());

describe("the conversation a tab remembers", () => {
  it("is kept in the tab's own storage, and forgotten with null", () => {
    writeRememberedSession("acme", AGENT, { sessionId: "ses_1", seenRunId: "run_1" });
    expect(readRememberedSession("acme", AGENT)).toEqual({ sessionId: "ses_1", seenRunId: "run_1" });
    expect(window.sessionStorage.getItem(KEY)).not.toBeNull();
    expect(window.localStorage.length).toBe(0);

    writeRememberedSession("acme", AGENT, null);
    expect(readRememberedSession("acme", AGENT)).toBeNull();
    expect(window.sessionStorage.length).toBe(0);
  });

  it("is one per organization and agent", () => {
    writeRememberedSession("acme", AGENT, { sessionId: "ses_1", seenRunId: null });
    expect(readRememberedSession("acme-customer-7", AGENT)).toBeNull();
    expect(readRememberedSession("acme", { org: "acme", slug: "other" })).toBeNull();
    expect(readRememberedSession("acme", { org: "partner", slug: "billing-agent" })).toBeNull();
  });

  it.each([
    ["text that is not JSON", "{"],
    ["a bare string", '"ses_1"'],
    ["null", "null"],
    ["no id", "{}"],
    ["an empty id", '{"sessionId":""}'],
    ["an id that is not text", '{"sessionId":7}'],
  ])("reads %s as nothing remembered", (_name, stored) => {
    window.sessionStorage.setItem(KEY, stored);
    expect(readRememberedSession("acme", AGENT)).toBeNull();
  });

  it("drops a seen run that is not text, and keeps the conversation", () => {
    window.sessionStorage.setItem(KEY, '{"sessionId":"ses_1","seenRunId":3}');
    expect(readRememberedSession("acme", AGENT)).toEqual({ sessionId: "ses_1", seenRunId: null });
  });

  it("remembers nothing, and breaks nothing, where storage is blocked", () => {
    writeRememberedSession("acme", AGENT, { sessionId: "ses_1", seenRunId: null });
    // What a browser that blocks storage does: reading the property throws.
    vi.spyOn(window, "sessionStorage", "get").mockImplementation(() => {
      throw new DOMException("blocked", "SecurityError");
    });
    expect(() => writeRememberedSession("acme", AGENT, { sessionId: "ses_1", seenRunId: null })).not.toThrow();
    expect(() => writeRememberedSession("acme", AGENT, null)).not.toThrow();
    expect(readRememberedSession("acme", AGENT)).toBeNull();
  });
});
