// The CLI's kind metadata is read from the contract's kind_meta enum-value
// option. The CLI chooses which kinds it understands; the contract owns
// their canonical names, display names and ID prefixes. The parity tests
// pin both the fields and the exact membership of the table.

import { getOption, hasOption } from "@bufbuild/protobuf";
import {
  ApiResourceKind,
  ApiResourceKindSchema,
  kind_meta,
} from "@stigmer/apis/ai/stigmer/commons/apiresource/apiresourcekind/api_resource_kind_pb";

export interface KindMeta {
  /** Proto kind_meta.name — also the YAML `kind` value (e.g. "ChannelApp"). */
  readonly name: string;
  /** Proto kind_meta.display_name (e.g. "Channel App"). */
  readonly displayName: string;
  /** Proto kind_meta.id_prefix (e.g. "chn"): what new ids are minted with. */
  readonly idPrefix: string;
}

// Kinds that are user-facing in the CLI and therefore registered as addressable
// types. Note: run is
// intentionally excluded — it is driven through its dedicated
// RunQueryController RPCs as a command special-case, not the generic
// verb dispatch, even though it carries kind metadata below and a verb-support
// entry below.
export const CLI_RELEVANT_KINDS: readonly ApiResourceKind[] = [
  ApiResourceKind.organization,
  ApiResourceKind.agent,
  ApiResourceKind.skill,
  ApiResourceKind.plugin,
  ApiResourceKind.api_key,
  ApiResourceKind.federation_issuer,
  ApiResourceKind.oauth_app,
  ApiResourceKind.vault,
  ApiResourceKind.channel,
  ApiResourceKind.channel_app,
  ApiResourceKind.routine,
  ApiResourceKind.environment,
  ApiResourceKind.session,
  ApiResourceKind.file,
  ApiResourceKind.score,
  ApiResourceKind.scoring_rule,
  ApiResourceKind.eval,
  ApiResourceKind.eval_run,
];

/** Read the canonical fields, failing if a CLI kind has no contract metadata. */
function readKindMeta(kind: ApiResourceKind): KindMeta {
  const value = ApiResourceKindSchema.values.find(
    (entry) => entry.number === kind,
  );
  if (value === undefined || !hasOption(value, kind_meta)) {
    throw new Error(`kind_meta extension not found for kind: ${kind}`);
  }
  const meta = getOption(value, kind_meta);
  return {
    name: meta.name,
    displayName: meta.displayName,
    idPrefix: meta.idPrefix,
  };
}

export const KIND_META: ReadonlyMap<ApiResourceKind, KindMeta> = new Map(
  [...CLI_RELEVANT_KINDS, ApiResourceKind.run].map((kind) => [
    kind,
    readKindMeta(kind),
  ]),
);
