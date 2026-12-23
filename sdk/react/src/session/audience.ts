/**
 * Who the session organisms (`SessionViewer` / `NewSessionViewer`) are
 * presented to.
 *
 * - `"integrator"` (default) — the full configuration surface: agent
 *   picker, MCP servers, skills, and the vaults the conversation uses.
 *   The presentation used by the Stigmer Console, where the person at
 *   the keyboard is composing the session's configuration.
 * - `"endUser"` — a curated, product-embedded chat. The agent (and its
 *   MCP servers, skills, and identity) is configured upstream by the
 *   embedding platform; the end user chats, picks a model, toggles
 *   Agent/Plan mode, attaches files and workspaces, and opens the run
 *   settings, unless the host hides them (`showModelSelector`,
 *   `showInteractionModePicker`, `enableFiles`, `enableWorkspace`,
 *   `showRunSettings`), but never reconfigures the agent. The organisms
 *   lock the agent and hide the integrator pickers in the composer; the
 *   side panel shows no session configuration.
 *   The harness is never offered to an end user: the conversation runs
 *   on the agent's own harness, and no harness name shows beside the
 *   model, since it names Stigmer's machinery to people who use the
 *   embedding product, not Stigmer.
 * - `"guest"` — an anonymous visitor of an agent's public chat link or
 *   embed, authenticated by a guest token. Pure chat: everything
 *   `"endUser"` hides plus the model and Agent/Plan pickers,
 *   file uploads, the workspace picker, and the session panel. Guest is
 *   behavioral, not just cosmetic — the organisms also skip the
 *   org-level reads a guest principal cannot make (session→agent
 *   derivation, vaults) and never fall back to the
 *   built-in assistant. Approval mechanics are
 *   also withheld: the HITL gate protects the ORG's tools and
 *   an anonymous visitor is not its trustee — guest runs run in
 *   unattended approval mode server-side (gated tools auto-skip and the
 *   agent explains in plain language), so tool-approval vocabulary never
 *   reaches a guest.
 * - `"observer"` — a read-only transcript for someone watching a
 *   conversation they cannot participate in, e.g. a channel connector
 *   or org admin reviewing a Slack/WhatsApp conversation the channel
 *   runtime owns. No composer, no approval/edit/retry/build
 *   affordances, no access management — the server enforces the same
 *   boundary (channel viewers hold `can_view` only, never
 *   `can_create_run_in`), so the presentation simply never
 *   offers what the caller could not do. The session panel stays
 *   available read-only: usage, outputs, and setup inspection are
 *   the point of observability. `SessionViewer` also self-selects this
 *   audience for Slack and WhatsApp sessions (the
 *   `stigmer.ai/channel-conversation-key` label), so every entry point — a
 *   conversations list, a pasted URL — renders read-only without host
 *   wiring. A person's own console conversations ask the server too: a
 *   conversation shared with the reader as Viewer (`can_view` without
 *   `can_create_run_in`) renders this presentation with a line saying the
 *   reader can read it, and one shared as Participant keeps the composer
 *   but withholds stop, approvals and file decisions, which stay with the
 *   conversation's owners.
 *
 * A preset rather than individual flags: each audience is a product
 * intent, and keeping it in one place lets the SDK evolve what that
 * presentation means without breaking embedders.
 */
export type SessionAudience = "integrator" | "endUser" | "guest" | "observer";

/**
 * Whether a conversation started for this audience includes its sender's
 * own My vault when the host says nothing. A person chatting in the
 * Console or in an app that embeds Stigmer for its signed-in users brings
 * their own keys; a chat-link guest brings none, so the link's vaults
 * are all its runs use. A host overrides it (`includeMyVault`), as the
 * chat-link page does for a member chatting through an
 * organization-audience link.
 */
export function includesMyVaultByDefault(audience: SessionAudience): boolean {
  return audience !== "guest";
}

/**
 * Whether a conversation started for this audience records each turn's file
 * edits for Undo when the host says nothing. The edits apply as they are
 * made either way; review adds the Undo after each turn. On for the
 * Console and the desktop app (`"integrator"`), where a person's own
 * repository is edited; off for an app's end users and a chat link's
 * guests, as the wire's own default is. A host overrides it (`fileReview`).
 */
export function fileReviewByDefault(audience: SessionAudience): boolean {
  return audience === "integrator";
}

/** A control a composer may offer beside its message box and Send. */
export type ComposerControl =
  /** The Agent/Plan mode toggle. */
  | "interactionModePicker"
  /** The model picker. */
  | "modelSelector"
  /** The agent's folders and repositories. */
  | "workspace"
  /** Attach, paste and drop. */
  | "files"
  /** The configure menu's Run settings row. */
  | "runSettings";

/** Whether a composer offers each of its controls. */
export type ComposerControls = Readonly<Record<ComposerControl, boolean>>;

/**
 * Which controls a composer offers this audience, after the host's switches.
 * Each control starts from the audience's preset: the Console's people and
 * an app's signed-in users have all five, a chat link's guest none. A
 * host's `false` takes a control away, as a host that wants a bare chat
 * (a message box and Send) does; its `true`, or no word, leaves the preset,
 * so no switch gives a guest a control. The three places that assemble a
 * composer read this one answer; each keeps its own further rules (a pinned
 * model hides the model picker; an agent without a computer takes no
 * workspace).
 */
export function composerControls(audience: SessionAudience, host: Partial<ComposerControls> = {}): ComposerControls {
  const preset = COMPOSER_PRESETS[audience];
  return {
    interactionModePicker: preset.interactionModePicker && host.interactionModePicker !== false,
    modelSelector: preset.modelSelector && host.modelSelector !== false,
    workspace: preset.workspace && host.workspace !== false,
    files: preset.files && host.files !== false,
    runSettings: preset.runSettings && host.runSettings !== false,
  };
}

const EVERY_CONTROL: ComposerControls = {
  interactionModePicker: true,
  modelSelector: true,
  workspace: true,
  files: true,
  runSettings: true,
};

/**
 * Keyed by every audience, so the compiler holds the answer exhaustive. An
 * observer is never drawn a composer; its row keeps the table whole.
 */
const COMPOSER_PRESETS: Readonly<Record<SessionAudience, ComposerControls>> = {
  integrator: EVERY_CONTROL,
  endUser: EVERY_CONTROL,
  observer: EVERY_CONTROL,
  guest: {
    interactionModePicker: false,
    modelSelector: false,
    workspace: false,
    files: false,
    runSettings: false,
  },
};

/**
 * The parts of a conversation's view around its messages, each of which a
 * host can take away for its own users (stigmer/stigmer#3628): the summary
 * at the top (the title, the status pill and its facts), the download of the
 * whole conversation, and the "How it got there" line under a finished
 * answer.
 */
export type SessionChromePart =
  /** The title row and status line above the thread (`SessionSummary`). */
  | "summary"
  /** The header's download of the whole conversation (`TranscriptExportMenu`). */
  | "transcriptExport"
  /** The line under a finished answer that opens to the steps it took. */
  | "workingSteps";

/** Whether a conversation's view draws each of its parts. */
export type SessionChrome = Readonly<Record<SessionChromePart, boolean>>;

/**
 * Which parts a conversation's view draws for this audience, after the
 * host's switches: the composer's rule ({@link composerControls}) for the
 * view around the messages. Every audience starts from today's view, all
 * three parts; a host's `false` takes one away, as an app showing a
 * conversation to its own customers does, and its `true`, or no word,
 * leaves the preset. The thread still says when the agent works or waits
 * ("Thinking…", "Waiting for you"), so no state a person needs lives only
 * in the summary.
 */
export function sessionChrome(audience: SessionAudience, host: Partial<SessionChrome> = {}): SessionChrome {
  const preset = CHROME_PRESETS[audience];
  return {
    summary: preset.summary && host.summary !== false,
    transcriptExport: preset.transcriptExport && host.transcriptExport !== false,
    workingSteps: preset.workingSteps && host.workingSteps !== false,
  };
}

const EVERY_PART: SessionChrome = { summary: true, transcriptExport: true, workingSteps: true };

/** Keyed by every audience, so the compiler holds the answer exhaustive. */
const CHROME_PRESETS: Readonly<Record<SessionAudience, SessionChrome>> = {
  integrator: EVERY_PART,
  endUser: EVERY_PART,
  observer: EVERY_PART,
  guest: EVERY_PART,
};

/**
 * Whether a refusal for a missing model key asks this reader to add one
 * (stigmer/stigmer#3633). The Console's people can: the notice names the
 * provider and links Models & providers. An app's users, a chat link's
 * guests and a conversation's reviewers cannot, and the link would open a
 * page their app does not have, so they read that the assistant cannot
 * answer yet, and the developer reads the cause in the browser console.
 */
export function asksForProviderKey(audience: SessionAudience): boolean {
  return ASKS_FOR_PROVIDER_KEY[audience];
}

/** Keyed by every audience, so the compiler holds the answer exhaustive. */
const ASKS_FOR_PROVIDER_KEY: Readonly<Record<SessionAudience, boolean>> = {
  integrator: true,
  endUser: false,
  observer: false,
  guest: false,
};

/**
 * Whether a thread presented to this audience shows run scores: thumbs on
 * a completed run's final answer and the run-health flags. The Console's
 * people and a conversation's reviewers grade runs; that is part of what
 * reviewing is for. An embedding product's end users and a chat link's
 * visitors see neither: the server admits no rating from either (a
 * minted user token's person or a visitor is not a first-party person who can own
 * one). Hiding the health flags from them is a display choice of this
 * surface, not a permission: the score lists serve whoever can view the
 * run, as the run itself does.
 */
export function showsRunScores(audience: SessionAudience): boolean {
  return SHOWS_RUN_SCORES[audience];
}

/** Keyed by every audience, so the compiler holds the answer exhaustive. */
const SHOWS_RUN_SCORES: Readonly<Record<SessionAudience, boolean>> = {
  integrator: true,
  observer: true,
  endUser: false,
  guest: false,
};

/**
 * Whether the session organisms offer the session panel surface.
 *
 * - `"auto"` (default) — the panel and its toggle chip are available
 *   whenever the audience allows them (every audience except `"guest"`).
 * - `"none"` — the panel and chip are absent entirely: plan-mode
 *   auto-open is suppressed and transcript file paths keep their default
 *   copy behavior. For hosts whose surrounding surface already renders
 *   the workspace — the composer keeps every capability the audience
 *   allows, which is what separates this from `audience="guest"`.
 *
 * Orthogonal to {@link SessionAudience} on purpose: audience is who is
 * looking, panel mode is what the host's geometry has room for. A union
 * (not a boolean) so a future mode — e.g. a host-rendered panel fed by
 * the SDK's controller — extends the vocabulary instead of breaking it.
 */
export type SessionPanelMode = "auto" | "none";
