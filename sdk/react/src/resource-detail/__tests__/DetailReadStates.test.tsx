/**
 * What any detail page draws around its read of the resource, as the
 * approved Agents page draws it for every kind:
 * - with no resource held, loading wins while the first read is out, then
 *   the error, then not here (`detailUnreadState`);
 * - loading outlines the page in its own words: its tabs, its sections'
 *   titles and its main act, none of them pressable; a page drawn as
 *   cards (the agent's anatomy) shows its index's words and each card's
 *   title, what it is for and its rows' labels;
 * - couldn't load names what failed, says nothing about the resource
 *   changed, and Try again reads again;
 * - not here says the same thing for deleted and hidden, names the address
 *   tried, and leads back to the list through the host's link, or offers no
 *   way back when the host names no list;
 * - the line after a failed re-read is one sentence: what the edit did when
 *   the view knows it, why in words for each failure, and that the page
 *   shows the resource from before the edit.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import { Code, ConnectError } from "@connectrpc/connect";
import { detailUnreadState } from "../detail-read";
import { DetailLoadingOutline, DetailNotHere, DetailRereadNotice, DetailUnread } from "../DetailReadStates";

afterEach(cleanup);

const AGENT = { one: "agent", many: "agents" } as const;
const UNAVAILABLE = new ConnectError("the agent store did not answer", Code.Unavailable);

describe("detailUnreadState", () => {
  it("is loading while the first read is out, even with an error from an earlier identity", () => {
    expect(detailUnreadState({ isLoading: true, error: null })).toEqual({ state: "loading" });
    expect(detailUnreadState({ isLoading: true, error: UNAVAILABLE })).toEqual({ state: "loading" });
  });

  it("is the failed read once the read settles with an error, and not here with none", () => {
    expect(detailUnreadState({ isLoading: false, error: UNAVAILABLE })).toEqual({ state: "failed", error: UNAVAILABLE });
    expect(detailUnreadState({ isLoading: false, error: null })).toEqual({ state: "missing" });
  });
});

describe("DetailLoadingOutline", () => {
  it("draws the page's tabs, sections and main act in its own words, named for a screen reader", () => {
    render(<DetailLoadingOutline noun={AGENT} tabs={["Overview", "Versions"]} sections={["Instructions", "Skills"]} primaryActionLabel="Start session" />);
    const name = screen.getByText("Loading the agent");
    expect(name.className).toBe("stg:sr-only");
    for (const word of ["Overview", "Versions", "Instructions", "Skills"]) expect(screen.getByText(word)).toBeTruthy();
    // Nothing in the outline can be pressed or reached by keyboard yet.
    expect(screen.queryByRole("tab")).toBeNull();
    expect(screen.queryByRole("heading")).toBeNull();
    const act = screen.getByText("Start session").closest("button");
    expect(act?.disabled).toBe(true);
    expect(act?.tabIndex).toBe(-1);
  });

  it("draws a page of cards with its index, each card's title, what it is for and its rows", () => {
    render(
      <DetailLoadingOutline
        noun={AGENT}
        index={["Told", "Knows"]}
        groups={[
          { title: "What it's told", purpose: "The words it works from.", rows: ["Instructions"] },
          { title: "What it knows", rows: ["Skills"] },
        ]}
      />,
    );
    for (const word of ["Told", "Knows", "What it's told", "The words it works from.", "Instructions", "What it knows", "Skills"]) expect(screen.getByText(word)).toBeTruthy();
    expect(screen.queryByRole("heading")).toBeNull();
  });
});

describe("DetailUnread", () => {
  const notHere = { icon: <svg />, reference: "acme/ledger-reviewer", listHref: "/library/agents" };

  it("says what failed and that nothing changed, and reads again on Try again", () => {
    const retry = vi.fn();
    render(<DetailUnread noun={AGENT} isLoading={false} error={UNAVAILABLE} retry={retry} outline={{ sections: [] }} notHere={notHere} />);
    expect(screen.getByText("Couldn't load the agent.")).toBeTruthy();
    expect(screen.getByText("Nothing about the agent changed; only this page's read failed.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Try again/ }));
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it("is not here, with the address tried and the way back to the list", () => {
    render(<DetailUnread noun={AGENT} isLoading={false} error={null} retry={() => {}} outline={{ sections: [] }} notHere={notHere} />);
    expect(screen.getByText("This agent isn't here.")).toBeTruthy();
    expect(screen.getByText("It may have been deleted, or it belongs to an organization you're not in.")).toBeTruthy();
    expect(screen.getByText("acme/ledger-reviewer")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Back to agents" }).getAttribute("href")).toBe("/library/agents");
  });
});

describe("DetailNotHere", () => {
  it("draws the way back with the host's link, and none when the host names no list", () => {
    render(
      <DetailNotHere
        noun={{ one: "skill", many: "skills" }}
        icon={<svg />}
        reference="acme/triage"
        listHref="/library/skills"
        renderLink={({ href, className, children }) => (
          <a href={`#${href}`} className={className} data-router="yes">
            {children}
          </a>
        )}
      />,
    );
    const back = screen.getByRole("link", { name: "Back to skills" });
    expect(back.getAttribute("href")).toBe("#/library/skills");
    expect(back.getAttribute("data-router")).toBe("yes");
    cleanup();
    render(<DetailNotHere noun={{ one: "skill", many: "skills" }} icon={<svg />} reference="acme/triage" />);
    expect(screen.getByText("This skill isn't here.")).toBeTruthy();
    expect(screen.queryByRole("link")).toBeNull();
  });
});

describe("DetailRereadNotice", () => {
  it("says why the latest version isn't shown, in words for each failure, and reads again on Try again", () => {
    const cases: readonly [ConnectError, string][] = [
      [UNAVAILABLE, "Couldn't show the latest version: Stigmer didn't answer."],
      [new ConnectError("boom", Code.Internal), "Couldn't show the latest version: something went wrong on Stigmer's side."],
      [new ConnectError("no", Code.PermissionDenied), "Couldn't show the latest version: you no longer have access to it."],
      [new ConnectError("who", Code.Unauthenticated), "Couldn't show the latest version: you're signed out."],
    ];
    for (const [error, headline] of cases) {
      const retry = vi.fn();
      render(<DetailRereadNotice noun={AGENT} error={error} retry={retry} />);
      expect(screen.getByText(headline)).toBeTruthy();
      expect(screen.getByText("What you see is the agent before your edit.")).toBeTruthy();
      fireEvent.click(screen.getByRole("button", { name: /Try again/ }));
      expect(retry).toHaveBeenCalledTimes(1);
      cleanup();
    }
  });

  it("leads with what the edit did when the view knows it", () => {
    render(<DetailRereadNotice noun={AGENT} lead="Saved." error={UNAVAILABLE} retry={() => {}} />);
    expect(screen.getByRole("status").textContent).toContain(
      "Saved. Couldn't show the latest version: Stigmer didn't answer. What you see is the agent before your edit.",
    );
  });
});
