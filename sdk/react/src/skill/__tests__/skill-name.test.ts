/**
 * The uploader's copy of the server's skill-name rule: it takes what the
 * server takes and refuses what the server refuses, and it is the rule the
 * protos state today.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  SKILL_NAME_PATTERN,
  SLUG_MAX_LENGTH,
  SLUG_MIN_LENGTH,
  SLUG_PATTERN,
  skillNameAccepted,
  skillSlugOf,
} from "../skill-name.js";

const apis = (path: string) => readFileSync(resolve(process.cwd(), "../../apis", path), "utf8");

describe("a skill's name", () => {
  it("is held to the rule spec.proto and metadata.proto state", () => {
    const spec = apis("ai/stigmer/agentic/skill/v1/spec.proto");
    expect(spec).toContain(`string name = 3 [(buf.validate.field).string.pattern = "${SKILL_NAME_PATTERN.source.replaceAll("\\", "\\\\")}"];`);
    const slug = apis("ai/stigmer/commons/apiresource/metadata.proto");
    const field = slug.slice(slug.indexOf("string slug = 2"), slug.indexOf("];", slug.indexOf("string slug = 2")));
    expect(field).toContain(`min_len = ${SLUG_MIN_LENGTH}`);
    expect(field).toContain(`max_len = ${SLUG_MAX_LENGTH}`);
    expect(field).toContain(`pattern = "${SLUG_PATTERN.source}"`);
  });

  it("takes the names the server takes, a namespaced one included", () => {
    for (const name of ["chart-of-accounts", "finance.chart-of-accounts", "platform.planton-architecture", "ab", "a1", "x".repeat(63)]) {
      expect(skillNameAccepted(name), name).toBe(true);
    }
    expect(skillSlugOf("finance.chart-of-accounts")).toBe("finance-chart-of-accounts");
  });

  it("refuses the names the server refuses", () => {
    for (const name of ["Chart of Accounts", "month-end-", "a--b", "a.-b", "-a", "x".repeat(64), "a", "1password", "9.lives", ""]) {
      expect(skillNameAccepted(name), name).toBe(false);
    }
  });
});
