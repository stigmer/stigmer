// Pins the CLI's contract-derived kind metadata (registry/metadata.ts) to
// the exact CLI kind set, including the special-case run, and checks that
// every row reads the canonical name, display name and ID prefix from the
// enum's kind_meta option.

import { getOption } from "@bufbuild/protobuf";
import {
  ApiResourceKind,
  ApiResourceKindSchema,
  kind_meta,
} from "@stigmer/apis/ai/stigmer/commons/apiresource/apiresourcekind/api_resource_kind_pb";
import { describe, expect, it, vi } from "vitest";

import { CLI_RELEVANT_KINDS, KIND_META } from "../metadata.js";

describe("the CLI's kind table", () => {
  it("contains exactly the CLI-relevant kinds plus run", () => {
    expect(CLI_RELEVANT_KINDS).not.toContain(ApiResourceKind.run);
    expect(new Set(KIND_META.keys())).toEqual(
      new Set([...CLI_RELEVANT_KINDS, ApiResourceKind.run]),
    );
  });
  it("rejects a CLI kind missing its contract option", async () => {
    vi.resetModules();
    vi.doMock("@bufbuild/protobuf", async (importOriginal) => ({
      ...(await importOriginal<typeof import("@bufbuild/protobuf")>()),
      hasOption: () => false,
    }));
    try {
      await expect(import("../metadata.js")).rejects.toThrow(
        `kind_meta extension not found for kind: ${ApiResourceKind.organization}`,
      );
    } finally {
      vi.doUnmock("@bufbuild/protobuf");
      vi.resetModules();
    }
  });
  it.each(
    [...KIND_META.entries()].map(
      ([kind, meta]) => [ApiResourceKind[kind], kind, meta] as const,
    ),
  )("%s equals its kind_meta in the contract", (_name, kind, meta) => {
    const value = ApiResourceKindSchema.values.find((v) => v.number === kind);
    expect(value, `ApiResourceKind ${kind} is in the contract`).toBeDefined();
    const contract = getOption(value!, kind_meta);
    expect({
      name: meta.name,
      displayName: meta.displayName,
      idPrefix: meta.idPrefix,
    }).toEqual({
      name: contract.name,
      displayName: contract.displayName,
      idPrefix: contract.idPrefix,
    });
  });
});
