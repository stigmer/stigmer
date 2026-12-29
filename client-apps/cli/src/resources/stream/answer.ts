// Answering a tool use that waits for a person, through the session's own
// methods. A headless run answers every ask with its `--approve-default`;
// `runs approve` answers one ask by hand.
//
//   allow ... confirmToolUse with result allow
//   deny .... confirmToolUse with result deny, and the reason the agent reads
//   grant ... grantPermission: this call and every waiting call of its class
//             run for the rest of the turn
//
// `--approve-default` picks one answer per run, in the session's own words:
// allow, deny (with a neutral reason, so the agent carries on without the
// call) or allow-all (a grant). When unset, the agent needs to know that
// nobody could answer so it can tell the user which calls it could not run.

import { create } from "@bufbuild/protobuf";
import {
  ConfirmToolUseInputSchema,
  GrantPermissionInputSchema,
  type ConfirmToolUseInput,
  type GrantPermissionInput,
} from "@stigmer/apis/ai/stigmer/agentic/session/v1/io_pb";
import { NO_TERMINAL_DENIAL } from "@stigmer/client";
import { UsageError } from "../../errors/index.js";

/** The `--approve-default` choice; "" when the flag is unset. */
export type ApproveDefault = "" | "allow" | "deny" | "allow-all";

/** One answer to a waiting tool use. */
export type AskAnswer =
  | { readonly kind: "allow" }
  | { readonly kind: "deny"; readonly reason: string }
  | { readonly kind: "grant" };

/** The reason `--approve-default` denies a call with: the agent reads it and goes on. */
export const DENY_REASON = "Denied by --approve-default: carry on without this call.";

/** The reason a person's plain no (or an unclear answer) at the terminal denies with. */
export const PERSON_DENY_REASON = "Denied at the terminal: carry on without this call.";

/** The slice of the session client an answer goes through. */
export interface AnswerClient {
  readonly session: {
    confirmToolUse(input: ConfirmToolUseInput): Promise<unknown>;
    grantPermission(input: GrantPermissionInput): Promise<unknown>;
  };
}

/**
 * Parse `--approve-default`. Case-insensitive, with `allow_all` and
 * `allowall` read as allow-all; empty means unset.
 */
export function parseApproveDefault(value: string): ApproveDefault {
  const word = value.trim().toLowerCase();
  switch (word) {
    case "":
      return "";
    case "allow":
      return "allow";
    case "deny":
      return "deny";
    case "allow-all":
    case "allow_all":
    case "allowall":
      return "allow-all";
  }
  throw new UsageError(`invalid --approve-default value "${value}": must be one of: allow, deny, allow-all`);
}

/** The answer a run's `--approve-default` gives every ask. */
export function answerFor(choice: ApproveDefault): AskAnswer {
  switch (choice) {
    case "allow":
      return { kind: "allow" };
    case "allow-all":
      return { kind: "grant" };
    case "deny":
      return { kind: "deny", reason: DENY_REASON };
    case "":
      return { kind: "deny", reason: NO_TERMINAL_DENIAL };
  }
}

/** The answer's word, for a status line: allowed, denied, allowed for the turn. */
export function answerWord(answer: AskAnswer): string {
  switch (answer.kind) {
    case "allow":
      return "allowed";
    case "deny":
      return "denied";
    case "grant":
      return "allowed for the rest of the turn";
  }
}

/** Send one answer for the tool use `toolUseId` of the session. */
export async function submitAnswer(
  client: AnswerClient,
  sessionId: string,
  toolUseId: string,
  answer: AskAnswer,
): Promise<void> {
  if (answer.kind === "grant") {
    await client.session.grantPermission(create(GrantPermissionInputSchema, { sessionId, toolUseId }));
    return;
  }
  await client.session.confirmToolUse(
    create(ConfirmToolUseInputSchema, {
      sessionId,
      toolUseId,
      result: answer.kind,
      denyMessage: answer.kind === "deny" ? answer.reason : "",
    }),
  );
}
