"use client";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { Stigmer, DeploymentMode } from "@stigmer/client";
import { cn, resolvePresetClass } from "@stigmer/design-tokens";
import type { ThemePresetId } from "@stigmer/design-tokens";
import { StigmerContext } from "@stigmer/react-core";
import { DeploymentModeContext } from "@stigmer/react-core";
import { ExecutionTargetContext } from "@stigmer/react-core/internal";
import { ApprovalDefaultsContext } from "./approval-defaults-context.js";
import { PublicBaseUrlContext } from "./public-base-url-context.js";
import { ShowHelpLinkContext } from "./help/help-link-context.js";
import type { ApprovalDefaults } from "./approval-defaults-context.js";
import type { ExecutionTargetOption } from "@stigmer/react-core";
import type { RunnerAdapter } from "@stigmer/react-core";
import { RunnerAdapterContext } from "@stigmer/react-core/internal";
import type { ColorMode, ResolvedColorMode } from "./color-mode.js";
import { ColorModeContext, useSystemColorMode } from "./color-mode.js";
import { PortalContainerContext } from "./portal-container.js";
import { installInputModality } from "./internal/input-modality.js";
import { MermaidLoaderContext, type MermaidLoader } from "./mermaid-loader-context.js";
import { ToolCardsContext, type ToolCards } from "./run/tool-cards-context.js";
import { ModelRegistryContext } from "./models/ModelRegistryContext.js";
import type { ModelRegistryState } from "./models/ModelRegistryContext.js";
import { fetchModelRegistryDocument, ModelRegistryFetchError } from "@stigmer/react-core";

/** Props for {@link StigmerProvider}. */
export interface StigmerProviderProps {
  /** A configured {@link Stigmer} client instance. */
  readonly client: Stigmer;
  /** React children rendered inside the provider scope. */
  readonly children: ReactNode;
  /**
   * Edition of the connected Stigmer backend.
   *
   * - `"local"` — Stigmer, the open-source edition. Open-source-tier
   *   resources are served; Enterprise- and cloud-only kinds (identity
   *   providers, invitations) are hidden.
   * - `"enterprise"` — Stigmer Enterprise, self-hosted. Open-source- and
   *   Enterprise-tier resources are served.
   * - `"cloud"` — Stigmer Cloud. Every resource is served.
   *
   * Defaults to `"cloud"` so existing consumers see no change. Read it from
   * the server with `client.platform.getServerInfo()` (its `deploymentMode`
   * field) rather than guessing from a hostname; the Stigmer Console does.
   */
  readonly deploymentMode?: DeploymentMode;
  /**
   * Default execution target for all sessions created within this
   * provider scope.
   *
   * - `"local"` -- Client provides runners (desktop app, CLI, or
   *   customer-managed runner process).
   * - `"cloud"` -- Server provisions cloud sandboxes automatically.
   * - `undefined` (default) -- Server decides based on deployment
   *   context (LOCAL for OSS, CLOUD for managed).
   *
   * This is an app-level setting, not a per-session choice. Hooks
   * like `useNewSessionFlow` and `useCreateSession` read this from
   * context so every session in the tree inherits the same target.
   */
  readonly executionTarget?: ExecutionTargetOption;
  /**
   * Runner adapter for local run lifecycle management.
   *
   * When `executionTarget` is `"local"`, SDK hooks automatically drive
   * the adapter at the right lifecycle points: sessions on open/close
   * (the session view attaches a worker while open and detaches on
   * close). Cloud consumers omit this prop entirely.
   *
   * Desktop apps provide a Tauri-based adapter; self-hosted customers
   * provide their own implementation of the {@link RunnerAdapter}
   * interface.
   *
   * @example
   * ```tsx
   * const adapter = useTauriRunnerAdapter();
   * <StigmerProvider client={client} executionTarget="local" runnerAdapter={adapter}>
   *   <App />
   * </StigmerProvider>
   * ```
   */
  readonly runnerAdapter?: RunnerAdapter;
  /**
   * Approval defaults for all interactive sessions in this provider scope.
   *
   * This is an app-level trust judgment, not a per-session choice (the
   * `executionTarget` precedent): a host embedding sessions over a surface
   * it has already judged trusted — e.g. a desktop app operating on the
   * user's own local folder — can arm `autoApproveAll` so users are not
   * re-asked at every fresh conversation's first mutating tool call. The
   * user keeps the last word: the "Approving tool calls automatically" notice shows
   * from the first render with its "Turn off" affordance.
   *
   * Consumed by the interactive-session surface only (`useNewSessionFlow`,
   * `useSessionPageFlow` and the organisms composing them). Headless
   * creation is deliberately unaffected — those callers pass
   * `autoApproveAll` explicitly when they mean it.
   *
   * Omit on shared or sensitive surfaces — everything stays fail-closed
   * exactly as today. Pass a referentially stable object (module constant
   * or `useMemo`).
   *
   * @example
   * ```tsx
   * // A desktop host whose sessions operate on the user's own machine
   * const APPROVAL_DEFAULTS = { autoApproveAll: true };
   *
   * <StigmerProvider client={client} approvalDefaults={APPROVAL_DEFAULTS}>
   *   <App />
   * </StigmerProvider>
   * ```
   */
  readonly approvalDefaults?: ApprovalDefaults;
  /**
   * The address the Stigmer API is reached at from outside this page, for
   * the URLs the SDK shows a user to copy (the Slack and WhatsApp webhook
   * URLs a channel app registers, and the SDK snippet in the chat link
   * dialog). A session's MCP servers get their
   * `STIGMER_SERVER_ADDRESS` from the platform, never from this value.
   *
   * Omit it when the client's `baseUrl` is absolute: that address is used,
   * exactly as before. Pass it when the client talks to the server through
   * a relative `baseUrl` (a same-origin proxy), because the page's own
   * origin need not be where Slack, Meta, a backend or a remote MCP server
   * can reach the API. Without it, the copy surfaces say they do not know
   * the server's public address and offer nothing to copy. Only an
   * absolute `http(s)` URL is used.
   *
   * @example
   * ```tsx
   * // The browser reaches the API through the page's own origin
   * const client = new Stigmer({ baseUrl: "/", getAccessToken });
   *
   * <StigmerProvider client={client} publicBaseUrl="https://api.example.com">
   *   <App />
   * </StigmerProvider>
   * ```
   */
  readonly publicBaseUrl?: string;
  /**
   * Ends every failure note the kit draws (a page that couldn't load, a
   * turn that didn't finish, a step that failed) with the server's help
   * link, "Stuck? <words>", when its operator set one (`getServerInfo`'s
   * `help`). Off by default: inside an app you make for your own users,
   * help is yours to give, and the server operator's link would send them
   * to the wrong place. A Stigmer console turns it on.
   *
   * @default false
   */
  readonly showHelpLink?: boolean;
  /**
   * Loads `mermaid`, so a ```mermaid fence in an agent's reply, a file or a
   * skill draws as a diagram. The kit does not install `mermaid` (it is a
   * large library); install it beside the kit and pass its import, which
   * your bundler splits into a chunk fetched on the first diagram.
   *
   * Omit it and a diagram shows as its source, in a code block.
   *
   * @example
   * ```tsx
   * <StigmerProvider client={client} loadMermaid={() => import("mermaid")}>
   *   <App />
   * </StigmerProvider>
   * ```
   */
  readonly loadMermaid?: MermaidLoader;
  /**
   * Your own card for your own tool, drawn in that tool's step wherever the
   * chat shows it, keyed by the tool's public name: `mcp__<server>__<tool>`
   * for a tool of a server you connected, and the declared name for one of
   * your app's own tools (`customTools`; `toolPublicName` in
   * `@stigmer/client`). A card for your app's own tool also gets `answer`
   * while the call waits on your app, for a person who may answer it. The step's line stays the kit's (it still says the
   * step is running, done or failed, and any approval stays the kit's); the
   * card replaces the table of inputs and result under it, opens by
   * default, and is never folded away: once the turn finishes it shows
   * right after the answer. If the card throws, the kit's own body shows
   * instead. Built-in tools (shell, edit, read and the rest) take no card.
   *
   * Pass an inline object freely: the provider compares it entry by entry.
   * Define each card at module level, so a row is not remounted.
   *
   * @example
   * ```tsx
   * import type { ToolCardProps } from "@stigmer/react-sdk";
   *
   * function InvoiceCard({ call }: ToolCardProps) {
   *   if (call.state === "running") return <p>Creating the invoice…</p>;
   *   return <p>{call.result?.text ?? "No invoice was made."}</p>;
   * }
   *
   * <StigmerProvider client={client} toolCards={{ mcp__billing__create_invoice: InvoiceCard }}>
   *   <App />
   * </StigmerProvider>
   * ```
   */
  readonly toolCards?: ToolCards;
  /**
   * Built-in theme preset to apply.
   *
   * Maps to a CSS class on the scoping container so the preset's
   * design tokens take effect for all descendant Stigmer components.
   * Omit (or pass `"default"`) to use the base Stigmer palette.
   *
   * @example
   * ```tsx
   * <StigmerProvider client={client} preset="corporate">
   *   <ChatWidget />
   * </StigmerProvider>
   * ```
   */
  readonly preset?: ThemePresetId;
  /**
   * Additional CSS class names applied to the scoping container element.
   * The container always includes the `stgm` class for style isolation.
   *
   * This is a **theming channel, not a layout channel**: the class is
   * mirrored onto the portal container on `document.body` (see #182) so
   * that token overrides scoped to it reach portaled surfaces (popovers,
   * dialogs, menus). Layout styles passed here would therefore also size
   * that off-tree element. To style the in-tree container alone — e.g.
   * the fixed-height embedding recipe (#260) — target the stable
   * `.stgm[data-stgm-root]` selector from host CSS instead.
   */
  readonly className?: string;
  /**
   * Controls the color mode for all descendant Stigmer components.
   *
   * - `"light"` — light design tokens (default).
   * - `"dark"`  — dark design tokens.
   * - `"system"` — follows the user's OS preference via
   *   `prefers-color-scheme`. Resolved to `"light"` or `"dark"`
   *   before reaching CSS or React context.
   *
   * The resolved value is set as `data-stgm-color-mode` on the
   * scoping container and exposed via {@link useColorMode}.
   * Host applications pass their own theme state directly —
   * no ancestor CSS class conventions are required.
   *
   * @default "light"
   *
   * @example
   * ```tsx
   * // Explicit dark mode
   * <StigmerProvider client={client} colorMode="dark">
   *   <ChatWidget />
   * </StigmerProvider>
   *
   * // Bridge from MUI
   * const muiMode = useTheme().palette.mode;
   * <StigmerProvider client={client} colorMode={muiMode}>
   *   <ChatWidget />
   * </StigmerProvider>
   * ```
   */
  readonly colorMode?: ColorMode;
}

/**
 * React provider that distributes a {@link Stigmer} SDK client to
 * descendant components via {@link StigmerContext}.
 *
 * Renders a `<div class="stgm">` container that scopes Stigmer's
 * CSS reset and design tokens. External consumers importing
 * `@stigmer/react-sdk/styles.css` get isolated styles that do not
 * leak into the host application.
 *
 * **Sizing.** A provider that holds only an `AgentChat`, as a page or
 * an open panel, fills the box you put it in, so the chat scrolls
 * inside that box. Every other provider sizes to its content, so
 * document-flow embeddings need nothing. When you compose your own
 * fixed-height screen (docked panes, split layouts), where
 * height-filling components like `SessionViewer` need a CSS
 * percentage-height chain to reach them, opt in from host CSS via
 * the stable `data-stgm-root` selector (#260):
 *
 * ```css
 * .stgm[data-stgm-root] {
 *   height: 100%;
 *   min-height: 0;
 * }
 * ```
 *
 * This is deliberately not the default for every provider: `height: 100%` resolves
 * against flexed sizes under flex-item parents (a `flex-1` content
 * column makes it balloon even in a content-sized page), so only
 * the host — which knows its layout — can apply it safely.
 *
 * **Hosts without a global CSS reset.** SDK components carry their
 * own per-element resets (lists, fieldsets, form controls) and the
 * markdown surfaces declare their margins explicitly, so they render
 * correctly with no Tailwind-preflight-style reset in the host page
 * (#695). Two deliberate boundaries remain the host's. First,
 * font-family inherits from the host (an embedded widget adopting host
 * typography is correct) unless the theme names a typeface: the
 * corporate, friendly and fintech presets, and a host theme class that
 * sets `font-family: var(--stgm-font-sans)` beside the token (the
 * theming guide's recipe), put every piece of text in the scope in it
 * (#2824). To make the elements that read the token by name match the
 * host's font too, set `--stgm-font-sans` on `:root`. Second, the
 * host's OWN content inside the provider keeps its user-agent
 * styling — the SDK never resets elements it did not render. If your reset-less
 * page composes its own `<p>`/`<h*>` content between SDK components,
 * their user-agent margins are yours to manage.
 *
 * Two stable selector hooks are part of the public contract:
 * `data-stgm-root` marks the in-tree container (and only it);
 * `data-stgm-portal` marks the portal container appended to
 * `document.body` for portaled surfaces. A popup opened inside an SDK
 * modal dialog renders inside that dialog instead (the browser's top
 * layer would otherwise cover it), so it is not under
 * `[data-stgm-portal]`.
 *
 * The `colorMode` prop controls dark/light appearance via a
 * `data-stgm-color-mode` attribute on the scoping container.
 * Host applications pass their theme state directly — no ancestor
 * `.dark` class or Tailwind convention is required.
 *
 * Pass {@link StigmerProviderProps.preset | preset} to apply a
 * built-in theme, or use {@link StigmerProviderProps.className | className}
 * for custom styling.
 *
 * @example
 * ```tsx
 * import { Stigmer, type TokenProvider } from "@stigmer/client";
 *
 * function AppShell({ getAccessToken, children }: { getAccessToken: TokenProvider; children: ReactNode }) {
 *   const client = useMemo(() => new Stigmer({ baseUrl: "https://api.stigmer.ai", getAccessToken }), [getAccessToken]);
 *   return (
 *     <StigmerProvider client={client} preset="fintech" colorMode="dark">
 *       {children}
 *     </StigmerProvider>
 *   );
 * }
 * ```
 */
export function StigmerProvider({
  client,
  children,
  deploymentMode = "cloud",
  executionTarget,
  runnerAdapter,
  approvalDefaults,
  publicBaseUrl,
  showHelpLink = false,
  loadMermaid,
  toolCards,
  preset,
  className,
  colorMode = "light",
}: StigmerProviderProps) {
  const systemMode = useSystemColorMode();
  const resolvedMode: ResolvedColorMode =
    colorMode === "system" ? systemMode : colorMode;

  const presetClass = preset ? resolvePresetClass(preset) : "";

  const scope = useThemeScope(resolvedMode, presetClass, className);
  const portalContainer = usePortalContainer(scope);
  const registryState = useModelRegistryFetch(client);
  const mermaidLoader = useStableLoader(loadMermaid);
  const cards = useStableRecord(toolCards);
  // The focus ring follows the keyboard, not every key (#3766): one
  // document-wide tracker outside React, shared by every provider on the page.
  useEffect(() => installInputModality(), []);

  return (
    <StigmerContext.Provider value={client}>
      <DeploymentModeContext.Provider value={deploymentMode}>
        <ExecutionTargetContext.Provider value={executionTarget}>
          <ApprovalDefaultsContext.Provider value={approvalDefaults}>
            <RunnerAdapterContext.Provider value={runnerAdapter ?? null}>
              <PublicBaseUrlContext.Provider value={publicBaseUrl}>
              <ShowHelpLinkContext.Provider value={showHelpLink}>
                <ColorModeContext.Provider value={resolvedMode}>
                  <ModelRegistryContext.Provider value={registryState}>
                    <PortalContainerContext.Provider value={portalContainer}>
                      <MermaidLoaderContext.Provider value={mermaidLoader}>
                      <ToolCardsContext.Provider value={cards}>
                        {/*
                          The in-tree scoping container. `data-stgm-root` is a
                          stable public selector — the documented seam for hosts
                          to style THIS element only (e.g. the fixed-height
                          embedding recipe, #260). It must never be mirrored
                          onto the portal container, whose own `data-stgm-portal`
                          marker keeps host in-tree-only CSS away from the
                          off-tree element.
                        */}
                        <div
                          className={scope.className}
                          data-stgm-root=""
                          data-stgm-color-mode={scope.colorMode}
                        >
                          {children}
                        </div>
                      </ToolCardsContext.Provider>
                      </MermaidLoaderContext.Provider>
                    </PortalContainerContext.Provider>
                  </ModelRegistryContext.Provider>
                </ColorModeContext.Provider>
              </ShowHelpLinkContext.Provider>
              </PublicBaseUrlContext.Provider>
            </RunnerAdapterContext.Provider>
          </ApprovalDefaultsContext.Provider>
        </ExecutionTargetContext.Provider>
      </DeploymentModeContext.Provider>
    </StigmerContext.Provider>
  );
}

/**
 * The host's `loadMermaid` as one loader for the provider's lifetime. Hosts
 * pass an inline `() => import("mermaid")`, a new function every render; a
 * diagram re-renders when its loader changes, so it sees one stable function
 * that calls the latest, and changes only when a loader comes or goes.
 *
 * The latest is kept in a layout effect: a diagram loads in a passive
 * effect, and a child's passive effects run before its parent's, so a
 * passive update here would leave a loader that just arrived unset when the
 * diagram already on screen calls it. Every layout effect runs first.
 */
function useStableLoader(loadMermaid: MermaidLoader | undefined): MermaidLoader | null {
  const latest = useRef(loadMermaid);
  useLayoutEffect(() => {
    latest.current = loadMermaid;
  });
  const hasLoader = loadMermaid !== undefined;
  return useMemo(
    () =>
      hasLoader
        ? () => latest.current?.() ?? Promise.reject(new Error("StigmerProvider's loadMermaid was removed"))
        : null,
    [hasLoader],
  );
}

/**
 * The host's `toolCards` as one map while its entries stay the same. Hosts
 * pass an inline object, a new one every render; every row that reads the
 * map would re-render with it, so it changes only when a name or a card
 * comes, goes or changes.
 */
function useStableRecord<T>(record: Readonly<Record<string, T>> | undefined): Readonly<Record<string, T>> | null {
  const [kept, setKept] = useState(record);
  // Adjusting state while rendering, React's pattern for state derived from
  // a prop: React re-renders at once with the new entries, before any child
  // reads the map.
  if (kept !== record && !sameEntries(kept, record)) {
    setKept(record);
    return record ?? null;
  }
  return kept ?? null;
}

/** Whether two different records hold the same values under the same own keys. */
function sameEntries<T>(a: Readonly<Record<string, T>> | undefined, b: Readonly<Record<string, T>> | undefined): boolean {
  if (a === undefined || b === undefined) return false;
  const keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length) return false;
  return keys.every((key) => Object.hasOwn(b, key) && a[key] === b[key]);
}

const RETRY_DELAYS_MS = [1_000, 2_000, 4_000];
const TOKEN_POLL_INTERVAL_MS = 500;
const TOKEN_POLL_MAX_MS = 10_000;
/** How often a list refused for want of a credential asks the host for one again. */
const CREDENTIAL_WAIT_INTERVAL_MS = 2_000;

/**
 * Whether a failed registry read failed for want of a credential: refused
 * 401, or sent with none. Such a read succeeds only once the host has one.
 */
function wantsCredential(err: unknown, token: string | null): boolean {
  return (err instanceof ModelRegistryFetchError && err.status === 401) || token === null;
}

/**
 * Fetches the model registry from the authenticated API and caches
 * the result for the lifetime of the provider.
 *
 * Handles the auth race condition where `StigmerProvider` mounts before
 * PKCE authentication is established (e.g. desktop release builds with
 * a fresh localStorage). When the initial token is `null`, polls for
 * a valid token before giving up. Retries on transient failures with
 * exponential backoff. Exposes `refetch` for manual retry from the UI.
 *
 * A read refused for want of a credential (401, or sent with none and
 * failed) is a host whose user has not signed in yet, not a failure that
 * stays: the client has no event for a credential arriving, so the
 * provider asks the host's token provider every 2 s while mounted and reads
 * the list again once a new credential appears. A stack with no sign-in,
 * whose tokenless read succeeds, never waits.
 */
function useModelRegistryFetch(client: Stigmer): ModelRegistryState {
  const [version, setVersion] = useState(0);
  const [state, setState] = useState<Omit<ModelRegistryState, "refetch">>({
    models: [],
    visionLimits: undefined,
    isLoading: true,
    error: null,
  });

  const clientRef = useRef(client);
  clientRef.current = client;

  const fetchAttemptRef = useRef(0);
  // The credential the last read was sent with, so a refusal is judged by it.
  const sentTokenRef = useRef<string | null>(null);

  const doFetch = useCallback(async (signal: AbortSignal) => {
    const c = clientRef.current;
    let token = await c.getAuthCredential();

    if (!token) {
      const start = Date.now();
      while (!token && Date.now() - start < TOKEN_POLL_MAX_MS) {
        if (signal.aborted) return;
        await new Promise((r) => setTimeout(r, TOKEN_POLL_INTERVAL_MS));
        if (signal.aborted) return;
        token = await c.getAuthCredential();
      }
    }

    sentTokenRef.current = token ?? null;
    return fetchModelRegistryDocument(c.baseUrl, token, c.fetch);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;

    fetchAttemptRef.current = 0;

    const attempt = async () => {
      if (signal.aborted) return;

      setState((prev) => (prev.isLoading ? prev : { ...prev, isLoading: true }));

      try {
        const document = await doFetch(signal);
        if (!signal.aborted && document) {
          setState({
            models: document.models,
            visionLimits: document.visionLimits,
            isLoading: false,
            error: null,
          });
          fetchAttemptRef.current = 0;
        }
      } catch (err: unknown) {
        if (signal.aborted) return;

        const sent = sentTokenRef.current;
        const refused = err instanceof ModelRegistryFetchError && err.status === 401;
        const retryIdx = fetchAttemptRef.current;
        fetchAttemptRef.current = retryIdx + 1;

        // A refused credential is refused again however often it is sent.
        if (!refused && retryIdx < RETRY_DELAYS_MS.length) {
          setTimeout(() => { if (!signal.aborted) attempt(); }, RETRY_DELAYS_MS[retryIdx]);
        } else {
          setState({
            models: [],
            isLoading: false,
            error: err instanceof Error ? err : new Error(String(err)),
          });
          if (wantsCredential(err, sent)) waitForCredential(sent);
        }
      }
    };

    // Ask the host for a credential other than the one the read was sent
    // with (none, or one refused), and read again once there is one.
    const waitForCredential = (sent: string | null) => {
      const ask = async () => {
        if (signal.aborted) return;
        let next: string | null = null;
        try {
          next = await clientRef.current.getAuthCredential();
        } catch {
          next = null;
        }
        if (signal.aborted) return;
        if (next && next !== sent) {
          fetchAttemptRef.current = 0;
          void attempt();
        } else {
          setTimeout(() => void ask(), CREDENTIAL_WAIT_INTERVAL_MS);
        }
      };
      setTimeout(() => void ask(), CREDENTIAL_WAIT_INTERVAL_MS);
    };

    attempt();

    return () => { controller.abort(); };
  }, [doFetch, version]);

  const refetch = useCallback(() => {
    setState((prev) => {
      if (prev.isLoading) return prev;
      return { ...prev, isLoading: true, error: null };
    });
    setVersion((v) => v + 1);
  }, []);

  return { ...state, refetch };
}

/**
 * The single scoping contract every Stigmer surface must carry so that
 * `--stgm-*` tokens, preset overrides, dark-mode values, AND host
 * `className` overrides resolve identically — whether a surface renders
 * inline in the provider subtree or is portaled onto `document.body`.
 */
interface ThemeScope {
  /** Class string: `stgm` + preset class + host `className`. */
  readonly className: string;
  /** Resolved color mode set as `data-stgm-color-mode`. */
  readonly colorMode: ResolvedColorMode;
}

/**
 * Computes the {@link ThemeScope} once per render input.
 *
 * Both the in-tree provider container and the managed portal container
 * derive their class + `data-stgm-color-mode` from this single source,
 * so the two can never drift apart — the cause of #182, where the portal
 * container omitted the host `className` and portaled surfaces (popovers,
 * dialogs, menus) lost host token overrides scoped to that class.
 *
 * The returned object is referentially stable until an input changes,
 * which keeps {@link usePortalContainer}'s sync effect from re-running
 * on every render.
 */
function useThemeScope(
  resolvedMode: ResolvedColorMode,
  presetClass: string,
  className: string | undefined,
): ThemeScope {
  return useMemo(
    () => ({
      className: cn("stgm", presetClass, className),
      colorMode: resolvedMode,
    }),
    [resolvedMode, presetClass, className],
  );
}

/**
 * Creates and manages a portal container `<div>` appended to
 * `document.body` that carries the identical {@link ThemeScope} as the
 * main provider container.
 *
 * Portaled content (popovers, dialogs, menus) that targets this element
 * inherits the correct `--stgm-*` token values — including dark-mode
 * overrides and any host `className` token overrides — because the
 * container carries the same class and `data-stgm-color-mode` attribute
 * as the in-tree scope. The node lives outside the provider subtree, so
 * these must be set on the node directly rather than inherited via the
 * DOM cascade.
 *
 * The element is created once on mount and removed on unmount. Scope
 * values are kept in sync with `scope` changes via a separate effect.
 *
 * Returns `null` during SSR (no `document`).
 */
function usePortalContainer(scope: ThemeScope): HTMLElement | null {
  const elRef = useRef<HTMLDivElement | null>(null);
  const [container, setContainer] = useState<HTMLElement | null>(null);

  useEffect(() => {
    const el = document.createElement("div");
    el.className = scope.className;
    el.setAttribute("data-stgm-color-mode", scope.colorMode);
    el.setAttribute("data-stgm-portal", "");
    document.body.appendChild(el);
    elRef.current = el;
    setContainer(el);

    return () => {
      document.body.removeChild(el);
      elRef.current = null;
    };
  // Intentionally empty deps: create once on mount, remove on unmount.
  // Scope syncing is handled by the effect below.
  }, []);

  useEffect(() => {
    const el = elRef.current;
    if (!el) return;
    el.className = scope.className;
    el.setAttribute("data-stgm-color-mode", scope.colorMode);
  }, [scope]);

  return container;
}
