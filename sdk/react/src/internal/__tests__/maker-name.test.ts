/**
 * Pins makerName, the kit's one rule for naming who made a resource: the
 * name first, the email when there is no name, and nothing (never the
 * account id) when there is neither.
 */
import { create } from "@bufbuild/protobuf";
import { ApiResourceAuditActorSchema } from "@stigmer/apis/ai/stigmer/commons/apiresource/status_pb";
import { describe, expect, it } from "vitest";

import { makerName } from "../maker-name.js";

describe("makerName", () => {
  it("names the maker by name, else by email", () => {
    expect(makerName(create(ApiResourceAuditActorSchema, { id: "usr_1", displayName: "Ada Lovelace", email: "ada@acme.test" }))).toBe("Ada Lovelace");
    expect(makerName(create(ApiResourceAuditActorSchema, { id: "usr_1", email: "ada@acme.test" }))).toBe("ada@acme.test");
  });

  it("names no one rather than an account id", () => {
    expect(makerName(create(ApiResourceAuditActorSchema, { id: "usr_1" }))).toBe("");
    expect(makerName(undefined)).toBe("");
  });
});
