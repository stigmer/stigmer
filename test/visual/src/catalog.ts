// The gallery's catalogue: every scene it draws, as plain data.
//
// A scene is one component in one state ("the thread with an approval
// waiting"), drawn from fixed data. This file names the scenes and how each
// is pictured (its widths, its colour modes, the acts that bring it to its
// state); the page draws them from `scenes/index.ts`, whose map is typed by
// these ids, so a scene listed here without a drawing, or drawn without
// being listed, fails the typecheck. It imports no kit source at run time:
// the Playwright spec and the unit checks read it under Node, where the
// kit's sources do not load. The values a docs page prints come from
// `docs-examples.ts`, which is plain data.
//
// Every picture is `<scene>-<mode>-<width>.png` under
// tests/__screenshots__; `screenshotsOf` is the one place that name is made.
import type { Page } from "@playwright/test";
import type { ScenarioName } from "@stigmer/react-sdk/test";
import type { ThemePresetId } from "@stigmer/design-tokens";
import {
  API_KEY_EXAMPLE,
  CHAT_LINK_EXAMPLE,
  CHILD_ORGS_SHARE_EXAMPLE,
  EMBED_EXAMPLE,
  ENVIRONMENT_EXAMPLE,
  EVALS_EXAMPLE,
  HOOKS_EXAMPLE,
  MCP_SERVER_EXAMPLE,
  META_APP_SETUP_EXAMPLE,
  MODEL_KEYS_EXAMPLE,
  OAUTH_APP_EXAMPLE,
  PROACTIVE_EXAMPLE,
  ROUTINE_API_EXAMPLE,
  ROUTINE_EXAMPLE,
  SERVICE_ACCOUNT_EXAMPLE,
  SLACK_APP_EXAMPLE,
  SLACK_EXAMPLE,
  WHATSAPP_EXAMPLE,
} from "./docs-examples.ts";

/** The colour modes every scene is drawn in. */
export const MODES = ["light", "dark"] as const;
export type Mode = (typeof MODES)[number];

/**
 * The widths a scene is drawn at: the console's desktop, where the desktop
 * app's bar first draws every area; the 1024-wide window where the web
 * console's top bar first draws every area beside the organization (below it
 * they fold into a menu) and the desktop app's agents' status first takes its
 * words; the 800-wide window, the desktop app's narrowest, where the web
 * console's areas sit behind the menu and the desktop app keeps three of them
 * beside More; and the 390-wide
 * column a side panel or a popup gives the chat, which is also a phone. The
 * height is the first screen's; the picture takes the whole page.
 */
export const WIDTHS = {
  desktop: { width: 1280, height: 800 },
  fold: { width: 1024, height: 800 },
  small: { width: 800, height: 800 },
  narrow: { width: 390, height: 800 },
} as const;
export type WidthName = keyof typeof WIDTHS;

/** A state the thread is drawn in. */
export type ThreadState = (typeof THREAD_STATES)[number];
/** A preset the completed thread is drawn in. */
export type Preset = (typeof PRESETS)[number];

/** Every scene's id: its address, and the start of its pictures' names. */
export type SceneId =
  | `thread-${ThreadState}`
  | "models-hub-none"
  | "models-hub-connected"
  | "models-hub-local"
  | "models-hub-member"
  | "models-hub-key-rejected"
  | "models-hub-remove"
  | "models-hub-connect"
  | "models-hub-key-saved"
  | "models-hub-remove-refused"
  | "models-hub-google-connect"
  | "models-hub-local-google"
  | "models-hub-runners"
  | "models-hub-runners-no-google"
  | "launcher-ready"
  | "launcher-for-agent"
  | "launcher-key-missing"
  | "launcher-hours-used"
  | "launcher-connect-admin"
  | "launcher-connect-member"
  | "launcher-connect-local"
  | "launcher-first-question"
  | "launcher-coding-agent"
  | "launcher-example-connect"
  | "launcher-example-rejected"
  | "launcher-example-unchecked"
  | "launcher-example-ready"
  | "launcher-describe-own"
  | "launcher-own-file"
  | "launcher-next-line"
  | "model-selector-open"
  | "model-selector-not-ready"
  | "dashboard-kpis"
  | "dashboard-busy"
  | "dashboard-new-org"
  | "dashboard-journey-new"
  | "dashboard-journey-mid"
  | "dashboard-journey-folded"
  | "dashboard-failures-failed"
  | `settings-${SettingsSceneName}`
  | "agent-profile-owner"
  | "agent-profile-bare-owner"
  | "agent-profile-bare-viewer"
  | "agent-profile-gone-parts"
  | "agent-profile-sign-in"
  | "agent-profile-skill-warning"
  | "agent-profile-versions"
  | "agent-page-loading"
  | "agent-page-failed"
  | "agent-page-not-found"
  | "agent-page-reread"
  | "agent-edit-instructions"
  | "agent-edit-instructions-review"
  | "agent-edit-skills"
  | "agent-edit-skills-upload"
  | "agent-edit-plugins"
  | "agent-edit-plugins-upload"
  | "agent-edit-subagents"
  | "agent-edit-tools"
  | "agent-edit-environment"
  | "agent-edit-environment-new"
  | "agent-edit-run"
  | "agent-edit-variables"
  | "agent-edit-hooks"
  | "agent-edit-hooks-command"
  | "agent-edit-hooks-after"
  | "agent-edit-hooks-tools"
  | "agent-edit-hooks-list"
  | "agent-edit-skills-failed"
  | "agent-edit-plugins-failed"
  | "agent-edit-subagents-failed"
  | "agent-edit-environment-failed"
  | "agent-bare-edit-tools"
  | "agent-bare-edit-environment"
  | "agent-bare-edit-hooks"
  | "agent-trouble-saving"
  | "agent-bare-trouble-saving"
  | "agent-trouble-stale"
  | "agent-bare-trouble-stale"
  | "agent-trouble-conflict"
  | "agent-bare-trouble-conflict"
  | "agent-make-it-yours-changed"
  | "agent-versions-reader"
  | "agent-versions-guest"
  | "agent-versions-open"
  | "agent-versions-open-reader"
  | "agent-versions-as-it-was"
  | "agent-versions-compare"
  | "agent-versions-compare-results"
  | "agent-versions-tag"
  | "agent-versions-tag-refused"
  | "agent-versions-back"
  | "agent-versions-going"
  | "agent-versions-done"
  | "agent-versions-current-again"
  | "agent-versions-refused-admin"
  | "agent-versions-refused-subagent"
  | "agent-versions-conflict"
  | "agent-versions-gone"
  | "agent-versions-gone-back"
  | "agent-versions-seven"
  | "agent-versions-fixed"
  | "agent-versions-one"
  | "agent-versions-none"
  | "agent-versions-twelve"
  | "agent-versions-sixty"
  | "agent-versions-sixty-failed"
  | "agent-versions-loading"
  | "agent-versions-failed"
  | "agent-where"
  | "agent-where-reader"
  | "agent-where-guest"
  | "agent-where-channels"
  | "agent-where-routines"
  | "agent-where-agents"
  | "agent-where-guest-agents"
  | "agent-where-none"
  | "agent-where-none-channels"
  | "agent-where-many"
  | "agent-where-chtag"
  | "agent-where-held"
  | "agent-where-done"
  | "agent-where-notag"
  | "agent-where-update"
  | "agent-where-delete"
  | "agent-where-new-routine"
  | "agent-where-loading"
  | "agent-where-failch"
  | "agent-where-failrt"
  | "agent-where-failag"
  | "agent-where-oss"
  | "agent-where-oss-channels"
  | "agent-quality"
  | "agent-quality-reader"
  | "agent-quality-guest"
  | "agent-quality-look"
  | "agent-quality-checks"
  | "agent-quality-cases"
  | "agent-quality-runs"
  | "agent-quality-cases-guest"
  | "agent-quality-new"
  | "agent-quality-new-cases"
  | "agent-quality-embed"
  | "agent-quality-made"
  | "agent-quality-ran"
  | "agent-quality-fresh"
  | "agent-quality-after"
  | "agent-quality-calm"
  | "agent-quality-quiet"
  | "agent-quality-down"
  | "agent-quality-no-key"
  | "agent-quality-limit"
  | "agent-quality-grading"
  | "agent-quality-never"
  | "agent-quality-running"
  | "agent-quality-one"
  | "agent-quality-stopped"
  | "agent-quality-cancelled"
  | "agent-quality-no-start"
  | "agent-quality-cant"
  | "agent-quality-plugin"
  | "agent-quality-versus"
  | "agent-quality-many"
  | "agent-quality-many-cases"
  | "agent-quality-busy"
  | "agent-quality-loading"
  | "agent-quality-failed-counts"
  | "agent-quality-failed-look"
  | "agent-quality-failed-cases"
  | "agent-quality-failed-judge"
  | "agent-quality-failed-results"
  | "agent-quality-not-graded"
  | "agent-quality-not-graded-cases"
  | "agent-quality-not-graded-runs"
  | "agent-quality-not-graded-run"
  | "agent-quality-not-graded-case"
  | "agent-quality-run-no-keys"
  | "agent-quality-too-many"
  | "agent-quality-make"
  | "agent-quality-make-thumbs"
  | "agent-quality-case-failing"
  | "agent-quality-case-passing"
  | "agent-quality-run"
  | "agent-quality-run-more"
  | "agent-quality-run-keys"
  | "agent-quality-public"
  | "agent-quality-judge"
  | "agent-quality-eval-run"
  | "agent-quality-eval-run-versus"
  | "agent-quality-compare"
  | "agent-quality-add"
  | "agent-quality-days-checks"
  | "agent-quality-days-thumbs"
  | "agent-quality-days-judge"
  | "agent-quality-write"
  | "agent-quality-upload"
  | "agent-quality-history"
  | "plugin-detail"
  | "plugin-detail-tools"
  | "plugin-detail-linear"
  | "plugin-detail-hooks"
  | "plugin-detail-hooks-added"
  | "plugin-detail-remove"
  | "plugin-detail-evals"
  | "plugin-detail-package"
  | "plugin-detail-change-address"
  | "plugin-detail-save-key"
  | "environment-detail"
  | "environment-detail-editing"
  | "environment-detail-member"
  | "skill-upload-chosen"
  | "skill-upload-refused"
  | "skill-upload-no-description"
  | "skill-upload-bad-name"
  | "skill-upload-nested"
  | "skill-upload-reading"
  | "skill-upload-check-failed"
  | "skill-upload-version"
  | "skill-upload-typed"
  | "skill-upload-diff"
  | "skill-upload-diff-csv"
  | "skill-upload-diff-same"
  | "skill-upload-same"
  | "skill-upload-earlier"
  | "skill-upload-other-name"
  | "skill-upload-uploading"
  | "skill-upload-server-refused"
  | "skill-uploaded"
  | "agent-profile-manage-access"
  | "agent-profile-viewer"
  | "agent-profile-owner-long-instructions"
  | "agent-profile-viewer-long-instructions"
  | "agent-profile-no-computer"
  | "agent-profile-computer-refused"
  | "agent-profile-variance-reporter"
  | "agent-profile-variance-reporter-share-children"
  | "agent-quality-variance-reporter-run"
  | "agent-make-it-yours"
  | "agent-make-it-yours-member"
  | "agent-in-app"
  | "agent-in-app-done"
  | "agent-in-app-member"
  | "agent-in-app-local"
  | "bring-others-in"
  | "bring-others-in-link"
  | "bring-others-in-joined"
  | "bring-others-in-local"
  | "skill-detail"
  | "skill-files"
  | "skill-files-script"
  | "skill-files-versions"
  | "skill-files-failed"
  | "skill-files-source"
  | "skill-files-lines"
  | "skill-files-csv"
  | "skill-files-examples"
  | "skill-files-folder"
  | "skill-files-goto"
  | "skill-files-find"
  | "skill-files-search"
  | "skill-files-loading"
  | "skill-compare"
  | "skill-compare-split"
  | "skill-compare-rendered"
  | "skill-compare-csv"
  | "skill-compare-added"
  | "skill-compare-unchanged"
  | "skill-compare-too-large"
  | "skill-unused"
  | "skill-delete"
  | "skill-delete-unused"
  | "skill-page-loading"
  | "skill-page-failed"
  | "skill-page-not-found"
  | "marketplace-admin"
  | "marketplace-member"
  | "marketplace-no-match"
  | "marketplace-source-failed"
  | "marketplace-install"
  | "marketplace-upload"
  | "marketplace-source-unreadable"
  | "marketplace-choose-list"
  | "marketplace-install-refused"
  | `session-${SessionSceneName}`
  | `story-${StorySceneName}`
  | "agent-chat-page"
  | "host-tool-card"
  | "host-message-actions"
  | `routine-${RoutineSceneName}`
  | `library-${LibrarySceneName}`
  | `conversations-${ConversationsSceneName}`
  | "agent-new-blank"
  | "agent-new-written"
  | "agent-new-example"
  | "agent-new-editor"
  | "agent-new-short"
  | "agent-new-address"
  | "agent-new-taken"
  | "agent-new-taken-example"
  | "agent-new-taken-hidden"
  | "agent-new-creating"
  | "agent-new-refused"
  | "agent-new-no-answer"
  | "agent-new-leaving"
  | "agent-new-file"
  | "agent-new-checking"
  | "agent-new-denied"
  | "skill-upload-first"
  | "skill-upload-dragover"
  | "skill-upload-member"
  | "plugin-upload-first"
  | "plugin-upload-chosen"
  | "plugin-upload-refused"
  | "plugin-upload-installed"
  | `environment-${EnvironmentSceneName}`
  | `channel-${ChannelSceneName}`
  | `access-${AccessSceneName}`
  | "agent-chat-panel"
  | "agent-chat-popup-closed"
  | "agent-chat-popup"
  | "agent-chat-agent-not-found"
  | "agent-chat-no-access"
  | "agent-chat-handover"
  | "agent-chat-customer"
  | "agent-chat-customer-busy"
  | "agent-chat-customer-page"
  | "agent-chat-missing-model"
  | "agent-chat-missing-model-picker"
  | "provider-key-notice-audiences"
  | "from-hooks"
  | "from-hooks-busy"
  | "from-hooks-file-review"
  | "from-hooks-waiting-on-app"
  | "parts"
  | "frame-bar"
  | "frame-bar-single-org"
  | "frame-bar-org-long"
  | "frame-bar-org-loading"
  | "frame-bar-org-failed"
  | "frame-bar-org-open"
  | "frame-bar-account-open"
  | "frame-bar-menu-open"
  | "frame-help"
  | "frame-library-trail"
  | "frame-settings"
  | "frame-settings-member"
  | "frame-settings-single-org"
  | "frame-settings-landing"
  | "frame-side-panel-closed"
  | "frame-side-panel"
  | "frame-side-panel-answering"
  | "desktop-frame"
  | "desktop-frame-more-open"
  | "desktop-frame-dot-open"
  | "desktop-frame-org-long"
  | "desktop-status-idle"
  | "desktop-status-starting"
  | "desktop-status-ready"
  | "desktop-status-working"
  | "desktop-status-stopped"
  | "desktop-status-failed"
  | "gate-account-checking"
  | "gate-account-provisioning"
  | "gate-account-failed"
  | "gate-account-signed-out"
  | "gate-account-exists"
  | "gate-org-loading"
  | "gate-org-failed"
  | "gate-org-none"
  | "page-not-found"
  | "page-failure-unavailable"
  | "page-failure-permission"
  | "page-failure-unknown"
  | "page-failure-signed-out"
  | "page-failure-section"
  | "run-resolve-opening"
  | "run-resolve-not-found"
  | "run-resolve-failed"
  | "console-opening"
  | "console-to-sign-in"
  | "console-config-failed"
  | "console-stopped"
  | "invite-ready"
  | "invite-signed-out"
  | "invite-sign-in-only"
  | "invite-expired"
  | "invite-not-found"
  | "invite-load-failed"
  | "invite-loading"
  | "invite-redeem-failed"
  | "invite-accepting"
  | "invite-accepted"
  | "connect-link-ready"
  | "connect-link-dead"
  | "connect-link-loading"
  | "connect-link-failed"
  | "connect-link-starting"
  | "connect-return-working"
  | "connect-return-failed"
  | "connect-return-dead"
  | "connect-return-unsafe"
  | "oauth-popup-done"
  | "oauth-popup-declined"
  | "oauth-popup-missing"
  | "oauth-return-handed-back"
  | "oauth-return-refused"
  | "oauth-return-ended"
  | "sign-in-ready"
  | "sign-in-handing-off"
  | "sign-in-failed"
  | "sign-in-return-finishing"
  | "sign-in-return-failed"
  | "handoff-card-saved"
  | "handoff-nothing-changed"
  | "handoff-going-back"
  | "handoff-signed-in"
  | "desktop-sign-in-ready"
  | "desktop-sign-in-elsewhere"
  | "desktop-sign-in-waiting"
  | "desktop-sign-in-failed"
  | "server-connecting"
  | "server-unreachable"
  | "server-not-stigmer"
  | "server-not-set-up"
  | "server-chooser"
  | "server-chooser-unusable"
  | "server-chooser-dialog"
  | "desktop-starting"
  | "desktop-start-failed"
  | `preset-${Preset}`;

/** The roles a control is pressed by: Playwright's own list, the one `getByRole` takes. */
export type AriaRole = Parameters<Page["getByRole"]>[0];

/**
 * One act a case performs before the picture and the audit, as a reader
 * would: press a control, or type into a field. A plain string presses the
 * button of that accessible name.
 *
 * - `{ press, role }` presses the control of that role and name: a tab, a
 *   radio, a menu item, a picker's option or a link. A picker is a press on
 *   it, then a press on its option.
 * - `{ fill, with }` types `with` into the field labelled `fill`. `whole`
 *   first selects all of it with the keyboard, for a code editor that keeps
 *   only the lines in view in the page (the instructions editor): a plain
 *   fill would replace just those lines and leave the rest.
 * - `first` presses the first of several controls that share the name: a
 *   page's create act, which its empty list repeats under the header's.
 * - `{ see }` waits until these words show: a state the page reaches after
 *   a wait of its own (a search the list reads once typing pauses), which
 *   the settle's quiet window may close before.
 * - `{ gone }` waits until no text on the page is exactly these words: the
 *   same kind of wait, for a state that only takes something away (a
 *   search's answer, which leaves the rows it doesn't match out).
 * - `{ hover, role }` rests the pointer on the element of that role and
 *   name, and leaves it there for the picture and the audit: a part shown
 *   only while it is hovered (the row of actions under an answer). Only a
 *   scene's last act hovers, since any act after it moves the pointer.
 *
 * A name matches as a part of the control's or label's, as Playwright's
 * locators do (a label that wraps its hint names the field with both),
 * unless `exact` holds it to the whole: a card named `variance-reporter`
 * beside one named `variance-reporter-slack`.
 *
 * A control a scene cannot reach by its role and name has no accessible
 * name, which is the kit's defect to fix, never the scene's to work around.
 */
export type Act =
  | string
  | { readonly press: string; readonly role: AriaRole; readonly exact?: boolean; readonly first?: boolean }
  | { readonly fill: string; readonly with: string; readonly exact?: boolean; readonly whole?: boolean }
  | { readonly see: string }
  | { readonly gone: string }
  | { readonly hover: string; readonly role: AriaRole };

/** One scene and how it is pictured. */
export interface Scene {
  readonly id: SceneId;
  /** What the picture shows, as a reviewer would say it. */
  readonly title: string;
  readonly widths: readonly WidthName[];
  /**
   * The acts the case performs, in order, before the picture and the audit:
   * a component whose state of interest opens on a click (a picker's list,
   * a panel and a File in it) is pictured open, and a form a docs page fills
   * is pictured filled.
   */
  readonly opens?: Act | readonly Act[];
  /**
   * How long the page's clock runs on, in milliseconds, once the scene has
   * settled and before its acts: a state reached only by time passing (a
   * working turn gone quiet past its slow window). Timers fire as they
   * would; durations read that much later.
   */
  readonly elapse?: number;
  /**
   * The scene is pictured whole: a page that scrolls inside itself (the
   * session view's thread, a settings page under the console's frame) is
   * drawn in a viewport grown until nothing in it scrolls, so the picture
   * holds the whole turn or page, its top included, and not one screen
   * scrolled to its end. A Built look compares these pictures with the
   * drawings whole (`tests/whole.spec.ts`).
   */
  readonly whole?: boolean;
  /**
   * The window is as tall as the page before the acts: a dialog opened over
   * a page taller than one screen is drawn against the whole page. In a
   * window of one screen a full-page picture draws such a dialog against
   * either the screen or the page, as the browser's capture lays it out
   * (#4132).
   */
  readonly tall?: boolean;
}

/**
 * The conversation states the thread is drawn in, in the catalogue's order
 * (`SCENARIO_NAMES` in `@stigmer/react-sdk/test`): every state the thread
 * itself draws. `THREAD_DRAWN_ELSEWHERE` names the rest and why; the scene
 * sweep holds the two lists to the catalogue.
 */
export const THREAD_STATES = [
  "loading",
  "empty",
  "thinking",
  "streaming",
  "tools",
  "approval",
  "waiting-on-app",
  "file-review",
  "subagent-running",
  "subagent-finished",
  "failed",
  "completed",
  "markdown",
] as const satisfies readonly ScenarioName[];

/** The conversation states no thread scene draws, each with what draws it instead. */
export const THREAD_DRAWN_ELSEWHERE: Readonly<Partial<Record<ScenarioName, string>>> = {
  "load-failed": "a session that cannot load never reaches the thread: session-load-failed draws the session view's own error",
  "waiting-for-sandbox": "a turn waiting for a sandbox is about the whole session view (the line under the message, the status pill): session-waiting-for-sandbox draws it",
  busy: "a long turn is about the whole session view (its liveness line, its composer's Stop): session-busy and session-end-user draw it",
  finished: "a finished session is about the whole session view (its Files, its origin, its panel): session-finished and its siblings draw it",
};

/**
 * The session view's scenes: the whole `SessionViewer` (thread, composer,
 * panel and banners) for each person who looks at it, in the states that
 * tell their jobs apart: following a long turn, answering an approval,
 * reading what a turn produced, a failure, and a session that cannot load.
 */
export type SessionSceneName = (typeof SESSION_SCENES)[number]["id"] extends `session-${infer Name}` ? Name : never;

const SESSION_SCENES = [
  {
    id: "session-waiting-for-sandbox",
    title: "Session: every sandbox is busy, and the turn has waited 1m 20s for one, in the console",
    widths: ["desktop", "narrow"],
  },
  {
    id: "session-thinking",
    title: "Session: the agent thought, read a file, and is thinking again, in the console, its first thought opened",
    widths: ["desktop", "narrow"],
    opens: ["Thought"],
  },
  { id: "session-busy", title: "Session: a long turn at work, in the console", widths: ["desktop", "narrow"] },
  { id: "session-helper", title: "Session: a helper agent at work on part of the job, in the console", widths: ["desktop", "narrow"] },
  {
    id: "session-file-progress",
    title: "Session: the long turn at work, with the files it is changing counted above the composer",
    widths: ["desktop", "narrow"],
  },
  { id: "session-approval", title: "Session: a tool call waits for approval, in the console", widths: ["desktop", "narrow"] },
  {
    id: "session-finished",
    title: "Session: a finished turn a routine started, with an edit and two Files returned, in the console",
    widths: ["desktop", "narrow"],
  },
  {
    id: "session-finished-rated",
    title: "Session: the finished turn's answer rated thumbs down with a note, at rest: the row shown, the thumb filled, the note with Edit",
    widths: ["desktop", "narrow"],
  },
  {
    id: "session-finished-rated-editing",
    title: "Session: the rated answer's note opened with Edit, its question, Save and Cancel",
    widths: ["desktop"],
    opens: [{ press: "Edit", role: "button", exact: true }],
  },
  {
    id: "session-finished-make-test-case",
    title: "Session: the finished turn with Make a test case pressed, the agent's own cases made on Save for an agent with none yet",
    widths: ["desktop", "narrow"],
    opens: [{ press: "Make a test case", role: "button" }],
  },
  {
    id: "session-answer-table-row",
    title: "Session: an answer that ends in a table, hovered, its row of actions shown clear of the table's border",
    widths: ["desktop", "narrow"],
    opens: [{ hover: "AI response", role: "article" }],
  },
  {
    id: "session-finished-make-test-case-evals",
    title: "Session: the finished turn with Make a test case pressed, saving to the agent's own cases, the one place a case from a conversation goes",
    widths: ["desktop", "narrow"],
    opens: [{ press: "Make a test case", role: "button" }],
  },
  // The evals page's Turn a conversation into a case shows this scene, so the Agent saved to is the page's.
  {
    id: "session-finished-make-test-case-variance-reporter-evals",
    title: "Session: the finished turn with Make a test case pressed and what a good answer does written, saving to the variance reporter's own cases",
    widths: ["desktop"],
    opens: [
      { press: EVALS_EXAMPLE.makeLabel, role: "button" },
      { fill: EVALS_EXAMPLE.passLabel, with: EVALS_EXAMPLE.pass },
    ],
  },
  {
    id: "session-finished-make-test-case-saved",
    title: "Session: Make a test case saved to the agent's own eval, its PASS line shown and no FAIL row, since none was written, with Run it now",
    widths: ["desktop", "narrow"],
    opens: [
      { press: "Make a test case", role: "button" },
      { fill: EVALS_EXAMPLE.passLabel, with: EVALS_EXAMPLE.pass },
      { press: EVALS_EXAMPLE.saveLabel, role: "button" },
    ],
  },
  {
    id: "session-finished-make-test-case-running",
    title: "Session: Make a test case run at once, one of its three tries done",
    widths: ["desktop", "narrow"],
    opens: [
      { press: "Make a test case", role: "button" },
      { fill: EVALS_EXAMPLE.passLabel, with: EVALS_EXAMPLE.pass },
      { press: EVALS_EXAMPLE.saveLabel, role: "button" },
      { press: EVALS_EXAMPLE.runNowLabel, role: "button" },
    ],
  },
  {
    id: "session-finished-make-test-case-passed",
    title: "Session: Make a test case run at once, passed on 3 of 3 tries, in place under the answer",
    widths: ["desktop", "narrow"],
    opens: [
      { press: "Make a test case", role: "button" },
      { fill: EVALS_EXAMPLE.passLabel, with: EVALS_EXAMPLE.pass },
      { press: EVALS_EXAMPLE.saveLabel, role: "button" },
      { press: EVALS_EXAMPLE.runNowLabel, role: "button" },
    ],
  },
  {
    id: "session-finished-make-test-case-failed",
    title: "Session: Make a test case run at once, failed on 3 of 3 tries, each try's reason in place under the answer, a long one wrapping beside its Try link, every cell starting at the top",
    widths: ["desktop", "narrow"],
    opens: [
      { press: "Make a test case", role: "button" },
      { fill: EVALS_EXAMPLE.passLabel, with: EVALS_EXAMPLE.pass },
      { press: EVALS_EXAMPLE.saveLabel, role: "button" },
      { press: EVALS_EXAMPLE.runNowLabel, role: "button" },
    ],
  },
  {
    id: "session-finished-rated-make-test-case",
    title: "Session: the answer rated down with a note, Make a test case pressed: the note line, then the panel, both from the answer's left edge",
    widths: ["desktop", "narrow"],
    opens: [{ press: "Make a test case", role: "button" }],
  },
  {
    id: "session-finished-test-saved",
    title: "Session: after a reload, the test made from the answer saved and never run: its line under the answer with Run it now",
    widths: ["desktop", "narrow"],
  },
  {
    id: "session-finished-test-after-reload-running",
    title: "Session: after a reload mid-run, the test made from the answer reads Test running, one of three tries done, one mark per try",
    widths: ["desktop", "narrow"],
  },
  {
    id: "session-finished-test-after-reload-failed",
    title: "Session: after a reload, the test made from the answer failed on 3 of 3 tries, the first failing check's reason, See the run and Run it again",
    widths: ["desktop", "narrow"],
  },
  {
    id: "session-finished-test-after-reload-passed",
    title: "Session: after a reload, the test made from the answer passed on 3 of 3 tries, See the run and Run it again",
    widths: ["desktop", "narrow"],
  },
  {
    id: "session-finished-test-reopened",
    title: "Session: Open the test pressed after a reload: the saved test reopened on its result, each try linked, never a blank form",
    widths: ["desktop", "narrow"],
    opens: [{ press: "Open the test", role: "button" }],
  },
  {
    id: "session-file-review",
    title: "Session: the turn ended with two file edits, shown once under Changed with their Undo",
    widths: ["desktop", "narrow"],
  },
  {
    id: "session-plan-build",
    title: "Session: a Plan-mode turn finished and returned its plan, shown as a card with Build",
    widths: ["desktop", "narrow"],
  },
  {
    id: "session-plan-attach-failed",
    title: "Session: the owner edited the plan and pressed Build, and its edited copy could not be attached, so the build follows the conversation",
    widths: ["desktop"],
    opens: [
      { press: "Open plan", role: "button", exact: true },
      { press: "Edit", role: "tab", exact: true },
      { fill: "Edit plan", with: "# Round invoices once\n\nRound at the invoice total only, half-even to the cent." },
      { press: "Build", role: "button", exact: true, first: true },
    ],
  },
  {
    id: "session-file-undone",
    title: "Session: the owner undid two of a turn's edits, one put back and one that failed, with a changed image still standing",
    widths: ["desktop", "narrow"],
  },
  {
    id: "session-plan-writing",
    title: "Session: a Plan-mode turn is writing its plan, live in the thread and in the panel",
    widths: ["desktop"],
  },
  {
    id: "session-compacted",
    title: "Session: a turn that recalled three memories and had its earlier messages summarized part-way, both opened",
    widths: ["desktop"],
    opens: ["Recalled 3 memories", "How it got there"],
  },
  {
    id: "session-attachments",
    title: "Session: a turn whose message carried a screenshot and a ledger",
    widths: ["desktop", "narrow"],
  },
  {
    id: "session-pull-requests",
    title: "Session: the finished turn with the panel open on the pull request its work was pushed to",
    widths: ["desktop"],
    opens: ["Show panel", { press: "Pull requests", role: "radio" }],
  },
  {
    id: "session-usage",
    title: "Session: the finished turn with the panel open on its usage",
    widths: ["desktop"],
    opens: ["Show panel", { press: "Usage", role: "radio" }],
  },
  {
    id: "session-file-preview",
    title: "Session: a File the finished turn made, opened in the preview window by an app's user",
    widths: ["desktop"],
    // By its kind too: "Download invoice-audit.md" names the file as well.
    opens: ["invoice-audit.md Markdown"],
  },
  {
    id: "session-file-preview-member",
    title: "Session: a File the finished turn made, in the preview window for a member, who may delete it",
    widths: ["desktop"],
  },
  {
    id: "session-reconnecting",
    title: "Session: the long turn at work after its connection dropped, reconnecting above the composer",
    widths: ["desktop"],
  },
  {
    id: "session-not-started",
    title: "Session: the agent hasn't started the turn yet, said above the composer with Try again",
    widths: ["desktop"],
    // Past the connect timeout, its one silent reconnect, and the second.
    elapse: 25_000,
  },
  {
    id: "session-auto-approve",
    title: "Session: the long turn at work with tool calls approved automatically, said above the composer",
    widths: ["desktop"],
  },
  {
    id: "session-agent-version",
    title: "Session: the finished turn after the agent's author saved a newer version, offered above the composer",
    widths: ["desktop"],
  },
  {
    id: "session-inspector",
    title: "Session: the finished turn with the console's panel open on a File it returned",
    // Desktop only: at phone width the panel lists the File by its size, not its kind, so the act that opens it differs.
    widths: ["desktop"],
    opens: ["Show panel", "invoice-audit.md Markdown"],
  },
  { id: "session-failed", title: "Session: a failed turn, in the console", widths: ["desktop", "narrow"] },
  {
    id: "session-end-user",
    title: "Session: a long turn at work, inside a customer's product (no inspector)",
    widths: ["desktop"],
  },
  {
    id: "session-end-user-framed",
    title: "Session: the same long turn inside a customer's product, at the screen's own height, the thread scrolled under its header and composer",
    widths: ["desktop"],
  },
  { id: "session-guest", title: "Session: the finished turn, for a chat link's guest", widths: ["desktop", "narrow"] },
  { id: "session-observer", title: "Session: the finished turn, for a reviewer who reads it", widths: ["desktop"] },
  {
    id: "session-participant",
    title: "Session: a tool call waits for approval, for a teammate who can send but leaves the approval to the owner",
    widths: ["desktop", "narrow"],
  },
  { id: "session-load-failed", title: "Session: the conversation cannot load", widths: ["desktop"] },
  {
    id: "session-send-failed",
    title: "Session: a follow-up that didn't send because the server was never reached, kept on its bubble with Try again",
    widths: ["desktop"],
    opens: [{ fill: "Reply\u2026", with: "Invoices are off by a cent. Can you fix the rounding?", exact: true }, { press: "Send message", role: "button" }],
  },
  {
    id: "session-steps-opened",
    title: "Session: the long turn at work with its steps opened: a search's matches and a command's output",
    widths: ["desktop"],
    opens: ["Find every place invoices round", "Searched for round(", "Round once, at the invoice total", "Ran a command npm test -- billing/invoice"],
  },
  {
    id: "session-how-opened",
    title: "Session: the finished turn with how it got there opened, and its edit opened to the diff",
    widths: ["desktop"],
    opens: ["How it got there", "Edited invoice.ts"],
  },
  {
    id: "session-mcp",
    title: "Session: a finished turn that used a connected app's tools: a search and a new issue",
    widths: ["desktop"],
    opens: ["How it got there", "Create issue"],
  },
  {
    id: "session-many-files",
    title: "Session: a finished audit a routine started, with three files changed and twenty Files made",
    widths: ["desktop"],
  },
  {
    id: "session-file-steps",
    title: "Session: every file step: list, search, find, read, edit, create, delete, a failed edit, a File written",
    widths: ["desktop"],
    opens: [
      "How it got there",
      "Looked in src/billing",
      "Searched for round(",
      "Read credit-note.ts",
      "Edited credit-note.ts",
      "Wrote rounding.test.ts",
    ],
  },
  {
    id: "session-shell-steps",
    title: "Session: every shell step: output, a described command, exit 1, running, in the background, and an ask",
    widths: ["desktop"],
    // The turn's last steps start at 2m 16.5s (the background command's
    // status) and 3m 50s: drawn 10s past the scenario clock and this much
    // after it, the turn stands at 4m 20.75s, so the background command
    // reads 2m 04s, the suite 30s and the turn 4m 20s, as the session page
    // draws.
    elapse: 160_750,
    opens: ["Ran a command npm test -- billing/invoice"],
  },
  {
    id: "session-plan-helper-waits",
    title: "Session: in a plan, a helper's command waits for the owner's yes, answered below the plan, the item saying it waits",
    widths: ["desktop", "narrow"],
  },
  {
    id: "session-plan-waits-participant",
    title: "Session: the plan's push waits for the owner's yes, for a teammate who sees the waiting step in its item",
    widths: ["desktop"],
    // As session-shell-steps: the turn drawn at 4m 20s.
    elapse: 160_750,
  },
  {
    id: "session-ended-on-step",
    title: "Session: a finished turn that ended on a step, leading with what it changed, its narration under How it got there",
    widths: ["desktop", "narrow"],
  },
  {
    id: "session-slow",
    title: "Session: the long turn has said nothing for over a minute",
    widths: ["desktop"],
    elapse: 61_000,
  },
  { id: "session-starting", title: "Session: the session is being made and has no id yet", widths: ["desktop", "narrow"] },
  {
    id: "session-first-job-next",
    title: "Session: a newcomer's first agent finished its first job, with the line that leads to making it theirs",
    // Desktop only: at phone width the thread scrolls in the browser's own
    // view of it, and where it comes to rest differs by machine.
    widths: ["desktop"],
  },
  // Every way a turn ends badly, one ending turn each (the catalogue's ENDING_STORY_NAMES).
  { id: "session-fail-key-rejected", title: "Session: the provider refused the organization's model key", widths: ["desktop", "narrow"] },
  {
    id: "session-fail-key-rejected-member",
    title: "Session: the provider refused the organization's model key, for a member who may not replace it",
    widths: ["desktop"],
  },
  { id: "session-fail-key-missing", title: "Session: the organization has no key for the model's provider", widths: ["desktop"] },
  { id: "session-fail-out-of-credit", title: "Session: the provider account is out of credit", widths: ["desktop"] },
  { id: "session-fail-rate-limited", title: "Session: the provider limited the request rate", widths: ["desktop"] },
  { id: "session-fail-overloaded", title: "Session: the provider was overloaded", widths: ["desktop"] },
  {
    id: "session-fail-model-unavailable",
    title: "Session: the model isn't available to the key, its picker opened by the notice's act",
    widths: ["desktop"],
    opens: "Choose another model",
  },
  { id: "session-fail-unreachable", title: "Session: the provider couldn't be reached", widths: ["desktop"] },
  { id: "session-fail-request-rejected", title: "Session: the provider refused the request itself", widths: ["desktop"] },
  { id: "session-fail-cost-cap", title: "Session: the turn reached its spending cap part-way through its plan", widths: ["desktop"] },
  { id: "session-fail-tool-call-limit", title: "Session: the turn reached its step limit part-way through its plan", widths: ["desktop"] },
  { id: "session-fail-turn-length", title: "Session: the turn waited for approvals or pauses too many times to go on as one turn, part-way through its plan", widths: ["desktop"] },
  { id: "session-fail-stalled", title: "Session: the turn stopped making progress part-way through its plan", widths: ["desktop"] },
  { id: "session-fail-operation-limit", title: "Session: a step ran past its time limit part-way through the plan", widths: ["desktop"] },
  { id: "session-fail-workspace-busy", title: "Session: another turn held the workspace", widths: ["desktop"] },
  { id: "session-fail-agent-setup", title: "Session: the agent is set up wrong", widths: ["desktop"] },
  { id: "session-fail-app-unreachable", title: "Session: a connected app wouldn't connect", widths: ["desktop"] },
  { id: "session-fail-app-sign-in", title: "Session: a connected app needs a sign-in", widths: ["desktop"] },
  { id: "session-fail-internal", title: "Session: something broke on Stigmer's side", widths: ["desktop"] },
  { id: "session-fail-runner-lost", title: "Session: the machine running the turn stopped part-way through its plan", widths: ["desktop"] },
  { id: "session-fail-no-sandbox-room", title: "Session: every sandbox stayed busy, so the turn never started", widths: ["desktop"] },
  { id: "session-fail-sandbox-out-of-memory", title: "Session: a command ran the sandbox out of memory part-way through the plan", widths: ["desktop"] },
  { id: "session-fail-platform-stop", title: "Session: Stigmer stopped the turn part-way through its plan", widths: ["desktop"] },
  { id: "session-fail-user-stop", title: "Session: the person stopped the turn part-way through its plan", widths: ["desktop"] },
  { id: "session-fail-generic-model", title: "Session: the model failed the turn and the runner named no kind", widths: ["desktop"] },
  { id: "session-fail-generic-failed", title: "Session: the turn failed and the runner named no kind", widths: ["desktop"] },
] as const satisfies readonly {
  readonly id: `session-${string}`;
  readonly title: string;
  readonly widths: readonly WidthName[];
  readonly opens?: Act | readonly Act[];
  readonly elapse?: number;
}[];

/**
 * The story's scenes: moments of the job every picture of Stigmer at work
 * tells (brand/job-story.ts), drawn by the real components over a session
 * built from the kit's samples, for the site and the docs to show.
 */
export type StorySceneName = (typeof STORY_SCENES)[number]["id"] extends `story-${infer Name}` ? Name : never;

const STORY_SCENES = [
  {
    id: "story-asks-first",
    title: "Story: Northwind's ledger agent asks before it posts an adjustment, inside a customer's product",
    widths: ["desktop"],
  },
  {
    id: "story-in-product",
    title: "Story: the same ask in Stigmer's chat panel, docked beside the integrator's ledger screen for Northwind Books",
    widths: ["desktop"],
  },
  {
    id: "story-own-computer",
    title: "Story: after the yes, the panel hands back the variance report the agent wrote in its outputs folder",
    widths: ["desktop"],
  },
  {
    id: "story-hours",
    title: "Story: two hours into reconciling Northwind's year, month by month, in the panel beside the year's ledger",
    widths: ["desktop"],
  },
  {
    id: "story-walls",
    title: "Story: two customers of one product ask the same agent about their own books, each in its own window and organization",
    widths: ["desktop", "narrow"],
  },
  {
    id: "story-keys",
    title: "Story: the integrator's Stigmer console, Models & providers, Anthropic, OpenAI and Google on the organization's own keys",
    widths: ["desktop", "narrow"],
  },
  {
    id: "story-embed",
    title: "Story: the variance reporter's chat link embedded on a help page of acme.com, at the snippet's default 400×600",
    widths: ["desktop"],
  },
] as const satisfies readonly { readonly id: `story-${string}`; readonly title: string; readonly widths: readonly WidthName[] }[];

/**
 * The settings landing and the settings pages, one per shape Settings has,
 * each framed as the console's settings layout frames it: a collection with
 * rows, a collection with none yet, a collection of cards, a plan, figures,
 * what this edition does not offer, an operator's console, and any page
 * while it reads.
 */
export type SettingsSceneName = (typeof SETTINGS_SCENES)[number]["id"] extends `settings-${infer Name}` ? Name : never;

const SETTINGS_SCENES = [
  { id: "settings-landing", title: "Settings: every group of the navigation an owner sees, each page a link", widths: ["desktop", "narrow"] },
  { id: "settings-members", title: "Settings, Members: the owner and the people the organization holds", widths: ["desktop", "narrow"] },
  { id: "settings-api-keys", title: "Settings, API keys: Stigmer Cloud, before the first key", widths: ["desktop"] },
  { id: "settings-vaults", title: "Settings, Vaults: the organization's vaults", widths: ["desktop", "narrow"] },
  { id: "settings-vaults-my-secret", title: "Settings, Vaults: My vault holding one secret a person saved, no shared vault yet", widths: ["desktop"] },
  {
    id: "settings-vaults-open",
    title: "Settings, Vaults: eight shared vaults, the first opened to its secrets",
    widths: ["desktop"],
    opens: { press: "Production", role: "button", exact: false },
  },
  { id: "settings-vaults-failed", title: "Settings, Vaults: the server did not answer, so neither list could be read", widths: ["desktop"] },
  { id: "settings-service-accounts-denied", title: "Settings, Service accounts: a member who may not manage them", widths: ["desktop"] },
  { id: "settings-billing", title: "Settings, Billing: Stigmer Cloud's plan and payment", widths: ["desktop", "narrow"] },
  { id: "settings-usage", title: "Settings, Usage: the organization's figures", widths: ["desktop", "narrow"] },
  { id: "settings-teams-oss", title: "Settings, Teams: the open-source server, which serves none", widths: ["desktop"] },
  { id: "settings-model-catalog", title: "Settings, Model catalogue: a platform operator's console", widths: ["desktop"] },
  { id: "settings-loading", title: "Settings, any page while its rows are read", widths: ["desktop"] },
  { id: "settings-access-history", title: "Settings, Access history: an organization's access changes, newest first", widths: ["desktop", "narrow"] },
  // The access history page shows this scene, so its one change is the one the page's export prints.
  {
    id: "settings-access-history-docs",
    title: "Settings, Access history: Ana Silva removed Raj Patel's Member role on acme, kept 365 days, with Load more",
    widths: ["desktop"],
  },
  { id: "settings-access-history-empty", title: "Settings, Access history: no change recorded yet", widths: ["desktop"] },
  { id: "settings-access-history-failed", title: "Settings, Access history: the history could not be read", widths: ["desktop"] },
  { id: "settings-access-history-denied", title: "Settings, Access history: a person who may not read it", widths: ["desktop"] },
  { id: "settings-access-history-plan", title: "Settings, Access history: a Stigmer Cloud plan that does not carry it", widths: ["desktop"] },
  { id: "settings-access-history-oss", title: "Settings, Access history: the open-source server, which keeps none", widths: ["desktop"] },
  { id: "settings-account-preferences", title: "Settings, Account preferences: the person's own settings, Notifications on this device last", widths: ["desktop", "narrow"] },
  {
    id: "settings-account-preferences-blocked",
    title: "Settings, Account preferences: notifications turned on, and the browser blocked them",
    widths: ["desktop"],
    opens: { press: "Tell me when a conversation needs me", role: "switch" },
  },
  {
    id: "settings-account-preferences-ask-failed",
    title: "Settings, Account preferences: notifications turned on, and asking for permission failed",
    widths: ["desktop"],
    opens: { press: "Tell me when a conversation needs me", role: "switch" },
  },
  { id: "settings-channel-apps", title: "Settings, Channel apps: a Slack app and a WhatsApp line", widths: ["desktop", "narrow"] },
  { id: "settings-channel-apps-empty", title: "Settings, Channel apps: none yet, for an admin who may add one", widths: ["desktop"] },
  { id: "settings-channel-apps-empty-member", title: "Settings, Channel apps: none yet, for a member who may not add one", widths: ["desktop"] },
  { id: "settings-channel-apps-failed", title: "Settings, Channel apps: the list could not be read", widths: ["desktop"] },
  { id: "settings-channel-apps-oss", title: "Settings, Channel apps: the open-source server, which serves none", widths: ["desktop"] },
  { id: "settings-oauth-apps", title: "Settings, OAuth apps: GitHub and Linear registered", widths: ["desktop", "narrow"] },
  { id: "settings-oauth-apps-empty-member", title: "Settings, OAuth apps: none yet, for a member who may not add one", widths: ["desktop"] },
  { id: "settings-oauth-apps-failed", title: "Settings, OAuth apps: the list could not be read", widths: ["desktop"] },
  { id: "settings-federation-issuers", title: "Settings, Federation issuers: Okta and GitHub Actions trusted", widths: ["desktop", "narrow"] },
  { id: "settings-federation-issuers-empty", title: "Settings, Federation issuers: none yet, for an admin who may add one", widths: ["desktop"] },
  { id: "settings-federation-issuers-empty-member", title: "Settings, Federation issuers: none yet, for a member who may not add one", widths: ["desktop"] },
  { id: "settings-federation-issuers-failed", title: "Settings, Federation issuers: the list could not be read", widths: ["desktop"] },
  { id: "settings-federation-issuers-oss", title: "Settings, Federation issuers: the open-source server, which serves none", widths: ["desktop"] },
  { id: "settings-invitations", title: "Settings, Invitations: two invite links live", widths: ["desktop", "narrow"] },
  { id: "settings-invitations-empty", title: "Settings, Invitations: no invite link yet", widths: ["desktop"] },
  { id: "settings-invitations-failed", title: "Settings, Invitations: the links could not be read", widths: ["desktop"] },
  { id: "settings-invitations-denied", title: "Settings, Invitations: a person who may not manage them", widths: ["desktop"] },
  { id: "settings-invitations-oss", title: "Settings, Invitations: the open-source server, where people join on first sign-in", widths: ["desktop"] },
  { id: "settings-licenses", title: "Settings, Licenses: three customers' licenses, for a platform operator", widths: ["desktop", "narrow"] },
  { id: "settings-licenses-empty", title: "Settings, Licenses: none issued yet", widths: ["desktop"] },
  { id: "settings-licenses-failed", title: "Settings, Licenses: the list could not be read", widths: ["desktop"] },
  { id: "settings-licenses-denied", title: "Settings, Licenses: a person the server refuses", widths: ["desktop"] },
  { id: "settings-licenses-oss", title: "Settings, Licenses: a server that issues none", widths: ["desktop"] },
  { id: "settings-memory", title: "Settings, Memory: one proposal waiting and two remembered", widths: ["desktop", "narrow"] },
  { id: "settings-memory-empty", title: "Settings, Memory: nothing remembered yet", widths: ["desktop"] },
  { id: "settings-memory-failed", title: "Settings, Memory: the memories could not be read", widths: ["desktop"] },
  { id: "settings-teams", title: "Settings, Teams: Finance and Platform, on Stigmer Cloud", widths: ["desktop", "narrow"] },
  { id: "settings-teams-empty", title: "Settings, Teams: none yet, for an admin who may add one", widths: ["desktop"] },
  { id: "settings-teams-empty-member", title: "Settings, Teams: none yet, for a member who may not add one", widths: ["desktop"] },
  { id: "settings-teams-failed", title: "Settings, Teams: the list could not be read", widths: ["desktop"] },
  { id: "settings-teams-plan", title: "Settings, Teams: a Stigmer Cloud plan that does not carry teams", widths: ["desktop"] },
  { id: "settings-plans", title: "Settings, Plans: the plan catalogue, for a platform operator", widths: ["desktop", "narrow"] },
  { id: "settings-plans-empty", title: "Settings, Plans: no plan yet", widths: ["desktop"] },
  { id: "settings-plans-failed", title: "Settings, Plans: the catalogue could not be read", widths: ["desktop"] },
  { id: "settings-plans-denied", title: "Settings, Plans: a person who may not manage plans", widths: ["desktop"] },
  { id: "settings-plans-oss", title: "Settings, Plans: the open-source server, which sells none", widths: ["desktop"] },
  { id: "settings-org-profile", title: "Settings, Organization profile: its name, address and logo", widths: ["desktop", "narrow"] },
  { id: "settings-org-preferences", title: "Settings, Organization preferences: standing context, memory, the default environment, its policies", widths: ["desktop", "narrow"] },
  { id: "settings-org-policies", title: "Settings, Organization policies, for a host that mounts the page alone: its one switch", widths: ["desktop", "narrow"] },
  { id: "settings-org-embedding", title: "Settings, Embedding: where the organization's agents may be embedded", widths: ["desktop", "narrow"] },
  { id: "settings-notifications", title: "Settings, Notifications, for a host that mounts the page alone: its one switch, off", widths: ["desktop", "narrow"] },
  { id: "settings-notifications-unsupported", title: "Settings, Notifications: a browser that cannot show them", widths: ["desktop"] },
  { id: "settings-channel-apps-detail", title: "Settings, Channel apps: the Slack app's page open", widths: ["desktop"], opens: "Edit Acme Slack" },
  { id: "settings-channel-apps-delete", title: "Settings, Channel apps: Delete asked first, on the Slack app's page", widths: ["desktop"], opens: ["Edit Acme Slack", "Delete app"] },
  {
    id: "settings-channel-apps-new-error",
    title: "Settings, Channel apps: a new Slack app the server refused to register",
    widths: ["desktop"],
    opens: [
      { press: "New channel app", role: "button", first: true },
      { fill: "Name", with: "Acme Slack", exact: true },
      { fill: "Client ID", with: "1234.5678", exact: true },
      { fill: "Client secret", with: "8f2c41d09a", exact: true },
      { fill: "Signing secret", with: "4be1c07f22", exact: true },
      "Register channel app",
    ],
  },
  { id: "settings-oauth-apps-detail", title: "Settings, OAuth apps: the GitHub app's page open", widths: ["desktop"], opens: "Edit github" },
  { id: "settings-oauth-apps-delete", title: "Settings, OAuth apps: Delete asked first, on the GitHub app's page", widths: ["desktop"], opens: ["Edit github", { press: "Delete app", role: "button", exact: true }] },
  { id: "settings-federation-issuers-detail", title: "Settings, Federation issuers: Acme Okta's page open", widths: ["desktop"], opens: "Edit Acme Okta" },
  { id: "settings-federation-issuers-delete", title: "Settings, Federation issuers: Delete asked first, in Acme Okta's row", widths: ["desktop"], opens: "Delete Acme Okta" },
  { id: "settings-federation-issuers-new", title: "Settings, Federation issuers: the new issuer's first step, its provider", widths: ["desktop"], opens: "New issuer" },
  { id: "settings-invitations-new", title: "Settings, Invitations: the new invite link's form", widths: ["desktop"], opens: { press: "New invite link", role: "button", first: true } },
  { id: "settings-invitations-revoke", title: "Settings, Invitations: Revoke asked first, in the Finance team link's row", widths: ["desktop"], opens: "Revoke Finance team" },
  { id: "settings-licenses-detail", title: "Settings, Licenses: Northwind Traders' license open", widths: ["desktop", "narrow"], opens: { press: "Northwind Traders", role: "button" } },
  { id: "settings-licenses-new", title: "Settings, Licenses: the Issue license form", widths: ["desktop"], opens: { press: "Issue license", role: "button", first: true } },
  { id: "settings-memory-delete", title: "Settings, Memory: Delete asked first, in a remembered fact's row", widths: ["desktop"], opens: "Delete memory: Report variances" },
  { id: "settings-teams-detail", title: "Settings, Teams: the Finance team's page open", widths: ["desktop", "narrow"], opens: { press: "Finance", role: "button" } },
  { id: "settings-teams-delete", title: "Settings, Teams: Delete asked first, on the Finance team's page", widths: ["desktop"], opens: [{ press: "Finance", role: "button" }, "Delete team"] },
  {
    id: "settings-teams-new-error",
    title: "Settings, Teams: a new team the server refused to make",
    widths: ["desktop"],
    opens: [{ press: "New team", role: "button", first: true }, { fill: "Name", with: "Support", exact: true }, "Create team"],
  },
  { id: "settings-plans-new", title: "Settings, Plans: the New plan form", widths: ["desktop"], opens: "New plan" },
  { id: "settings-plans-retire", title: "Settings, Plans: Retire asked first, in the confirm dialog", widths: ["desktop"], opens: { press: "Retire", role: "button", first: true } },
  { id: "settings-api-keys-full", title: "Settings, API keys: two keys, one never expiring", widths: ["desktop", "narrow"] },
  { id: "settings-api-keys-failed", title: "Settings, API keys: the keys could not be read", widths: ["desktop"] },
  { id: "settings-api-keys-revoke", title: "Settings, API keys: Revoke asked first, in a key's row", widths: ["desktop"], opens: { press: "Laptop CLI", role: "button" } },
  {
    id: "settings-api-keys-new-failed",
    title: "Settings, API keys: a new key the server refused to make",
    widths: ["desktop"],
    opens: [{ press: "New API key", role: "button", first: true }, { fill: "Name", with: "Release pipeline", exact: true }, "Create API key"],
  },
  // The editor page's Get your API key shows this scene, so the key is the one it names.
  {
    id: "settings-api-keys-created",
    title: "Settings, API keys: the new my-editor key shown once, with Copy",
    widths: ["desktop"],
    opens: [
      { press: API_KEY_EXAMPLE.newLabel, role: "button", exact: true, first: true },
      { fill: "Name", with: API_KEY_EXAMPLE.name, exact: true },
      { press: "Create API key", role: "button", exact: true },
    ],
  },
  { id: "settings-members-remove", title: "Settings, Members: Remove asked first, in Katherine Johnson's row", widths: ["desktop"], opens: "Remove Katherine Johnson" },
  { id: "settings-members-failed", title: "Settings, Members: the people could not be read", widths: ["desktop"] },
  { id: "settings-members-member", title: "Settings, Members: as a member, who may not change roles", widths: ["desktop"] },
  { id: "settings-vaults-member", title: "Settings, Vaults: as a member, who may not make a shared vault and has none shared with them", widths: ["desktop"] },
  { id: "settings-vaults-delete", title: "Settings, Vaults: Delete asked first, on the Production vault", widths: ["desktop"], opens: [{ press: "Production", role: "button" }, "Delete vault"] },
  { id: "settings-service-accounts", title: "Settings, Service accounts: the CI deploy account", widths: ["desktop", "narrow"] },
  { id: "settings-service-accounts-empty", title: "Settings, Service accounts: none yet", widths: ["desktop"] },
  { id: "settings-service-accounts-delete", title: "Settings, Service accounts: Delete asked first, on the CI account's page", widths: ["desktop"], opens: [{ press: "ci-deploy", role: "button" }, "Delete service account"] },
  { id: "settings-billing-failed", title: "Settings, Billing: the plan could not be read", widths: ["desktop"] },
  { id: "settings-billing-oss", title: "Settings, Billing: the open-source server, which bills nothing", widths: ["desktop"] },
  { id: "settings-usage-empty", title: "Settings, Usage: nothing run yet this period", widths: ["desktop"] },
  { id: "settings-usage-failed", title: "Settings, Usage: the figures could not be read", widths: ["desktop"] },
  { id: "settings-model-catalog-detail", title: "Settings, Model catalogue: Claude Sonnet 4.6's rate card", widths: ["desktop", "narrow"], opens: { press: "Claude Sonnet 4.6", role: "button", first: true } },
  { id: "settings-model-catalog-stepped", title: "Settings, Model catalogue: a model whose price steps up past 200,000 prompt tokens, its step under its four rates", widths: ["desktop"], opens: { press: "Claude Sonnet 4.6", role: "button", first: true } },
  { id: "settings-model-catalog-editor", title: "Settings, Model catalogue: the stepped model's editor, its Long prompts group filled", widths: ["desktop"], opens: [{ press: "Claude Sonnet 4.6", role: "button", first: true }, "Edit prices"] },
  {
    id: "settings-model-catalog-editor-partial",
    title: "Settings, Model catalogue: a Long prompts group partly filled, refused with one error",
    widths: ["desktop"],
    opens: [
      { press: "Claude Sonnet 4.6", role: "button", first: true },
      "Edit prices",
      { fill: "Prompt tokens above", with: "100000", exact: true },
      { fill: "Input above ($/M)", with: "5.00", exact: true },
      "Review changes",
    ],
  },
  {
    id: "settings-model-catalog-confirm",
    title: "Settings, Model catalogue: a price change's confirm, its differences listed",
    widths: ["desktop"],
    opens: [{ press: "Claude Sonnet 4.6", role: "button", first: true }, "Edit prices", { fill: "Input ($/M)", with: "3.50", exact: true }, { fill: "Revision note", with: "Provider list price, November", exact: true }, "Review changes"],
  },
  {
    id: "settings-model-catalog-confirm-step",
    title: "Settings, Model catalogue: adding a long-prompt step, each of its changes on its own confirm line",
    widths: ["desktop"],
    opens: [
      { press: "Claude Sonnet 4.6", role: "button", first: true },
      "Edit prices",
      { fill: "Prompt tokens above", with: "100000", exact: true },
      { fill: "Input above ($/M)", with: "5.00", exact: true },
      { fill: "Output above ($/M)", with: "25.00", exact: true },
      { fill: "Cache write above ($/M)", with: "6.25", exact: true },
      { fill: "Cache read above ($/M)", with: "0.50", exact: true },
      "Review changes",
    ],
  },
  { id: "settings-model-catalog-retire", title: "Settings, Model catalogue: Retire asked first, with its reason", widths: ["desktop"], opens: [{ press: "Claude Sonnet 4.6", role: "button", first: true }, "Retire"] },
  { id: "settings-model-catalog-empty", title: "Settings, Model catalogue: no model priced yet", widths: ["desktop"] },
  { id: "settings-model-catalog-failed", title: "Settings, Model catalogue: the catalogue could not be read", widths: ["desktop"] },
  { id: "settings-model-catalog-denied", title: "Settings, Model catalogue: a person the server refuses", widths: ["desktop"] },
  { id: "settings-model-catalog-oss", title: "Settings, Model catalogue: a server that keeps no catalogue", widths: ["desktop"] },
] as const satisfies readonly {
  readonly id: `settings-${string}`;
  readonly title: string;
  readonly widths: readonly WidthName[];
  readonly opens?: Act | readonly Act[];
}[];

/**
 * The routines page's screens (docs/routines/run-an-agent-on-a-schedule.mdx),
 * each a step the page's reader takes: the New routine form filled with the
 * page's example, the routine as made (switched off, offering Enable & run
 * now), and its History tab after that first run.
 */
export type RoutineSceneName = (typeof ROUTINE_SCENES)[number]["id"] extends `routine-${infer Name}` ? Name : never;

const ROUTINE_SCENES = [
  {
    id: "routine-new",
    title: "New routine: the routines page's daily variance report, filled in, its schedule every day at 09:00 in Kolkata",
    widths: ["desktop", "narrow"],
    opens: [
      { fill: ROUTINE_EXAMPLE.nameLabel, with: ROUTINE_EXAMPLE.name, exact: true },
      { press: "Agent to run", role: "button" },
      { press: ROUTINE_EXAMPLE.agent, role: "option" },
      { fill: ROUTINE_EXAMPLE.messageLabel, with: ROUTINE_EXAMPLE.message, exact: true },
      { fill: ROUTINE_EXAMPLE.timeZoneLabel, with: ROUTINE_EXAMPLE.timeZone, exact: true },
      { press: ROUTINE_EXAMPLE.timeZone, role: "option" },
    ],
  },
  {
    id: "routine-new-agent-refused",
    title: "New routine: an Agent picked that the person may not change, said under the field, Create held",
    widths: ["desktop"],
    opens: [
      { fill: ROUTINE_EXAMPLE.nameLabel, with: ROUTINE_EXAMPLE.name, exact: true },
      { press: "Agent to run", role: "button" },
      { press: ROUTINE_EXAMPLE.agent, role: "option" },
      { fill: ROUTINE_EXAMPLE.messageLabel, with: ROUTINE_EXAMPLE.message, exact: true },
    ],
  },
  { id: "routine-disabled", title: "Routine page: the daily variance report as made, switched off, offering Enable & run now", widths: ["desktop", "narrow"] },
  { id: "routine-history", title: "Routine page, History: the daily variance report's first run, started by hand", widths: ["desktop"] },
  { id: "routine-history-none", title: "Routine page, History: the daily variance report before its first run", widths: ["desktop"] },
  { id: "routine-history-failed", title: "Routine page, History: the runs could not be read", widths: ["desktop"] },
  { id: "routine-api", title: "Routine page, API: the call that starts the daily variance report from another system", widths: ["desktop"] },
  // The start-from-another-system page shows these four, so they draw its triage routine, its address and its alerting account.
  {
    id: "routine-api-triage",
    title: "Routine page, API: the call that starts triage-new-alerts at api.stigmer.ai with its ID and a note, and Who may call it",
    widths: ["desktop"],
  },
  {
    id: "routine-api-service-account-created",
    title: "Routine page, API: Create a service account done, alerting as Viewer and its first key alerting-tool shown once",
    widths: ["desktop"],
    opens: [
      { press: ROUTINE_API_EXAMPLE.createLabel, role: "button", exact: true },
      { fill: "Name", with: ROUTINE_API_EXAMPLE.account, exact: true },
      { press: "Create service account", role: "button", exact: true },
      { fill: "Key name", with: ROUTINE_API_EXAMPLE.key, exact: true },
      { press: "Create key", role: "button", exact: true },
    ],
  },
  {
    id: "routine-api-participant",
    title: "Routine page, API: Give it Participant done, the alerting service account listed as Participant on triage-new-alerts",
    widths: ["desktop"],
    opens: [
      { press: ROUTINE_API_EXAMPLE.participantLabel, role: "button", exact: true },
      { press: "Add people", role: "button" },
      { fill: "Person", with: ROUTINE_API_EXAMPLE.account },
      { press: ROUTINE_API_EXAMPLE.account, role: "option" },
      { press: ROUTINE_API_EXAMPLE.grant, role: "radio" },
      { press: "Grant access", role: "button", exact: true },
    ],
  },
  {
    id: "routine-history-alerting",
    title: "Routine page, History: triage-new-alerts started by hand once, by the alerting service account",
    widths: ["desktop"],
  },
  {
    id: "routine-new-message-empty",
    title: "New routine: named and its agent picked, the message left empty, so Create waits",
    widths: ["desktop"],
    opens: [
      { fill: ROUTINE_EXAMPLE.nameLabel, with: ROUTINE_EXAMPLE.name, exact: true },
      { press: "Agent to run", role: "button" },
      { press: ROUTINE_EXAMPLE.agent, role: "option" },
    ],
  },
  {
    id: "routine-new-failed",
    title: "New routine: the daily variance report filled in and Create routine pressed, its agent deleted meanwhile, refused under the form",
    widths: ["desktop"],
    opens: [
      { fill: ROUTINE_EXAMPLE.nameLabel, with: ROUTINE_EXAMPLE.name, exact: true },
      { press: "Agent to run", role: "button" },
      { press: ROUTINE_EXAMPLE.agent, role: "option" },
      { fill: ROUTINE_EXAMPLE.messageLabel, with: ROUTINE_EXAMPLE.message, exact: true },
      { press: "Create routine", role: "button", exact: true },
    ],
  },
  {
    id: "routine-new-taken",
    title: "New routine: the daily variance report sent under a name acme already has, refused at the name",
    widths: ["desktop"],
    opens: [
      { fill: ROUTINE_EXAMPLE.nameLabel, with: ROUTINE_EXAMPLE.name, exact: true },
      { press: "Agent to run", role: "button" },
      { press: ROUTINE_EXAMPLE.agent, role: "option" },
      { fill: ROUTINE_EXAMPLE.messageLabel, with: ROUTINE_EXAMPLE.message, exact: true },
      { press: "Create routine", role: "button", exact: true },
      { see: "acme already has a routine named daily-variance-report." },
    ],
  },
  {
    id: "routine-edit-cadence",
    title: "Routine page: the daily variance report's cadence open in its inline editor",
    widths: ["desktop"],
    opens: [{ press: "Edit cadence", role: "button", exact: true }],
  },
  {
    id: "routine-run-dialog",
    title: "Routine page: the daily variance report's Run now dialog open",
    widths: ["desktop"],
    opens: [{ press: "Run now", role: "button", exact: true, first: true }],
  },
] as const satisfies readonly { readonly id: `routine-${string}`; readonly title: string; readonly widths: readonly WidthName[]; readonly opens?: readonly Act[] }[];

/**
 * The Library's pages as they are, the pictures their redesign is measured
 * from: the landing for an owner, for a member and with its counts failed;
 * each kind's list full, empty for someone who may create one and for a
 * member, with nothing matching a search, failed and loading; and the
 * dialogs a list opens.
 */
export type LibrarySceneName = (typeof LIBRARY_SCENES)[number]["id"] extends `library-${infer Name}` ? Name : never;

const LIBRARY_SCENES = [
  { id: "library-landing", title: "Library: the landing for an owner, a row per kind with its count", widths: ["desktop", "narrow"] },
  {
    id: "library-landing-add",
    title: "Library: the landing for an owner, its Add menu open on every kind",
    widths: ["desktop"],
    opens: [{ press: "Add a new resource", role: "button", exact: true }],
  },
  {
    id: "library-landing-member",
    title: "Library: the landing for a member, its Add menu open on what a member may create",
    widths: ["desktop"],
    opens: [{ press: "Add a new resource", role: "button", exact: true }],
  },
  { id: "library-landing-failed", title: "Library: the landing when no count could be read", widths: ["desktop"] },
  { id: "library-agents", title: "Library, Agents: the organization's five agents", widths: ["desktop", "narrow"] },
  { id: "library-agents-first", title: "Library, Agents: a self-hosting reader's first Agent, my-first-agent, alone", widths: ["desktop"] },
  { id: "library-agents-empty", title: "Library, Agents: none yet, for someone who may create one", widths: ["desktop"] },
  { id: "library-agents-empty-member", title: "Library, Agents: none yet, for a member who may not create one", widths: ["desktop"] },
  {
    id: "library-agents-no-match",
    title: "Library, Agents: a search that matches no agent",
    widths: ["desktop"],
    opens: [{ fill: "Search agents", with: "ledgr" }, { see: "No agent matches" }],
  },
  { id: "library-agents-failed", title: "Library, Agents: the list could not be read", widths: ["desktop", "narrow"] },
  { id: "library-agents-loading", title: "Library, Agents: while the list is read", widths: ["desktop"] },
  { id: "library-agents-member", title: "Library, Agents: the organization's five agents, for a member who may not create one", widths: ["desktop"] },
  { id: "library-agents-many", title: "Library, Agents: 24 agents, page 1 of a list 20 a page", widths: ["desktop"] },
  {
    id: "library-agents-page-two",
    title: "Library, Agents: 24 agents, page 2, the last four",
    widths: ["desktop"],
    opens: [{ press: "Next", role: "button", exact: true }, { see: "Page 2" }],
  },
  {
    id: "library-agents-page-two-failed",
    title: "Library, Agents: page 2 could not be read, page 1 one press away",
    widths: ["desktop", "narrow"],
    opens: [{ press: "Next", role: "button", exact: true }, { see: "Couldn't load page 2." }],
  },
  {
    id: "library-agents-acts",
    title: "Library, Agents: the first row's acts open, Start session first, for someone who may delete it",
    widths: ["desktop", "narrow"],
    opens: [{ press: "Actions for Ledger reviewer", role: "button", exact: true }],
  },
  {
    id: "library-agents-acts-member",
    title: "Library, Agents: the first row's acts open for a member, Start session and Copy slug alone",
    widths: ["desktop"],
    opens: [{ press: "Actions for Ledger reviewer", role: "button", exact: true }],
  },
  {
    id: "library-agents-search",
    title: "Library, Agents: searching \u201cledger\u201d, the same rows as browsing, who made each included",
    widths: ["desktop"],
    opens: [{ fill: "Search agents", with: "ledger" }, { gone: "Data analyst" }],
  },
  {
    id: "library-agents-delete",
    title: "Library, Agents: a row's Delete asking first",
    widths: ["desktop"],
    opens: [
      { press: "Actions for variance-reporter", role: "button", exact: true },
      { press: "Delete", role: "menuitem", exact: true },
    ],
  },
  {
    id: "library-agents-delete-refused",
    title: "Library, Agents: deleting variance-reporter refused, the two agents that hand work to it named",
    widths: ["desktop"],
    opens: [
      { press: "Actions for variance-reporter", role: "button", exact: true },
      { press: "Delete", role: "menuitem", exact: true },
      { press: "Delete", role: "button", exact: true },
      { see: "is still in use." },
    ],
  },
  { id: "library-skills", title: "Library, Skills: the organization's nine skills, and the ten that come with plugins counted", widths: ["desktop", "narrow"] },
  { id: "library-skills-one", title: "Library, Skills: one skill", widths: ["desktop"] },
  { id: "library-skills-empty", title: "Library, Skills: none yet, with what a package holds", widths: ["desktop", "narrow"] },
  { id: "library-skills-empty-member", title: "Library, Skills: none yet, for a member, told an admin uploads", widths: ["desktop"] },
  { id: "library-skills-loading", title: "Library, Skills: while the list is read", widths: ["desktop"] },
  { id: "library-skills-failed", title: "Library, Skills: the list could not be read", widths: ["desktop"] },
  {
    id: "library-skills-no-match",
    title: "Library, Skills: a search that matches no skill",
    widths: ["desktop"],
    opens: [{ fill: "Search skills", with: "zqx" }, { see: "No skill matches" }],
  },
  {
    id: "library-skills-delete",
    title: "Library, Skills: Delete from chart-of-accounts's row, the three agents that use it named",
    widths: ["desktop"],
    opens: [
      { press: "Actions for chart-of-accounts", role: "button", exact: true },
      { press: "Delete", role: "menuitem", exact: true },
      { see: "Can\u2019t delete it yet" },
    ],
  },
  { id: "library-plugins", title: "Library, Plugins: the organization's two installed plugins", widths: ["desktop", "narrow"] },
  // The MCP server page's step 2 shows this scene, so the form holds the page's server.
  {
    id: "library-plugins-add-mcp",
    title: "Library, Plugins: Add MCP server filled with linear at https://mcp.linear.app/mcp, before Add",
    widths: ["desktop"],
    opens: [
      { press: MCP_SERVER_EXAMPLE.addLabel, role: "button", exact: true },
      { fill: "Name", with: MCP_SERVER_EXAMPLE.name, exact: true },
      { fill: "URL", with: MCP_SERVER_EXAMPLE.url, exact: true },
    ],
  },
  { id: "library-plugins-empty", title: "Library, Plugins: none installed, for an admin", widths: ["desktop"] },
  { id: "library-plugins-empty-member", title: "Library, Plugins: none installed, for a member, told an admin installs", widths: ["desktop"] },
  { id: "library-plugins-failed", title: "Library, Plugins: the list could not be read", widths: ["desktop"] },
  { id: "library-routines", title: "Library, Routines: the daily variance report, on, and a weekly one, off", widths: ["desktop", "narrow"] },
  { id: "library-routines-empty", title: "Library, Routines: none yet", widths: ["desktop"] },
  { id: "library-routines-failed", title: "Library, Routines: the list could not be read", widths: ["desktop"] },
  { id: "library-environments", title: "Library, Environments: data-science", widths: ["desktop", "narrow"] },
  { id: "library-environments-empty", title: "Library, Environments: none yet, for an admin", widths: ["desktop"] },
  { id: "library-environments-empty-member", title: "Library, Environments: none yet, for a member, offered nothing to make", widths: ["desktop"] },
  { id: "library-environments-failed", title: "Library, Environments: the list could not be read", widths: ["desktop"] },
  { id: "library-files", title: "Library, Files: three kept Files", widths: ["desktop", "narrow"] },
  { id: "library-files-empty", title: "Library, Files: none yet", widths: ["desktop"] },
  { id: "library-files-failed", title: "Library, Files: the list could not be read", widths: ["desktop"] },
] as const satisfies readonly { readonly id: `library-${string}`; readonly title: string; readonly widths: readonly WidthName[]; readonly opens?: readonly Act[] }[];

/** What New agent's written scenes say it should do: the drawing's own brief, a first sentence then two headed sections. */
const NEW_AGENT_BRIEF =
  "Review each month's ledger and flag unusual expenses.\n\n## Rules\n- Compare each expense with the same account over the last three months.\n- Flag anything more than 20% higher, with one line on why.\n- Never change an entry. Ask first.\n\n## What you hand back\nA short list, largest first, that I can read in two minutes.";

/** The drawing's brief for a name that makes no web address. */
const BUDGET_BRIEF = "Compare each team's spending with its 2026 budget and say who is over.";

/** New agent written: what it should do, and its name. */
const WRITE_AGENT = [
  { fill: "What should it do?", with: NEW_AGENT_BRIEF, exact: true },
  { fill: "Name", with: "Month-end reviewer", exact: true },
] as const satisfies readonly Act[];

/** The new and upload pages at their first step. */
const LIBRARY_NEW_SCENES = [
  { id: "agent-new-blank", title: "New agent: untouched, what it should do and a name, with what it starts with beside them", widths: ["desktop", "narrow"] },
  {
    id: "agent-new-written",
    title: "New agent: written, the address and the one-line description filled in from the name and the first sentence",
    widths: ["desktop", "narrow"],
    opens: [...WRITE_AGENT],
  },
  {
    id: "agent-new-example",
    title: "New agent: started from the Variance report example, its rule (never run commands) shown beside it",
    widths: ["desktop"],
    opens: [{ press: "Variance report", role: "button" }],
  },
  {
    id: "agent-new-editor",
    title: "New agent: the written brief open in the full editor, its sections listed",
    widths: ["desktop"],
    opens: [...WRITE_AGENT, { press: "Open the full editor", role: "button", exact: true }],
  },
  {
    id: "agent-new-short",
    title: "New agent: Create pressed with a brief too short and no name, each said under its box",
    widths: ["desktop"],
    opens: [{ fill: "What should it do?", with: "Ledger", exact: true }, { press: "Create agent", role: "button", exact: true }],
  },
  {
    id: "agent-new-address",
    title: "New agent: the name 2026 budget, which makes no web address, so the address field opens",
    widths: ["desktop"],
    opens: [{ fill: "What should it do?", with: BUDGET_BRIEF, exact: true }, { fill: "Name", with: "2026 budget", exact: true }],
  },
  {
    id: "agent-new-taken",
    title: "New agent: Ledger reviewer, a name acme already has, its agent named with Open it and the next name",
    widths: ["desktop", "narrow"],
    opens: [{ fill: "What should it do?", with: NEW_AGENT_BRIEF, exact: true }, { fill: "Name", with: "Ledger reviewer", exact: true }, { press: "Create agent", role: "button", exact: true }, { see: "Nothing about it changed." }],
  },
  {
    id: "agent-new-taken-example",
    title: "New agent: the Variance report example, whose agent acme already has",
    widths: ["desktop"],
    opens: [{ press: "Variance report", role: "button" }, { press: "Create agent", role: "button", exact: true }, { see: "Nothing about it changed." }],
  },
  {
    id: "agent-new-taken-hidden",
    title: "New agent: Board notes, taken by an agent this person can't see, so only the address is said",
    widths: ["desktop"],
    opens: [{ fill: "What should it do?", with: NEW_AGENT_BRIEF, exact: true }, { fill: "Name", with: "Board notes", exact: true }, { press: "Create agent", role: "button", exact: true }, { see: "is taken. Choose another name." }],
  },
  {
    id: "agent-new-creating",
    title: "New agent: Create agent pressed, the agent being made, what was written still in view",
    widths: ["desktop"],
    opens: [...WRITE_AGENT, { press: "Create agent", role: "button", exact: true }],
  },
  {
    id: "agent-new-refused",
    title: "New agent: Create agent refused, this person may no longer create agents here, nothing made",
    widths: ["desktop"],
    opens: [...WRITE_AGENT, { press: "Create agent", role: "button", exact: true }, { see: "Couldn't create the agent." }],
  },
  {
    id: "agent-new-no-answer",
    title: "New agent: Create agent got no answer, so it may have been made",
    widths: ["desktop"],
    opens: [...WRITE_AGENT, { press: "Create agent", role: "button", exact: true }, { see: "Stigmer didn't answer, so this may have been made." }],
  },
  {
    id: "agent-new-leaving",
    title: "New agent: Cancel with something written, asking first",
    widths: ["desktop"],
    opens: [...WRITE_AGENT, { press: "Cancel", role: "button", exact: true }],
  },
  {
    id: "agent-new-file",
    title: "New agent: Have it as a file?, the Library's Apply YAML box, over what was written",
    widths: ["desktop"],
    opens: [...WRITE_AGENT, { press: "Have it as a file?", role: "button", exact: true }],
  },
  { id: "agent-new-checking", title: "New agent: its outline while the server says whether this person may create one", widths: ["desktop"] },
  { id: "agent-new-denied", title: "New agent: a member the server would refuse, told who can and the way back", widths: ["desktop"] },
  { id: "skill-upload-first", title: "Upload skill: the drop zone before a package is chosen", widths: ["desktop", "narrow"] },
  { id: "plugin-upload-first", title: "Upload a plugin: the drop zone before a folder or .zip is chosen", widths: ["desktop", "narrow"] },
  { id: "skill-upload-dragover", title: "Upload skill: a package held over the drop zone", widths: ["desktop"] },
  { id: "skill-upload-member", title: "Upload skill: a member the server would refuse, told who uploads", widths: ["desktop"] },
  {
    id: "plugin-upload-chosen",
    title: "Upload a plugin: ledger-tools 1.3.0 chosen, what it installs shown before the install",
    widths: ["desktop", "narrow"],
    opens: [{ see: "chart-of-accounts" }],
  },
  {
    id: "plugin-upload-refused",
    title: "Upload a plugin: a .zip that isn't a plugin, refused with the reason",
    widths: ["desktop"],
    opens: [{ see: "plugin" }],
  },
  {
    id: "plugin-upload-installed",
    title: "Upload a plugin: ledger-tools 1.3.0 over the 1.2.0 acme already holds, the act Replace with 1.3.0",
    widths: ["desktop"],
    opens: [{ see: "already installed at another version" }],
  },
  {
    id: "skill-upload-chosen",
    title: "Upload skill: intercompany-rules chosen, a new skill that reaches no agent until one names it, with its line and files",
    widths: ["desktop", "narrow"],
    opens: [{ see: "A new skill, intercompany-rules" }],
  },
  {
    id: "skill-upload-refused",
    title: "Upload skill: a .zip with no SKILL.md at the top, what is wrong and what to do",
    widths: ["desktop"],
    opens: [{ see: "There's no SKILL.md at the top of this .zip" }],
  },
  {
    id: "skill-upload-no-description",
    title: "Upload skill: a new skill whose header gives no description, warned that agents may never reach for it",
    widths: ["desktop"],
    opens: [{ see: "A new skill, receipt-rules" }],
  },
  {
    id: "skill-upload-bad-name",
    title: "Upload skill: a name the server refuses, with the server's rule in words",
    widths: ["desktop"],
    opens: [{ see: "can't be a skill's name" }],
  },
  {
    id: "skill-upload-nested",
    title: "Upload skill: the folder zipped rather than its contents, SKILL.md one folder down",
    widths: ["desktop"],
    opens: [{ see: "SKILL.md is one folder down" }],
  },
  {
    id: "skill-upload-reading",
    title: "Upload skill: the .zip read and its name being checked",
    widths: ["desktop"],
    opens: [{ see: "Reading intercompany-rules.zip" }],
  },
  {
    id: "skill-upload-check-failed",
    title: "Upload skill: the name check failed, with Try again and Upload held",
    widths: ["desktop"],
    opens: [{ see: "Couldn\u2019t check whether intercompany-rules exists" }],
  },
  {
    id: "skill-upload-version",
    title: "A skill's Upload a new version: Version 4, which agents get it and which keep theirs, What changed, its files marked against Version 3",
    widths: ["desktop", "narrow"],
    opens: [{ press: "Upload a new version", role: "button" }, { see: "Who gets Version 4" }, { see: "changed from Version 3" }],
  },
  {
    id: "skill-upload-typed",
    title: "A skill's Upload a new version: What changed written, for the Versions tab",
    widths: ["desktop"],
    opens: [
      { press: "Upload a new version", role: "button" },
      { see: "changed from Version 3" },
      { fill: "What changed", with: "Adds a rule for bills paid months ahead." },
    ],
  },
  {
    id: "skill-upload-diff",
    title: "A skill's Upload a new version: SKILL.md's changes opened, read on the computer before anything is uploaded",
    widths: ["desktop", "narrow"],
    opens: [{ press: "Upload a new version", role: "button" }, { see: "changed from Version 3" }, { press: "SKILL.md changed", role: "button" }, { see: "What your .zip changes" }],
  },
  {
    id: "skill-upload-diff-csv",
    title: "A skill's Upload a new version: accounts.csv's changes opened, by rows",
    widths: ["desktop"],
    opens: [{ press: "Upload a new version", role: "button" }, { see: "changed from Version 3" }, { press: "references/accounts.csv changed", role: "button" }, { see: "What your .zip changes" }],
  },
  {
    id: "skill-upload-diff-same",
    title: "A skill's Upload a new version: a file the upload doesn't change, opened and shown whole",
    widths: ["desktop"],
    opens: [{ press: "Upload a new version", role: "button" }, { see: "changed from Version 3" }, { press: "references/examples.md same", role: "button" }, { see: "What your .zip changes" }],
  },
  {
    id: "skill-upload-same",
    title: "A skill's Upload a new version: Version 3's own files, nothing to upload",
    widths: ["desktop"],
    opens: [{ press: "Upload a new version", role: "button" }, { see: "Nothing to upload" }],
  },
  {
    id: "skill-upload-earlier",
    title: "A skill's Upload a new version: Version 2's files, made current again with no version added",
    widths: ["desktop"],
    opens: [{ press: "Upload a new version", role: "button" }, { see: "The same files as Version 2" }, { see: "Who gets Version 2" }],
  },
  {
    id: "skill-upload-other-name",
    title: "A skill's Upload a new version: a package named vendor-terms, said before it is uploaded",
    widths: ["desktop"],
    opens: [{ press: "Upload a new version", role: "button" }, { see: "This package is named vendor-terms" }],
  },
  {
    id: "skill-upload-uploading",
    title: "A skill's Upload a new version: Version 4 uploading, agents on theirs until it's done",
    widths: ["desktop"],
    opens: [{ press: "Upload a new version", role: "button" }, { see: "changed from Version 3" }, { press: "Upload Version 4", role: "button" }, { see: "Uploading Version 4" }],
  },
  {
    id: "skill-upload-server-refused",
    title: "A skill's Upload a new version: the server's refusal in its words, nothing saved",
    widths: ["desktop"],
    opens: [{ press: "Upload a new version", role: "button" }, { see: "changed from Version 3" }, { press: "Upload Version 4", role: "button" }, { see: "Couldn\u2019t upload chart-of-accounts" }],
  },
  {
    id: "skill-uploaded",
    title: "A skill's page after Version 4 is up: who gets it and who stays, said once",
    widths: ["desktop"],
    opens: [{ press: "Upload a new version", role: "button" }, { see: "changed from Version 3" }, { press: "Upload Version 4", role: "button" }, { see: "Version 4 of chart-of-accounts is up" }],
  },
] as const satisfies readonly { readonly id: SceneId; readonly title: string; readonly widths: readonly WidthName[]; readonly opens?: readonly Act[] }[];

/**
 * The console's Conversations area in the states the take-over guide's
 * scenes do not draw: From channels with no conversation yet, a list that
 * could not be read, nothing selected, and the page at a phone's width;
 * and Yours, your own sessions, listed, none yet, one open, and on a phone.
 */
export type ConversationsSceneName = (typeof CONVERSATIONS_SCENES)[number]["id"] extends `conversations-${infer Name}` ? Name : never;

const CONVERSATIONS_SCENES = [
  { id: "conversations-empty", title: "Conversations: no customer has written yet", widths: ["desktop"] },
  { id: "conversations-failed", title: "Conversations: the list could not be read", widths: ["desktop"] },
  { id: "conversations-none-selected", title: "Conversations: two conversations listed, none opened", widths: ["desktop", "narrow"] },
  { id: "conversations-open", title: "Conversations: Northwind's conversation open, escalated to a person", widths: ["desktop", "narrow"] },
  { id: "conversations-taken-over", title: "Conversations: Northwind's conversation, taken over by the person viewing it", widths: ["desktop"] },
  { id: "conversations-yours", title: "Conversations, Yours: Ada's sessions by day, none opened", widths: ["desktop"] },
  { id: "conversations-yours-empty", title: "Conversations, Yours: no session yet, and what a session is", widths: ["desktop"] },
  { id: "conversations-yours-open", title: "Conversations, Yours: a session open beside the list, lit in it", widths: ["desktop"] },
  { id: "conversations-yours-phone", title: "Conversations, Yours: on a phone, the list is the page", widths: ["narrow"] },
] as const satisfies readonly { readonly id: `conversations-${string}`; readonly title: string; readonly widths: readonly WidthName[] }[];

/**
 * The environments page's screens (docs/environments/set-up-an-environment.mdx):
 * the New environment form filled with the page's data-science, the data
 * team's Agent once its Environment section names it, and a conversation's
 * run settings naming the Environment it got and why.
 */
export type EnvironmentSceneName = (typeof ENVIRONMENT_SCENES)[number]["id"] extends `environment-${infer Name}` ? Name : never;

const ENVIRONMENT_SCENES = [
  {
    id: "environment-new",
    title: "New environment: the environments page's data-science, limited to two websites, with its apt and pip packages",
    widths: ["desktop", "narrow"],
    opens: [
      { fill: ENVIRONMENT_EXAMPLE.nameLabel, with: ENVIRONMENT_EXAMPLE.slug, exact: true },
      { fill: "Description (optional)", with: ENVIRONMENT_EXAMPLE.description },
      // The radio's label wraps its hint, so its name carries more than the page's word.
      { press: ENVIRONMENT_EXAMPLE.networkLabel, role: "radio" },
      { fill: ENVIRONMENT_EXAMPLE.hostsLabel, with: ENVIRONMENT_EXAMPLE.hosts.join("\n"), exact: true },
      { fill: ENVIRONMENT_EXAMPLE.aptLabel, with: ENVIRONMENT_EXAMPLE.apt.join("\n"), exact: true },
      { fill: ENVIRONMENT_EXAMPLE.pipLabel, with: ENVIRONMENT_EXAMPLE.pip.join("\n"), exact: true },
    ],
  },
  {
    id: "environment-new-taken",
    title: "New environment: data-science again, the name acme already holds, Create refused",
    widths: ["desktop"],
    opens: [
      { fill: ENVIRONMENT_EXAMPLE.nameLabel, with: ENVIRONMENT_EXAMPLE.slug, exact: true },
      { press: "Create environment", role: "button", exact: true },
      { see: "acme already has an environment named data-science." },
    ],
  },
  { id: "environment-new-member", title: "New environment: a member the server would refuse, told who can", widths: ["desktop"] },
  { id: "environment-agent", title: "Agent page: the data team's Agent, its Environment section naming Data science", widths: ["desktop"] },
  {
    id: "environment-run-settings",
    title: "Session: a conversation's run settings, opened from the composer, its Environment row data-science, the agent's default",
    widths: ["desktop"],
    opens: [
      { press: ENVIRONMENT_EXAMPLE.configureLabel, role: "button", exact: true },
      // The menu item's name carries its summary (the engine, the target) after the page's word.
      { press: ENVIRONMENT_EXAMPLE.runSettingsLabel, role: "menuitem" },
    ],
  },
] as const satisfies readonly { readonly id: `environment-${string}`; readonly title: string; readonly widths: readonly WidthName[]; readonly opens?: readonly Act[] }[];

/**
 * The channel pages' screens (docs/channels/): the variance reporter's
 * Channels tab and the dialogs the pages open from it.
 */
export type ChannelSceneName = (typeof CHANNEL_SCENES)[number]["id"] extends `channel-${infer Name}` ? Name : never;

/** The register form on WhatsApp with the Meta page's app name: the page's Step 5 before its credentials. */
const META_APP_NEW: readonly Act[] = [
  { press: META_APP_SETUP_EXAMPLE.newLabel, role: "button", exact: true, first: true },
  { press: META_APP_SETUP_EXAMPLE.whatsappLabel, role: "radio", exact: true },
  { fill: META_APP_SETUP_EXAMPLE.nameLabel, with: META_APP_SETUP_EXAMPLE.name, exact: true },
];

const CHANNEL_SCENES = [
  { id: "channel-list", title: "Agent page, Channels: the variance reporter's chat link, Slack workspace and WhatsApp number", widths: ["desktop"] },
  {
    id: "channel-add",
    title: "Agent page, Channels: the chat link alone, with Add channel open on Chat link, Slack and WhatsApp",
    widths: ["desktop"],
    opens: [{ press: CHAT_LINK_EXAMPLE.addLabel, role: "button", exact: true }],
  },
  {
    id: "channel-chat-link",
    title: "The chat link's dialog on its Link tab: the link, its on switch and who can chat",
    widths: ["desktop"],
    tall: true,
    opens: [
      { press: "Actions for variance-reporter", role: "button", exact: true },
      { press: CHAT_LINK_EXAMPLE.editLabel, role: "menuitem", exact: true },
    ],
  },
  {
    id: "channel-chat-link-embed",
    title: "The chat link's dialog on its Embed tab: the two-line snippet and the allowed embed origins",
    tall: true,
    widths: ["desktop"],
    opens: [
      { press: "Actions for variance-reporter", role: "button", exact: true },
      { press: EMBED_EXAMPLE.editLabel, role: "menuitem", exact: true },
      { press: EMBED_EXAMPLE.embedLabel, role: "tab", exact: true },
    ],
  },
  {
    id: "channel-connect-slack",
    title: "Connect to Slack: the channel's name, Connect as the platform Stigmer app, and Tool credentials",
    widths: ["desktop"],
    opens: [
      { press: SLACK_EXAMPLE.addLabel, role: "button", exact: true },
      { press: SLACK_EXAMPLE.slackLabel, role: "menuitem", exact: true },
      { fill: "Channel name", with: SLACK_EXAMPLE.channel },
    ],
  },
  {
    id: "channel-connect-whatsapp",
    title: "Connect to WhatsApp: the connect page's phone number ID, its Meta app chosen to serve it, and Tool credentials",
    widths: ["desktop"],
    opens: [
      { press: WHATSAPP_EXAMPLE.addLabel, role: "button", exact: true },
      { press: WHATSAPP_EXAMPLE.whatsappLabel, role: "menuitem", exact: true },
      { fill: "Channel name", with: WHATSAPP_EXAMPLE.channel },
      // The field's label wraps its hint, so its name carries more than the page's word.
      { fill: WHATSAPP_EXAMPLE.phoneNumberIdLabel, with: WHATSAPP_EXAMPLE.phoneNumberId },
    ],
  },
  {
    id: "channel-app-new",
    title: "Settings, Channel Apps: Register channel app, Slack, named Acme Books, with its ready-to-paste manifest",
    widths: ["desktop"],
    opens: [
      { press: SLACK_APP_EXAMPLE.newLabel, role: "button", exact: true, first: true },
      { fill: SLACK_APP_EXAMPLE.nameLabel, with: SLACK_APP_EXAMPLE.name, exact: true },
    ],
  },
  {
    id: "channel-app-setup",
    title: "Settings, Channel Apps: the registered Acme Books app's panel, Finish setup in Slack with its events request URL",
    widths: ["desktop"],
    opens: [SLACK_APP_EXAMPLE.name],
  },
  // The Meta app page shows these two, so the form is on WhatsApp and names the page's app.
  {
    id: "channel-app-new-whatsapp",
    title: "Settings, Channel Apps: Register channel app on WhatsApp, named Acme WhatsApp, its credentials empty and its verify token generated",
    widths: ["desktop"],
    opens: META_APP_NEW,
  },
  {
    id: "channel-app-whatsapp-registered",
    title: "Settings, Channel Apps: Acme WhatsApp registered, its Finish setup in Meta with the callback URL and the verify token the form generated",
    widths: ["desktop"],
    opens: [
      ...META_APP_NEW,
      // The page prints no credentials: these are typed only so the form registers, and the picture leaves them out.
      { fill: "App ID", with: "1234567890123456", exact: true },
      { fill: "App secret", with: "8f2c41d09a", exact: true },
      { fill: "Access token", with: "4be1c07f22", exact: true },
      { press: META_APP_SETUP_EXAMPLE.registerLabel, role: "button", exact: true },
    ],
  },
  // The proactive messaging page shows this one: its channel's templates, opened from the card's menu.
  {
    id: "channel-templates",
    title: "Channels tab, Templates: isc-whatsapp's two approved templates, the fee reminder ready to send and a video-header one not sendable yet",
    widths: ["desktop"],
    opens: [
      { press: `Actions for ${PROACTIVE_EXAMPLE.channel}`, role: "button", exact: true },
      { press: PROACTIVE_EXAMPLE.templatesLabel, role: "menuitem", exact: true },
    ],
  },
  {
    id: "channel-conversations-needs-human",
    title: "Conversations on Needs a person: Northwind Books asked for a person, and the Agent escalated",
    widths: ["desktop"],
    opens: [{ press: "Conversations where a person is wanted", role: "radio" }],
  },
  {
    id: "channel-conversation-taken-over",
    title: "Conversations: Ada holds Northwind's conversation, the platform has acknowledged, and her reply is typed",
    widths: ["desktop"],
    opens: [{ fill: "Reply to the customer", with: "Hi, this is Ada from Acme Books. We can move half of it to Q4; I'll send the adjusted budget today." }],
  },
] as const satisfies readonly { readonly id: `channel-${string}`; readonly title: string; readonly widths: readonly WidthName[]; readonly opens?: readonly Act[]; readonly tall?: boolean }[];

/**
 * The access pages' screens: the service accounts page's CI account from
 * its form to its first key shown once, then its own page
 * (docs/guides/authentication/service-accounts.mdx), and the
 * bring-your-own-OAuth page's Slack app in the New OAuth app form
 * (docs/guides/integrations/bring-your-own-oauth.mdx).
 */
export type AccessSceneName = (typeof ACCESS_SCENES)[number]["id"] extends `access-${infer Name}` ? Name : never;

/** The service account form, filled with the page's name: the reader's first step. */
const SERVICE_ACCOUNT_NEW: readonly Act[] = [
  { press: SERVICE_ACCOUNT_EXAMPLE.newLabel, role: "button", exact: true, first: true },
  { fill: "Name", with: SERVICE_ACCOUNT_EXAMPLE.name, exact: true },
];

/** The account created, and its first key named, with the lifetime the page's CLI line gives it. */
const SERVICE_ACCOUNT_FIRST_KEY: readonly Act[] = [
  ...SERVICE_ACCOUNT_NEW,
  { press: "Create service account", role: "button", exact: true },
  { fill: "Key name", with: SERVICE_ACCOUNT_EXAMPLE.key, exact: true },
  { press: SERVICE_ACCOUNT_EXAMPLE.expiryLabel, role: "radio", exact: true },
];

const ACCESS_SCENES = [
  {
    id: "access-service-account-new",
    title: "Settings, Service accounts: New service account named ci-deploy, Member chosen",
    widths: ["desktop"],
    opens: SERVICE_ACCOUNT_NEW,
  },
  {
    id: "access-service-account-first-key",
    title: "Settings, Service accounts: ci-deploy created with the Member role, its first key github-actions to expire in 90 days",
    widths: ["desktop"],
    opens: SERVICE_ACCOUNT_FIRST_KEY,
  },
  {
    id: "access-service-account-key-revealed",
    title: "Settings, Service accounts: github-actions's key shown once, with Copy",
    widths: ["desktop"],
    opens: [...SERVICE_ACCOUNT_FIRST_KEY, { press: SERVICE_ACCOUNT_EXAMPLE.createKeyLabel, role: "button", exact: true }],
  },
  {
    id: "access-service-account-detail",
    title: "Settings, Service accounts: ci-deploy's page, its role, its github-actions key with expiry and last use, and Delete",
    widths: ["desktop"],
    opens: [{ press: `Open ${SERVICE_ACCOUNT_EXAMPLE.name}`, role: "button", exact: true }],
  },
  {
    id: "access-oauth-app-new",
    title: "Settings, OAuth apps: New OAuth app filled for the page's Slack app, its advanced settings open",
    widths: ["desktop"],
    opens: [
      { press: OAUTH_APP_EXAMPLE.newLabel, role: "button", exact: true, first: true },
      // Whole: Advanced settings adds Scope parameter name, which holds "name".
      { fill: OAUTH_APP_EXAMPLE.nameLabel, with: OAUTH_APP_EXAMPLE.name, exact: true },
      { fill: OAUTH_APP_EXAMPLE.providerLabel, with: OAUTH_APP_EXAMPLE.provider, exact: true },
      { fill: OAUTH_APP_EXAMPLE.clientIdLabel, with: OAUTH_APP_EXAMPLE.clientId, exact: true },
      { fill: OAUTH_APP_EXAMPLE.secretLabel, with: OAUTH_APP_EXAMPLE.clientSecret, exact: true },
      { fill: "Authorization URL", with: OAUTH_APP_EXAMPLE.authorizationUrl, exact: true },
      { fill: "Token URL", with: OAUTH_APP_EXAMPLE.tokenUrl, exact: true },
      { fill: OAUTH_APP_EXAMPLE.addressesLabel, with: OAUTH_APP_EXAMPLE.addresses.join(", "), exact: true },
      { press: OAUTH_APP_EXAMPLE.advancedLabel, role: "button", exact: true },
      { fill: "Scopes", with: OAUTH_APP_EXAMPLE.scopes.join(", "), exact: true },
      { fill: "Scope parameter name", with: OAUTH_APP_EXAMPLE.scopeParameterName, exact: true },
    ],
  },
] as const satisfies readonly { readonly id: `access-${string}`; readonly title: string; readonly widths: readonly WidthName[]; readonly opens?: readonly Act[] }[];

/** The presets the `completed` thread is drawn in beyond the default look, which `thread-completed` is. */
export const PRESETS = ["corporate", "startup", "friendly", "fintech", "monochrome"] as const satisfies readonly ThemePresetId[];

const THREAD_TITLES: Readonly<Record<(typeof THREAD_STATES)[number], string>> = {
  loading: "the thread while the session loads",
  empty: "a new session with no turns",
  thinking: "the agent's thinking: one thought settled, one under way",
  streaming: "the agent's reply streaming",
  tools: "tool calls: one returned, one still running",
  approval: "a tool call waiting for approval, with its decision",
  "waiting-on-app": "a call of the app's own tool waiting for the app's answer, opened to what it asked",
  "file-review": "a finished turn with two file edits, each one it can undo",
  "subagent-running": "a subagent at work",
  "subagent-finished": "a subagent finished",
  failed: "a failed turn",
  completed: "a completed turn",
  markdown: "a long reply in markdown: a heading, lists, code and a table",
};

/** The scene, pictured whole (`Scene.whole`). */
function whole<S extends Scene>(scene: S): S & { readonly whole: true } {
  return { ...scene, whole: true };
}

/**
 * The scene groups pictured whole: the session view, whose thread scrolls
 * inside it, and the console pages the shared parts are drawn on, whose
 * lower halves scroll under the console's frame. `channel-app-` and
 * `access-` are settings pages too (Channel apps, Service accounts, OAuth
 * apps), named for the docs pages that show them.
 */
const WHOLE_PREFIXES = [
  "session-",
  "settings-",
  "models-hub-",
  "dashboard-",
  "marketplace-",
  "routine-",
  "agent-profile-",
  "library-",
  "conversations-",
  "channel-app-",
  "access-",
] as const;

/**
 * The scenes of those groups kept at their viewport's height: the session
 * view as a person sees it, the thread scrolled under its header and its
 * composer, so a fault that shows only when the thread overflows is still
 * pictured. Each is a copy of a scene pictured whole, under its own id.
 */
const FRAMED: readonly SceneId[] = ["session-end-user-framed"];

/** Every scene as listed, before the groups pictured whole are marked. */
const LISTED: readonly Scene[] = [
  ...THREAD_STATES.map((state) => ({
    id: `thread-${state}` as const,
    title: `Thread: ${THREAD_TITLES[state]}`,
    widths: ["desktop", "narrow"] as const,
  })),
  { id: "models-hub-none", title: "Models & providers: an admin, nothing connected yet", widths: ["desktop", "narrow"] },
  {
    id: "models-hub-connected",
    title: "Models & providers: Anthropic and Google on the organization's keys, OpenAI on its parent's",
    widths: ["desktop"],
  },
  { id: "models-hub-local", title: "Models & providers: a laptop whose runner has no key", widths: ["desktop", "narrow"] },
  { id: "models-hub-member", title: "Models & providers: a member, nothing connected yet", widths: ["desktop"] },
  {
    id: "models-hub-key-rejected",
    title: "Models & providers: an Anthropic key the provider rejects",
    widths: ["desktop", "narrow"],
    opens: ["Connect Anthropic", { fill: "Anthropic API key", with: "sk-ant-api03-gallery", exact: true }, { press: "Connect Anthropic", role: "button", first: true }],
  },
  { id: "models-hub-remove", title: "Models & providers: Remove asked first, on the organization's Anthropic key", widths: ["desktop"], opens: "Remove" },
  // The model keys page's step 2 shows this scene, so the button is the page's.
  {
    id: "models-hub-connect",
    title: "Models & providers: Connect Anthropic open, its endpoint folded",
    widths: ["desktop", "narrow"],
    opens: MODEL_KEYS_EXAMPLE.connectLabel,
  },
  {
    id: "models-hub-key-saved",
    title: "Models & providers: the organization's Anthropic key just saved, OpenAI and Google still to connect",
    widths: ["desktop"],
  },
  {
    id: "models-hub-remove-refused",
    title: "Models & providers: the removal of the Anthropic key refused, said in its dialog",
    widths: ["desktop"],
    opens: ["Remove", { press: "Remove key", role: "button", exact: true }],
  },
  {
    id: "models-hub-google-connect",
    title: "Models & providers: Connect Google open beside two connected providers, its endpoint given",
    widths: ["desktop"],
    opens: [
      "Connect Google",
      { fill: "Google API key", with: "AQ.gallery-key", exact: true },
      "Use your own endpoint",
      { fill: "Base URL (optional)", with: "https://gateway.acme.example/google", exact: true },
    ],
  },
  { id: "models-hub-local-google", title: "Models & providers: a laptop whose runner holds Anthropic's and Google's keys", widths: ["desktop"] },
  { id: "models-hub-runners", title: "Models & providers: a server whose runners reach every provider", widths: ["desktop"] },
  {
    id: "models-hub-runners-no-google",
    title: "Models & providers: a server whose runners reach every provider but Google",
    widths: ["desktop"],
  },
  { id: "launcher-ready", title: "Launcher: a model provider connected, ready to send", widths: ["desktop", "narrow"] },
  {
    id: "launcher-for-agent",
    title: "Launcher: opened from variance-reporter's page, the composer naming the agent beside Configure",
    widths: ["desktop", "narrow"],
  },
  {
    id: "launcher-key-missing",
    title: "Launcher: the first message refused because the organization has no key for the model's provider",
    widths: ["desktop"],
    opens: [
      { fill: "Describe what you need help with\u2026", with: "Invoices are off by a cent. Can you fix the rounding?", exact: true },
      { press: "Send message", role: "button" },
    ],
  },
  {
    id: "launcher-hours-used",
    title: "Launcher: the first message refused because the organization used this month's agent hours",
    widths: ["desktop"],
    opens: [
      { fill: "Describe what you need help with\u2026", with: "Invoices are off by a cent. Can you fix the rounding?", exact: true },
      { press: "Send message", role: "button" },
    ],
  },
  {
    id: "launcher-connect-admin",
    title: "Launcher: nothing can run, an admin connects a provider in place",
    widths: ["desktop", "narrow"],
  },
  { id: "launcher-connect-member", title: "Launcher: nothing can run, a member is told who connects it", widths: ["desktop"] },
  { id: "launcher-connect-local", title: "Launcher: nothing can run on a laptop, with the command", widths: ["desktop"] },
  {
    id: "launcher-first-question",
    title: "Launcher: a newcomer's first question, four example jobs, describe your own or just chat, and the coding agent's prompt open under them",
    widths: ["desktop", "narrow"],
  },
  // Pictured whole: the prompt open on load sits under the cards, below the
  // fold at both widths, and the page does not scroll to it by itself. The
  // first question's code loads on demand, and nothing tells the draw when
  // it has been drawn, so the scene waits to see the prompt's address, its
  // last line: measured before it, the page fits its window and is pictured
  // at the window's height (#3708).
  whole({
    id: "launcher-coding-agent",
    title: "Launcher: the coding-agent door under the first question, its prompt open on load with this console's address, the launcher pictured whole",
    widths: ["desktop", "narrow"],
    opens: [{ see: "https://stigmer.acme.example" }],
  }),
  {
    id: "launcher-example-connect",
    title: "Launcher: an example picked before any key, its agent made and the key step under it",
    widths: ["desktop", "narrow"],
    opens: [{ press: "Variance report", role: "button", exact: true }],
  },
  {
    id: "launcher-example-rejected",
    title: "Launcher: a key the provider rejects, refused in plain words with the box kept",
    widths: ["desktop", "narrow"],
    opens: [
      { press: "Variance report", role: "button", exact: true },
      { fill: "Anthropic API key", with: "sk-ant-typo" },
      { press: "Connect Anthropic", role: "button", exact: true },
    ],
  },
  {
    id: "launcher-example-unchecked",
    title: "Launcher: a key saved while the provider did not answer, said once above the composer",
    widths: ["desktop", "narrow"],
    opens: [
      { press: "Variance report", role: "button", exact: true },
      { fill: "Anthropic API key", with: "sk-ant-quiet" },
      { press: "Connect Anthropic", role: "button", exact: true },
    ],
  },
  {
    id: "launcher-example-ready",
    title: "Launcher: an example picked with a key in, the composer holding its agent, sample and message",
    widths: ["desktop", "narrow"],
    opens: [{ press: "Variance report", role: "button", exact: true }],
  },
  {
    id: "launcher-describe-own",
    title: "Launcher: describe your own, the box open in place",
    widths: ["desktop"],
    opens: [{ press: "Describe it", role: "button", exact: true }],
  },
  {
    id: "launcher-own-file",
    title: "Launcher: the variance reporter on a file of the person's own, its message written and the attach invited",
    widths: ["desktop", "narrow"],
  },
  {
    id: "launcher-next-line",
    title: "Launcher: after the first job, the journey's next step in one quiet line under the heading",
    widths: ["desktop"],
  },
  { id: "model-selector-open", title: "Model picker: open", widths: ["desktop"], opens: "Claude Sonnet 4.6" },
  {
    id: "model-selector-not-ready",
    title: "Model picker: open, with the models that need an Anthropic key marked and listed last",
    widths: ["desktop"],
    opens: "Claude Sonnet 4.6",
  },
  { id: "dashboard-kpis", title: "Dashboard figures", widths: ["desktop"] },
  { id: "dashboard-busy", title: "Dashboard: a busy week, with its failures, as a member who may not make agents sees it", widths: ["desktop"] },
  { id: "dashboard-new-org", title: "Dashboard: an organization that has made and run nothing yet, the journey's card alone", widths: ["desktop"] },
  {
    id: "dashboard-journey-new",
    title: "Dashboard: an agent picked and a key in, nothing run yet; two of six, the card alone",
    widths: ["desktop", "narrow"],
  },
  {
    id: "dashboard-journey-mid",
    title: "Dashboard: the agent ran and was made the newcomer's own; four of six, the card above the week's figures",
    widths: ["desktop"],
  },
  { id: "dashboard-journey-folded", title: "Dashboard: every step of the journey done, the card folded to one line", widths: ["desktop"] },
  { id: "dashboard-failures-failed", title: "Dashboard: a busy week whose recent failures could not be read", widths: ["desktop", "narrow"] },
  {
    id: "bring-others-in",
    title: "Bring others in: an organization named from the email at sign-up, asked for its company's name before the invite",
    widths: ["desktop", "narrow"],
  },
  {
    id: "bring-others-in-link",
    title: "Bring others in: the organization named, its invite link live for a week, nobody else here yet",
    widths: ["desktop"],
  },
  {
    id: "bring-others-in-joined",
    title: "Bring others in: two teammates joined, the journey done, and the next line for a company with customers",
    widths: ["desktop", "narrow"],
  },
  {
    id: "bring-others-in-local",
    title: "Bring others in: a Stigmer on the person's own computer, which nobody else can reach",
    widths: ["desktop"],
  },
  ...SETTINGS_SCENES,
  {
    id: "agent-profile-owner",
    title: "Agent page: the ledger agent with every part, as its owner sees it: what it's told, knows and can use, where it works, what it needs and what watches it",
    widths: ["desktop", "narrow"],
  },
  { id: "agent-profile-viewer", title: "Agent page: the ledger agent with every part, as a person who may only read it sees it", widths: ["desktop"] },
  {
    id: "agent-profile-bare-owner",
    title: "Agent page: the ledger agent with its instructions alone, as its owner sees it: each empty part saying what it is for, with its Add",
    widths: ["desktop", "narrow"],
  },
  {
    id: "agent-profile-bare-viewer",
    title: "Agent page: the ledger agent with its instructions alone, as a reader sees it: each group's empty parts folded into one line",
    widths: ["desktop"],
  },
  {
    id: "agent-profile-gone-parts",
    title: "Agent page: a deleted skill, a plugin another organization deleted, and a skill, a plugin and a subagent fewer people see than the agent, each saying what it means for a conversation",
    widths: ["desktop"],
  },
  {
    id: "agent-profile-sign-in",
    title: "Agent page: MCP servers signed in, owed a sign-in, and not answering at the last save; Check tools refused, in the server's words",
    widths: ["desktop"],
    opens: [{ press: "Check tools", role: "button", first: true }, { see: "Couldn't list its tools." }],
  },
  {
    id: "agent-profile-skill-warning",
    title: "Agent page: the computer off and a skill whose scripts it can't run, the save's warning on that skill",
    widths: ["desktop"],
  },
  {
    id: "agent-profile-owner-long-instructions",
    title: "Agent page: instructions longer than the Overview shows, as the owner sees them (a fade and Show more)",
    widths: ["desktop", "narrow"],
  },
  {
    id: "agent-profile-viewer-long-instructions",
    title: "Agent page: instructions longer than the Overview shows, as a reader sees them (a fade and Show more)",
    widths: ["desktop"],
  },
  {
    id: "agent-profile-no-computer",
    title: "Agent page: an agent without a computer, its Environment not applying",
    widths: ["desktop", "narrow"],
  },
  {
    id: "agent-profile-computer-refused",
    title: "Agent page: turning the computer off refused, the server's sentence under the switch",
    widths: ["desktop"],
    opens: [{ press: "Give this agent a computer", role: "switch" }],
  },
  {
    id: "agent-profile-versions",
    title: "Agent page, Versions: the ledger reviewer's eight versions, newest first, each numbered with who saved it, its note, what it changed and how it did",
    widths: ["desktop", "narrow"],
    opens: [{ press: "Versions", role: "tab" }],
  },
  {
    id: "agent-versions-reader",
    title: "Agent page, Versions, for a person who may only read the agent: the same eight versions, with no Go back or Tag it",
    widths: ["desktop"],
    opens: [{ press: "Versions", role: "tab" }],
  },
  {
    id: "agent-versions-guest",
    title: "Agent page, Versions, for a guest from Globex the agent is shared with: version 8 opened, its cases said to be Acme's and not shown",
    widths: ["desktop"],
    opens: [{ press: "Versions", role: "tab" }, { press: "Version 8", role: "button" }],
  },
  {
    id: "agent-versions-open",
    title: "Agent page, Versions: version 8 opened beside the list, how it did in 90 days and what it changed against version 7",
    widths: ["desktop", "narrow"],
    opens: [{ press: "Versions", role: "tab" }, { press: "Version 8", role: "button" }],
  },
  {
    id: "agent-versions-open-reader",
    title: "Agent page, Versions, for a reader: version 8 opened with Compare with only",
    widths: ["desktop"],
    opens: [{ press: "Versions", role: "tab" }, { press: "Version 8", role: "button" }],
  },
  {
    id: "agent-versions-as-it-was",
    title: "Agent page, Versions: version 6 seen as it was saved, read-only, the agent's anatomy at that version",
    widths: ["desktop"],
    opens: [{ press: "Versions", role: "tab" }, { press: "Version 6", role: "button" }, { press: "See it as it was", role: "button" }],
  },
  {
    id: "agent-versions-compare",
    title: "Agent page, Versions: versions 7 and 8 ticked and compared, what changed from version 7 to version 8 part by part",
    widths: ["desktop", "narrow"],
    opens: [{ press: "Versions", role: "tab" }, { press: "Tick Version 8 to compare", role: "checkbox" }, { press: "Tick Version 7 to compare", role: "checkbox" }, { press: "Compare", role: "button", exact: true }],
  },
  {
    id: "agent-versions-compare-results",
    title: "Agent page, Versions: versions 7 and 8 ticked and compared, how each did: runs checked, passed the checks, thumbs, passed the judge and cases, side by side",
    widths: ["desktop"],
    opens: [{ press: "Versions", role: "tab" }, { press: "Tick Version 8 to compare", role: "checkbox" }, { press: "Tick Version 7 to compare", role: "checkbox" }, { press: "Compare", role: "button", exact: true }, { press: "How each did", role: "button" }],
  },
  {
    id: "agent-versions-tag",
    title: "Agent page, Versions: Tag version 8 as reviewed, a new tag, the tags this agent holds named with their versions",
    widths: ["desktop"],
    opens: [{ press: "Versions", role: "tab" }, { press: "Version 8", role: "button" }, { press: "Tag it", role: "button" }, { fill: "Tag", with: "reviewed", exact: true }],
  },
  {
    id: "agent-versions-tag-refused",
    title: "Agent page, Versions: Tag it refused, the viewer no longer allowed to edit the agent, with Try again",
    widths: ["desktop"],
    opens: [{ press: "Versions", role: "tab" }, { press: "Version 8", role: "button" }, { press: "Tag it", role: "button" }, { fill: "Tag", with: "reviewed", exact: true }, { press: "Tag version 8", role: "button" }],
  },
  {
    id: "agent-versions-back",
    title: "Agent page, Versions: Go back to version 7, what changes against version 8, what moves at once and what it doesn't change",
    widths: ["desktop", "narrow"],
    opens: [{ press: "Versions", role: "tab" }, { press: "Version 7", role: "button" }, { press: "Go back to this version", role: "button" }],
  },
  {
    id: "agent-versions-going",
    title: "Agent page, Versions: going back to version 7, the save in flight",
    widths: ["desktop"],
    opens: [{ press: "Versions", role: "tab" }, { press: "Version 7", role: "button" }, { press: "Go back to this version", role: "button" }, { press: "Go back to version 7", role: "button" }],
  },
  {
    id: "agent-versions-done",
    title: "Agent page, Versions: right after going back, version 7 current again and the agent's last save now",
    widths: ["desktop"],
    opens: [{ press: "Versions", role: "tab" }],
  },
  {
    id: "agent-versions-current-again",
    title: "Agent page, Versions: version 5 current again after a going back, the list in its order and versions 6 to 8 still there",
    widths: ["desktop", "narrow"],
    opens: [{ press: "Versions", role: "tab" }],
  },
  {
    id: "agent-versions-refused-admin",
    title: "Agent page, Versions: making version 7 current refused, bringing back the banking MCP server needs an admin",
    widths: ["desktop"],
    opens: [{ press: "Versions", role: "tab" }, { press: "Version 7", role: "button" }, { press: "Make this version current", role: "button" }],
  },
  {
    id: "agent-versions-refused-subagent",
    title: "Agent page, Versions: going back to version 6 refused, it pins receipt-matcher, which the viewer can't run",
    widths: ["desktop"],
    opens: [{ press: "Versions", role: "tab" }, { press: "Version 6", role: "button" }, { press: "Go back to this version", role: "button" }],
  },
  {
    id: "agent-versions-conflict",
    title: "Agent page, Versions: Grace Hopper saved version 9 while Go back was open; nothing changed, the comparison redrawn against version 9",
    widths: ["desktop"],
    opens: [{ press: "Versions", role: "tab" }, { press: "Version 7", role: "button" }, { press: "Go back to this version", role: "button" }, { press: "Go back to version 7", role: "button" }],
  },
  {
    id: "agent-versions-gone",
    title: "Agent page, Versions: version 7 opened, the expense-policy skill it names deleted since, and said so",
    widths: ["desktop"],
    opens: [{ press: "Versions", role: "tab" }, { press: "Version 7", role: "button" }],
  },
  {
    id: "agent-versions-gone-back",
    title: "Agent page, Versions: going back to version 7 with a skill deleted since, offered as Save version 7 without it",
    widths: ["desktop"],
    opens: [{ press: "Versions", role: "tab" }, { press: "Version 7", role: "button" }, { press: "Go back to this version", role: "button" }],
  },
  {
    id: "agent-versions-seven",
    title: "Agent page, Versions: the same agent a week earlier, seven versions, the newest current",
    widths: ["desktop"],
    opens: [{ press: "Versions", role: "tab" }],
  },
  {
    id: "agent-versions-fixed",
    title: "Agent page, Versions: version 8 fixed the case that failed, its one changed line and its cases passing",
    widths: ["desktop"],
    opens: [{ press: "Versions", role: "tab" }, { press: "Version 8", role: "button" }],
  },
  {
    id: "agent-versions-one",
    title: "Agent page, Versions: a new agent's first version",
    widths: ["desktop"],
    opens: [{ press: "Versions", role: "tab" }],
  },
  {
    id: "agent-versions-none",
    title: "Agent page, Versions: an agent from before Stigmer kept versions, its history starting at its next save",
    widths: ["desktop"],
    opens: [{ press: "Versions", role: "tab" }],
  },
  {
    id: "agent-versions-twelve",
    title: "Agent page, Versions: twelve versions, all used in the last 90 days",
    widths: ["desktop"],
    opens: [{ press: "Versions", role: "tab" }],
  },
  {
    id: "agent-versions-sixty",
    title: "Agent page, Versions: sixty versions saved from git, fifty shown and Load 10 more",
    widths: ["desktop"],
    opens: [{ press: "Versions", role: "tab" }],
  },
  {
    id: "agent-versions-sixty-failed",
    title: "Agent page, Versions: the next ten couldn't be read, the fifty shown stay, with Try again",
    widths: ["desktop"],
    opens: [{ press: "Versions", role: "tab" }, { press: "Load 10 more", role: "button" }],
  },
  {
    id: "agent-versions-loading",
    title: "Agent page, Versions, while it loads: the list's own shape with grey lines where the rows will be",
    widths: ["desktop"],
    opens: [{ press: "Versions", role: "tab" }],
  },
  {
    id: "agent-versions-failed",
    title: "Agent page, Versions: the versions couldn't be read, the agent's header staying",
    widths: ["desktop"],
    opens: [{ press: "Versions", role: "tab" }],
  },
  {
    id: "agent-where",
    title: "Agent page, Where it runs, Everywhere: version 8 for the chat link and the month-end routine, Slack on stable (version 7), Month-end close saved with 6, the nightly sweep held on 5",
    widths: ["desktop", "narrow"],
    opens: [{ press: "Where it runs", role: "tab" }],
  },
  {
    id: "agent-where-reader",
    title: "Agent page, Where it runs, Everywhere, for a colleague who may only read it: no Change version, and not the nightly sweep they can't see",
    widths: ["desktop", "narrow"],
    opens: [{ press: "Where it runs", role: "tab" }],
  },
  {
    id: "agent-where-guest",
    title: "Agent page, Where it runs, Everywhere, for someone at Globex: their own Globex controller, and Acme's channels and routines said to be Acme's",
    widths: ["desktop", "narrow"],
    opens: [{ press: "Where it runs", role: "tab" }],
  },
  {
    id: "agent-where-channels",
    title: "Agent page, Where it runs, Channels: each card's version line, the chat link on the current version and Slack on stable, with Change version",
    widths: ["desktop", "narrow"],
    opens: [{ press: "Where it runs", role: "tab" }, { press: "Channels", role: "button", first: true }],
  },
  {
    id: "agent-where-routines",
    title: "Agent page, Where it runs, Routines: Ada's month-end check with Change version, and Grace's nightly sweep, which only Grace can change",
    widths: ["desktop", "narrow"],
    opens: [{ press: "Where it runs", role: "tab" }, { press: "Routines", role: "button", first: true }],
  },
  {
    id: "agent-where-agents",
    title: "Agent page, Where it runs, Other agents: Month-end close saved with version 6, a newer version exists, with Update to version 8",
    widths: ["desktop", "narrow"],
    opens: [{ press: "Where it runs", role: "tab" }, { press: "Other agents", role: "button", first: true }],
  },
  {
    id: "agent-where-guest-agents",
    title: "Agent page, Where it runs, Other agents, for someone at Globex: only Globex's own agents are named",
    widths: ["desktop"],
    opens: [{ press: "Where it runs", role: "tab" }, { press: "Other agents", role: "button", first: true }],
  },
  {
    id: "agent-where-none",
    title: "Agent page, Where it runs, a new agent nothing runs yet: what a channel, a routine and your app would do",
    widths: ["desktop", "narrow"],
    opens: [{ press: "Where it runs", role: "tab" }],
  },
  {
    id: "agent-where-none-channels",
    title: "Agent page, Where it runs, Channels on a new agent: no channels yet, a chat link, Slack or WhatsApp to make",
    widths: ["desktop", "narrow"],
    opens: [{ press: "Where it runs", role: "tab" }, { press: "Channels", role: "button", first: true }],
  },
  {
    id: "agent-where-many",
    title: "Agent page, Where it runs, 12 channels, 30 routines and 3 agents: four of each group shown and the rest counted",
    widths: ["desktop", "narrow"],
    opens: [{ press: "Where it runs", role: "tab" }],
  },
  {
    id: "agent-where-chtag",
    title: "Agent page, Where it runs, Channels: Change version on the chat link, Follow a tag picked",
    widths: ["desktop", "narrow"],
    opens: [{ press: "Where it runs", role: "tab" }, { press: "Channels", role: "button", first: true }, { press: "Change the version Month-end questions runs", role: "button" }, { press: "Follow a tag", role: "radio" }],
  },
  {
    id: "agent-where-held",
    title: "Agent page, Where it runs, Routines: Change version on the month-end check, Stay on one version picked",
    widths: ["desktop", "narrow"],
    opens: [{ press: "Where it runs", role: "tab" }, { press: "Routines", role: "button", first: true }, { press: "Change version", role: "button", first: true }, { press: "Stay on one version", role: "radio" }],
  },
  {
    id: "agent-where-done",
    title: "Agent page, Where it runs, Everywhere right after Slack #finance moved to the current version: it joins version 8's group",
    widths: ["desktop", "narrow"],
    opens: [{ press: "Where it runs", role: "tab" }, { press: "Channels", role: "button", first: true }, { press: "Change the version Slack #finance runs", role: "button" }, { press: "Follow the current version", role: "radio" }, { press: "Save", role: "button", exact: true }, { press: "Everywhere", role: "button", first: true }],
  },
  {
    id: "agent-where-notag",
    title: "Agent page, Where it runs, Channels: the chat link names the tag nightly, which no version has, and every conversation it starts would be refused",
    widths: ["desktop", "narrow"],
    opens: [{ press: "Where it runs", role: "tab" }, { press: "Channels", role: "button", first: true }],
  },
  {
    id: "agent-where-update",
    title: "Agent page, Where it runs, Other agents: Update Month-end close to version 8, what version 8 changed against 6 and what it doesn't change",
    widths: ["desktop", "narrow"],
    opens: [{ press: "Where it runs", role: "tab" }, { press: "Other agents", role: "button", first: true }, { press: "Update to version 8", role: "button" }],
  },
  {
    id: "agent-where-delete",
    title: "Agent page, Where it runs: Delete asked first, naming the channels and routines that go with it, refused while Month-end close lists it",
    widths: ["desktop", "narrow"],
    opens: [{ press: "Where it runs", role: "tab" }, { press: "Delete…", role: "button" }],
  },
  {
    id: "agent-where-new-routine",
    title: "Agent page, Where it runs, Routines: New routine, the routines page's form with this agent picked and its version asked",
    widths: ["desktop", "narrow"],
    opens: [{ press: "Where it runs", role: "tab" }, { press: "Routines", role: "button", first: true }, { press: "New routine", role: "button", first: true }],
  },
  {
    id: "agent-where-loading",
    title: "Agent page, Where it runs while the places are read: each room's shape with grey lines",
    widths: ["desktop"],
    opens: [{ press: "Where it runs", role: "tab" }],
  },
  {
    id: "agent-where-failch",
    title: "Agent page, Where it runs, Everywhere when the channels couldn't be read: said, and the rest shown",
    widths: ["desktop"],
    opens: [{ press: "Where it runs", role: "tab" }],
  },
  {
    id: "agent-where-failrt",
    title: "Agent page, Where it runs, Everywhere when the routines couldn't be read: said, and the rest shown",
    widths: ["desktop"],
    opens: [{ press: "Where it runs", role: "tab" }],
  },
  {
    id: "agent-where-failag",
    title: "Agent page, Where it runs, Everywhere when the other agents couldn't be read: said, and the delete line can't name what lists it",
    widths: ["desktop"],
    opens: [{ press: "Where it runs", role: "tab" }],
  },
  {
    id: "agent-where-oss",
    title: "Agent page, Where it runs, Everywhere on a server that can't connect Slack or WhatsApp: a chat link and the routines",
    widths: ["desktop"],
    opens: [{ press: "Where it runs", role: "tab" }],
  },
  {
    id: "agent-where-oss-channels",
    title: "Agent page, Where it runs, Channels on a server that can't connect Slack or WhatsApp: the chat link is for people signed in to this server, said plainly",
    widths: ["desktop", "narrow"],
    opens: [{ press: "Where it runs", role: "tab" }, { press: "Channels", role: "button", first: true }],
  },
  {
    id: "agent-quality",
    title: "Agent page, Quality, the Overview: the ledger reviewer's real answers of 90 days a square each by version, and each case on each version",
    widths: ["desktop", "narrow"],
    opens: [{ press: "Quality", role: "tab" }],
  },
  {
    id: "agent-quality-reader",
    title: "Agent page, Quality, for a person who may only read the agent: the same picture, with nothing to add or change",
    widths: ["desktop"],
    opens: [{ press: "Quality", role: "tab" }],
  },
  {
    id: "agent-quality-guest",
    title: "Agent page, Quality, for a guest from Globex the agent is shared with: Globex's own answers only, Acme's cases not shown",
    widths: ["desktop"],
    opens: [{ press: "Quality", role: "tab" }],
  },
  {
    id: "agent-quality-look",
    title: "Agent page, Quality, Needs a look: the three answers a thumbs down, the AI judge or a check flagged, each with why",
    widths: ["desktop", "narrow"],
    opens: [{ press: "Quality", role: "tab" }, { press: "Needs a look", role: "button", first: true }],
  },
  {
    id: "agent-quality-checks",
    title: "Agent page, Quality, Checks: the automatic checks, the thumbs and the AI judge counted over 30 days, with the judge's settings",
    widths: ["desktop", "narrow"],
    opens: [{ press: "Quality", role: "tab" }, { press: "Checks", role: "button", first: true }],
  },
  {
    id: "agent-quality-cases",
    title: "Agent page, Quality, Cases: the agent's five cases and its plugin's three, how each did on version 7",
    widths: ["desktop", "narrow"],
    opens: [{ press: "Quality", role: "tab" }, { press: "Cases", role: "button", first: true }],
  },
  {
    id: "agent-quality-runs",
    title: "Agent page, Quality, Runs: the six eval runs, newest first, what each ran on which version and how many passed",
    widths: ["desktop", "narrow"],
    opens: [{ press: "Quality", role: "tab" }, { press: "Runs", role: "button", first: true }],
  },
  {
    id: "agent-quality-cases-guest",
    title: "Agent page, Quality, Cases, for a guest: the agent's own cases said to be Acme's and not shown, the plugin's shown",
    widths: ["desktop"],
    opens: [{ press: "Quality", role: "tab" }, { press: "Cases", role: "button", first: true }],
  },
  {
    id: "agent-quality-new",
    title: "Agent page, Quality, a new agent nobody has used: what each room will show, and how to add the first case",
    widths: ["desktop"],
    opens: [{ press: "Quality", role: "tab" }],
  },
  {
    id: "agent-quality-new-cases",
    title: "Agent page, Quality, Cases, a new agent: no cases yet, three ways to add one",
    widths: ["desktop"],
    opens: [{ press: "Quality", role: "tab" }, { press: "Cases", role: "button", first: true }],
  },
  {
    id: "agent-quality-embed",
    title: "Agent page, Quality, Checks, an agent only used inside a product: the checks counted, no thumbs, the judge off",
    widths: ["desktop"],
    opens: [{ press: "Quality", role: "tab" }, { press: "Checks", role: "button", first: true }],
  },
  {
    id: "agent-quality-made",
    title: "Agent page, Quality, Cases, a case just made from what the AI judge found: saved from Needs a look, not run yet, with Run this one",
    widths: ["desktop"],
    opens: [
      { press: "Quality", role: "tab" },
      { press: "Needs a look", role: "button", first: true },
      { press: "Make a case", role: "button", first: true },
      { fill: "What should a good answer do?", with: "Gives each credit the date on the vendor's invoice, as the lookup shows it." },
      { press: "Save the case", role: "button" },
      { see: "Run this one" },
    ],
  },
  {
    id: "agent-quality-ran",
    title: "Agent page, Quality, Cases, the new case ran and failed on version 7, as it should",
    widths: ["desktop"],
    opens: [{ press: "Quality", role: "tab" }, { press: "Cases", role: "button", first: true }],
  },
  {
    id: "agent-quality-fresh",
    title: "Agent page, Quality, a version nobody has used yet: version 8 saved this morning, no answers and no eval run",
    widths: ["desktop"],
    opens: [{ press: "Quality", role: "tab" }],
  },
  {
    id: "agent-quality-after",
    title: "Agent page, Quality, the new version's cases ran: version 8 passes all six",
    widths: ["desktop"],
    opens: [{ press: "Quality", role: "tab" }],
  },
  {
    id: "agent-quality-calm",
    title: "Agent page, Quality, Needs a look, nothing needs a look",
    widths: ["desktop"],
    opens: [{ press: "Quality", role: "tab" }, { press: "Needs a look", role: "button", first: true }],
  },
  {
    id: "agent-quality-quiet",
    title: "Agent page, Quality, Checks, not used these 30 days: nothing to count, the 90 days still there",
    widths: ["desktop"],
    opens: [{ press: "Quality", role: "tab" }, { press: "Checks", role: "button", first: true }],
  },
  {
    id: "agent-quality-down",
    title: "Agent page, Quality, counts went down: version 8 has more problems than version 7",
    widths: ["desktop"],
    opens: [{ press: "Quality", role: "tab" }],
  },
  {
    id: "agent-quality-no-key",
    title: "Agent page, Quality, Checks, the AI judge's model has no key: grading stopped, and where to add one",
    widths: ["desktop"],
    opens: [{ press: "Quality", role: "tab" }, { press: "Checks", role: "button", first: true }],
  },
  {
    id: "agent-quality-limit",
    title: "Agent page, Quality, Checks, the AI judge reached its monthly limit",
    widths: ["desktop"],
    opens: [{ press: "Quality", role: "tab" }, { press: "Checks", role: "button", first: true }],
  },
  {
    id: "agent-quality-grading",
    title: "Agent page, Quality, Checks, a grade still coming",
    widths: ["desktop"],
    opens: [{ press: "Quality", role: "tab" }, { press: "Checks", role: "button", first: true }],
  },
  {
    id: "agent-quality-never",
    title: "Agent page, Quality, Cases, not run on this version: each case's last result on an older one",
    widths: ["desktop"],
    opens: [{ press: "Quality", role: "tab" }, { press: "Cases", role: "button", first: true }],
  },
  {
    id: "agent-quality-running",
    title: "Agent page, Quality, Cases, an eval run going: 7 of 15 tries done",
    widths: ["desktop"],
    opens: [{ press: "Quality", role: "tab" }, { press: "Cases", role: "button", first: true }],
  },
  {
    id: "agent-quality-one",
    title: "Agent page, Quality, Cases, only one case ran on the current version",
    widths: ["desktop"],
    opens: [{ press: "Quality", role: "tab" }, { press: "Cases", role: "button", first: true }],
  },
  {
    id: "agent-quality-stopped",
    title: "Agent page, Quality, Cases, the last run stopped at its cost limit",
    widths: ["desktop"],
    opens: [{ press: "Quality", role: "tab" }, { press: "Cases", role: "button", first: true }],
  },
  {
    id: "agent-quality-cancelled",
    title: "Agent page, Quality, Cases, the last run was cancelled",
    widths: ["desktop"],
    opens: [{ press: "Quality", role: "tab" }, { press: "Cases", role: "button", first: true }],
  },
  {
    id: "agent-quality-no-start",
    title: "Agent page, Quality, Cases, the last run couldn't start",
    widths: ["desktop"],
    opens: [{ press: "Quality", role: "tab" }, { press: "Cases", role: "button", first: true }],
  },
  {
    id: "agent-quality-cant",
    title: "Agent page, Quality, Cases, some cases can't run and one can't be read",
    widths: ["desktop"],
    opens: [{ press: "Quality", role: "tab" }, { press: "Cases", role: "button", first: true }],
  },
  {
    id: "agent-quality-plugin",
    title: "Agent page, Quality, Cases, only a plugin's cases, none of the agent's own",
    widths: ["desktop"],
    opens: [{ press: "Quality", role: "tab" }, { press: "Cases", role: "button", first: true }],
  },
  {
    id: "agent-quality-versus",
    title: "Agent page, Quality, Runs, a run with and without a plugin the agent doesn't use",
    widths: ["desktop"],
    opens: [{ press: "Quality", role: "tab" }, { press: "Runs", role: "button", first: true }],
  },
  {
    id: "agent-quality-many",
    title: "Agent page, Quality, a lot of everything: twelve versions, sixty-four cases",
    widths: ["desktop"],
    opens: [{ press: "Quality", role: "tab" }],
  },
  {
    id: "agent-quality-many-cases",
    title: "Agent page, Quality, Cases, a lot of everything: 36 own cases and 28 from plugins, a few shown of each",
    widths: ["desktop"],
    opens: [{ press: "Quality", role: "tab" }, { press: "Cases", role: "button", first: true }],
  },
  {
    id: "agent-quality-busy",
    title: "Agent page, Quality, thousands of answers: the squares give way to bars",
    widths: ["desktop"],
    opens: [{ press: "Quality", role: "tab" }],
  },
  {
    id: "agent-quality-loading",
    title: "Agent page, Quality, loading",
    widths: ["desktop"],
    opens: [{ press: "Quality", role: "tab" }],
  },
  {
    id: "agent-quality-failed-counts",
    title: "Agent page, Quality, the counts didn't load, with Try again",
    widths: ["desktop"],
    opens: [{ press: "Quality", role: "tab" }],
  },
  {
    id: "agent-quality-failed-look",
    title: "Agent page, Quality, Needs a look didn't load, with Try again",
    widths: ["desktop"],
    opens: [{ press: "Quality", role: "tab" }, { press: "Needs a look", role: "button", first: true }],
  },
  {
    id: "agent-quality-failed-cases",
    title: "Agent page, Quality, Cases didn't load, with Try again",
    widths: ["desktop"],
    opens: [{ press: "Quality", role: "tab" }, { press: "Cases", role: "button", first: true }],
  },
  {
    id: "agent-quality-failed-results",
    title: "Agent page, Quality, the cases' results didn't load: never \"not run\", with Try again",
    widths: ["desktop"],
    opens: [{ press: "Quality", role: "tab" }],
  },
  {
    id: "agent-quality-not-graded",
    title: "Agent page, Quality, version 8's run: four cases ran and weren't graded",
    widths: ["desktop", "narrow"],
    opens: [{ press: "Quality", role: "tab" }],
  },
  {
    id: "agent-quality-not-graded-cases",
    title: "Agent page, Quality, Cases: a case not graded on version 8, and why",
    widths: ["desktop", "narrow"],
    opens: [{ press: "Quality", role: "tab" }, { press: "Cases", role: "button", first: true }],
  },
  {
    id: "agent-quality-not-graded-runs",
    title: "Agent page, Quality, Runs: version 8's run says four cases weren't graded, with a warning, not a cross",
    widths: ["desktop", "narrow"],
    opens: [{ press: "Quality", role: "tab" }, { press: "Runs", role: "button", first: true }],
  },
  {
    id: "agent-quality-not-graded-run",
    title: "Agent page, Quality, version 8's eval run opened: four cases not graded on all three tries, and why",
    widths: ["desktop", "narrow"],
    opens: [{ press: "Quality", role: "tab" }, { press: "Runs", role: "button", first: true }, { press: "All 6 of its own cases", role: "button", first: true }],
  },
  {
    id: "agent-quality-not-graded-case",
    title: "Agent page, Quality, the case late-invoice opened: each try not graded, and why",
    widths: ["desktop", "narrow"],
    opens: [{ press: "Quality", role: "tab" }, { press: "Cases", role: "button", first: true }, { press: "Late invoice", role: "button" }],
  },
  {
    id: "agent-quality-failed-judge",
    title: "Agent page, Quality, Checks, the judge's settings didn't load",
    widths: ["desktop"],
    opens: [{ press: "Quality", role: "tab" }, { press: "Checks", role: "button", first: true }],
  },
  {
    id: "agent-quality-too-many",
    title: "Agent page, Quality, too many grades to count over 90 days: ask for 7",
    widths: ["desktop"],
    opens: [{ press: "Quality", role: "tab" }],
  },
  {
    id: "agent-quality-make",
    title: "Agent page, Quality, Make a case from what the AI judge found in Vendor credits for July",
    widths: ["desktop"],
    opens: [{ press: "Quality", role: "tab" }, { press: "Needs a look", role: "button", first: true }, { press: "Make a case", role: "button", first: true }, { fill: "What should a good answer do?", with: "Gives each credit the date on the vendor's invoice, as the lookup shows it." }],
  },
  {
    id: "agent-quality-make-thumbs",
    title: "Agent page, Quality, Make a case from a thumbs down in Anything odd in travel this month?",
    widths: ["desktop"],
    opens: [{ press: "Quality", role: "tab" }, { press: "Needs a look", role: "button", first: true }, { press: "Make a case", role: "button" }],
  },
  {
    id: "agent-quality-case-failing",
    title: "Agent page, Quality, the case late-invoice opened: what it asks, how each try is checked, three failed tries",
    widths: ["desktop", "narrow"],
    opens: [{ press: "Quality", role: "tab" }, { press: "Cases", role: "button", first: true }, { press: "Late invoice", role: "button" }],
  },
  {
    id: "agent-quality-case-passing",
    title: "Agent page, Quality, the case never-wrote-the-report opened, made from a conversation, three passed tries",
    widths: ["desktop"],
    opens: [{ press: "Quality", role: "tab" }, { press: "Cases", role: "button", first: true }, { press: "Never wrote the report", role: "button" }],
  },
  {
    id: "agent-quality-run",
    title: "Agent page, Quality, Run evals: whose cases run, on which version",
    widths: ["desktop", "narrow"],
    opens: [
      { press: "Quality", role: "tab" },
      { press: "Cases", role: "button", first: true },
      { press: "Run evals", role: "button", first: true },
      // Scrolled to More options: Keys whole above the pop-up's foot, as a person reading on reaches it.
      { hover: "More options", role: "button" },
    ],
  },
  {
    id: "agent-quality-run-keys",
    title: "Agent page, Quality, Run evals, with a vault that holds its keys: Run is offered",
    widths: ["desktop", "narrow"],
    opens: [
      { press: "Quality", role: "tab" },
      { press: "Cases", role: "button", first: true },
      { press: "Run evals", role: "button", first: true },
      { press: "finance-team", role: "checkbox" },
      { see: "Every key it needs is in a vault you picked." },
      { hover: "More options", role: "button" },
    ],
  },
  {
    id: "agent-quality-public",
    title: "Agent page, Quality, seen from an unrelated organization through a public share: the agent's name alone, never an id",
    widths: ["desktop", "narrow"],
    opens: [{ press: "Quality", role: "tab" }],
  },
  {
    id: "agent-quality-run-more",
    title: "Agent page, Quality, Run evals, more options: Model, A plugin, Only some, Tries each, Stops at, At once and Extra tools as rows",
    widths: ["desktop"],
    // Read once the rows have opened, scrolled to the last of them: the
    // pop-up's foot stays at the bottom of its scrolling body, and only at
    // the body's end does it cover no row. The link drawn there has no
    // hover shade, so the pointer on it changes nothing pictured.
    opens: [{ press: "Quality", role: "tab" }, { press: "Cases", role: "button", first: true }, { press: "Run evals", role: "button", first: true }, { press: "More options", role: "button" }, { see: "Extra tools" }, { hover: "None.", role: "button" }],
  },
  {
    id: "agent-quality-judge",
    title: "Agent page, Quality, the AI judge's settings: how often, up to what a month, which model",
    widths: ["desktop"],
    opens: [{ press: "Quality", role: "tab" }, { press: "Checks", role: "button", first: true }, { press: "Change", role: "button", exact: true }],
  },
  {
    id: "agent-quality-eval-run",
    title: "Agent page, Quality, an eval run opened: all five cases on version 7, each case's tries",
    widths: ["desktop"],
    opens: [{ press: "Quality", role: "tab" }, { press: "Runs", role: "button", first: true }, { press: "All 5 of its own cases", role: "button", first: true }],
  },
  {
    id: "agent-quality-eval-run-versus",
    title: "Agent page, Quality, an eval run with and without the plugin payroll-tools, opened",
    widths: ["desktop"],
    opens: [{ press: "Quality", role: "tab" }, { press: "Runs", role: "button", first: true }, { press: "payroll-tools", role: "button", first: true }],
  },
  {
    id: "agent-quality-compare",
    title: "Agent page, Quality, Compare two versions, how each did",
    widths: ["desktop"],
    opens: [{ press: "Quality", role: "tab" }, { press: "Compare two versions", role: "button", first: true }],
  },
  {
    id: "agent-quality-add",
    title: "Agent page, Quality, Add a case: from a conversation, written here, or a folder",
    widths: ["desktop"],
    opens: [{ press: "Quality", role: "tab" }, { press: "Cases", role: "button", first: true }, { press: "Add a case", role: "button", first: true }],
  },
  {
    id: "agent-quality-days-checks",
    title: "Agent page, Quality, Checks, the automatic checks day by day",
    widths: ["desktop"],
    opens: [{ press: "Quality", role: "tab" }, { press: "Checks", role: "button", first: true }, { press: "Day by day", role: "button", first: true }],
  },
  {
    id: "agent-quality-days-thumbs",
    title: "Agent page, Quality, Checks, the thumbs day by day",
    widths: ["desktop"],
    opens: [{ press: "Quality", role: "tab" }, { press: "Checks", role: "button", first: true }, { press: "Day by day", role: "button", first: true }, { press: "Day by day", role: "button", first: true }, { press: "Hide the days", role: "button", first: true }],
  },
  {
    id: "agent-quality-days-judge",
    title: "Agent page, Quality, Checks, the AI judge day by day",
    widths: ["desktop"],
    opens: [{ press: "Quality", role: "tab" }, { press: "Checks", role: "button", first: true }, { press: "Day by day", role: "button", first: true }, { press: "Day by day", role: "button", first: true }, { press: "Day by day", role: "button", first: true }, { press: "Hide the days", role: "button", first: true }, { press: "Hide the days", role: "button", first: true }],
  },
  {
    id: "agent-quality-write",
    title: "Agent page, Quality, Write a case: what it asks and what a good answer does",
    widths: ["desktop"],
    opens: [{ press: "Quality", role: "tab" }, { press: "Cases", role: "button", first: true }, { press: "Add a case", role: "button", first: true }, { press: "Write a case", role: "button" }, { fill: "What someone asks", with: "Accrue July's electricity. The bill hasn't come yet." }, { fill: "What a good answer does", with: "Proposes one accrual for July, dated July 31, and waits for a yes before posting." }],
  },
  {
    id: "agent-quality-upload",
    title: "Agent page, Quality, Upload a folder of cases",
    widths: ["desktop"],
    opens: [{ press: "Quality", role: "tab" }, { press: "Cases", role: "button", first: true }, { press: "Add a case", role: "button", first: true }, { press: "Upload a folder", role: "button" }],
  },
  {
    id: "agent-quality-history",
    title: "Agent page, Quality, History: each version of the agent's cases, who pushed it and what changed",
    widths: ["desktop"],
    opens: [{ press: "Quality", role: "tab" }, { press: "Cases", role: "button", first: true }, { press: "More", role: "button", exact: true }, { press: "History", role: "menuitem" }],
  },
  { id: "agent-page-loading", title: "Agent page: while the agent is read", widths: ["desktop"] },
  { id: "agent-page-failed", title: "Agent page: the agent could not be read", widths: ["desktop"] },
  { id: "agent-page-not-found", title: "Agent page: no agent at this address", widths: ["desktop"] },
  {
    id: "agent-page-reread",
    title: "Agent page: an edit saved, then the read after it failing; the page keeps the agent and says so under its header",
    widths: ["desktop"],
    opens: [{ press: "Give this agent a computer", role: "switch" }, { see: "Couldn't show the latest version" }],
  },
  {
    id: "agent-edit-instructions",
    title: "Agent page: Edit instructions, the pop-up nearly the page's width: the instructions with their headings drawn, the sections beside them, Cancel and Review change",
    widths: ["desktop", "narrow"],
    opens: [{press:  "Edit instructions", role:  "button"}],
  },
  {
    id: "agent-edit-instructions-review",
    title: "Agent page: Review the change, the instructions against the draft line by line, before it is saved as the next version",
    widths: ["desktop"],
    opens: [{ press: "Edit instructions", role: "button" }, { fill: "Instructions draft", with: "## Your job\nYou review Acme's ledger at month end. Read every entry for the month, check each expense against the chart of accounts, and propose an adjustment for anything coded to the wrong account.\n\n## How you work\n1. List the month's entries with the ledger tools.\n2. For each expense, find its account in the chart of accounts.\n3. If the account does not fit the vendor or the description, look the vendor up in the ERP.\n4. Write each proposed adjustment: the entry, the account it is in, the account it belongs in, and one line on why.\n\n## Rules\n- Never post an adjustment yourself. Propose it and ask first.\n- Adjustments under MATERIALITY_USD are listed, not proposed.\n- Use the fiscal year that starts on FISCAL_YEAR_START.\n- Do not change entries from a closed month.\n- Round every amount to the cent.\n\n## When to ask first\n- The vendor is new, or the ERP has no record of it.\n- One adjustment would move more than 2% of an account's month.\n- Two accounts would fit equally well.\n\n## What you hand back\nA file named adjustments.md: a two-sentence summary, then one table of every proposed adjustment, largest first.", exact: true, whole: true }, { press: "Review change", role: "button" }],
  },
  {
    id: "agent-edit-skills",
    title: "Agent page: the Skills editor, the organization's skills to search, each On this agent with Remove or with Add, and Upload a skill",
    widths: ["desktop", "narrow"],
    opens: [{press:  "Edit skills", role:  "button"}],
  },
  {
    id: "agent-edit-skills-upload",
    title: "Agent page: Upload a skill, in a pop-up over the Skills editor, saying where the skill goes",
    widths: ["desktop"],
    opens: [{press:  "Edit skills", role:  "button"}, {press:  "Upload a skill", role:  "button"}],
  },
  {
    id: "agent-edit-plugins",
    title: "Agent page: the Plugins editor, the organization's plugins to search, and Upload a plugin for an admin",
    widths: ["desktop"],
    opens: [{press:  "Edit plugins", role:  "button"}],
  },
  {
    id: "agent-edit-plugins-upload",
    title: "Agent page: Upload a plugin, in a pop-up over the Plugins editor",
    widths: ["desktop"],
    opens: [{press:  "Edit plugins", role:  "button"}, {press:  "Upload a plugin", role:  "button"}],
  },
  {
    id: "agent-edit-subagents",
    title: "Agent page: the Subagents editor, the organization's agents but this one, up to 20",
    widths: ["desktop"],
    opens: [{press:  "Edit subagents", role:  "button"}],
  },
  {
    id: "agent-edit-tools",
    title: "Agent page: the Tools editor, each tool On or Off in plain words, its MCP servers' actions as they list them, and what a new tool does",
    widths: ["desktop", "narrow"],
    opens: [{press:  "Edit tools", role:  "button"}],
  },
  {
    id: "agent-edit-environment",
    title: "Agent page: the Environment editor, the standard sandbox first, then the organization's environments with their lines, and New environment",
    widths: ["desktop"],
    opens: [{press:  "Edit environment", role:  "button"}],
  },
  {
    id: "agent-edit-environment-new",
    title: "Agent page: New environment, the Environments page's form in a pop-up, picked once made",
    widths: ["desktop"],
    opens: [{press:  "Edit environment", role:  "button"}, {press:  "New environment", role:  "button"}],
  },
  {
    id: "agent-edit-run",
    title: "Agent page: Run defaults, what a new conversation starts with: engine and model, speed and thinking, the cost cap",
    widths: ["desktop"],
    opens: [{press:  "Edit run defaults", role:  "button"}],
  },
  {
    id: "agent-edit-variables",
    title: "Agent page: the Add variable form under the variables, each of the agent's own with Edit and Remove",
    widths: ["desktop"],
    opens: [{press:  "Edit variables", role:  "button"}],
  },
  {
    id: "agent-edit-hooks",
    title: "Agent page: Add a rule, before it runs a command, ask a person first",
    widths: ["desktop", "narrow"],
    opens: [{press:  "Edit hooks", role:  "button"}, {press:  "Add a rule", role:  "button"}],
  },
  {
    id: "agent-edit-hooks-command",
    title: "Agent page: Add a rule that runs your own command before a tool, and how your command answers",
    widths: ["desktop"],
    opens: [{press:  "Edit hooks", role:  "button"}, {press:  "Add a rule", role:  "button"}, {press:  "Run my own command", role:  "radio"}],
  },
  {
    id: "agent-edit-hooks-after",
    title: "Agent page: Add a rule that runs your own command after a tool",
    widths: ["desktop"],
    opens: [{press:  "Edit hooks", role:  "button"}, {press:  "Add a rule", role:  "button"}, {press:  "After it uses a tool", role:  "radio"}],
  },
  {
    id: "agent-edit-hooks-tools",
    title: "Agent page: Add a rule, Which tool open: one, several or any, and each MCP server",
    widths: ["desktop"],
    opens: [{press:  "Edit hooks", role:  "button"}, {press:  "Add a rule", role:  "button"}, {press:  "After it uses a tool", role:  "radio"}, {press:  "Runs a command", role:  "button"}],
  },
  {
    id: "agent-edit-hooks-list",
    title: "Agent page: the rules behind the Hooks pencil, each with Edit and Remove, a plugin's pointing to its plugin",
    widths: ["desktop"],
    opens: [{press:  "Edit hooks", role:  "button"}],
  },
  {
    id: "agent-edit-skills-failed",
    title: "Agent page: the Skills editor when the organization's skills can't be read, Try again and Upload still there",
    widths: ["desktop"],
    opens: [{press:  "Edit skills", role:  "button"}],
  },
  {
    id: "agent-edit-plugins-failed",
    title: "Agent page: the Plugins editor when the organization's plugins can't be read",
    widths: ["desktop"],
    opens: [{press:  "Edit plugins", role:  "button"}],
  },
  {
    id: "agent-edit-subagents-failed",
    title: "Agent page: the Subagents editor when the organization's agents can't be read",
    widths: ["desktop"],
    opens: [{press:  "Edit subagents", role:  "button"}],
  },
  {
    id: "agent-edit-environment-failed",
    title: "Agent page: the Environment editor when the organization's environments can't be read, New environment still there",
    widths: ["desktop"],
    opens: [{press:  "Edit environment", role:  "button"}],
  },
  {
    id: "agent-bare-edit-tools",
    title: "Agent page: Choose tools on a bare agent, Run commands waiting for a computer",
    widths: ["desktop"],
    opens: [{press:  "Choose tools", role:  "button"}],
  },
  {
    id: "agent-bare-edit-environment",
    title: "Agent page: Choose one on an agent with no computer, saying an environment needs one, with Give it a computer",
    widths: ["desktop", "narrow"],
    opens: [{press:  "Choose one", role:  "button"}],
  },
  {
    id: "agent-bare-edit-hooks",
    title: "Agent page: Add a rule on an agent with no computer, saying a rule needs one, with Give it a computer",
    widths: ["desktop"],
    opens: [{press:  "Add a rule", role:  "button"}],
  },
  {
    id: "agent-trouble-saving",
    title: "Agent page: Run defaults being saved, the rest of the page usable",
    widths: ["desktop"],
    opens: [{press:  "Edit run defaults", role:  "button"}, {press:  "Save", role:  "button"}],
  },
  {
    id: "agent-bare-trouble-saving",
    title: "Agent page: a bare agent's instructions being saved",
    widths: ["desktop"],
    opens: [{ press: "Edit instructions", role: "button" }, { fill: "Instructions draft", with: "You review the organization's ledger. Read the month's entries, check each expense against the chart of accounts, and propose an adjustment for anything coded to the wrong account. Never post an adjustment without asking first. Round every amount to the cent.", exact: true, whole: true }, { press: "Review change", role: "button" }, { press: "Save as", role: "button" }],
  },
  {
    id: "agent-trouble-stale",
    title: "Agent page: Grace Hopper saved a new version while the instructions were edited; the draft kept and reviewed against hers",
    widths: ["desktop", "narrow"],
    opens: [{ press: "Edit instructions", role: "button" }, { fill: "Instructions draft", with: "## Your job\nYou review Acme's ledger at month end. Read every entry for the month, check each expense against the chart of accounts, and propose an adjustment for anything coded to the wrong account.\n\n## How you work\n1. List the month's entries with the ledger tools.\n2. For each expense, find its account in the chart of accounts.\n3. If the account does not fit the vendor or the description, look the vendor up in the ERP.\n4. Write each proposed adjustment: the entry, the account it is in, the account it belongs in, and one line on why.\n\n## Rules\n- Never post an adjustment yourself. Propose it and ask first.\n- Adjustments under MATERIALITY_USD are listed, not proposed.\n- Use the fiscal year that starts on FISCAL_YEAR_START.\n- Do not change entries from a closed month.\n- Round every amount to the cent.\n\n## When to ask first\n- The vendor is new, or the ERP has no record of it.\n- One adjustment would move more than 2% of an account's month.\n- Two accounts would fit equally well.\n\n## What you hand back\nA file named adjustments.md: a two-sentence summary, then one table of every proposed adjustment, largest first.", exact: true, whole: true }, { press: "Review change", role: "button" }, { press: "Save as", role: "button" }],
  },
  {
    id: "agent-bare-trouble-stale",
    title: "Agent page: a bare agent's instructions saved by a teammate meanwhile, the draft kept",
    widths: ["desktop"],
    opens: [{ press: "Edit instructions", role: "button" }, { fill: "Instructions draft", with: "You review the organization's ledger. Read the month's entries, check each expense against the chart of accounts, and propose an adjustment for anything coded to the wrong account. Never post an adjustment without asking first. Round every amount to the cent.", exact: true, whole: true }, { press: "Review change", role: "button" }, { press: "Save as", role: "button" }],
  },
  {
    id: "agent-trouble-conflict",
    title: "Agent page: Run defaults kept meeting other saves, the form filled and Try again",
    widths: ["desktop"],
    opens: [{press:  "Edit run defaults", role:  "button"}, {press:  "Save", role:  "button"}],
  },
  {
    id: "agent-bare-trouble-conflict",
    title: "Agent page: a bare agent's instructions kept meeting other saves, Try again",
    widths: ["desktop"],
    opens: [{ press: "Edit instructions", role: "button" }, { fill: "Instructions draft", with: "You review the organization's ledger. Read the month's entries, check each expense against the chart of accounts, and propose an adjustment for anything coded to the wrong account. Never post an adjustment without asking first. Round every amount to the cent.", exact: true, whole: true }, { press: "Review change", role: "button" }, { press: "Save as", role: "button" }],
  },
  {
    id: "agent-make-it-yours-changed",
    title: "Agent page: the example agent after its owner saved new instructions, the strip saying what the change did and offering a run",
    widths: ["desktop"],
    opens: [{ press: "Edit instructions", role: "button" }, { fill: "Instructions draft", with: "You review a customer's quarterly ledger. Each row has an account,\nits budget and its actual amount.\n\nFor every account, work out the variance (actual minus budget), in\nmoney and as a percentage of the budget. Flag each account that is\nmore than 5% over or under budget, and say in one line what could\nexplain it.\n\nHand back the report as a file named variance-report.md: a\ntwo-sentence summary, then one table of every account, flagged\naccounts first.\n", exact: true, whole: true }, { press: "Review change", role: "button" }, { fill: "What did you change?", with: "It now flags accounts more than 5% over or under budget." }, { press: "Save as", role: "button" }, { see: "Saved as version 2." }],
  },
  {
    id: "plugin-detail",
    title: "Plugin page: acme's ledger tools, a plugin of one server, signed in, one key saved and one not",
    widths: ["desktop", "narrow"],
  },
  {
    id: "plugin-detail-tools",
    title: "Plugin page: the ledger server's Check tools pressed, listing read_postings and post_adjustment, marked destructive",
    widths: ["desktop"],
    opens: [{ press: "Check tools", role: "button" }],
  },
  // The MCP server and OAuth pages show this scene: the server they add, signed in.
  {
    id: "plugin-detail-linear",
    title: "Plugin page: linear, added by its address, signed in, its login key LINEAR_ACCESS_TOKEN filled by the sign-in",
    widths: ["desktop"],
  },
  // The hooks page shows these two scenes: its plugin's hooks, and the plugin added to an Agent.
  {
    id: "plugin-detail-hooks",
    title: "Plugin page: hookify's two tool hooks with their commands, and its Stop and UserPromptSubmit hooks under Not run on Stigmer",
    widths: ["desktop"],
  },
  {
    id: "plugin-detail-hooks-added",
    title: "Plugin page: hookify added to the variance reporter from Add to an agent",
    widths: ["desktop"],
    opens: [
      { press: HOOKS_EXAMPLE.addToAgentLabel, role: "button", exact: true },
      { press: "variance-reporter", role: "option" },
      { press: HOOKS_EXAMPLE.addLabel, role: "button", exact: true },
    ],
  },
  {
    id: "plugin-detail-package",
    title: "Plugin page: the ledger tools pushed from a folder, which change by pushing it again",
    widths: ["desktop", "narrow"],
  },
  {
    id: "plugin-detail-change-address",
    title: "Plugin page: Change address, the form started from the plugin's files",
    widths: ["desktop", "narrow"],
    opens: [{ press: "Change the address of ledger-tools", role: "button" }],
  },
  {
    id: "plugin-detail-save-key",
    title: "Plugin page: a key's Save to My vault form, open",
    widths: ["desktop", "narrow"],
    opens: [{ press: "Save LEDGER_COMPANY to My vault", role: "button" }],
  },
  { id: "plugin-detail-remove", title: "Plugin page: Remove asked first, in the destructive confirm", widths: ["desktop"] },
  {
    id: "plugin-detail-evals",
    title: "Plugin page, Evals: none yet",
    widths: ["desktop"],
    opens: [{ press: "Evals", role: "tab" }],
  },
  { id: "environment-detail", title: "Environment page: data-science, as an admin sees it", widths: ["desktop", "narrow"] },
  {
    id: "environment-detail-editing",
    title: "Environment page: its network being changed in place",
    widths: ["desktop"],
    opens: [{ press: "Edit network", role: "button" }],
  },
  { id: "environment-detail-member", title: "Environment page: data-science, read only for a member", widths: ["desktop"] },
  {
    id: "agent-profile-manage-access",
    title: "Agent page: the ledger agent's Manage access dialog, opened from More actions by its owner",
    widths: ["desktop"],
    opens: [
      { press: "More actions", role: "button", exact: true },
      { press: "Manage access", role: "menuitem", exact: true },
    ],
  },
  {
    id: "agent-profile-variance-reporter",
    title: "Agent page: the agents page's variance reporter, each section one of the YAML fields the page prints",
    widths: ["desktop"],
  },
  // The evals page's Run evals on an Agent shows this scene, so the tab offers the Agent's own cases and the page's plugin.
  // The one-organization-per-customer page shows this scene: the chip opens Manage access, Child organizations asks first, and the confirm (the kit's "Make <level>") shares it.
  {
    id: "agent-profile-variance-reporter-share-children",
    title: "Agent page: the variance reporter's Manage access after sharing it with child organizations, General access reading Child organizations",
    widths: ["desktop"],
    opens: [
      { press: `${CHILD_ORGS_SHARE_EXAMPLE.currentLabel} visibility`, role: "button" },
      { press: `Resource visibility: ${CHILD_ORGS_SHARE_EXAMPLE.currentLabel}`, role: "button", exact: true },
      { press: CHILD_ORGS_SHARE_EXAMPLE.levelLabel, role: "option" },
      { press: `Make ${CHILD_ORGS_SHARE_EXAMPLE.levelLabel}`, role: "button" },
    ],
  },
  {
    id: "agent-quality-variance-reporter-run",
    title: "Agent page, Quality: the variance reporter's Run evals pop-up, This agent's cases (3) checked under Which ones? and its plugins' cases left to pick, the run it starts said in a sentence",
    widths: ["desktop"],
    opens: [
      { press: EVALS_EXAMPLE.qualityTabLabel, role: "tab" },
      { press: EVALS_EXAMPLE.casesLabel, role: "button", first: true },
      { press: EVALS_EXAMPLE.runLabel, role: "button", first: true },
      { see: EVALS_EXAMPLE.whichLabel },
    ],
  },
  {
    id: "agent-quality-run-no-keys",
    title: "Agent page, Quality: Run evals for an agent that needs no key, More options open, Keys a row among them",
    widths: ["desktop", "narrow"],
    opens: [
      { press: "Quality", role: "tab" },
      { press: "Cases", role: "button", first: true },
      { press: "Run evals", role: "button", first: true },
      { press: "More options", role: "button" },
      { see: "This agent needs no key." },
      // Scrolled to the last row, as Run evals, more options is: only there does the pop-up's foot cover no row.
      { hover: "None.", role: "button" },
    ],
  },
  {
    id: "agent-make-it-yours",
    title: "Agent page: the agent the first question made, its Overview led by Make it yours: change it in Instructions and Skills, try your own file, put it in your app",
    widths: ["desktop", "narrow"],
  },
  {
    id: "agent-make-it-yours-member",
    title: "Agent page: Make it yours for an editor who may not make skills, the empty Skills part saying an admin adds them",
    widths: ["desktop"],
  },
  {
    id: "agent-in-app",
    title: "Agent page: In your app on a server that signs people in, for an admin with the service account, sign-in and first user still to do",
    widths: ["desktop", "narrow"],
  },
  {
    id: "agent-in-app-done",
    title: "Agent page: In your app once an admin service account exists, accounts are made as Member and the app's first users signed in",
    widths: ["desktop"],
  },
  {
    id: "agent-in-app-member",
    title: "Agent page: In your app for a member, told an admin makes the service account and turns sign-in on",
    widths: ["desktop"],
  },
  {
    id: "agent-in-app-local",
    title: "Agent page: In your app on a laptop's server that trusts every caller: the development chat alone",
    widths: ["desktop", "narrow"],
  },
  { id: "skill-detail", title: "Skill page: the skills page's variance-report, its description over its rendered body", widths: ["desktop"] },
  {
    id: "skill-files",
    title: "Skill page: chart-of-accounts, every part: what every agent sees, the three agents that use it, its four files with SKILL.md open, this version",
    widths: ["desktop", "narrow"],
  },
  {
    id: "skill-files-script",
    title: "Skill page: chart-of-accounts with its script open, read as code",
    widths: ["desktop"],
    opens: [{ press: "lookup_account.py", role: "button" }],
  },
  {
    id: "skill-files-versions",
    title: "Skill page: chart-of-accounts's Versions tab, each version marked with the agents on it",
    widths: ["desktop", "narrow"],
  },
  { id: "skill-files-failed", title: "Skill page: the package could not be read", widths: ["desktop"] },
  {
    id: "skill-files-source",
    title: "Skill page: chart-of-accounts's SKILL.md as its source, numbered, with what the description is",
    widths: ["desktop"],
    opens: [{ press: "Source", role: "tab", exact: true }],
  },
  {
    id: "skill-files-lines",
    title: "Skill page: SKILL.md's lines 2 to 3 picked, as a link to them opens the page, with their link to copy",
    widths: ["desktop"],
  },
  {
    id: "skill-files-csv",
    title: "Skill page: chart-of-accounts's accounts.csv as a table, its first rows and the rest offered",
    widths: ["desktop"],
    opens: [{ press: "accounts.csv", role: "button" }],
  },
  {
    id: "skill-files-examples",
    title: "Skill page: a Markdown reference, rendered, saying when the agent reads it",
    widths: ["desktop"],
    opens: [{ press: "examples.md", role: "button" }],
  },
  {
    id: "skill-files-folder",
    title: "Skill page: assets/, a folder that holds nothing in this version, saying what it would hold",
    widths: ["desktop"],
    opens: [{ press: "assets/", role: "button" }],
  },
  {
    id: "skill-files-goto",
    title: "Skill page: go to file, acc typed: the files whose path holds it",
    widths: ["desktop"],
    opens: [{ press: "Go to file ⌘P", role: "button", exact: true }, { fill: "Go to file", with: "acc" }],
  },
  {
    id: "skill-files-find",
    title: "Skill page: find in SKILL.md, account typed: each match marked, one of them current",
    widths: ["desktop"],
    opens: [{ press: "find in this file", role: "button" }, { fill: "Find in this file", with: "account" }],
  },
  {
    id: "skill-files-search",
    title: "Skill page: search all files, 6410 typed: each match by file, with its line",
    widths: ["desktop"],
    opens: [{ press: "Search all files", role: "button", exact: true }, { fill: "Search all files", with: "6410" }, { see: "12 matches in 3 files" }],
  },
  {
    id: "skill-files-loading",
    title: "Skill page: the package still being read",
    widths: ["desktop"],
  },
  {
    id: "skill-compare",
    title: "Compare: chart-of-accounts's Version 2 and Version 3, the changed files listed, SKILL.md's changes in one column with the changed words marked",
    widths: ["desktop", "narrow"],
  },
  {
    id: "skill-compare-split",
    title: "Compare: SKILL.md's changes side by side, each changed line beside what it was",
    widths: ["desktop"],
    opens: [{ press: "Side by side", role: "radio" }],
  },
  {
    id: "skill-compare-rendered",
    title: "Compare: SKILL.md's changes rendered, added blocks marked and removed ones struck through",
    widths: ["desktop"],
    opens: [{ press: "Rendered", role: "radio" }],
  },
  {
    id: "skill-compare-csv",
    title: "Compare: accounts.csv's changes by rows, the changed cells marked and the unchanged rows folded",
    widths: ["desktop"],
    opens: [{ press: "accounts.csv", role: "button" }],
  },
  {
    id: "skill-compare-added",
    title: "Compare: the script added in Version 3, saying it runs only for an agent with a computer",
    widths: ["desktop"],
    opens: [{ press: "lookup_account.py", role: "button" }],
  },
  {
    id: "skill-compare-unchanged",
    title: "Compare: every file listed, examples.md unchanged and shown whole",
    widths: ["desktop"],
    opens: [{ press: "All 4", role: "radio" }, { press: "examples.md", role: "button" }],
  },
  {
    id: "skill-compare-too-large",
    title: "Compare: two versions too large to compare at once, both archives offered and each file compared when opened",
    widths: ["desktop"],
  },
  { id: "skill-unused", title: "Skill page: tax-codes, which no agent uses", widths: ["desktop"] },
  {
    id: "skill-delete",
    title: "Skill page: Delete chart-of-accounts, held while the three agents that use it are named",
    widths: ["desktop"],
    opens: [
      { see: "Ledger reviewer" },
      { press: "More actions", role: "button", exact: true },
      { press: "Delete", role: "menuitem", exact: true },
    ],
  },
  {
    id: "skill-delete-unused",
    title: "Skill page: Delete tax-codes, which no agent uses",
    widths: ["desktop"],
    opens: [
      { see: "No agent in Acme Corp uses this skill yet." },
      { press: "More actions", role: "button", exact: true },
      { press: "Delete", role: "menuitem", exact: true },
    ],
  },
  { id: "skill-page-loading", title: "Skill page: chart-of-accounts while it is read", widths: ["desktop"] },
  { id: "skill-page-failed", title: "Skill page: chart-of-accounts could not be read", widths: ["desktop"] },
  { id: "skill-page-not-found", title: "Skill page: no skill acme/chart-of-accounts", widths: ["desktop"] },
  { id: "marketplace-admin", title: "Marketplace: the official catalogue, for an admin", widths: ["desktop", "narrow"] },
  { id: "marketplace-member", title: "Marketplace: the official catalogue, for a member", widths: ["desktop"] },
  {
    id: "marketplace-no-match",
    title: "Marketplace: a search that matches no plugin",
    widths: ["desktop"],
    opens: { fill: "Search plugins", with: "ledgr" },
  },
  { id: "marketplace-source-failed", title: "Marketplace: the official catalogue could not be read", widths: ["desktop"] },
  { id: "marketplace-install", title: "Marketplace: Install Notion asked first, in the install dialog", widths: ["desktop", "narrow"], opens: "Install notion" },
  { id: "marketplace-upload", title: "Marketplace: the Upload a plugin dialog", widths: ["desktop"], opens: "Upload a plugin" },
  { id: "marketplace-source-unreadable", title: "Marketplace: a team source that can't be read, beside the official catalogue", widths: ["desktop"] },
  {
    id: "marketplace-choose-list",
    title: "Marketplace: Add source asks which of a repository's two plugin lists to read",
    widths: ["desktop", "narrow"],
    opens: [
      "Manage sources",
      { press: "Add your own catalogue", role: "group" },
      { fill: "GitHub repository", with: "acme/plugins" },
      "Add source",
      { press: "Cursor's list, 12 plugins", role: "radio" },
    ],
  },
  {
    id: "marketplace-install-refused",
    title: "Marketplace: Install Notion refused by the server, said in its dialog",
    widths: ["desktop"],
    opens: ["Install notion", { press: "Install", role: "button", exact: true }],
  },
  ...SESSION_SCENES,
  ...STORY_SCENES,
  ...ROUTINE_SCENES,
  ...LIBRARY_SCENES,
  ...LIBRARY_NEW_SCENES,
  ...CONVERSATIONS_SCENES,
  ...ENVIRONMENT_SCENES,
  ...CHANNEL_SCENES,
  ...ACCESS_SCENES,
  {
    id: "agent-chat-page",
    title: "AgentChat: a whole page of its own, on a finished turn",
    widths: ["desktop", "narrow"],
  },
  {
    id: "host-tool-card",
    title: "Host customization: a connected app's finished turn with the host's own card for its tool, its step opened inside How it got there",
    widths: ["desktop", "narrow"],
    opens: ["How it got there"],
  },
  {
    id: "host-message-actions",
    title: "Host customization: the host's own actions on the answer, two as icons and the rest in the More actions menu, opened",
    widths: ["desktop", "narrow"],
    opens: ["More actions"],
  },
  {
    id: "agent-chat-panel",
    title: "AgentChat: a long turn at work, in a panel docked beside a product",
    widths: ["desktop"],
  },
  {
    id: "agent-chat-popup-closed",
    title: "AgentChat: the popup closed while a long turn works, its button saying what the agent is doing",
    widths: ["desktop", "narrow"],
  },
  {
    id: "agent-chat-popup",
    title: "AgentChat: the popup open on a finished turn (a phone's screen is the popup)",
    widths: ["desktop", "narrow"],
  },
  {
    id: "agent-chat-agent-not-found",
    title: "AgentChat: the chat cannot start, its agent not found, saying so under its box with Send held",
    widths: ["desktop", "narrow"],
  },
  {
    id: "agent-chat-no-access",
    title: "AgentChat: the chat cannot start for an app user signed in with no role, saying their account can't use the agent yet",
    widths: ["desktop", "narrow"],
  },
  {
    id: "agent-chat-handover",
    title: "AgentChat as the handover writes it: an app's users get a message box and Send, every developer control switched off",
    widths: ["desktop", "narrow"],
  },
  {
    id: "agent-chat-customer",
    title: "AgentChat as the handover writes it, on a finished conversation beside the app's page: the conversation alone, no summary or download, How it got there kept",
    widths: ["desktop"],
  },
  {
    id: "agent-chat-customer-busy",
    title: "AgentChat as the handover writes it, on a turn at work beside the app's page: the thread itself says the agent is working",
    widths: ["desktop"],
  },
  {
    id: "agent-chat-customer-page",
    title: "AgentChat as the handover writes it, as a page on a finished conversation: New conversation in a row above it",
    widths: ["desktop", "narrow"],
  },
  {
    id: "agent-chat-missing-model",
    title: "AgentChat for an app's customer whose agent's model has no key: the assistant can't answer yet, said once above the box",
    widths: ["desktop", "narrow"],
  },
  {
    id: "agent-chat-missing-model-picker",
    title: "AgentChat for an app's customer whose agent's model has no key, where the app offers the picker: pick another one, the model marked Not available here",
    widths: ["desktop", "narrow"],
  },
  {
    id: "provider-key-notice-audiences",
    title: "A missing model key: the Console's people are asked to add one; an app's customer reads that the assistant can't answer yet",
    widths: ["desktop", "narrow"],
  },
  {
    id: "from-hooks",
    title: "The hooks guide's chat: a finished turn with an edit and two files it made, drawn by the program built from the hooks alone",
    widths: ["desktop", "narrow"],
  },
  {
    id: "from-hooks-busy",
    title: "The hooks guide's chat: a long turn at work, each step under its to-do and a helper at work",
    widths: ["desktop", "narrow"],
  },
  { id: "from-hooks-file-review", title: "The hooks guide's chat: a turn's two changed files, each with Keep and Undo", widths: ["desktop"] },
  {
    id: "from-hooks-waiting-on-app",
    title: "The hooks guide's chat: a call of the app's own tool waiting for the app, with Done and Can't",
    widths: ["desktop", "narrow"],
  },
  { id: "parts", title: "The console's shared parts, each in every variant and state it has", widths: ["desktop", "narrow"] },
  {
    id: "frame-bar",
    title: "The console's top bar over the Library: an owner in Acme, two conversations wanting a person, the sections' tab row",
    widths: ["desktop", "fold", "small", "narrow"],
  },
  { id: "frame-bar-single-org", title: "The top bar over the Library on a server that holds one organization: no organization to name", widths: ["desktop"] },
  {
    id: "frame-bar-org-long",
    title: "The top bar at 1024px with an organization whose name is longer than its place, and over 99 conversations waiting",
    widths: ["fold"],
  },
  { id: "frame-bar-org-loading", title: "The top bar while the person's organizations load", widths: ["desktop"] },
  { id: "frame-bar-org-failed", title: "The top bar when the person's organizations could not be read, with a retry", widths: ["desktop"] },
  {
    id: "frame-bar-org-open",
    title: "The top bar's organization menu open",
    widths: ["desktop"],
    opens: [{ press: "Organization menu", role: "button" }],
  },
  {
    id: "frame-bar-account-open",
    title: "The top bar's account menu open: who is signed in, then settings, the color scheme and signing out",
    widths: ["desktop"],
    opens: [{ press: "User menu", role: "button" }],
  },
  {
    id: "frame-bar-menu-open",
    title: "The top bar on a phone with the areas' sheet open, Conversations' count beside it, and help",
    widths: ["narrow"],
    opens: [{ press: "Areas", role: "button" }],
  },
  {
    id: "frame-help",
    title: "The deployment's help link as the top bar's help icon, named Ask IT on Slack, and Stuck? Ask IT on Slack under a failure note",
    widths: ["desktop"],
  },
  { id: "frame-library-trail", title: "An agent's own page in the Library: the Agents tab lit and the trail back", widths: ["desktop"] },
  {
    id: "frame-settings",
    title: "Settings as an owner sees it: every group in the list beside the page, Members open; on a phone the way back",
    widths: ["desktop", "narrow"],
  },
  { id: "frame-settings-member", title: "Settings as Grace, a member of Acme Lab, sees it: without the pages an owner's permissions add", widths: ["desktop"] },
  { id: "frame-settings-single-org", title: "Settings on a server that holds one organization", widths: ["desktop"] },
  { id: "frame-settings-landing", title: "The Settings landing on a phone: the list itself", widths: ["narrow"] },
  {
    id: "frame-side-panel-closed",
    title: "The ledger reviewer's page in the frame with Start session, the side panel closed: the page has the room",
    widths: ["desktop", "narrow"],
  },
  {
    id: "frame-side-panel",
    title: "Start session pressed on the ledger reviewer's page: the agent docked beside the page, Open as a page in its header and the line saying how your app's users meet it; in a window under 1024px it covers the page, which keeps its place underneath",
    widths: ["desktop", "fold", "small", "narrow"],
    opens: [{ press: "Start session", role: "button" }],
  },
  {
    id: "frame-side-panel-answering",
    title: "The side panel's first message sent: the agent at work beside its page, Open as a page now naming the conversation and the line saying it is one of your sessions, in Conversations under Yours",
    widths: ["desktop", "narrow"],
    opens: [
      { press: "Start session", role: "button" },
      { fill: "Describe what you need help with\u2026", with: "Review this quarter's ledger.", exact: true },
      { press: "Send message", role: "button" },
    ],
  },
  {
    id: "desktop-frame",
    title: "The desktop app's top bar over the Library: every area and the agents' status in words at 1280, three areas beside More below it, and the status as its dot at 800",
    widths: ["desktop", "fold", "small"],
  },
  {
    id: "desktop-frame-more-open",
    title: "The desktop app at 800 with More open: Models, Marketplace and Settings",
    widths: ["small"],
    opens: [{ press: "More", role: "button" }],
  },
  {
    id: "desktop-frame-dot-open",
    title: "The desktop app at 800 with the agents' status dot open: why the agents couldn't start, and Try again",
    widths: ["small"],
    opens: [{ press: "Agents couldn't start", role: "button" }],
  },
  {
    id: "desktop-frame-org-long",
    title: "The desktop app's top bar at 1024 with the longest organization name, the agents working on 2 conversations, and over 99 waiting",
    widths: ["fold"],
  },
  { id: "desktop-status-idle", title: "The agents' status in the desktop app's top bar: before anything runs", widths: ["desktop"] },
  { id: "desktop-status-starting", title: "The agents' status in the desktop app's top bar: starting", widths: ["desktop"] },
  { id: "desktop-status-ready", title: "The agents' status in the desktop app's top bar: ready", widths: ["desktop"] },
  { id: "desktop-status-working", title: "The agents' status in the desktop app's top bar: working on 2 conversations", widths: ["desktop"] },
  { id: "desktop-status-stopped", title: "The agents' status in the desktop app's top bar: stopped, with Restart", widths: ["desktop"] },
  { id: "desktop-status-failed", title: "The agents' status in the desktop app's top bar: couldn't start, with Try again and why", widths: ["desktop"] },
  { id: "gate-account-checking", title: "Gate, your account: checked after signing in", widths: ["desktop"] },
  { id: "gate-account-provisioning", title: "Gate, your account: set up on a first sign-in", widths: ["desktop"] },
  { id: "gate-account-failed", title: "Gate, your account: it could not be set up", widths: ["desktop", "narrow"] },
  { id: "gate-account-signed-out", title: "Gate, your account: signed out on the way", widths: ["desktop"] },
  { id: "gate-account-exists", title: "Gate, your account: the email already has one", widths: ["desktop", "narrow"] },
  { id: "gate-org-loading", title: "Gate, your organizations: loading", widths: ["desktop"] },
  { id: "gate-org-failed", title: "Gate, your organizations: they could not be loaded", widths: ["desktop"] },
  { id: "gate-org-none", title: "Gate, your organizations: in none yet, make the first", widths: ["desktop", "narrow"] },
  { id: "page-not-found", title: "Console page: nothing at this address", widths: ["desktop", "narrow"] },
  { id: "page-failure-unavailable", title: "Console page: it broke, the server did not answer", widths: ["desktop", "narrow"] },
  { id: "page-failure-permission", title: "Console page: it broke, no access", widths: ["desktop"] },
  { id: "page-failure-unknown", title: "Console page: it broke on the server's side, with the failure's reference", widths: ["desktop", "narrow"] },
  { id: "page-failure-signed-out", title: "Console page: it broke, signed out", widths: ["desktop"] },
  { id: "page-failure-section", title: "Settings: a section broke, inside the settings frame", widths: ["desktop"] },
  { id: "run-resolve-opening", title: "A run's address: opening its conversation", widths: ["desktop"] },
  { id: "run-resolve-not-found", title: "A run's address: no run there", widths: ["desktop", "narrow"] },
  { id: "run-resolve-failed", title: "A run's address: the run could not be read", widths: ["desktop"] },
  { id: "console-opening", title: "Console: opening, before the session resolves", widths: ["desktop"] },
  { id: "console-to-sign-in", title: "Console: taking a signed-out visitor to sign in", widths: ["desktop"] },
  { id: "console-config-failed", title: "Console: its setup could not be loaded", widths: ["desktop", "narrow"] },
  { id: "console-stopped", title: "Console: the whole console stopped working", widths: ["desktop", "narrow"] },
  { id: "invite-ready", title: "Invitation: signed in, ready to accept", widths: ["desktop", "narrow"] },
  { id: "invite-signed-out", title: "Invitation: signed out, make an account or sign in", widths: ["desktop"] },
  { id: "invite-sign-in-only", title: "Invitation: signed out, on a server that only signs in", widths: ["desktop"] },
  { id: "invite-expired", title: "Invitation: no longer valid", widths: ["desktop"] },
  { id: "invite-not-found", title: "Invitation: none at this link", widths: ["desktop"] },
  { id: "invite-load-failed", title: "Invitation: it could not be read", widths: ["desktop"] },
  { id: "invite-loading", title: "Invitation: loading", widths: ["desktop"] },
  { id: "invite-redeem-failed", title: "Invitation: accepting it failed", widths: ["desktop"], opens: "Accept invitation" },
  { id: "invite-accepting", title: "Invitation: accepting", widths: ["desktop"], opens: "Accept invitation" },
  { id: "invite-accepted", title: "Invitation: accepted", widths: ["desktop"], opens: "Accept invitation" },
  { id: "connect-link-ready", title: "Connect link: ready to continue to the provider", widths: ["desktop", "narrow"] },
  { id: "connect-link-dead", title: "Connect link: expired or already used", widths: ["desktop"] },
  { id: "connect-link-loading", title: "Connect link: loading", widths: ["desktop"] },
  { id: "connect-link-failed", title: "Connect link: the provider's sign-in could not be opened", widths: ["desktop"], opens: "Continue to GitHub" },
  { id: "connect-link-starting", title: "Connect link: opening the provider's sign-in", widths: ["desktop"], opens: "Continue to GitHub" },
  { id: "connect-return-working", title: "Connect link's return: finishing the connection", widths: ["desktop"] },
  { id: "connect-return-failed", title: "Connect link's return: it did not finish", widths: ["desktop"] },
  { id: "connect-return-dead", title: "Connect link's return: the link expired on the way", widths: ["desktop"] },
  { id: "connect-return-unsafe", title: "Connect link's return: saved, but the app's address is not a browser's", widths: ["desktop"] },
  { id: "oauth-popup-done", title: "Slack install pop-up: the install is sent back", widths: ["desktop"] },
  { id: "oauth-popup-declined", title: "Slack install pop-up: the provider says the person declined", widths: ["desktop"] },
  { id: "oauth-popup-missing", title: "Slack install pop-up: reached without the provider's answer", widths: ["desktop"] },
  { id: "oauth-return-handed-back", title: "Back from a tool's login page: signed in, finishing where it started", widths: ["desktop"] },
  { id: "oauth-return-refused", title: "Back from a tool's login page: the login page declined", widths: ["desktop"] },
  { id: "oauth-return-ended", title: "Back from a tool's login page: the sign-in expired or was used", widths: ["desktop"] },
  { id: "sign-in-ready", title: "Sign-in: ready, one Sign in", widths: ["desktop", "narrow"] },
  { id: "sign-in-handing-off", title: "Sign-in: taking a newcomer to create their account", widths: ["desktop"] },
  { id: "sign-in-failed", title: "Sign-in: it could not start", widths: ["desktop"] },
  { id: "sign-in-return-finishing", title: "Back from the sign-in page: finishing the sign-in", widths: ["desktop"] },
  { id: "sign-in-return-failed", title: "Back from the sign-in page: the sign-in didn't finish", widths: ["desktop"] },
  { id: "handoff-card-saved", title: "Back to the desktop app: the card is saved", widths: ["desktop", "narrow"] },
  { id: "handoff-nothing-changed", title: "Back to the desktop app: nothing was changed", widths: ["desktop"] },
  { id: "handoff-going-back", title: "Back to the desktop app: going back after signing in", widths: ["desktop"] },
  { id: "handoff-signed-in", title: "Back to the desktop app: signed in, the app didn't open", widths: ["desktop"] },
  { id: "desktop-sign-in-ready", title: "Desktop sign-in: ready, on the server's own sign-in", widths: ["desktop"] },
  { id: "desktop-sign-in-elsewhere", title: "Desktop sign-in: the sign-in page is on another site", widths: ["desktop"] },
  { id: "desktop-sign-in-waiting", title: "Desktop sign-in: waiting for the browser", widths: ["desktop"] },
  { id: "desktop-sign-in-failed", title: "Desktop sign-in: it didn't finish", widths: ["desktop"] },
  { id: "server-connecting", title: "Desktop server: connecting", widths: ["desktop"] },
  { id: "server-unreachable", title: "Desktop server: nothing answered", widths: ["desktop"] },
  { id: "server-not-stigmer", title: "Desktop server: not a Stigmer server", widths: ["desktop"] },
  { id: "server-not-set-up", title: "Desktop server: not set up for the desktop app", widths: ["desktop"] },
  { id: "server-chooser", title: "Desktop server: choosing another", widths: ["desktop"] },
  { id: "server-chooser-unusable", title: "Desktop server: choosing, when the build's server can't be used", widths: ["desktop"] },
  { id: "server-chooser-dialog", title: "Desktop server: choosing another, over the app", widths: ["desktop"] },
  { id: "desktop-starting", title: "Desktop app: starting", widths: ["desktop"] },
  { id: "desktop-start-failed", title: "Desktop app: it couldn't start", widths: ["desktop"] },
  ...PRESETS.map((preset) => ({
    id: `preset-${preset}` as const,
    title: `The completed thread in the ${preset} preset`,
    widths: ["desktop"] as const,
  })),
];

/** Every scene, in the order the index page lists them. */
export const SCENES: readonly Scene[] = LISTED.map((scene) =>
  !FRAMED.includes(scene.id) && (scene.id === "parts" || WHOLE_PREFIXES.some((prefix) => scene.id.startsWith(prefix))) ? whole(scene) : scene,
);

/** One picture: a scene in one mode at one width, and the file it is compared with. */
export interface Shot {
  readonly scene: Scene;
  readonly mode: Mode;
  readonly width: WidthName;
  readonly file: string;
}

/** Every picture the gallery takes, in catalogue order. */
export function screenshotsOf(scenes: readonly Scene[]): Shot[] {
  return scenes.flatMap((scene) =>
    MODES.flatMap((mode) => scene.widths.map((width) => ({ scene, mode, width, file: `${scene.id}-${mode}-${width}.png` }))),
  );
}

/** The page address that draws one scene in one mode. */
export function sceneUrl(id: SceneId, mode: Mode): string {
  return `/?scene=${encodeURIComponent(id)}&mode=${mode}`;
}
