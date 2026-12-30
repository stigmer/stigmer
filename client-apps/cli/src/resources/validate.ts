// Offline resource validation: parse a YAML document into its proto schema.
//
// protobuf-es `fromJson` performs structural validation — field types, required
// shapes, and enum membership — without a server round-trip. The accepted kinds are the file-based verbs
// (apply/validate) that carry a YAML representation.

import { type DescMessage, fromJson, type JsonValue } from "@bufbuild/protobuf";
import type { ApiResourceKind } from "@stigmer/apis/ai/stigmer/commons/apiresource/apiresourcekind/api_resource_kind_pb";
import { APPLY_HANDLERS } from "./apply/handlers.js";

// Exported for the verb/dispatch conformance suite (registry/registry.test.ts),
// which holds this map and the matrix's Verb.Validate promises to strict
// bidirectional equality — the stigmer/stigmer#353 drift class. Built directly
// from APPLY_HANDLERS so every kind `apply` accepts stays validatable offline.
// Command code resolves schemas through `schemaForValidate`, never this map
// directly.
export const VALIDATE_SCHEMAS: ReadonlyMap<ApiResourceKind, DescMessage> = new Map<ApiResourceKind, DescMessage>(
  Array.from(APPLY_HANDLERS, ([kind, handler]) => [kind, handler.schema]),
);

export function schemaForValidate(kind: ApiResourceKind): DescMessage | undefined {
  return VALIDATE_SCHEMAS.get(kind);
}

/** Structurally validate a parsed YAML document against its proto schema. */
export function validateDocument(schema: DescMessage, document: JsonValue): void {
  // ignoreUnknownFields mirrors the server's lenient unmarshal: forward-compat
  // fields a newer server adds should not fail a slightly older CLI.
  fromJson(schema, document, { ignoreUnknownFields: true });
}
