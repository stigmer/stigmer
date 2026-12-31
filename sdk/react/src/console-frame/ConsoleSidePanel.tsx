"use client";

// The console's side panel: an agent tried beside the page that offered it.
// Start session on an agent's page or its list row opens the agent's chat
// here, 384px docked at the page region's right edge (the page keeps its
// place, narrower), and over the whole region below 1024px, where docking
// would leave the page under 592px (its detail rows' wide step answers to the
// window, so a docked page that narrow misdraws). The chat is the kit's
// own AgentChat as an app's users meet it (`audience="endUser"`); the panel
// adds what the console says about it: Open as a page in the chat's header,
// and one line under it saying whose conversation this is. A page opens the
// panel through `useConsoleSidePanel()`; the shell draws `ConsoleSidePanel`
// beside its main region, inside a `ConsoleSidePanelProvider` that holds both.

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { cn } from "@stigmer/design-tokens";
import { ExternalLink, Lock } from "lucide-react";
import { AgentChat } from "../agent-chat/AgentChat.js";
import { FRAME_ICON_BUTTON } from "../agent-chat/NewConversationButton.js";
import { Tooltip, TooltipContent, TooltipTrigger } from "../internal/tooltip.js";
import type { RenderNavLink } from "./types.js";

/** The agent a page opens in the side panel, named as its address names it. */
export interface ConsoleSidePanelAgent {
  /** The organization that owns the agent (its slug or id). */
  readonly org: string;
  /** The agent's slug. */
  readonly slug: string;
}

/** What a page may do with the side panel. */
export interface ConsoleSidePanelControls {
  /**
   * Opens the agent's chat in the panel, in place of whatever it held; the
   * same agent again keeps its conversation. `scope` is the address the
   * panel belongs to (the agent's page, or the Agents list), with the pages
   * under it: leaving them closes the panel. Focus moves into the panel, and returns to what had it
   * when the person closes the panel.
   */
  readonly tryAgent: (agent: ConsoleSidePanelAgent, options: { readonly scope: string }) => void;
  /** Closes the panel. */
  readonly close: () => void;
}

interface Opened {
  readonly agent: ConsoleSidePanelAgent;
  readonly scope: string;
  /** What had focus when the panel opened, to return it to on Close. */
  readonly opener: HTMLElement | null;
  /** Grows with each agent opened, so another agent starts a fresh chat. */
  readonly key: number;
  /** Grows with each open, so pressing Start session again brings focus back. */
  readonly focusRequest: number;
}

interface SidePanelContextValue extends ConsoleSidePanelControls {
  readonly opened: Opened | null;
  /** Closes without moving focus: the page that opened it is gone. */
  readonly drop: () => void;
}

const SidePanelContext = createContext<SidePanelContextValue | null>(null);

/**
 * Whether `pathname` is `scope` or a page under it, matched on whole
 * segments: an agent's page holds its tabs, never another agent whose slug
 * begins with its own (`ledger-reviewer-2` beside `ledger-reviewer`).
 */
function inScope(pathname: string, scope: string): boolean {
  return pathname === scope || pathname.startsWith(scope.endsWith("/") ? scope : `${scope}/`);
}

/** Props for {@link ConsoleSidePanelProvider}. */
export interface ConsoleSidePanelProviderProps {
  readonly children: ReactNode;
}

/**
 * Holds what the side panel shows, for the pages that open it and the
 * {@link ConsoleSidePanel} the shell draws. Mount it around both, inside
 * `OrgProvider`. Held in memory only: a reload closes the panel.
 */
export function ConsoleSidePanelProvider({ children }: ConsoleSidePanelProviderProps) {
  const [opened, setOpened] = useState<Opened | null>(null);
  const openedRef = useRef(opened);
  openedRef.current = opened;
  const tryAgent = useCallback((agent: ConsoleSidePanelAgent, options: { readonly scope: string }) => {
    const focused = document.activeElement;
    setOpened((current) => {
      const same = current !== null && current.agent.org === agent.org && current.agent.slug === agent.slug;
      return {
        agent,
        scope: options.scope,
        // Pressed again from inside the panel, focus still returns to the page.
        opener: same && current.opener !== null ? current.opener : focused instanceof HTMLElement ? focused : null,
        key: same ? current.key : (current?.key ?? 0) + 1,
        focusRequest: (current?.focusRequest ?? 0) + 1,
      };
    });
  }, []);
  const close = useCallback(() => {
    // Back where the person was, when it is still on the page.
    const opener = openedRef.current?.opener;
    setOpened(null);
    if (opener?.isConnected) opener.focus();
  }, []);
  const drop = useCallback(() => setOpened(null), []);
  const value = useMemo(() => ({ opened, tryAgent, close, drop }), [opened, tryAgent, close, drop]);
  return <SidePanelContext.Provider value={value}>{children}</SidePanelContext.Provider>;
}

/**
 * Opens and closes the console's side panel from a page.
 *
 * Throws outside a {@link ConsoleSidePanelProvider}: a Start session with
 * nowhere to open would do nothing.
 */
export function useConsoleSidePanel(): ConsoleSidePanelControls {
  const ctx = useContext(SidePanelContext);
  if (ctx === null) {
    throw new Error(
      "useConsoleSidePanel must be used within <ConsoleSidePanelProvider>. " +
        "Mount it in the console's shell, around the page region and the ConsoleSidePanel beside it.",
    );
  }
  return useMemo(() => ({ tryAgent: ctx.tryAgent, close: ctx.close }), [ctx.tryAgent, ctx.close]);
}

/** Props for {@link ConsoleSidePanel}. */
export interface ConsoleSidePanelProps {
  /** The current address: once it leaves the scope the panel was opened for, the panel closes. */
  readonly pathname: string;
  /** The organization the conversation lives in: the person's active one, whose Yours lists it. */
  readonly org: string;
  /** The console's address of a conversation (`/sessions/<id>`), for Open as a page. */
  readonly sessionHref: (sessionId: string) => string;
  /**
   * The console's address of a new conversation with the agent, for Open as
   * a page before the first message (the new-session screen, the agent chosen).
   */
  readonly newSessionHref: (agent: ConsoleSidePanelAgent) => string;
  /** Renders Open as a page as the host's own link element. Apply `className` verbatim. */
  readonly renderLink: RenderNavLink;
  /** Additional CSS class names merged onto the panel. */
  readonly className?: string;
}

/**
 * The side panel's region, drawn by the shell after its main region in one
 * row (`relative`, so the panel covers the row below 1024px). Draws nothing
 * while closed.
 *
 * @example
 * ```tsx
 * import type { ReactNode } from "react";
 * import { ConsoleSidePanel, ConsoleSidePanelProvider, type RenderNavLink } from "@stigmer/react-sdk/console";
 *
 * function Shell({ pathname, orgId, renderLink, children }: {
 *   pathname: string;
 *   orgId: string;
 *   renderLink: RenderNavLink;
 *   children: ReactNode;
 * }) {
 *   return (
 *     <ConsoleSidePanelProvider>
 *       <div className="relative flex min-h-0 flex-1">
 *         <main className="min-w-0 flex-1">{children}</main>
 *         <ConsoleSidePanel
 *           pathname={pathname}
 *           org={orgId}
 *           sessionHref={(id) => `/sessions/${id}`}
 *           newSessionHref={({ org, slug }) => `/?agent=${encodeURIComponent(`${org}/${slug}`)}`}
 *           renderLink={renderLink}
 *         />
 *       </div>
 *     </ConsoleSidePanelProvider>
 *   );
 * }
 * ```
 */
export function ConsoleSidePanel({ pathname, org, sessionHref, newSessionHref, renderLink, className }: ConsoleSidePanelProps) {
  const ctx = useContext(SidePanelContext);
  if (ctx === null) {
    throw new Error("ConsoleSidePanel must be drawn within <ConsoleSidePanelProvider>.");
  }
  const { opened, close, drop } = ctx;

  // A page that leaves the scope it opened the panel for takes the panel
  // with it; focus stays where the new page put it.
  const scope = opened?.scope;
  useEffect(() => {
    if (scope !== undefined && !inScope(pathname, scope)) drop();
  }, [scope, pathname, drop]);

  if (opened === null || !inScope(pathname, opened.scope)) return null;
  return (
    <OpenedPanel
      key={opened.key}
      opened={opened}
      org={org}
      sessionHref={sessionHref}
      newSessionHref={newSessionHref}
      renderLink={renderLink}
      onClose={close}
      className={className}
    />
  );
}

interface OpenedPanelProps {
  readonly opened: Opened;
  readonly org: string;
  readonly sessionHref: (sessionId: string) => string;
  readonly newSessionHref: (agent: ConsoleSidePanelAgent) => string;
  readonly renderLink: RenderNavLink;
  readonly onClose: () => void;
  readonly className: string | undefined;
}

function OpenedPanel({ opened, org, sessionHref, newSessionHref, renderLink, onClose, className }: OpenedPanelProps) {
  const [sessionId, setSessionId] = useState<string | null>(null);
  const regionRef = useRef<HTMLDivElement>(null);

  // The person asked for the panel: focus goes into it, so a keyboard
  // reaches the chat from where it was.
  useEffect(() => {
    regionRef.current?.focus();
  }, [opened.focusRequest]);

  // Escape closes the panel only while focus is in it, as the chat's popup
  // does: a menu open in the composer lives in a portal outside this
  // element and closes itself first, and a dialog the chat opens inside it
  // keeps its own Escape.
  const handleKeyDown = useCallback(
    (event: KeyboardEvent<HTMLDivElement>) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      const region = regionRef.current;
      const target = event.target as Element;
      if (region === null || !region.contains(target)) return;
      if (target.closest("dialog") !== region.closest("dialog")) return;
      event.preventDefault();
      onClose();
    },
    [onClose],
  );

  const href = sessionId === null ? newSessionHref(opened.agent) : sessionHref(sessionId);
  const openAsPage = (
    <Tooltip>
      <TooltipTrigger
        render={renderLink({
          id: "open-as-page",
          href,
          active: false,
          className: FRAME_ICON_BUTTON,
          "aria-current": undefined,
          children: (
            <>
              <ExternalLink className="stg:size-4.5" aria-hidden="true" />
              <span className="stg:sr-only">Open as a page</span>
            </>
          ),
        })}
      />
      <TooltipContent>Open as a page</TooltipContent>
    </Tooltip>
  );

  return (
    <div
      ref={regionRef}
      tabIndex={-1}
      onKeyDown={handleKeyDown}
      data-stgm-side-panel=""
      className={cn(
        "stg:flex stg:h-full stg:w-96 stg:shrink-0 stg:flex-col stg:border-l stg:border-border stg:bg-background stg:outline-none",
        // Below 1024px the panel covers the page: docked, it would leave the page under 592px.
        "stg:max-lg:absolute stg:max-lg:inset-0 stg:max-lg:z-10 stg:max-lg:w-full stg:max-lg:border-l-0",
        className,
      )}
    >
      <AgentChat
        agent={opened.agent}
        org={org}
        variant="panel"
        audience="endUser"
        headerActions={openAsPage}
        onOpenChange={(open) => {
          if (!open) onClose();
        }}
        onSessionChange={setSessionId}
        className="stg:min-h-0 stg:flex-1"
      />
      <p className="stg:flex stg:shrink-0 stg:items-start stg:gap-1.5 stg:px-4 stg:pb-3 stg:text-xs stg:text-muted-foreground">
        {sessionId === null ? (
          "As your app's users meet it: its current version and its own settings."
        ) : (
          <>
            <Lock className="stg:mt-0.5 stg:size-3 stg:shrink-0" aria-hidden="true" />
            <span>This is one of your sessions: only you can see it. It's in Conversations, under Yours.</span>
          </>
        )}
      </p>
    </div>
  );
}
