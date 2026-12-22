/**
 * One version of an agent's evals read for a download, through the SDK's
 * `downloadEvalArchive`: the link lane first, the inline read when the
 * link cannot be fetched (in a browser, a store without a CORS policy for
 * this origin is a refused fetch), the bytes checked against the digest
 * either way. A fallback is said on the console, as the skill reader says
 * its own, so a store missing its CORS policy stays visible.
 *
 * @internal Not part of the public `@stigmer/react-sdk` API.
 */

import { downloadEvalArchive, type DownloadedEvalArchive, type Stigmer } from "@stigmer/client";
import { agentEvalsAt } from "./agent-evals.js";

/** The agent's evals at `version` ("" is the current version), checked against their digest. */
export function readAgentEvalsArchive(stigmer: Stigmer, agentId: string, version: string): Promise<DownloadedEvalArchive> {
  return downloadEvalArchive(stigmer.eval, agentEvalsAt(agentId, version), stigmer.fetch, {
    onLinkFailed: (reason) =>
      console.warn(
        "[stigmer] eval archive download URL fetch failed (bucket CORS not provisioned for this origin?): falling back to the inline read",
        reason,
      ),
  });
}
