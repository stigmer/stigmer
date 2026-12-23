"use client";

// The moment between a reload and the conversation the tab remembers: the
// thread's loading skeleton, while the server is asked once whether this
// person can still open it. Asked before the conversation view is shown,
// because that view answers a refusal with "This session didn't open", and
// a person whose conversation is gone, or who signed in after somebody
// else, should simply get a new chat.

import { useEffect, useRef } from "react";
import { classifyError } from "@stigmer/client";
import { useStigmer } from "@stigmer/react-core";
import { ConversationLoading } from "./LazySessionViewer.js";

/**
 * What to do with a remembered conversation:
 *
 * - `open`: show it;
 * - `forget`: it is gone, not this person's, or not a conversation's id;
 * - `leave`: no sign-in reached Stigmer, which the new chat says in its own
 *   words; the conversation may still be theirs once they are signed in.
 */
export type ReopenAnswer = "open" | "forget" | "leave";

/** The answer a failed read gives (see {@link ReopenAnswer}). */
export function reopenAnswerFor(error: unknown): ReopenAnswer {
  switch (classifyError(error)) {
    case "not-found":
    case "permission":
    case "validation":
      return "forget";
    case "auth":
      return "leave";
    default:
      // No connection, or a server in trouble: the conversation view says
      // the conversation is safe, and offers Try again.
      return "open";
  }
}

/** Props for {@link ReopenConversation}. */
export interface ReopenConversationProps {
  readonly sessionId: string;
  /** Called once with what to do. */
  readonly onAnswer: (answer: ReopenAnswer) => void;
}

/** Asks whether `sessionId` can be reopened, under the loading skeleton (module header). */
export function ReopenConversation({ sessionId, onAnswer }: ReopenConversationProps) {
  const stigmer = useStigmer();
  const answerRef = useRef(onAnswer);
  answerRef.current = onAnswer;
  useEffect(() => {
    let live = true;
    const answer = (value: ReopenAnswer) => {
      if (live) answerRef.current(value);
    };
    stigmer.session.get(sessionId).then(
      () => answer("open"),
      (error: unknown) => answer(reopenAnswerFor(error)),
    );
    return () => {
      live = false;
    };
  }, [stigmer, sessionId]);
  return <ConversationLoading />;
}
