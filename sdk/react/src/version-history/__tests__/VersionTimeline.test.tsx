/**
 * Pins VersionTimeline as a table of versions: one row each in columns
 * (Version with Current and its tag, What changed or "Nothing said", a
 * page's own columns, From when a version was pushed from a repository,
 * when and by whom), a row that opens its version, and compare by ticking
 * two versions and pressing Compare.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { VersionTimeline, normalizeGitUrl, shortWho } from "../VersionTimeline";
import type { VersionEntry } from "../types";

afterEach(cleanup);

const ENTRIES: readonly VersionEntry[] = [
  {
    id: "sha256-aaaa1111",
    label: "aaaa111",
    number: 3,
    tag: "stable",
    sublabel: "Splits travel from meals.",
    timestamp: new Date("2026-07-16T10:00:00Z"),
    isCurrent: true,
    gitProvenance: {
      remoteUrl: "https://github.com/acme/finance-skills.git",
      ref: "main",
      commit: "9f2c41d0000000",
    },
  },
  {
    id: "sha256-bbbb2222",
    label: "bbbb222",
    number: 2,
    sublabel: "Adds the 6000s.",
    timestamp: new Date("2026-07-07T10:00:00Z"),
  },
  {
    id: "sha256-cccc3333",
    label: "cccc333",
    number: 1,
    timestamp: new Date("2026-06-30T10:00:00Z"),
  },
];

describe("VersionTimeline as a table", () => {
  it("draws one row per version in columns, the page's own among them", () => {
    render(
      <VersionTimeline
        entries={[...ENTRIES]}
        whenHeader="Uploaded"
        columns={[
          {
            header: "Agents on it",
            cell: (entry) =>
              entry.number === 3 ? "Support triage by tag" : "None",
          },
        ]}
      />,
    );
    const headers = screen
      .getAllByRole("columnheader")
      .map((cell) => cell.textContent);
    expect(headers).toEqual([
      "Version",
      "What changed",
      "Agents on it",
      "From",
      "Uploaded",
    ]);

    const rows = screen.getAllByRole("row").slice(1);
    expect(rows).toHaveLength(3);
    const newest = within(rows[0]!);
    expect(newest.getByRole("rowheader").textContent).toBe(
      "Version 3Currentstable",
    );
    expect(newest.getByText("Splits travel from meals.")).toBeTruthy();
    expect(newest.getByText("Support triage by tag")).toBeTruthy();
    expect(
      newest.getByRole("link", { name: "main · 9f2c41d" }).getAttribute("href"),
    ).toBe("https://github.com/acme/finance-skills/commit/9f2c41d0000000");
    const oldest = within(rows[2]!);
    expect(oldest.getByText("Nothing said")).toBeTruthy();
    expect(oldest.getByText("Upload")).toBeTruthy();
  });

  it("opens a version from its row", () => {
    const onEntrySelect = vi.fn();
    render(
      <VersionTimeline entries={[...ENTRIES]} onEntrySelect={onEntrySelect} />,
    );
    fireEvent.click(screen.getByText("Adds the 6000s."));
    expect(onEntrySelect).toHaveBeenCalledWith("sha256-bbbb2222");
    fireEvent.click(screen.getByRole("button", { name: "Version 1" }));
    expect(onEntrySelect).toHaveBeenLastCalledWith("sha256-cccc3333");
  });
});

describe("VersionTimeline compare", () => {
  it("says what is ticked, and Compare waits for two", () => {
    const onCompare = vi.fn();
    render(
      <VersionTimeline
        entries={[...ENTRIES]}
        onCompare={onCompare}
        intro="Newest first. Tick two to compare."
      />,
    );

    expect(screen.getByRole("status").textContent).toBe(
      "Newest first. Tick two to compare.",
    );
    const compare = screen.getByRole("button", {
      name: "Compare",
    }) as HTMLButtonElement;
    expect(compare.disabled).toBe(true);

    fireEvent.click(
      screen.getByRole("checkbox", { name: "Tick Version 3 to compare" }),
    );
    expect(screen.getByRole("status").textContent).toBe(
      "Version 3 ticked. Tick one more to compare.",
    );
    expect(compare.disabled).toBe(true);

    fireEvent.click(
      screen.getByRole("checkbox", { name: "Tick Version 3 to compare" }),
    );
    expect(screen.getByRole("status").textContent).toBe(
      "Newest first. Tick two to compare.",
    );
    expect(onCompare).not.toHaveBeenCalled();
  });

  it("hands both ticks to onCompare in the order ticked, then clears them", () => {
    const onCompare = vi.fn();
    const onEntrySelect = vi.fn();
    render(
      <VersionTimeline
        entries={[...ENTRIES]}
        onCompare={onCompare}
        onEntrySelect={onEntrySelect}
      />,
    );

    fireEvent.click(
      screen.getByRole("checkbox", { name: "Tick Version 1 to compare" }),
    );
    fireEvent.click(
      screen.getByRole("checkbox", { name: "Tick Version 3 to compare" }),
    );
    expect(screen.getByRole("status").textContent).toBe(
      "Version 1 and Version 3 ticked.",
    );
    // A tick is its own act: it doesn't open the version.
    expect(onEntrySelect).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Compare" }));
    expect(onCompare).toHaveBeenCalledWith(
      "sha256-cccc3333",
      "sha256-aaaa1111",
    );
    expect(
      (
        screen.getByRole("checkbox", {
          name: "Tick Version 1 to compare",
        }) as HTMLInputElement
      ).checked,
    ).toBe(false);
  });

  it("keeps the two newest ticks when a third is ticked", () => {
    const onCompare = vi.fn();
    render(<VersionTimeline entries={[...ENTRIES]} onCompare={onCompare} />);
    for (const number of [3, 2, 1]) {
      fireEvent.click(
        screen.getByRole("checkbox", {
          name: `Tick Version ${number} to compare`,
        }),
      );
    }
    fireEvent.click(screen.getByRole("button", { name: "Compare" }));
    expect(onCompare).toHaveBeenCalledWith(
      "sha256-bbbb2222",
      "sha256-cccc3333",
    );
  });
});

describe("shortWho", () => {
  it("is a person's first name, or an email's part before the @", () => {
    expect(shortWho("Ada Lovelace")).toBe("Ada");
    expect(shortWho("ada@acme.example")).toBe("ada");
    expect(shortWho("Grace")).toBe("Grace");
  });
});

describe("normalizeGitUrl", () => {
  it("gives https as is, an ssh remote as https, and nothing for anything else", () => {
    expect(normalizeGitUrl("https://github.com/acme/skills.git")).toBe(
      "https://github.com/acme/skills",
    );
    expect(normalizeGitUrl("git@github.com:acme/skills.git")).toBe(
      "https://github.com/acme/skills",
    );
    expect(normalizeGitUrl("")).toBeNull();
    expect(normalizeGitUrl("/srv/git/skills")).toBeNull();
  });
});
