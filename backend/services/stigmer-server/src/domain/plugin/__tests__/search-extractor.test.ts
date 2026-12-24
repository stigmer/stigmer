/**
 * Pins the plugin search extractor's result: filed under the `plugin` kind
 * with the plugin's identity, its description as the summary, and the maker
 * and made day its spec audit holds, the same creator a get returns. A
 * plugin without metadata projects to nothing.
 */
import { create } from "@bufbuild/protobuf";
import { describe, expect, it } from "vitest";

import { PluginSchema } from "@stigmer/apis/ai/stigmer/agentic/plugin/v1/api_pb";
import { ApiResourceKind } from "@stigmer/apis/ai/stigmer/commons/apiresource/apiresourcekind/api_resource_kind_pb";

import { pluginSearchExtractor } from "../search-extractor.js";

const plugin = create(PluginSchema, {
  metadata: { id: "plg_search", name: "Ledger tools", slug: "ledger-tools", org: "acme" },
  spec: { description: "Reads and checks ledgers." },
  status: {
    audit: {
      specAudit: {
        createdBy: { id: "usr_ada", displayName: "Ada Lovelace", email: "ada@acme.test" },
        createdAt: { seconds: 1_700_000_000n },
        updatedAt: { seconds: 1_700_000_500n },
      },
    },
  },
});

describe("pluginSearchExtractor", () => {
  it("answers the plugin's description as its summary", () => {
    expect(pluginSearchExtractor.getSearchSummary(plugin)).toBe("Reads and checks ledgers.");
  });

  it("projects a result under plugin naming its maker and the day it was made", () => {
    const result = pluginSearchExtractor.toSearchResult(plugin, 0.5);

    expect(result?.kind).toBe(ApiResourceKind.plugin);
    expect(result?.id).toBe("plg_search");
    expect(result?.qualifiedSlug).toBe("acme/ledger-tools");
    expect(result?.description).toBe("Reads and checks ledgers.");
    expect(result?.score).toBe(0.5);
    expect(result?.createdBy?.id).toBe("usr_ada");
    expect(result?.createdBy?.displayName).toBe("Ada Lovelace");
    expect(result?.createdAt?.seconds).toBe(1_700_000_000n);
    expect(result?.updatedAt?.seconds).toBe(1_700_000_500n);
  });

  it("projects nothing for a plugin without metadata", () => {
    expect(pluginSearchExtractor.toSearchResult(create(PluginSchema), 1)).toBeUndefined();
  });
});
