/**
 * A name beside an email is shown only when it says something the email
 * does not (stigmer#3629): an account named by its own address, in any
 * case or with stray spaces, shows the address once.
 */

import { describe, expect, it } from "vitest";
import { distinctName } from "../distinct-name.js";

describe("distinctName", () => {
  it("keeps a real name, trimmed", () => {
    expect(distinctName("  Ada Lovelace ", "ada@acme.example")).toBe("Ada Lovelace");
  });

  it("drops a name that is the email, whatever its case and spacing", () => {
    expect(distinctName("ada@acme.example", "ada@acme.example")).toBeUndefined();
    expect(distinctName(" Ada@Acme.Example ", "ada@acme.example")).toBeUndefined();
  });

  it("drops a missing or blank name", () => {
    expect(distinctName(undefined, "ada@acme.example")).toBeUndefined();
    expect(distinctName("   ", "ada@acme.example")).toBeUndefined();
  });

  it("keeps a name when there is no email to repeat", () => {
    expect(distinctName("Ada", undefined)).toBe("Ada");
  });
});
