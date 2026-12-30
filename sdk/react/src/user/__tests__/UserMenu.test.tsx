/**
 * The account chip names a person once (stigmer#3629): an account whose name
 * is its own email, as a new hosted account's is, shows the email alone, on
 * the line a name would take; a real name stands above the email. The top
 * bar's avatar trigger draws the initial alone and names the person first in
 * its menu.
 */

import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { UserMenu } from "../UserMenu.js";

afterEach(cleanup);

describe("UserMenu's trigger", () => {
  it("shows a real name above the email", () => {
    render(<UserMenu user={{ name: "Ada Lovelace", email: "ada@acme.example" }} />);
    const trigger = screen.getByRole("button", { name: "User menu" });
    expect(trigger.textContent).toContain("Ada Lovelace");
    expect(trigger.textContent).toContain("ada@acme.example");
  });

  it.each([
    ["the name is the email", { name: "ada@acme.example", email: "ada@acme.example" }],
    ["the name is the email in another case", { name: "Ada@Acme.Example", email: "ada@acme.example" }],
    ["there is no name", { email: "ada@acme.example" }],
  ])("shows the email once when %s", (_case, user) => {
    render(<UserMenu user={user} />);
    const trigger = screen.getByRole("button", { name: "User menu" });
    expect(screen.getAllByText(/ada@acme\.example/i)).toHaveLength(1);
    expect(trigger.textContent?.match(/ada@acme\.example/gi)).toHaveLength(1);
  });
});

describe("UserMenu's avatar trigger (the console's top bar)", () => {
  it("draws the person's initial alone, and names the person first in the menu", async () => {
    render(<UserMenu variant="avatar" user={{ name: "Ada Lovelace", email: "ada@acme.example" }} onSignOut={() => undefined} />);
    const trigger = screen.getByRole("button", { name: "User menu" });
    expect(trigger.textContent).toBe("A");
    fireEvent.click(trigger);
    const who = await screen.findByRole("group", { name: "Signed in as" });
    expect(who.textContent).toBe("Ada Lovelaceada@acme.example");
    expect(screen.getByRole("menuitem", { name: "Sign out" })).toBeTruthy();
  });

  it("names an account with no name of its own by its email, once", async () => {
    render(<UserMenu variant="avatar" user={{ email: "grace@acme.example" }} />);
    const trigger = screen.getByRole("button", { name: "User menu" });
    expect(trigger.textContent).toBe("G");
    fireEvent.click(trigger);
    expect((await screen.findByRole("group", { name: "Signed in as" })).textContent).toBe("grace@acme.example");
  });

  it("says local mode when no one is signed in", async () => {
    render(<UserMenu variant="avatar" user={null} />);
    const trigger = screen.getByRole("button", { name: "Settings" });
    expect(trigger.textContent).toBe("");
    fireEvent.click(trigger);
    expect((await screen.findByRole("group", { name: "Signed in as" })).textContent).toBe("Local mode");
  });
});
