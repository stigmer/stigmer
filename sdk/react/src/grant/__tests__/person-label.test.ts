/**
 * Pins the people lists' one naming rule (person-label.ts): name, then
 * email, then id on the first line; the email beneath only when the name
 * is not that email (trimmed, in any case), so an email-only sign-up
 * reads once.
 */
import { describe, expect, it } from "vitest";

import { personLabel } from "../person-label";

describe("personLabel", () => {
  it.each([
    ["a name with a different email", { id: "ia-ada", name: "Ada Lovelace", email: "ada@acme.example" }, "Ada Lovelace", "ada@acme.example"],
    ["a name that is the email", { id: "ia-ada", name: "ada@acme.example", email: "ada@acme.example" }, "ada@acme.example", undefined],
    ["no name, an email", { id: "ia-ada", name: "", email: "ada@acme.example" }, "ada@acme.example", undefined],
    ["a name, no email", { id: "ia-ada", name: "Ada Lovelace", email: "" }, "Ada Lovelace", undefined],
    ["a name that is the email in another case", { id: "ia-ada", name: "Ada@Acme.Example", email: "ada@acme.example" }, "ada@acme.example", undefined],
    ["only an id", { id: "ia-ada" }, "ia-ada", undefined],
  ])("%s", (_case, person, name, description) => {
    expect(personLabel(person)).toEqual({ name, description });
  });

  it("names nobody as empty", () => {
    expect(personLabel(undefined)).toEqual({ name: "", description: undefined });
  });
});
