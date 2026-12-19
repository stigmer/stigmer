/**
 * Pins strict-json.ts, the reader both of the authorization module's data
 * inputs go through (the compiled model, model/openfga-json.ts, and the
 * `.fga.yaml` store tests, store-test-kit.ts): each read refuses a value of
 * the wrong shape with a message that opens with where it failed, and
 * returns a value of the right shape as it is. The model reader's own tests
 * feed only well-formed shapes, so these cases are the one place a wrong
 * shape is handed to it.
 */
import { describe, expect, it } from "vitest";

import { list, optionalList, record, text } from "../strict-json.js";

const where = "authorization-model.json: type_definitions[0].metadata";

describe("record", () => {
  it("refuses anything but a mapping, null and a list included", () => {
    for (const value of [null, "text", 3, []]) {
      expect(() => record(value, where)).toThrow(
        `${where}: expected a mapping`,
      );
    }
  });

  it("returns the mapping it is given", () => {
    const value = { a: 1 };
    expect(record(value, where)).toBe(value);
  });

  it("refuses a key outside allowedKeys when they are given, and admits any key when they are not", () => {
    expect(() => record({ a: 1, b: 2 }, where, ["a"])).toThrow(
      `${where}: unknown key 'b'`,
    );
    expect(record({ a: 1, b: 2 }, where)).toEqual({ a: 1, b: 2 });
  });
});

describe("list", () => {
  it("refuses anything but a list", () => {
    for (const value of [{}, "abc"]) {
      expect(() => list(value, where)).toThrow(`${where}: expected a list`);
    }
  });

  it("returns the list it is given", () => {
    const value = [1, 2];
    expect(list(value, where)).toBe(value);
  });
});

describe("optionalList", () => {
  it("reads an absent key as the empty list, and a present one as list does", () => {
    expect(optionalList(undefined, where)).toEqual([]);
    expect(() => optionalList({}, where)).toThrow(`${where}: expected a list`);
  });
});

describe("text", () => {
  it("refuses anything but a string, an absent key included", () => {
    for (const value of [3, undefined]) {
      expect(() => text(value, where)).toThrow(`${where}: expected a string`);
    }
  });

  it("returns the string it is given", () => {
    expect(text("s", where)).toBe("s");
  });
});
