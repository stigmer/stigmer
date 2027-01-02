"use client";

// <AgentChat>: Stigmer's chat as one component, in three frames. It is the
// two session views composed once (the launcher until a conversation
// exists, then the conversation), so an embedder no longer hand-wires the
// swap. The frames:
//
// - page: fills the box it is given.
// - panel: fills the box the host docks it in, under a header naming the
//   agent; the host owns the docking, because the kit never lays out the
//   host's page.
// - popup: a button in the corner and, when open, the kit's dialog shell
//   in its non-modal mode beside it, inside the provider's portal
//   container so the kit's styles stay scoped. Closed, the button says
//   what the agent is doing in the conversation's own words. Focus is
//   never trapped and no global key is taken: Escape closes it only while
//   focus is inside, and closing returns focus to the button.
//
// Every frame paints its own surface and text colour in the provider's
// mode, so the chat reads the same on any host page: the provider's root
// paints nothing (it wraps the host's own content), and a host's dark page
// behind a light-mode chat would leave dark text on dark.
//
// The frames that fill their box say so with `data-stgm-fills`, so a provider
// that holds nothing else passes the box's height on to them (styles.css).
//
// The conversation view loads as its own chunk, fetched on mount, so the
// composer is usable before the thread's renderers arrive. The state
// rules live in `agent-chat-state.ts`.

import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useReducer,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactElement,
  type ReactNode,
  type Ref,
} from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown, LoaderCircle, MessageCircle, X } from "lucide-react";
import type { CustomToolInput, ResourceRef } from "@stigmer/client";
import { cn } from "@stigmer/design-tokens";
import { ToolTokensProvider, type ToolTokens } from "@stigmer/react-core";
import { BeforeSendCheckError, type BeforeSendHandler } from "../composer/before-send.js";
import { useAgent } from "../agent/useAgent.js";
import { DialogShell } from "../internal/DialogShell.js";
import { Tooltip, TooltipContent, TooltipTrigger } from "../internal/tooltip.js";
import { useStigmerPortalContainer } from "../portal-container.js";
import type { MessageThreadSlots } from "../run/MessageThread.js";
import type { MessageAction, MessageInfo } from "../run/message-actions.js";
import type { SessionAudience } from "../session/audience.js";
import type { SessionInspectorProps } from "../session/inspector/SessionInspector.js";
import { NewSessionViewer } from "../session/NewSessionViewer.js";
import { AgentChatSetupError } from "./setup-error.js";
import { agentHoursUsedUp, providerKeyRequired } from "../billing/refusals.js";
import type { SessionRunConfig } from "../session/run-config.js";
import type { OnCustomToolUse } from "../session/useCustomToolUseCallback.js";
import {
  agentChatReducer,
  initialAgentChatState,
  launcherView,
  parseAgent,
  type AgentChatState,
  type LauncherView,
} from "./agent-chat-state.js";
import { ChatActivityReporterContext, type ChatActivity } from "./chat-activity.js";
import { LazySessionViewer, preloadSessionViewer } from "./LazySessionViewer.js";
import { ReopenConversation, type ReopenAnswer } from "./ReopenConversation.js";
import { useRememberedSession } from "./useRememberedSession.js";
import { FRAME_ICON_BUTTON, NewConversationButton } from "./NewConversationButton.js";

/** No tool server of the host's: nothing is written before a send. */
const NO_TOOL_TOKENS: ToolTokens = {};

/** Where {@link AgentChat} draws itself. */
export type AgentChatVariant = "page" | "panel" | "popup";

/** Props for {@link AgentChat}. */
export interface AgentChatProps {
  /**
   * The agent to chat with: `"org/slug"` (for example
   * `"acme/variance-reporter"`), or a reference. Pass an object reference
   * memoized: the launcher pins the agent it mounted with.
   */
  readonly agent: string | ResourceRef;
  /**
   * The organization the conversation lives in. Defaults to the agent's;
   * set it when the person chats in another organization than the one
   * that owns the agent.
   */
  readonly org?: string;
  /**
   * The frame: `"page"` (default) fills its box, and in a box that sizes
   * to its content (a flex row) takes its reading width, 48rem, or all the
   * room there is when that is less; `"panel"` fills the box you dock it
   * in, under a header; `"popup"` is a button in the corner that opens the
   * chat beside it.
   */
  readonly variant?: AgentChatVariant;
  /**
   * Who is chatting. Defaults to `"endUser"`: a person signed in to your
   * product, held to the agent you named.
   */
  readonly audience?: SessionAudience;
  /**
   * The conversation to show (controlled): `null` for a new one. Pair it
   * with {@link onSessionChange}. Leave it unset to let the chat keep its
   * own.
   */
  readonly sessionId?: string | null;
  /** The conversation to show first, when {@link sessionId} is not controlled. */
  readonly defaultSessionId?: string | null;
  /**
   * Called when a conversation starts (with its id) or the person starts a
   * new one (with `null`), and when {@link rememberSession} reopens one
   * after a reload. Keep the id to reopen the conversation yourself: the
   * chat stores nothing unless you pass {@link rememberSession}.
   */
  readonly onSessionChange?: (sessionId: string | null) => void;
  /**
   * Whether a reload shows the same conversation. The chat keeps the
   * conversation's id, and the last run your user saw end, in this browser
   * tab (`sessionStorage`), and forgets them when your user starts a new
   * conversation or closes the tab. Nothing is kept by default, nor while
   * you pass {@link sessionId} or {@link defaultSessionId}, which win.
   *
   * After a reload the chat asks Stigmer whether the signed-in user may open
   * the conversation, and starts a new one when they may not. Stigmer goes by
   * the token it is sent, so when your user signs out without a page load,
   * drop it (`tokens.invalidate()` on a `createTokenCache`), or the next
   * person is still the last one to Stigmer. A chat that stays on the page
   * while your app changes its user keeps showing the conversation: give it
   * a `key` of the user's id.
   *
   * Two chats for the same agent on one page share what is kept, so after a
   * reload both show the one used last.
   * @default false
   */
  readonly rememberSession?: boolean;
  /** Whether the panel or popup is open (controlled). The page is always shown. */
  readonly open?: boolean;
  /** Whether the panel or popup starts open, when {@link open} is not controlled. Defaults to `false` for the popup, `true` for the panel. */
  readonly defaultOpen?: boolean;
  /**
   * Called when the person opens or closes the popup, or closes the panel.
   * The panel shows its close button only when this is set.
   */
  readonly onOpenChange?: (open: boolean) => void;
  /** The agent's name in the frame's header and the popup's button. Defaults to the agent's own name. */
  readonly title?: string;
  /** The picture beside the agent's name in the frame's header. Defaults to the Agent's own icon. */
  readonly iconUrl?: string;
  /**
   * Your own buttons in the panel's and the popup's header, after New
   * conversation and before Close: an icon button each (for example one
   * that opens the conversation as a page of your app). The page frame has
   * no header, so it draws none.
   */
  readonly headerActions?: ReactNode;
  /** The inspector, for the page frame only (see `SessionInspector`). */
  readonly inspector?: ReactElement<SessionInspectorProps>;
  /** How new turns run (see `SessionRunConfig`). */
  readonly runConfig?: SessionRunConfig;
  /** Content placed in the conversation's thread (see `MessageThreadSlots`). */
  readonly threadSlots?: MessageThreadSlots;
  /**
   * The host's own actions for a message, drawn after Copy (see
   * `MessageThread`'s `messageActions`). A host's own tool cards are set
   * once, on `StigmerProvider` (`toolCards`).
   */
  readonly messageActions?: (message: MessageInfo) => readonly MessageAction[];
  /** The heading above the first message's box. */
  readonly heading?: string;
  /** The first message box's placeholder. */
  readonly placeholder?: string;
  /** Whether a conversation can work on GitHub repositories. @default true */
  readonly enableGitHub?: boolean;
  /** Whether the conversation reads the sender's own My vault (see `NewSessionViewer`). */
  readonly includeMyVault?: boolean;
  /**
   * Whether each turn's file edits are recorded so your user can undo them
   * after the turn. Off by default for an app's users (`audience="endUser"`)
   * and chat-link guests, on for `"integrator"`: the edits apply as they are
   * made either way. Pass `fileReview` to offer Undo to your users.
   */
  readonly fileReview?: boolean;
  /**
   * What your app tells the agent about your user, which the chat never
   * shows: who they are, the page they have open, how they like answers. The
   * agent has it on every turn. Read once, when the conversation is created;
   * a conversation keeps the context it started with. Your user can read it
   * through the API, so never put a secret in it (see `useNewSessionFlow`'s
   * `sessionContext`).
   */
  readonly sessionContext?: string;
  /**
   * The app's own tools the conversation offers its agent (make each with
   * `defineCustomTool` from `@stigmer/client`). A call of one waits for
   * your app's answer: register a card for the tool's name on
   * `StigmerProvider`'s `toolCards` to draw and answer it in the chat, or
   * hear it with {@link onCustomToolUse}. Read once, when the conversation
   * is created; a conversation keeps the tools it started with.
   */
  readonly customTools?: readonly CustomToolInput[];
  /**
   * Hears each call of your app's own tools that waits for its answer, to
   * answer it outside the chat, in your own panel (see `SessionViewer`'s
   * `onCustomToolUse`): once for each waiting call, and again for one still
   * waiting when the conversation is opened again.
   */
  readonly onCustomToolUse?: OnCustomToolUse;
  /**
   * Your own tool servers that take your users' own tokens: for each, a
   * function returning the signed-in user's current token, keyed by the
   * address your agent dials the server at:
   * `toolTokens={{ "https://api.acme.com/mcp": () => auth.getAccessToken() }}`.
   *
   * Before every message your user sends and every answer that resumes a
   * turn (an approval, an answer to one of your app's own tools), the chat
   * calls each function and saves the token as your user's own login at
   * that address, in their own My vault: the agent calls that server as
   * them, and the chat never offers them a sign-in for it. Only your
   * users' own turns read it (users your backend signs in to Stigmer),
   * only that server receives it, and the next send replaces it; nothing
   * renews it. A login your organization's embedding settings give that
   * server is read first, and the console says so once. A function that
   * throws or gives no token sends nothing: the person reads why where the
   * send failed, and {@link onError} hears a first message that could not
   * be sent, with a `ToolTokenUnavailableError` naming the address.
   *
   * At sign-out, remove the tokens before dropping the user's Stigmer
   * token: `stigmer.vault.removeConnections({ vault: { org, vault: { case:
   * "mine", value: true } }, addresses: Object.keys(toolTokens) })`.
   */
  readonly toolTokens?: ToolTokens;
  /**
   * Whether the composer offers the model picker, on the first message and
   * on every reply. `false` hides it, for a host that wants a bare chat:
   * each turn asks for the model it would without the picker (see
   * `SessionViewer`'s `showModelSelector`). The harness is never offered
   * to an app's users (`audience="endUser"`), whatever this says.
   * @default true
   */
  readonly showModelSelector?: boolean;
  /**
   * Whether the composer offers the Agent/Plan mode toggle, on the first
   * message and on every reply. Your users have it by default; `false`
   * hides it, for a host that wants a bare chat, and every turn runs in
   * Agent mode. A chat-link guest never has it.
   * @default true
   */
  readonly showInteractionModePicker?: boolean;
  /**
   * Whether the composer offers the agent's folders and repositories, on the
   * first message and on every reply, when the agent has a computer. Your
   * users have them by default; `false` hides them, for a host that wants a
   * bare chat. A chat-link guest never has them.
   * @default true
   */
  readonly enableWorkspace?: boolean;
  /**
   * Whether your users can give the agent files: attach, paste and drop, on
   * the first message and on every reply. Your users can by default; `false`
   * hides the attach button and ignores a pasted or dropped file, for a host
   * that wants a bare chat. A chat-link guest never can.
   * @default true
   */
  readonly enableFiles?: boolean;
  /**
   * Whether the composer's settings menu offers Run settings (how each turn
   * runs), on the first message and on every reply. Your users have it by default; `false` hides it, for a host that
   * wants a bare chat. The menu still opens while the agent needs your
   * user's answers to its setup, so hiding run settings never blocks it.
   * A chat-link guest never has it.
   * @default true
   */
  readonly showRunSettings?: boolean;
  /**
   * Whether the conversation's summary shows above it: its title, the
   * status pill ("Done · 7s") and the facts after it. Your users have it by
   * default; `false` hides it, for an app whose users should see a
   * conversation rather than a run. The thread still says when the agent is
   * thinking or waiting for them.
   * @default true
   */
  readonly showSessionSummary?: boolean;
  /**
   * Whether the chat offers a download of the whole conversation. Your users
   * have it by default; `false` hides it.
   * @default true
   */
  readonly transcriptExport?: boolean;
  /**
   * Whether a finished answer is followed by "How it got there", the line
   * that opens to the steps it took (the tools it called). Your users have
   * it by default; `false` hides the line. Your own tool cards still show.
   * @default true
   */
  readonly showWorkingSteps?: boolean;
  /**
   * Whether the chat offers New conversation once there is one to leave: at
   * the top of the page, and in the panel's and popup's header. `false`
   * hides it, for an app that has a button of its own (it sets
   * {@link sessionId} to `null`).
   * @default true
   */
  readonly showNewConversation?: boolean;
  /**
   * Called when the chat could not do what the person asked, with words for
   * you (the developer) and the error:
   *
   * - The chat could not start (the agent is not found, the person has no
   *   access, the organization is not one of theirs, Stigmer can't be
   *   reached, no sign-in reached Stigmer): once per failure, with an
   *   {@link AgentChatSetupError} whose `reason` names the cause. The chat
   *   shows the person its own words for it under the box, and the same
   *   developer's words are written once to the browser's console as
   *   `Stigmer: …`, so a chat with no `onError` still says why.
   * - The first message could not be sent: after the chat shows the message
   *   under its box. A {@link toolTokens} function that failed gives a
   *   `ToolTokenUnavailableError`, whose `address` names its server.
   */
  readonly onError?: (message: string, error: Error) => void;
  /**
   * Optional pre-send check called with the trimmed message text and attached
   * file metadata before any message (first message or follow-up) is sent.
   * Return `{ action: "block", reason }` to stop the send and show `reason`
   * under the composer, or `{ action: "rewrite", message }` to send modified
   * text instead.
   */
  readonly onBeforeSend?: BeforeSendHandler;
  readonly className?: string;
}

/**
 * Stigmer's chat as one component: the first message, then the
 * conversation, as a page, a docked panel or a corner popup.
 *
 * @example
 * ```tsx
 * import { AgentChat, StigmerProvider } from "@stigmer/react-sdk/chat";
 * import "@stigmer/react-sdk/styles.css";
 *
 * <StigmerProvider client={stigmer}>
 *   <AgentChat agent="acme/variance-reporter" variant="popup" />
 * </StigmerProvider>
 * ```
 */
export function AgentChat({
  agent,
  org: orgProp,
  variant = "page",
  audience = "endUser",
  sessionId: sessionIdProp,
  defaultSessionId = null,
  onSessionChange,
  rememberSession = false,
  open: openProp,
  defaultOpen,
  onOpenChange,
  title,
  iconUrl: iconUrlProp,
  headerActions,
  inspector,
  runConfig,
  threadSlots,
  messageActions,
  heading,
  placeholder,
  enableGitHub,
  includeMyVault,
  fileReview,
  sessionContext,
  customTools,
  onCustomToolUse,
  toolTokens,
  showModelSelector,
  showInteractionModePicker,
  enableWorkspace,
  enableFiles,
  showRunSettings,
  showSessionSummary,
  transcriptExport,
  showWorkingSteps,
  showNewConversation = true,
  onError,
  onBeforeSend,
  className,
}: AgentChatProps) {
  const agentRef = useMemo(() => parseAgent(agent), [agent]);
  const org = orgProp ?? agentRef.org;
  const [state, dispatch] = useReducer(agentChatReducer, undefined, () =>
    initialAgentChatState(defaultOpen ?? variant === "panel", defaultSessionId),
  );
  const sessionId = sessionIdProp !== undefined ? sessionIdProp : state.sessionId;
  // A controlled conversation that changed resets the reported activity
  // before its view reports its own (a child's effects run before ours).
  if (state.sessionId !== sessionId) dispatch({ type: "set-session", sessionId });
  const open = variant === "page" || (openProp ?? state.open);

  const remembers = rememberSession && sessionIdProp === undefined && defaultSessionId === null;
  const { toReopen, settle, remember } = useRememberedSession(remembers, org, agentRef);
  // Written when a conversation starts, and again when the person has seen
  // another turn of it end.
  useEffect(() => {
    if (sessionId !== null) remember({ sessionId, seenRunId: state.seenRunId });
  }, [remember, sessionId, state.seenRunId]);

  const { agent: agentResource } = useAgent(
    title === undefined ? agentRef.org : null,
    title === undefined ? agentRef.slug : null,
  );
  const name = title ?? (agentResource?.metadata?.name || agentRef.slug);
  const iconUrl = iconUrlProp ?? agentResource?.spec?.iconUrl;

  const setOpen = useCallback(
    (next: boolean) => {
      if (openProp === undefined) dispatch({ type: "set-open", open: next });
      onOpenChange?.(next);
    },
    [openProp, onOpenChange],
  );
  const setSession = useCallback(
    (next: string | null) => {
      if (sessionIdProp === undefined) dispatch({ type: "set-session", sessionId: next });
      if (next === null) remember(null);
      settle();
      onSessionChange?.(next);
    },
    [sessionIdProp, onSessionChange, remember, settle],
  );
  const handleReopen = (answer: ReopenAnswer) => {
    settle();
    if (toReopen === null || answer === "leave") return;
    if (answer === "forget") return remember(null);
    dispatch({ type: "set-session", sessionId: toReopen.sessionId, seenRunId: toReopen.seenRunId });
    onSessionChange?.(toReopen.sessionId);
  };

  // Fetch the conversation view now, while the person writes.
  useEffect(() => {
    preloadSessionViewer().catch(() => {
      // The view retries on mount and says so if it still cannot load.
    });
  }, []);

  // Whatever ends while the conversation is on screen is seen.
  useEffect(() => {
    if (open) dispatch({ type: "seen" });
  }, [open, state.activity]);

  const report = useCallback((activity: ChatActivity) => dispatch({ type: "activity", activity }), []);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const handleCreated = useCallback(
    (id: string) => {
      setSubmitError(null);
      setSession(id);
    },
    [setSession],
  );
  const handleError = useCallback(
    (message: string, error: Error) => {
      // A chat that could not start already says why in its end user's
      // words, a failed pre-send check already shows beneath the composer,
      // and the launcher draws a refusal it explains (a missing model key,
      // the month's agent hours) in place: the developer's words go to the
      // host alone, so neither reads twice.
      if (
        !(error instanceof AgentChatSetupError) &&
        !(error instanceof BeforeSendCheckError) &&
        !shownInPlace(error)
      ) {
        setSubmitError(message);
      }
      onError?.(message, error);
    },
    [onError],
  );

  // With no conversation there is none to leave, and a host that controls
  // the conversation without hearing of a new one would leave the button
  // doing nothing.
  const canStartNew = sessionId !== null && (sessionIdProp === undefined || onSessionChange !== undefined);
  const newConversation = canStartNew ? () => setSession(null) : undefined;

  const pageInspector = variant === "page" ? inspector : undefined;
  const conversation =
    sessionId !== null ? (
      <ChatActivityReporterContext.Provider value={report}>
        <LazySessionViewer
          key={sessionId}
          sessionId={sessionId}
          org={org}
          audience={audience}
          runConfig={runConfig}
          inspector={pageInspector}
          headerActions={
            variant === "page" && showNewConversation && newConversation !== undefined ? (
              <NewConversationButton onClick={newConversation} />
            ) : undefined
          }
          threadSlots={threadSlots}
          messageActions={messageActions}
          onCustomToolUse={onCustomToolUse}
          onBeforeSend={onBeforeSend}
          onError={handleError}
          enableGitHub={enableGitHub}
          showModelSelector={showModelSelector}
          showInteractionModePicker={showInteractionModePicker}
          enableWorkspace={enableWorkspace}
          enableFiles={enableFiles}
          showRunSettings={showRunSettings}
          showSessionSummary={showSessionSummary}
          transcriptExport={transcriptExport}
          showWorkingSteps={showWorkingSteps}
        />
      </ChatActivityReporterContext.Provider>
    ) : toReopen !== null ? (
      <ReopenConversation sessionId={toReopen.sessionId} onAnswer={handleReopen} />
    ) : (
      <NewSessionViewer
        org={org}
        audience={audience}
        initialAgentRef={agentRef}
        runConfig={runConfig}
        inspector={pageInspector}
        heading={heading}
        placeholder={placeholder}
        enableGitHub={enableGitHub}
        includeMyVault={includeMyVault}
        fileReview={fileReview}
        sessionContext={sessionContext}
        customTools={customTools}
        showModelSelector={showModelSelector}
        showInteractionModePicker={showInteractionModePicker}
        enableWorkspace={enableWorkspace}
        enableFiles={enableFiles}
        showRunSettings={showRunSettings}
        // A panel or popup never takes focus from the host's page by itself.
        autoFocus={variant === "page"}
        onSessionCreated={handleCreated}
        onError={handleError}
        onBeforeSend={onBeforeSend}
        footerContent={
          submitError ? (
            <p role="alert" className="stg:text-center stg:text-xs stg:text-destructive">
              {submitError}
            </p>
          ) : undefined
        }
      />
    );
  // Always mounted, so a host that starts or stops passing tool tokens
  // (its user signing in) never remounts the conversation under it.
  const body = (
    <ToolTokensProvider org={org} tokens={toolTokens ?? NO_TOOL_TOKENS}>
      {conversation}
    </ToolTokensProvider>
  );

  if (variant === "page") {
    // The thread and the composer inside are size containers, which give no
    // width of their own: in a parent that sizes to its content (a flex row,
    // an old create-vite app's body) the chat would collapse to a few
    // pixels. The page is a grid of two columns the chat spans: the first
    // grows to the reading column's width, the second takes the rest. Asked
    // for its widest, the grid answers that width; asked for its narrowest,
    // nothing; so a parent that sizes to its content gives the chat its
    // reading width, or all the room there is when that is less, and a
    // parent that sets a width is filled.
    return (
      <div
        data-stgm-fills=""
        className={cn(
          "stg:grid stg:h-full stg:w-full stg:grid-cols-[minmax(0,48rem)_minmax(0,1fr)] stg:grid-rows-[minmax(0,1fr)] stg:bg-background stg:text-foreground",
          className,
        )}
      >
        <div className="stg:col-span-full stg:min-h-0 stg:min-w-0">{body}</div>
      </div>
    );
  }

  if (variant === "panel") {
    return (
      <AgentChatPanel
        name={name}
        iconUrl={iconUrl}
        open={open}
        showNewConversation={showNewConversation}
        onNewConversation={newConversation}
        headerActions={headerActions}
        onClose={onOpenChange ? () => setOpen(false) : undefined}
        className={className}
      >
        {body}
      </AgentChatPanel>
    );
  }

  return (
    <AgentChatPopup
      name={name}
      iconUrl={iconUrl}
      open={open}
      onOpenChange={setOpen}
      state={state}
      showNewConversation={showNewConversation}
      onNewConversation={newConversation}
      headerActions={headerActions}
      className={className}
    >
      {body}
    </AgentChatPopup>
  );
}

// ---------------------------------------------------------------------------
// The frames
// ---------------------------------------------------------------------------

interface FrameHeaderProps {
  readonly name: string;
  readonly iconUrl?: string;
  readonly headingId: string;
  readonly showNewConversation: boolean;
  readonly onNewConversation: (() => void) | undefined;
  readonly headerActions: ReactNode;
  readonly onClose: (() => void) | undefined;
  readonly closeIcon: ReactNode;
}

/** The panel's and popup's header: the agent, a new conversation, the host's own buttons, close. */
function FrameHeader({ name, iconUrl, headingId, showNewConversation, onNewConversation, headerActions, onClose, closeIcon }: FrameHeaderProps) {
  return (
    <header className="stg:flex stg:h-13 stg:shrink-0 stg:items-center stg:gap-2.5 stg:border-b stg:border-border stg:pr-2 stg:pl-4">
      {iconUrl ? (
        <img src={iconUrl} alt="" className="stg:size-7 stg:shrink-0 stg:rounded-full stg:object-cover" />
      ) : (
        <span
          aria-hidden="true"
          className="stg:flex stg:size-7 stg:shrink-0 stg:items-center stg:justify-center stg:rounded-full stg:bg-foreground stg:text-xs stg:font-semibold stg:text-background"
        >
          {name.charAt(0).toUpperCase()}
        </span>
      )}
      <h2 id={headingId} className="stg:min-w-0 stg:flex-1 stg:truncate stg:text-sm stg:font-semibold stg:text-foreground">
        {name}
      </h2>
      {showNewConversation && <NewConversationButton onClick={onNewConversation} />}
      {headerActions}
      {onClose && (
        <Tooltip>
          <TooltipTrigger
            render={
              <button type="button" aria-label="Close the chat" onClick={onClose} className={FRAME_ICON_BUTTON}>
                {closeIcon}
              </button>
            }
          />
          <TooltipContent>Close</TooltipContent>
        </Tooltip>
      )}
    </header>
  );
}

interface AgentChatPanelProps {
  readonly name: string;
  readonly iconUrl?: string;
  readonly open: boolean;
  readonly showNewConversation: boolean;
  readonly onNewConversation: (() => void) | undefined;
  readonly headerActions: ReactNode;
  readonly onClose: (() => void) | undefined;
  readonly className?: string;
  readonly children: ReactNode;
}

/** The docked frame: hidden, not unmounted, while closed, so a working turn keeps streaming. */
function AgentChatPanel({ name, iconUrl, open, showNewConversation, onNewConversation, headerActions, onClose, className, children }: AgentChatPanelProps) {
  const headingId = useId();
  return (
    <section
      aria-labelledby={headingId}
      data-stgm-fills={open ? "" : undefined}
      className={cn(open ? "stg:flex" : "stg:hidden", "stg:h-full stg:w-full stg:flex-col stg:bg-background stg:text-foreground", className)}
    >
      <FrameHeader
        name={name}
        iconUrl={iconUrl}
        headingId={headingId}
        showNewConversation={showNewConversation}
        onNewConversation={onNewConversation}
        headerActions={headerActions}
        onClose={onClose}
        closeIcon={<X className="stg:size-4.5" aria-hidden="true" />}
      />
      <div className="stg:min-h-0 stg:flex-1">{children}</div>
    </section>
  );
}

interface AgentChatPopupProps {
  readonly name: string;
  readonly iconUrl?: string;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  /** The chat's state, which the closed button reads its words from. */
  readonly state: AgentChatState;
  readonly showNewConversation: boolean;
  readonly onNewConversation: (() => void) | undefined;
  readonly headerActions: ReactNode;
  readonly className?: string;
  readonly children: ReactNode;
}

/** Redraws once a second while `active`. */
function useTick(active: boolean): void {
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => setTick((tick) => tick + 1), 1000);
    return () => clearInterval(timer);
  }, [active]);
}

/** The corner frame: the button, and the non-modal dialog it opens. */
function AgentChatPopup({ name, iconUrl, open, onOpenChange, state, showNewConversation, onNewConversation, headerActions, className, children }: AgentChatPopupProps) {
  // The closed button's time ticks on: its words are worked out here, on
  // every redraw the tick makes.
  useTick(!open && state.activity.kind === "working");
  const view = launcherView(state, name, Date.now());
  const headingId = useId();
  const container = useStigmerPortalContainer();
  const panelRef = useRef<HTMLDivElement>(null);
  const launcherRef = useRef<HTMLButtonElement>(null);
  // Where focus goes after the next open or close the person made.
  const moveFocusRef = useRef(false);
  // Portals need the document: nothing renders on the server or before mount.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  useEffect(() => {
    if (!moveFocusRef.current) return;
    moveFocusRef.current = false;
    (open ? panelRef.current : launcherRef.current)?.focus();
  }, [open]);

  const change = useCallback(
    (next: boolean) => {
      moveFocusRef.current = true;
      onOpenChange(next);
    },
    [onOpenChange],
  );

  // Escape closes the popup only while focus is in the popup itself. A
  // menu open in the composer lives in the provider's portal, outside this
  // element, and closes itself first. A dialog the chat opens inside it (a
  // File's preview, an image) closes itself too: its Escape is its own, and
  // taking it would close the popup around a modal still open in the top
  // layer, leaving the host's page inert.
  const handleKeyDown = useCallback(
    (event: KeyboardEvent<HTMLDivElement>) => {
      if (event.key !== "Escape" || event.defaultPrevented || !open) return;
      const panel = panelRef.current;
      const target = event.target as Element;
      if (panel === null || !panel.contains(target)) return;
      if (target.closest("dialog") !== panel.closest("dialog")) return;
      event.preventDefault();
      change(false);
    },
    [open, change],
  );

  if (!mounted || container === null) return null;
  return createPortal(
    <div
      onKeyDown={handleKeyDown}
      className={cn("stg:fixed stg:right-6 stg:bottom-6 stg:z-50 stg:flex stg:flex-col stg:items-end stg:gap-4", className)}
    >
      <DialogShell
        open={open}
        onOpenChange={change}
        modal={false}
        aria-labelledby={headingId}
        className={cn(
          "stg:m-0 stg:h-[min(52rem,calc(100dvh-7.5rem))] stg:w-[24.375rem] stg:max-w-[calc(100vw-3rem)] stg:overflow-hidden stg:rounded-2xl stg:bg-background stg:text-foreground stg:open:flex",
          // A phone's screen is the popup.
          "stg:max-sm:fixed stg:max-sm:inset-0 stg:max-sm:h-dvh stg:max-sm:w-full stg:max-sm:max-w-none stg:max-sm:rounded-none stg:max-sm:border-0",
        )}
      >
        <div ref={panelRef} tabIndex={-1} className="stg:flex stg:h-full stg:w-full stg:flex-col stg:outline-none">
          <FrameHeader
            name={name}
            iconUrl={iconUrl}
            headingId={headingId}
            showNewConversation={showNewConversation}
            onNewConversation={onNewConversation}
            headerActions={headerActions}
            onClose={() => change(false)}
            closeIcon={<ChevronDown className="stg:size-5" aria-hidden="true" />}
          />
          <div className="stg:min-h-0 stg:flex-1">{children}</div>
        </div>
      </DialogShell>
      <LauncherButton
        buttonRef={launcherRef}
        name={name}
        open={open}
        view={view}
        onClick={() => change(!open)}
      />
      <span className="stg:sr-only" aria-live="polite">
        {open ? "" : view.announcement}
      </span>
    </div>,
    container ?? document.body,
  );
}

interface LauncherButtonProps {
  readonly buttonRef: Ref<HTMLButtonElement>;
  readonly name: string;
  readonly open: boolean;
  readonly view: LauncherView;
  readonly onClick: () => void;
}

/** The popup's corner button: what the agent is doing while closed, close while open. */
function LauncherButton({ buttonRef, name, open, view, onClick }: LauncherButtonProps) {
  return (
    <button
      ref={buttonRef}
      type="button"
      aria-expanded={open}
      aria-label={open ? `Close the chat with ${name}` : view.ariaLabel}
      onClick={onClick}
      className={cn(
        "stg:flex stg:h-12 stg:items-center stg:gap-2.5 stg:rounded-full stg:bg-foreground stg:text-background stg:shadow-lg stg:transition-opacity stg:hover:opacity-90 stg:focus-visible:outline-2 stg:focus-visible:outline-offset-2 stg:focus-visible:outline-ring",
        // Open, it closes the chat; on a phone the popup's header does.
        open ? "stg:size-14 stg:justify-center stg:max-sm:hidden" : "stg:max-w-[calc(100vw-3rem)] stg:pr-5 stg:pl-4",
      )}
    >
      {open ? (
        <ChevronDown className="stg:size-5" aria-hidden="true" />
      ) : (
        <>
          <LauncherIcon icon={view.icon} />
          <span className="stg:truncate stg:text-sm stg:font-semibold">{view.label}</span>
          {view.detail !== undefined && (
            <span className="stg:shrink-0 stg:text-sm stg:opacity-60">{view.detail}</span>
          )}
        </>
      )}
    </button>
  );
}

function LauncherIcon({ icon }: { readonly icon: LauncherView["icon"] }) {
  switch (icon) {
    case "working":
      return <LoaderCircle className="stg:size-4.5 stg:shrink-0 stg:motion-safe:animate-spin" aria-hidden="true" />;
    case "waiting":
      return <span aria-hidden="true" className="stg:mx-1 stg:size-2.5 stg:shrink-0 stg:rounded-full stg:bg-background" />;
    case "done":
      return <Check className="stg:size-4.5 stg:shrink-0" aria-hidden="true" />;
    case "ended":
      return <span aria-hidden="true" className="stg:mx-1 stg:size-2.5 stg:shrink-0 stg:rounded-full stg:border-2 stg:border-background" />;
    case "chat":
      return <MessageCircle className="stg:size-4.5 stg:shrink-0" aria-hidden="true" />;
  }
}

/** Whether the launcher draws this refusal in place, with its own notice, so the line under the box would repeat it. */
function shownInPlace(error: Error): boolean {
  return providerKeyRequired(error) !== null || agentHoursUsedUp(error) !== null;
}
