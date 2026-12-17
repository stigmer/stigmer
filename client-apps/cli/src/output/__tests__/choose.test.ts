// The numbered question: what it prints, that only one of its numbers is an
// answer (anything else asks again), and that the input ending is no answer.

import { PassThrough } from "node:stream";
import { describe, expect, it } from "vitest";
import { chooseNumber } from "../choose.js";

/** Ask over a fake terminal that types the next reply each time the question appears, then ends. */
async function ask(...replies: string[]): Promise<{ picked: number | undefined; shown: string }> {
  const input = new PassThrough();
  const output = new PassThrough();
  let shown = "";
  let asked = 0;
  output.on("data", (chunk: Buffer) => {
    shown += chunk.toString("utf8");
    const questions = shown.split("Which one?").length - 1;
    while (asked < questions) {
      const reply = replies[asked];
      asked += 1;
      if (reply === undefined) input.end();
      else input.write(`${reply}\n`);
    }
  });
  const picked = await chooseNumber("Two lists", ["short", "long"], { input, output });
  return { picked, shown };
}

describe("chooseNumber", () => {
  it("numbers the options under the heading and returns the one picked", async () => {
    const { picked, shown } = await ask("2");
    expect(picked).toBe(1);
    expect(shown).toContain("Two lists\n\n  1. short\n  2. long\n\nWhich one? [1-2] ");
  });

  it("asks again until the answer is one of the numbers", async () => {
    const { picked, shown } = await ask("", "0", "3", "long", "1.5", " 1 ");
    expect(picked).toBe(0);
    expect(shown.split("Which one?")).toHaveLength(7);
  });

  it("is no answer when the input ends", async () => {
    expect((await ask()).picked).toBeUndefined();
  });
});
