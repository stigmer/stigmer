/**
 * The account chip names a person once (stigmer#3629): an account whose name
 * is its own email, as a new hosted account's is, shows the email alone, on
 * the line a name would take; a real name stands above the email.
 */

import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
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
