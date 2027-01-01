/**
 * The declared contrast contract: which token pairs must remain readable,
 * and at what threshold.
 *
 * Every pair is grounded in a real rendering in `@stigmer/react-sdk` (the
 * `usage` field cites it). The audit resolves both tokens through the real
 * cascade for every preset × color mode and measures the WCAG 2.1 ratio —
 * this file is the single place where a new "text X renders on surface Y"
 * relationship gets registered.
 *
 * Thresholds:
 * - `text` pairs use WCAG 2.1 AA for normal-size text (4.5:1). SDK chrome
 *   text is predominantly `text-xs`/`text-sm`, so the large-text relaxation
 *   never applies.
 * - `supporting` pairs are deliberately de-emphasized tokens (the `-subtle`
 *   / `-faint` foreground variants). They are held to the AA large-text /
 *   non-text floor (3:1) — below that, "de-emphasized" becomes "invisible".
 * - `surface` pairs have no WCAG-defined threshold. They are measured as
 *   OKLCH lightness delta and asserted against SURFACE_MIN_DELTA_L.
 */

export const TEXT_MIN_RATIO = 4.5;
export const SUPPORTING_TEXT_MIN_RATIO = 3.0;

/**
 * Minimum OKLCH lightness separation for adjacent surfaces that carry no
 * border (e.g. the user message bubble on the thread background). OKLCH L
 * is perceptually uniform, so one number works for both modes; 0.045 keeps
 * the current light-mode card/page relationship comfortably legal while
 * flagging fills that melt into the page.
 */
export const SURFACE_MIN_DELTA_L = 0.045;

export type PairKind = "text" | "supporting" | "surface";

export interface ContrastPair {
  /** Foreground token (text or fill being read). */
  readonly foreground: string;
  /** Background token it renders on. */
  readonly background: string;
  readonly kind: PairKind;
  /** Where in the SDK this pair is actually rendered. */
  readonly usage: string;
  /**
   * Modes the threshold is enforced in (measured and reported in all modes
   * regardless). Surface pairs enforce dark only: in light mode, ambient
   * light and shadows carry small fill deltas, while dark-mode display
   * flare compresses them — the failure mode reported in issue #187.
   */
  readonly enforcedModes?: readonly ("light" | "dark")[];
  /**
   * The opaque surface a translucent `background` paints over. The audit
   * composites the background over it before measuring, the way a browser
   * does, so a tinted fill is judged on every surface it actually sits on.
   * Text and supporting pairs only: a surface pair's background is already
   * the surface.
   */
  readonly backdrop?: string;
}

const pair = (
  foreground: string,
  background: string,
  kind: PairKind,
  usage: string,
  enforcedModes?: readonly ("light" | "dark")[],
): ContrastPair => ({
  foreground,
  background,
  kind,
  usage,
  ...(enforcedModes !== undefined && { enforcedModes }),
});

/** The same pair, measured with its background composited over `backdrop`. */
const over = (base: ContrastPair, backdrop: string): ContrastPair => ({
  ...base,
  backdrop,
});

const STATUSES = [
  "ready",
  "running",
  "pending",
  "degraded",
  "failed",
  "disabled",
  "draft",
] as const;

/**
 * Sites beyond StatusBadge that draw a status pair, named in the usage string
 * so a failing pair points at every place a reader sees it.
 */
const STATUS_ALSO: Partial<Record<(typeof STATUSES)[number], string>> = {
  ready: "; routine fire Completed pill (RoutineFiresTable)",
  running: "; routine fire Started pill (RoutineFiresTable)",
  degraded:
    "; caution notice text (SecretFlowErrorGuide, SessionComposer vision and agent-setup notices, " +
    "RoutineDetailView state banner, FederationIssuerWizard discovery notice, TextContentRenderer " +
    "truncation strip, ApprovalPeekBar on a card frame); routine fire Refused and Target missing pills (RoutineFiresTable)",
  failed: "; routine fire Failed and Timed out pills (RoutineFiresTable)",
};

/**
 * The surfaces a status pill rests on. The dark `-subtle` fills are
 * translucent tints (tokens.css), so a pill is measured on each of these,
 * not on a surface of its own.
 */
const PILL_SURFACES = [
  { surface: "--stgm-background", where: "on the page (ResourceDetailShell header)" },
  { surface: "--stgm-card", where: "on a card (PlanCard, LicensesConsole rows)" },
  { surface: "--stgm-popover", where: "in a dialog (ChannelTemplatesDialog)" },
] as const;

/**
 * The surfaces at-risk text is drawn on with no fill of its own: warning
 * lines, waiting icons and failing cells in `stg:text-status-degraded`. The
 * badge amber (`--stgm-warning`) is a fill and fails as text in light mode,
 * which is why these sites use the at-risk token. Each surface a site sits on
 * is named; `--stgm-accent` and `--stgm-sidebar` are not, because no site
 * draws this text there and light mode measures below 4.5:1 on both, so a
 * new site on either registers its pair here and meets that failure.
 */
const AT_RISK_TEXT_SURFACES = [
  {
    surface: "--stgm-background",
    where:
      "on the page (RunPhaseBadge waiting phase, ToolCallItem and ToolRunGroup waiting icons, " +
      "TextContentRenderer JSON numbers, RunScores flags and failing scores, RoutineDetailView failure streak, " +
      "EvalRunResults refresh error)",
  },
  {
    surface: "--stgm-card",
    where:
      "on a card (VendorChannelCard readiness note, ApprovalCard header icons, EvalRunsTab sections " +
      "and EvalCaseTable failing cells; run views a host renders on a card)",
  },
  {
    surface: "--stgm-popover",
    where:
      "in a dialog (ChannelTemplatesDialog and ConversationTemplatePickerDialog unsendable reasons, " +
      "ChannelToolCredentials, ConnectSlackDialog and ConnectWhatsAppDialog readiness notes, ChatLinkDialog notes)",
  },
  { surface: "--stgm-muted", where: "in a changed comparison row (EvalRunsTab)" },
  { surface: "--stgm-muted-subtle", where: "on a hovered tool fold (ToolRunGroup)" },
  { surface: "--stgm-accent-hover", where: "on a hovered score pill (RunScores)" },
] as const;

/**
 * The surfaces success text is drawn on with no fill of its own: done
 * icons, "Copied" and "Applied" confirmations and connected lines in
 * `stg:text-status-ready`. The badge green (`--stgm-success`) is a fill and
 * is refused as text even where it measures well today, because a preset or
 * host may brighten it for its badges; these sites use the ready token, which
 * is measured here. `--stgm-muted`, `--stgm-accent` and `--stgm-sidebar` are
 * not registered, because no site draws this text there and light mode
 * measures below 4.5:1 on each in some preset, so a new site on one registers
 * its pair here and meets that failure.
 */
const READY_TEXT_SURFACES = [
  {
    surface: "--stgm-background",
    where:
      "on the page (RunPhaseBadge completed phase, SubagentSection, TodoList and TodoCard done icons, " +
      "TextContentRenderer JSON strings, AutoApproveIndicator, OAuthCallbackHandler, FileDocument and " +
      "FilePreviewModal copied, applied and skill-added confirmations, ChannelStatePill, PluginServerRow, " +
      "CopyBlock in RoutineApiPanel and ChannelAppDetailPanel)",
  },
  {
    surface: "--stgm-card",
    where:
      "on a card (DashboardKPICards completed count, PlanFileCard copied tick, CopyBlock in CreateChannelAppForm; " +
      "run views a host renders on a card)",
  },
  {
    surface: "--stgm-popover",
    where:
      "in a dialog (ConnectSlackDialog step ticks and connected line, ConnectWhatsAppDialog connected line, " +
      "PluginServerSignIn in the composer's Configure menu)",
  },
  { surface: "--stgm-muted-subtle", where: "on a hovered fold (TodoCard toggle)" },
  { surface: "--stgm-accent-hover", where: "on a hovered icon button (PlanFileCard copied tick)" },
] as const;

const SYNTAX = [
  "keyword",
  "property",
  "string",
  "number",
  "bool",
  "atom",
  "meta",
  "tag",
] as const;

export const CONTRAST_PAIRS: readonly ContrastPair[] = [
  // ── Core text on core surfaces ──────────────────────────────────────
  pair("--stgm-foreground", "--stgm-background", "text", "body text everywhere"),
  pair("--stgm-card-foreground", "--stgm-card", "text", "card bodies (ApprovalCard, TodoCard, plan cards)"),
  pair("--stgm-popover-foreground", "--stgm-popover", "text", "dropdowns, dialogs, menus"),
  pair("--stgm-primary-foreground", "--stgm-primary", "text", "primary buttons (composer send, approval Approve)"),
  pair("--stgm-primary", "--stgm-background", "text", "links and primary-coloured text on the page (stg:text-primary)"),
  pair("--stgm-primary", "--stgm-card", "text", "links and primary-coloured text inside cards"),
  pair("--stgm-secondary-foreground", "--stgm-secondary", "text", "secondary buttons"),
  pair("--stgm-accent-foreground", "--stgm-accent", "text", "hovered menu items, selected rows"),
  pair("--stgm-muted-foreground", "--stgm-muted", "text", "supporting text in muted panels (ExecutionErrorNotice interrupted state)"),
  pair("--stgm-muted-foreground", "--stgm-background", "text", "Thinking indicator, timestamps, captions (SetupProgress, ThinkingMessage)"),
  pair("--stgm-muted-foreground", "--stgm-card", "text", "supporting text inside cards"),
  pair(
    "--stgm-muted-foreground",
    "--stgm-accent",
    "text",
    "grey lines on a hovered or highlighted row (ConversationListPane rows, List rows, the highlighted option of AgentPicker, PluginPicker and SkillPicker)",
  ),
  pair(
    "--stgm-muted-foreground",
    "--stgm-accent-hover",
    "text",
    "grey lines on a row hovered with the hover fill (the other options of AgentPicker, PluginPicker and SkillPicker)",
  ),
  pair(
    "--stgm-muted-foreground",
    "--stgm-popover",
    "text",
    "supporting text in a dialog (ChatLinkDialog notes, ChannelConversationsDialog ages, FederationIssuerWizard pending steps)",
  ),
  pair(
    "--stgm-muted-foreground",
    "--stgm-primary-subtle",
    "text",
    "timestamps and secondary lines on a quiet primary fill (ConversationTimelineView business bubble, ConversationListPane selected row)",
  ),
  pair("--stgm-foreground", "--stgm-muted-subtle", "text", "user message bubble text (MessageEntry HumanMessage), markdown table headers"),
  pair("--stgm-muted-foreground", "--stgm-muted-subtle", "text", "secondary affordances inside the user bubble"),
  pair("--stgm-muted-foreground", "--stgm-muted-faint", "text", "an opened step's inset box: a read's lines, a search's matches, a command's output (STEP_INSET, ToolCallDetail)"),
  over(
    pair("--stgm-muted-foreground", "--stgm-status-running-band", "text", "a plan's live to-do and a step at work in a card of steps: their second lines on the band (PlanSteps, ToolCallItem)"),
    "--stgm-card",
  ),
  over(pair("--stgm-foreground", "--stgm-status-running-band", "text", "a plan's live to-do's and a step at work's words on the band (PlanSteps, ToolCallItem)"), "--stgm-card"),
  // A step at work drawn on its own, outside a card of steps (a helper, a
  // host's lone step): the band over the thread's page.
  over(pair("--stgm-muted-foreground", "--stgm-status-running-band", "text", "a lone step at work's second line on the band (ToolCallItem, SubagentSection)"), "--stgm-background"),
  over(pair("--stgm-foreground", "--stgm-status-running-band", "text", "a lone step at work's words on the band (ToolCallItem, SubagentSection)"), "--stgm-background"),

  // ── Semantic text ───────────────────────────────────────────────────
  pair("--stgm-destructive-foreground", "--stgm-destructive", "text", "destructive buttons (approval Deny), the top bar's wants-a-person count (CountBadge alert)"),
  pair("--stgm-destructive", "--stgm-destructive-subtle", "text", "error notices (ExecutionErrorNotice failure state), terminal exit-code badge (TerminalSession)"),
  pair("--stgm-destructive", "--stgm-muted-subtle", "text", "stderr output on the shared code/output surface (TerminalSession)"),
  pair("--stgm-destructive", "--stgm-background", "text", "inline error text (FailedUserMessage)"),
  pair("--stgm-success-foreground", "--stgm-success", "text", "success badges"),
  pair("--stgm-foreground", "--stgm-success-subtle", "text", "served pill (ProviderCard)"),
  pair("--stgm-warning-foreground", "--stgm-warning", "text", "warning badges"),
  pair("--stgm-info-foreground", "--stgm-info", "text", "info badges"),

  // ── Sidebar context ─────────────────────────────────────────────────
  pair("--stgm-sidebar-foreground", "--stgm-sidebar", "text", "sidebar navigation labels"),
  pair("--stgm-sidebar-muted-foreground", "--stgm-sidebar", "text", "sidebar resting nav labels, section headers, secondary labels"),
  pair("--stgm-sidebar-primary-foreground", "--stgm-sidebar-primary", "text", "sidebar primary actions"),
  pair("--stgm-sidebar-accent-foreground", "--stgm-sidebar-accent", "text", "sidebar active/hovered items"),
  pair(
    "--stgm-sidebar-muted-foreground",
    "--stgm-sidebar-accent",
    "text",
    "grey lines on a hovered or active sidebar row (OrgSwitcher slugs, UserMenu email and name, WorkspaceSidebar recent sessions' times)",
  ),

  // ── Status badges (StatusBadge: status text on its subtle fill) ─────
  ...STATUSES.flatMap((status) =>
    PILL_SURFACES.map(({ surface, where }) =>
      over(
        pair(
          `--stgm-status-${status}`,
          `--stgm-status-${status}-subtle`,
          "text",
          `StatusBadge "${status}" pill${STATUS_ALSO[status] ?? ""} ${where}`,
        ),
        surface,
      ),
    ),
  ),
  // ── Caution notice (the at-risk pair with a foreground title) ─────────
  ...PILL_SURFACES.map(({ surface, where }) =>
    over(
      pair(
        "--stgm-foreground",
        "--stgm-status-degraded-subtle",
        "text",
        `caution notice title (SecretFlowErrorGuide, SkillUploader no-changes strip, VisibilitySelector confirm strip, RoutineDetailView state banner) ${where}`,
      ),
      surface,
    ),
  ),
  // ── At-risk text straight on a surface (no fill of its own) ──────────
  ...AT_RISK_TEXT_SURFACES.map(({ surface, where }) =>
    pair("--stgm-status-degraded", surface, "text", `at-risk text and icons straight on the surface ${where}`),
  ),
  // ── Success text straight on a surface (no fill of its own) ──────────
  ...READY_TEXT_SURFACES.map(({ surface, where }) =>
    pair("--stgm-status-ready", surface, "text", `success text and icons straight on the surface ${where}`),
  ),
  ...STATUSES.map((status) =>
    pair(
      `--stgm-status-${status}-foreground`,
      `--stgm-status-${status}`,
      "text",
      `solid "${status}" status fill with foreground text${
        status === "degraded" ? " (caution notice hover: SessionComposer Configure, ApprovalPeekBar)" : ""
      }`,
    ),
  ),

  // ── Diff viewer ─────────────────────────────────────────────────────
  pair("--stgm-diff-added-fg", "--stgm-diff-added-bg", "text", "diff added lines"),
  pair("--stgm-diff-removed-fg", "--stgm-diff-removed-bg", "text", "diff removed lines"),
  pair("--stgm-diff-hunk-header-fg", "--stgm-diff-hunk-header-bg", "text", "diff hunk headers"),
  pair("--stgm-foreground", "--stgm-diff-added-bg", "text", "an added line's text (DiffViewer)"),
  pair("--stgm-foreground", "--stgm-diff-removed-bg", "text", "a removed line's text (DiffViewer)"),
  pair("--stgm-foreground", "--stgm-diff-added-word-bg", "text", "the changed words inside an added line (DiffViewer)"),
  pair("--stgm-foreground", "--stgm-diff-removed-word-bg", "text", "the changed words inside a removed line (DiffViewer)"),

  // ── Syntax highlighting (code blocks render on bg-muted) ────────────
  ...SYNTAX.map((token) =>
    pair(
      `--stgm-syntax-${token}`,
      "--stgm-muted",
      "text",
      `highlighted code "${token}" tokens (markdown-components pre)`,
    ),
  ),
  // Comments are deliberately de-emphasized but must stay readable.
  pair("--stgm-syntax-comment", "--stgm-muted", "supporting", "highlighted code comments"),
  pair("--stgm-muted-foreground", "--stgm-avatar", "supporting", "a person's initial, a team's glyph or a resource's initial on its avatar (GranteeAvatar, ResourceAvatar)"),

  // ── Deliberately de-emphasized text (readability floor, not AA) ─────
  pair("--stgm-muted-foreground-subtle", "--stgm-background", "supporting", "tertiary captions"),
  // Placeholders and non-text marks only (icons, glyphs, a diff's context
  // marker): never a line a person must read, which is
  // --stgm-muted-foreground's, held to 4.5:1 above.
  pair(
    "--stgm-muted-foreground-faint",
    "--stgm-background",
    "supporting",
    "placeholders and decorative marks (ConversationComposer placeholder, EmptyState icon, DiffViewer context marker)",
  ),
];

/**
 * Adjacent-surface pairs: fills that must visibly separate from the surface
 * behind them *without* a border — only genuinely borderless fills belong
 * here. Cards, popovers, and buttons separate via border + shadow, so their
 * fill delta is intentionally not part of the contract.
 *
 * Enforced in dark mode only (see ContrastPair.enforcedModes): the light
 * values ship far below the threshold by design and read fine under ambient
 * light; the dark values are where fills melt into the page (issue #187).
 */
export const SURFACE_PAIRS: readonly ContrastPair[] = [
  pair("--stgm-muted-subtle", "--stgm-background", "surface", "user message bubble on thread background (borderless)", ["dark"]),
  pair("--stgm-muted", "--stgm-background", "surface", "code blocks, muted panels on the page (borderless)", ["dark"]),
  pair("--stgm-input", "--stgm-popover", "surface", "Switch off-state track on dialog surface (ChatLinkDialog)", ["dark"]),
  pair("--stgm-avatar", "--stgm-popover", "surface", "grantee avatar in the Manage access dialog and the share picker (GranteeAvatar)", ["dark"]),
  pair("--stgm-avatar", "--stgm-card", "surface", "an avatar on a card (team members, resource cards)", ["dark"]),
  pair("--stgm-avatar", "--stgm-background", "surface", "an avatar on the page (grantees, resource rows)", ["dark"]),
  pair("--stgm-primary", "--stgm-popover", "surface", "Switch on-state track on dialog surface (ChatLinkDialog)", ["dark"]),
  ...STATUSES.flatMap((status) =>
    PILL_SURFACES.map(({ surface, where }) =>
      pair(`--stgm-status-${status}-subtle`, surface, "surface", `StatusBadge "${status}" pill fill ${where} (borderless)`, ["dark"]),
    ),
  ),
];
