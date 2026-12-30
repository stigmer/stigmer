// Unit tests for reading a secret from an environment variable the caller
// names: the value comes back whole, and an unset or empty variable is
// refused in the one wording every command that reads one shares.

import { describe, expect, it } from "vitest";
import { UsageError } from "../../errors/index.js";
import { readEnvValue } from "../env-value.js";

describe("readEnvValue", () => {
  it("returns the named variable's value whole", () => {
    expect(readEnvValue("GITHUB_TOKEN", { GITHUB_TOKEN: "ghs_abc\n" })).toBe("ghs_abc\n");
  });

  it("refuses an unset variable by name", () => {
    expect(() => readEnvValue("GITHUB_TOKEN", {})).toThrow(
      new UsageError("environment variable GITHUB_TOKEN is not set or empty"),
    );
  });

  it("refuses an empty variable in the same words", () => {
    expect(() => readEnvValue("GITHUB_TOKEN", { GITHUB_TOKEN: "" })).toThrow(
      "environment variable GITHUB_TOKEN is not set or empty",
    );
  });
});
