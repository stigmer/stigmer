import type { ReactNode } from "react";
import type { StatusPhase } from "../resource-workbench/types.js";
import type { TabItem } from "../tabs/Tabs.js";
import type { PermissionCheckResource } from "../grant/useCheckPermission.js";

// ---------------------------------------------------------------------------
// Additional tab — consumer-provided extension tabs for detail views
// ---------------------------------------------------------------------------

/**
 * Describes a consumer-provided tab that extends a detail view's built-in
 * tabs. Used by {@link AgentDetailView} and {@link SkillDetailView} to let
 * platform builders (or the Console) add custom tabs without forking the
 * component.
 *
 * The SDK component defines its own built-in tabs (e.g., "Overview" for
 * agents, "Content" for skills). Consumers extend via `additionalTabs` —
 * providing both the tab metadata and the content to render.
 *
 * @example
 * ```tsx
 * // The host's own panel, as a tab beside the built-in ones.
 * function AgentPageWithUsage({ usagePanel }: { usagePanel: ReactNode }) {
 *   return (
 *     <AgentDetailView
 *       org="acme"
 *       slug="my-agent"
 *       additionalTabs={[{ id: "usage", label: "Usage", content: usagePanel }]}
 *     />
 *   );
 * }
 * ```
 */
export interface AdditionalTab extends TabItem {
  /** Content rendered in the tab panel when this tab is active. */
  readonly content: ReactNode;
}

// ---------------------------------------------------------------------------
// Detail action — a single operation available on the detail page
// ---------------------------------------------------------------------------

/**
 * Describes an action that can be performed on the currently viewed
 * resource. Used by {@link ResourceActionBar} and the kebab overflow menu.
 *
 * Unlike the workbench's `ResourceAction<TData>`, this is not generic —
 * the detail page already knows what resource it is showing.
 */
export interface DetailAction {
  /** Stable action identifier. */
  readonly id: string;
  /** Display label (e.g. "Edit", "Copy ID", "Delete"). */
  readonly label: string;
  /** Optional icon rendered before the label. */
  readonly icon?: ReactNode;
  /** Optional keyboard shortcut hint. */
  readonly shortcut?: string;
  /**
   * Visual variant.
   * - `"default"` — standard item
   * - `"destructive"` — danger styling for delete, revoke, etc.
   * @default "default"
   */
  readonly variant?: "default" | "destructive";
  /** Fires when the action is selected. */
  readonly onAction: () => void;
  /** When `true`, the action is shown but non-interactive. */
  readonly disabled?: boolean;
  /**
   * Group identifier for organizing actions in the overflow menu.
   * Actions with the same group are visually grouped with separators.
   */
  readonly group?: string;
  /**
   * The relation the person must hold on the resource for this act (e.g.
   * `"can_delete"` for Delete, `"can_edit"` for Edit YAML). The action bar
   * offers the act only when the server answered yes for the bar's
   * `resource`: not while the check is in flight, not when it failed, and
   * never when the bar was given no resource. Leave it unset for acts that
   * change nothing (copy, export), which every reader is offered.
   */
  readonly requires?: string;
  /**
   * How the act draws when it is a page's primary action: `"primary"` for the
   * page's main act, `"outline"` for a visible act that is not the page's
   * main one (a skill's "Upload a new version"). Ignored in the overflow menu.
   * @default "primary"
   */
  readonly buttonVariant?: "primary" | "outline";
}

// ---------------------------------------------------------------------------
// Resource header metadata — what the shell renders in the header area
// ---------------------------------------------------------------------------

/**
 * Metadata rendered in the {@link ResourceDetailShell} header.
 *
 * This is the shared shape for all resource types — agent, skill,
 * MCP server, routine, plugin. Each detail page maps its resource-specific
 * protobuf to this shape before passing it to the shell.
 */
export interface ResourceHeaderMeta {
  /** Display name of the resource. */
  readonly name: string;
  /**
   * Custom element for the name area. When provided, replaces the
   * default `<h2>` rendering — useful for inline-editable names.
   */
  readonly nameElement?: ReactNode;
  /** Resource ID (opaque string). */
  readonly id: string;
  /**
   * The organization that owns the resource, as its `metadata.org` names
   * it (an id); the header shows the org's slug when the viewer can name
   * it (one of theirs, the one they have open, or a parent of one), and
   * leaves it out otherwise, never writing the id.
   */
  readonly org?: string;
  /** URL-friendly slug. */
  readonly slug?: string;
  /**
   * Qualified path shown as a monospace line below the title
   * (e.g., `"acme/my-server"`). When provided, renders beneath the
   * title row — unlike `slug` which appears as a chip beside the name.
   */
  readonly qualifiedSlug?: string;
  /** Resource description. */
  readonly description?: string;
  /** Optional icon URL (e.g. agent icon). */
  readonly iconUrl?: string;
  /** Optional custom icon element to render instead of `iconUrl`. */
  readonly icon?: ReactNode;
  /** Resource creation timestamp. */
  readonly createdAt?: Date | null;
  /** Last update timestamp. */
  readonly updatedAt?: Date | null;
  /** Resource status phase for the status badge. */
  readonly status?: StatusPhase;
  /** Custom status label (overrides the default phase label). */
  readonly statusLabel?: string;
}

// ---------------------------------------------------------------------------
// Confirm action state — managed by useConfirmAction
// ---------------------------------------------------------------------------

/** Options passed to `confirm()` to show a confirmation prompt. */
export interface ConfirmOptions {
  /** Dialog title (e.g. "Delete agent?"). */
  readonly title: string;
  /** Descriptive body text explaining the consequences. */
  readonly description: string;
  /** Label for the confirm button. @default "Confirm" */
  readonly confirmLabel?: string;
  /** Label for the cancel button. @default "Cancel" */
  readonly cancelLabel?: string;
  /** Visual variant for the confirm button. @default "destructive" */
  readonly variant?: "default" | "destructive";
  /**
   * The act itself, run when the person confirms. Given, the dialog stays
   * open while it runs (the confirm button waits with a spinner, Cancel and
   * the close button are held), says a failure inside the dialog with the
   * confirm button reading "Try again", and closes only once the act
   * succeeds, so `confirm()` resolves `true` only after it is done.
   * Omitted, the dialog closes on confirm and the caller acts, as before.
   */
  readonly action?: () => Promise<void>;
  /**
   * The failure's headline when `action` fails, in the page's words
   * ("Couldn't remove Grace Hopper."). When omitted, a plain sentence for
   * the failure's kind.
   */
  readonly failureTitle?: string;
  /**
   * What did not change when `action` fails, said under the failure
   * ("The key is still connected."), as `ErrorMessage`'s `comfort` says it.
   * When omitted, the failure says only what went wrong.
   */
  readonly failureComfort?: string;
  /**
   * A failure the act can't get past by trying again, said as its own
   * answer: given the failure, return what the dialog says instead (its
   * title, its sentence, and what to do, such as links to the agents that
   * still use the one being deleted), or `null` for any other failure. A
   * refusal replaces the confirm button with Close, since the act stays
   * refused until something else changes.
   */
  readonly refusal?: (error: Error) => ConfirmRefusal | null;
  /**
   * Drawn under the sentence, before the acts: what the act takes with it
   * ("Goes with it: Month-end questions · chat link"). When omitted, the
   * dialog is the question and its sentence.
   */
  readonly content?: ReactNode;
  /**
   * Opens refused when the page knows the act would be refused (an agent it
   * can see still lists the one being deleted): the question and its
   * sentence stay, this answer is a failed notice under them, and the
   * confirm button is held beside Cancel. When omitted, the dialog asks.
   */
  readonly refused?: ConfirmRefusal;
}

/**
 * What a confirmation says when its act is refused for a reason the page
 * names. Read two ways: after the act was tried (`ConfirmOptions.refusal`)
 * it replaces the question, with Close; known before trying
 * (`ConfirmOptions.refused`) it is a failed notice under the question.
 */
export interface ConfirmRefusal {
  /**
   * After trying, the dialog's title in place of the question ("Receipt
   * matcher is still in use."); before, the notice's headline ("Can't
   * delete it yet: Month-end close lists it as a subagent.").
   */
  readonly title: string;
  /**
   * What happened and what to do. A refusal after the act was tried ends
   * with what didn't change ("Nothing was deleted."); one the dialog opens
   * with (`ConfirmOptions.refused`) tried nothing, so it says why and what
   * to do.
   */
  readonly description: string;
  /** Drawn under the sentence: the things to act on, such as each agent with a link. */
  readonly content?: ReactNode;
}

/** Internal state of a pending confirmation. */
export interface ConfirmState extends ConfirmOptions {
  /** Resolves the promise returned by `confirm()`. */
  readonly resolve: (confirmed: boolean) => void;
  /** The confirmation's `action` is running. */
  readonly busy?: boolean;
  /** The last run of the confirmation's `action` failed with this. */
  readonly error?: Error | null;
}

// ---------------------------------------------------------------------------
// ResourceDetailShell props
// ---------------------------------------------------------------------------

export interface ResourceDetailShellProps {
  /**
   * The level of the page's title: 1 where the view is the page's main
   * content (the console's and the desktop app's detail pages), 2 (the
   * default) where it sits under a heading of the host's.
   */
  readonly headingLevel?: 1 | 2;
  /** Header metadata extracted from the resource. */
  readonly header: ResourceHeaderMeta;

  /**
   * Visibility control rendered in the header.
   * Typically a `<ResourceVisibilityControl />` from the library module.
   * Rendered inline after the resource name.
   */
  readonly visibilityControl?: ReactNode;

  /**
   * Additional content rendered in the header's metadata line
   * (between org and timestamps). Use for resource-specific
   * indicators like validation state or discovery timestamps.
   */
  readonly headerMetaExtra?: ReactNode;

  /**
   * Banner content rendered above the header row.
   * Use for validation warnings or other full-width alerts
   * that should appear before the resource title.
   */
  readonly headerBanner?: ReactNode;

  /**
   * The kind's own identity block, drawn in the generic header's place
   * (icon, name, facts): a kind whose page opens on who it is, such as an
   * agent's profile, draws it; the shell keeps the action bar, the tabs and
   * the content. Every other kind leaves it unset and gets the generic
   * header from `header`.
   */
  readonly identity?: ReactNode;

  /**
   * A one-line note drawn under the header, above the tabs: what the page
   * needs the reader to know about what it shows, such as a read after an
   * edit that failed (the page keeps what it held and says so).
   */
  readonly notice?: ReactNode;

  /**
   * Primary action rendered as a visible button in the header area.
   * Use for the most common action (e.g. "Edit" for agents).
   */
  readonly primaryAction?: DetailAction;

  /**
   * Secondary actions rendered in the kebab overflow menu.
   * Grouped by the `group` field — groups are separated visually.
   */
  readonly actions?: readonly DetailAction[];

  /**
   * The resource the page shows, which each action's `requires` is checked
   * on (see {@link DetailAction.requires}). The detail views pass their
   * loaded resource; without one, an action that `requires` a relation is
   * never offered.
   */
  readonly resource?: PermissionCheckResource | null;

  /**
   * Optional tabs to render below the header.
   * When omitted, children are rendered directly without a tab strip.
   */
  readonly tabs?: readonly TabItem[];
  /** Active tab ID (required when `tabs` is provided). */
  readonly activeTab?: string;
  /** Tab change handler (required when `tabs` is provided). */
  readonly onTabChange?: (tabId: string) => void;
  /** Accessible label for the tab strip. */
  readonly tabsAriaLabel?: string;

  /** Content area — tab panel content or direct children. */
  readonly children: ReactNode;

  /** Additional CSS classes for the root container. */
  readonly className?: string;
}
