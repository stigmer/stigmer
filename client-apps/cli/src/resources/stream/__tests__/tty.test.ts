// Pins who the plaintext path may ask an approval by line: a person who sees
// the question and can type the answer, which needs a terminal on both stdin
// and stdout and no CI flag. A dumb terminal that cannot draw the full view
// can still be asked; a pipe on either side, or CI, cannot, so scripts and
// `| tee` keep answering by `--approve-default`.

import { describe, expect, it } from "vitest";
import { canAskByLine } from "../tty.js";

const tty = { isTTY: true };
const pipe = { isTTY: false };

describe("canAskByLine", () => {
  it("asks on a dumb terminal with both ends a terminal", () => {
    expect(canAskByLine({ stdin: tty, stdout: tty, env: { TERM: "dumb" } })).toBe(true);
  });

  it.each([
    { what: "stdin piped", stdin: pipe, stdout: tty, env: { TERM: "dumb" } },
    { what: "stdout piped", stdin: tty, stdout: pipe, env: { TERM: "dumb" } },
    { what: "CI=true", stdin: tty, stdout: tty, env: { TERM: "dumb", CI: "true" } },
    { what: "CI empty", stdin: tty, stdout: tty, env: { TERM: "dumb", CI: "" } },
    { what: "CONTINUOUS_INTEGRATION=1", stdin: tty, stdout: tty, env: { CONTINUOUS_INTEGRATION: "1" } },
  ])("never asks with $what", ({ stdin, stdout, env }) => {
    expect(canAskByLine({ stdin, stdout, env })).toBe(false);
  });

  it.each(["0", "false"])("reads CI=%s as off, as Ink does", (value) => {
    expect(canAskByLine({ stdin: tty, stdout: tty, env: { CI: value } })).toBe(true);
  });
});
