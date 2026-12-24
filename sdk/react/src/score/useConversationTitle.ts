"use client";

/**
 * A run's conversation, by its title, for a list of answers (Quality's
 * Needs a look): `known` when it is the conversation's own title. While
 * the conversation is read, the row says so; one with no title, or one
 * that cannot be read, stands as the run's request's first words, read
 * only then. Each row reads its own: a page holds at most
 * `FLAGGED_PAGE_SIZE`, and rows of one conversation share its cached read.
 * Pinned by `../agent/quality/__tests__/NeedsALookRoom.test.tsx`.
 *
 * @internal Not part of the public `@stigmer/react-sdk` API.
 */

import { useSession, useStigmer } from "@stigmer/react-core";
import { useFetch } from "@stigmer/react-core/internal";

/** How many of a request's first words stand in for a conversation with no title. */
const REQUEST_WORDS = 7;

/** A run's conversation by its title (the module header). */
export function useConversationTitle(
  sessionId: string,
  runId: string,
): { readonly text: string; readonly known: boolean } {
  const stigmer = useStigmer();
  const { session, isLoading, error } = useSession(sessionId === "" ? null : sessionId);
  const subject = session?.spec?.subject.trim() ?? "";
  const settled = sessionId === "" || error !== null || (!isLoading && session !== null);
  const needsRequest = settled && subject === "" && runId !== "";
  const { data: request } = useFetch<string | null>(
    needsRequest ? async () => (await stigmer.run.get(runId)).spec?.message ?? "" : null,
    [needsRequest, runId, stigmer],
    null,
  );
  if (subject !== "") return { text: subject, known: true };
  if (!settled) return { text: "Reading the conversation\u2019s title\u2026", known: false };
  const words = (request ?? "").trim().split(/\s+/).filter((word) => word !== "");
  if (words.length === 0) return { text: "A conversation with no title", known: false };
  const cut = words.length > REQUEST_WORDS;
  return { text: `${words.slice(0, REQUEST_WORDS).join(" ")}${cut ? "\u2026" : ""}`, known: false };
}
