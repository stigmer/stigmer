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
// call) or allow-all (a grant).
//
// Who answers a run's asks is decided once (`whoAnswers`), and creation,
// the plain and JSON paths and the live view all read that decision. A
// person can answer when one is at the terminal (plain or live output,
// stdin and stdout terminals, no CI). The live view leaves that person the
// whole view, asks included, as it always has; the flag settles its asks
// only where nobody can answer. The plain path's flag answers instead of
// asking, as it always has. With neither a person nor the flag, a run
// nobody follows to answer (not detached, no `--auto-approve`) is answered
// by nobody: it is created unattended (RunSpec.approval_mode), so its asks
// are skipped by the server and never wait. An unset flag still
// denies, with NO_ONE_COULD_ANSWER: a server older than that field runs the
// turn interactive, and a headless run cannot leave the call unanswered, or
// its turn would wait forever.

import { create } from "@bufbuild/protobuf";
import {
  ConfirmToolUseInputSchema,
  GrantPermissionInputSchema,
  type ConfirmToolUseInput,
  type GrantPermissionInput,
} from "@stigmer/apis/ai/stigmer/agentic/session/v1/io_pb";
import { NO_ONE_COULD_ANSWER } from "@stigmer/client";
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

/** What decides who answers a run's asks. */
export interface AskContext {
  readonly approveDefault: ApproveDefault;
  /** `--auto-approve`: nothing asks. */
  readonly autoApprove: boolean;
  /** `--detach`: the run is followed by nobody now, and its asks wait for the console or `runs approve`. */
  readonly detach: boolean;
  /** The output path: JSON never asks a person, even on a terminal. */
  readonly output: "inline" | "json";
  /** Whether a person can be asked at the terminal (`canAskByLine`). */
  readonly personAtTerminal: boolean;
}

/** The one decision of who answers a run's asks (module header). */
export interface WhoAnswers {
  /** A person at the terminal can answer: the live view's prompt, and the plain path's line question when the flag is unset. */
  readonly personCanAnswer: boolean;
  /** Nobody can answer: the run is created unattended. */
  readonly nobody: boolean;
}

/** Decide who answers a run's asks: a person, the flag, or nobody. */
export function whoAnswers(context: AskContext): WhoAnswers {
  const flagAnswers = context.approveDefault !== "";
  const personCanAnswer = context.output === "inline" && context.personAtTerminal;
  const nobody = !flagAnswers && !context.autoApprove && !context.detach && !personCanAnswer;
  return { personCanAnswer, nobody };
}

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
      return { kind: "deny", reason: NO_ONE_COULD_ANSWER };
  }
}

/** How the live view settles an ask nobody there can answer: the flag's allow, else deny. */
export function viewApproveDefault(choice: ApproveDefault): "approve" | "deny" {
  return choice === "allow" || choice === "allow-all" ? "approve" : "deny";
}

/** How a command names the way to let a call nobody could approve run: in the live view's line, and in the closing lines. */
export interface AllowHint {
  /** The setting the live view names ("Use … to allow"). */
  readonly view: string;
  /** What the closing lines say to do ("To let it run, …"). */
  readonly closing: string;
}

/** `stigmer run`, which takes the flag. */
export const RUN_ALLOW: AllowHint = { view: "--approve-default allow", closing: "add --approve-default allow (or allow-all)" };

/** `stigmer resume`, which does not: the flag belongs to the next run. */
export const RESUME_ALLOW: AllowHint = {
  view: "stigmer run --approve-default allow",
  closing: "start the run with stigmer run --approve-default allow",
};

/** What the agent reads when the live view denies an ask nobody there can answer: the flag's reason when it chose deny. */
export function viewDenyReason(choice: ApproveDefault): string {
  return choice === "deny" ? DENY_REASON : NO_ONE_COULD_ANSWER;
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
