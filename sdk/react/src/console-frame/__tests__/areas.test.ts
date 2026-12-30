/**
 * Pins the console's areas: the six in the top row's order with their
 * names, the addresses each one owns (Conversations owns the launcher, every
 * session and run; `/` owns nothing under it), queries and trailing slashes
 * ignored, no area for an address none owns, and the Library's sections lit
 * from any address under them, none on the Library home.
 */
import { describe, expect, it } from "vitest";
import {
  CONSOLE_AREAS,
  LIBRARY_SECTIONS,
  activeAreaTab,
  activeConsoleArea,
} from "../areas.js";

describe("CONSOLE_AREAS", () => {
  it("lists the six areas in the top row's order, by their short names", () => {
    expect(CONSOLE_AREAS.map((a) => a.label)).toEqual([
      "Home",
      "Conversations",
      "Library",
      "Models",
      "Marketplace",
      "Settings",
    ]);
    expect(CONSOLE_AREAS.map((a) => a.href)).toEqual([
      "/dashboard",
      "/conversations",
      "/library",
      "/models",
      "/marketplace",
      "/settings",
    ]);
  });

  it("gives only the Library tabs, its six sections", () => {
    expect(CONSOLE_AREAS.filter((a) => a.tabs).map((a) => a.id)).toEqual([
      "library",
    ]);
    expect(LIBRARY_SECTIONS.map((t) => t.label)).toEqual([
      "Agents",
      "Skills",
      "Plugins",
      "Routines",
      "Environments",
      "Files",
    ]);
  });
});

describe("activeConsoleArea", () => {
  it.each([
    ["/dashboard", "home"],
    ["/", "conversations"],
    ["/conversations", "conversations"],
    ["/conversations?list=yours", "conversations"],
    ["/conversations/chn_1/wa%3A%2B1555", "conversations"],
    ["/sessions/ses_1", "conversations"],
    ["/runs/run_1", "conversations"],
    ["/library", "library"],
    ["/library/agents/acme/ledger-reviewer", "library"],
    ["/models/", "models"],
    ["/marketplace", "marketplace"],
    ["/settings/members", "settings"],
  ])("lights %s as %s", (path, area) => {
    expect(activeConsoleArea(path)).toBe(area);
  });

  it.each(["/login", "/chat/abc", "/nowhere", "/dashboards", "/librarything"])(
    "lights nothing at %s",
    (path) => {
      expect(activeConsoleArea(path)).toBeNull();
    },
  );
});

describe("activeAreaTab", () => {
  it.each([
    ["/library/agents", "agents"],
    ["/library/agents/new", "agents"],
    ["/library/plugins/upload", "plugins"],
    ["/library/skills/acme/review?tab=versions", "skills"],
    ["/library/files/", "files"],
  ])("lights %s's tab as %s", (path, tab) => {
    expect(activeAreaTab(LIBRARY_SECTIONS, path)).toBe(tab);
  });

  it("lights no tab on the Library home or outside it", () => {
    expect(activeAreaTab(LIBRARY_SECTIONS, "/library")).toBeNull();
    expect(activeAreaTab(LIBRARY_SECTIONS, "/library/agentsx")).toBeNull();
    expect(activeAreaTab(LIBRARY_SECTIONS, "/dashboard")).toBeNull();
  });
});
