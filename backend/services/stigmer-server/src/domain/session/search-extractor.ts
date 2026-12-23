/**
 * Session search extractor (both sides: the index side, the query side). Sessions are conversation threads between a user and an agent;
 * the summary is spec.subject (the conversation topic). An eval run's tries
 * are not indexed, so a search finds a person's own conversations, as the
 * session list shows them.
 */
import type { Message } from "@bufbuild/protobuf";

import { SessionSchema } from "@stigmer/apis/ai/stigmer/agentic/session/v1/api_pb";
import type { Session } from "@stigmer/apis/ai/stigmer/agentic/session/v1/api_pb";
import { ApiResourceKind } from "@stigmer/apis/ai/stigmer/commons/apiresource/apiresourcekind/api_resource_kind_pb";
import { ApiResourceVisibility } from "@stigmer/apis/ai/stigmer/commons/apiresource/enum_pb";
import type { SearchResult } from "@stigmer/apis/ai/stigmer/search/v1/io_pb";

import type { SearchIndexEntry } from "../../store/interface.js";
import { buildSearchResult } from "../../query/search/extractor.js";
import type { SearchableExtractor } from "../../query/search/extractor.js";
import { isEvalRun } from "../eval-run/run-label.js";

export const sessionSearchExtractor: SearchableExtractor = {
  kind: ApiResourceKind.session,
  schema: SessionSchema,

  getSearchSummary(resource: Message): string {
    // The summary: spec.subject.
    const session = resource as unknown as Session;
    return session.spec?.subject ?? "";
  },

  toSearchResult(resource: Message, score: number): SearchResult | undefined {
    const session = resource as unknown as Session;
    return buildSearchResult({
      kind: ApiResourceKind.session,
      metadata: session.metadata,
      summary: session.spec?.subject ?? "",
      score,
      createdAt: session.status?.audit?.specAudit?.createdAt,
      updatedAt: session.status?.audit?.specAudit?.updatedAt,
    });
  },

  getSearchIndexEntry(resource: Message): SearchIndexEntry | undefined {
    const session = resource as unknown as Session;
    const metadata = session.metadata;
    // A try's session carries the same label as its run.
    if (metadata === undefined || isEvalRun(session)) {
      return undefined;
    }
    return {
      name: metadata.name,
      description: session.spec?.subject ?? "",
      // Tags join space-separated — the index entry carries one tags
      // string.
      tags: metadata.tags.join(" "),
      org: metadata.org,
      // The enum NAME string, the value every index entry stores.
      visibility: ApiResourceVisibility[metadata.visibility] ?? "",
      createdAt: Number(
        session.status?.audit?.specAudit?.createdAt?.seconds ?? 0n,
      ),
    };
  },
};
