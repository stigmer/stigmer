// What a New page says when the name is taken: one sentence per kind, naming
// the organization and the name, never the server's own (it carries an
// internal id); a name that was another resource's until recently says that
// instead; the field it is about takes the focus, so the person lands where
// they can fix it; and the way to the one that has the name is a link, drawn
// by the host's router, or nothing when the host gives no address.

import { createRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { Code, ConnectError } from "@connectrpc/connect";
import { StigmerError } from "@stigmer/client";
import { ErrorInfoSchema } from "@stigmer/apis/google/rpc/error_details_pb";
import { NameTaken, type NameTakenKind } from "../NameTaken.js";

afterEach(cleanup);

const HELD = new StigmerError(
  "already-exists",
  "Agent already exists: slug 'variance-reporter' in org 'acme' (id: agt_01example)",
  Code.AlreadyExists,
);

/** The server's refusal of a name another resource was renamed away from. */
const RESERVED = new StigmerError("already-exists", "Agent slug 'variance-reporter' was recently another agent's, and still leads to it", Code.AlreadyExists, {
  cause: new ConnectError("reserved", Code.AlreadyExists, undefined, [
    { desc: ErrorInfoSchema, value: { domain: "stigmer.ai", reason: "SLUG_RESERVED", metadata: { slug: "variance-reporter" } } },
  ]),
});

function say(kind: NameTakenKind, error: Error, extra: Partial<Parameters<typeof NameTaken>[0]> = {}) {
  const field = createRef<HTMLInputElement>();
  render(
    <>
      <input ref={field} aria-label="Name" />
      <NameTaken id="said" kind={kind} org="acme" slug="variance-reporter" error={error} field={field} {...extra} />
    </>,
  );
}

describe("NameTaken", () => {
  it.each([
    ["agent", "acme already has an agent named variance-reporter."],
    ["routine", "acme already has a routine named variance-reporter."],
    ["environment", "acme already has an environment named variance-reporter."],
  ] as const)("names the organization and the %s's name, announced, and never the server's id", (kind, sentence) => {
    say(kind, HELD);
    const said = screen.getByRole("alert");
    expect(said.textContent).toBe(sentence);
    expect(said.id).toBe("said");
  });

  it.each([
    ["agent", "variance-reporter was another agent's name until recently, and still opens it."],
    ["routine", "variance-reporter was another routine's name until recently, and still opens it."],
    ["environment", "variance-reporter was another environment's name until recently, and still opens it."],
  ] as const)("says when the name was another %s's until recently", (kind, sentence) => {
    say(kind, RESERVED);
    expect(screen.getByRole("alert").textContent).toBe(sentence);
  });

  it("takes the person to the field it is about", () => {
    say("agent", HELD);
    expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "Name" }));
  });

  it("links to the one that has the name, through the host's router", () => {
    const renderLink = vi.fn(({ href, children }) => (
      <a href={href} data-router>
        {children}
      </a>
    ));
    say("agent", HELD, { href: "/library/agents/acme/variance-reporter", renderLink });
    const link = screen.getByRole("link", { name: "Open it" });
    expect(link.getAttribute("href")).toBe("/library/agents/acme/variance-reporter");
    expect(link.hasAttribute("data-router")).toBe(true);
    // The link is beside the announced sentence, never inside it.
    expect(screen.getByRole("alert").contains(link)).toBe(false);
  });

  it("offers no link when the host gives no address", () => {
    say("agent", HELD);
    expect(screen.queryByRole("link")).toBeNull();
  });
});
