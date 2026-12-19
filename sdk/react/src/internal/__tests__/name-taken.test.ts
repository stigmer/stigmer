// What counts as a taken name: the server's refusal of a create whose name
// the organization already holds, and nothing else a create can fail with.

import { describe, expect, it } from "vitest";
import { Code } from "@connectrpc/connect";
import { StigmerError } from "@stigmer/client";
import { isNameTaken } from "../name-taken.js";

describe("isNameTaken", () => {
  it("is the server's already-exists refusal", () => {
    expect(isNameTaken(new StigmerError("already-exists", "Agent already exists", Code.AlreadyExists))).toBe(true);
  });

  it("is no other refusal, no plain error that says the words, and no absence of one", () => {
    expect(isNameTaken(new StigmerError("permission-denied", "You can't create agents here", Code.PermissionDenied))).toBe(false);
    expect(isNameTaken(new Error("already-exists"))).toBe(false);
    expect(isNameTaken(null)).toBe(false);
  });
});
