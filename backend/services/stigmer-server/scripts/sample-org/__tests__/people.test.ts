// A secret kept in a file, such as a shared stack's database URL, is read
// only from a file its owner alone may read, trimmed of its line end.
// Domain: development tool (the sample organization).
import { chmodSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { PeopleFileRefusal, readSecretFile } from "../people.js";

describe("a secret file", () => {
  const dir = mkdtempSync(join(tmpdir(), "sample-org-secret-"));

  it("reads an owner-only file, trimmed", () => {
    const path = join(dir, "database");
    writeFileSync(path, "postgres://u:p@127.0.0.1:5432/db\n", { mode: 0o600 });
    expect(readSecretFile(path)).toBe("postgres://u:p@127.0.0.1:5432/db");
  });

  it("refuses a file others may read", () => {
    const path = join(dir, "open");
    writeFileSync(path, "postgres://u:p@127.0.0.1:5432/db\n");
    chmodSync(path, 0o644);
    expect(() => readSecretFile(path)).toThrow(PeopleFileRefusal);
  });

  it("refuses an empty file", () => {
    const path = join(dir, "empty");
    writeFileSync(path, "\n", { mode: 0o600 });
    expect(() => readSecretFile(path)).toThrow(/is empty/);
  });
});
