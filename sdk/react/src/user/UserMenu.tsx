"use client";

import type { ReactNode } from "react";
import {
  ChevronsUpDown,
  LogOut,
  Settings,
  SunMoon,
  User,
} from "lucide-react";
import { cn } from "@stigmer/design-tokens";
import type { ColorMode } from "../color-mode.js";
import { distinctName } from "./distinct-name.js";
import {
  Menu,
  MenuContent,
  MenuGroup,
  MenuItem,
  MenuLabel,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuTrigger,
} from "../internal/menu.js";

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/** Props for {@link UserMenu}. */
export interface UserMenuProps {
  /**
   * The authenticated user. Pass `null` for unauthenticated / local mode,
   * which renders a generic icon and "Local mode" label in the trigger.
   */
  readonly user:
    | {
        /** Display name shown in the trigger, above the email, when it is not the email itself. */
        readonly name?: string;
        /** Email shown as secondary identity text. */
        readonly email?: string;
      }
    | null;
  /**
   * Current color mode selection. Accepts the unresolved value
   * (`"light"`, `"dark"`, or `"system"`) so the radio group reflects
   * the user's explicit choice — not the OS-resolved result.
   *
   * When omitted (together with {@link onColorModeChange}), the color
   * scheme section is hidden entirely.
   */
  readonly colorMode?: ColorMode;
  /**
   * Called when the user selects a different color mode.
   *
   * The consumer is responsible for persisting the choice and updating
   * the host application's theme (e.g. calling `next-themes` `setTheme`
   * in the web Console, or writing to localStorage in the desktop app).
   */
  readonly onColorModeChange?: (mode: ColorMode) => void;
  /**
   * Called when the user clicks the "Settings" menu item.
   * When omitted, the Settings item is hidden.
   */
  readonly onSettingsClick?: () => void;
  /**
   * Called when the user clicks "Sign out".
   * When omitted, the Sign out item is hidden.
   */
  readonly onSignOut?: () => void;
  /**
   * Extra menu items rendered between the color scheme section and
   * sign out. Use this for app-specific actions like "Get Desktop App"
   * in the web Console.
   *
   * Items should be `@base-ui/react` `Menu.Item` elements (or the
   * host app's wrapper over them) to participate in the menu's keyboard
   * navigation and ARIA roles.
   */
  readonly extraItems?: ReactNode;
  /**
   * The trigger's shape. `row`: the avatar, the name and the email, sized as
   * a sidebar row (the sidebar's footer, the organization gates), the menu
   * opening above it. `avatar`: the person's initial alone in a 28px circle,
   * on the page's tokens, for the console's top bar; the menu opens below it
   * and names the person first.
   * @default "row"
   */
  readonly variant?: "row" | "avatar";
  /** Additional CSS class names merged onto the trigger. */
  readonly className?: string;
}

/**
 * User menu dropdown: the person's account, color scheme and sign-out.
 *
 * Displays the current user (avatar + name/email) or a "Local mode"
 * indicator when unauthenticated, with optional color scheme switching,
 * settings navigation, app-specific extra items, and sign out.
 *
 * The `row` trigger is drawn for a sidebar and uses `sidebar-*` design
 * tokens; the `avatar` trigger sits on the page and uses its tokens. The
 * portaled dropdown uses standard `popover-*` / main-area
 * tokens, because portaled content renders outside the sidebar's DOM tree
 * (the theme-token reference in the repository's sdk-console-architecture
 * skill).
 *
 * Framework-agnostic: all actions are expressed as callback props.
 * The consumer bridges to their routing, auth, and theme
 * systems.
 *
 * @example
 * ```tsx
 * import type { ColorMode } from "@stigmer/react-sdk";
 *
 * function AccountMenu({ onOpen, onSignOut }: { onOpen: (href: string) => void; onSignOut: () => void }) {
 *   const [colorMode, setColorMode] = useState<ColorMode>("system");
 *   return (
 *     <UserMenu
 *       user={{ name: "Jane", email: "jane@acme.com" }}
 *       colorMode={colorMode}
 *       onColorModeChange={setColorMode}
 *       onSettingsClick={() => onOpen("/settings")}
 *       onSignOut={onSignOut}
 *     />
 *   );
 * }
 * ```
 */
export function UserMenu({
  user,
  colorMode,
  onColorModeChange,
  onSettingsClick,
  onSignOut,
  extraItems,
  variant = "row",
  className,
}: UserMenuProps) {
  const showColorScheme = colorMode != null && onColorModeChange != null;
  const showSettings = onSettingsClick != null;
  const showSignOut = onSignOut != null;

  const hasContentBeforeSignOut = showSettings || showColorScheme || extraItems;

  // A name that only repeats the email (an account with no name of its own)
  // is not shown: the email stands alone, once.
  const name = distinctName(user?.name, user?.email);
  const displayName = name ?? user?.email;
  const triggerLabel = user ? "User menu" : "Settings";

  const isAvatar = variant === "avatar";

  return (
    <Menu>
      {isAvatar ? (
        <MenuTrigger
          aria-label={triggerLabel}
          className={cn(
            // eslint-disable-next-line stigmer/no-main-tokens-in-sidebar -- the avatar trigger sits on the page (the top bar), never in a sidebar
            "stg:bg-muted stg:text-foreground stg:hover:bg-accent-hover stg:flex stg:size-7 stg:shrink-0 stg:cursor-pointer stg:items-center stg:justify-center stg:rounded-full stg:text-xs stg:font-semibold stg:transition-colors stg:motion-reduce:transition-none",
            "stg:focus-visible:ring-ring stg:focus-visible:ring-2 stg:focus-visible:outline-none",
            className,
          )}
        >
          {displayName ? displayName.charAt(0).toUpperCase() : <User className="stg:size-3.5" aria-hidden="true" />}
        </MenuTrigger>
      ) : (
        <MenuTrigger
          aria-label={triggerLabel}
          className={cn(
            "stg:hover:bg-sidebar-accent stg:flex stg:w-full stg:cursor-pointer stg:items-center stg:gap-2 stg:rounded-lg stg:px-2 stg:py-1.5 stg:transition-colors stg:focus:outline-none",
            className,
          )}
        >
          <UserAvatar name={displayName} />
          {user ? (
            <div className="stg:flex stg:min-w-0 stg:flex-1 stg:flex-col stg:text-left">
              {name !== undefined && (
                <span className="stg:truncate stg:text-sm stg:font-medium">
                  {name}
                </span>
              )}
              {/* Alone, the email is the person's one line, drawn as the name would be. */}
              <span
                className={cn(
                  "stg:truncate",
                  name !== undefined ? "stg:text-sidebar-muted-foreground stg:text-xs" : "stg:text-sm stg:font-medium",
                )}
              >
                {user.email}
              </span>
            </div>
          ) : (
            <span className="stg:text-sidebar-muted-foreground stg:truncate stg:text-sm">
              Local mode
            </span>
          )}
          <ChevronsUpDown className="stg:text-sidebar-muted-foreground stg:ml-auto stg:size-3.5 stg:shrink-0" />
        </MenuTrigger>
      )}

      {/* Under the avatar the menu has its own width: the circle's would cut the email. */}
      <MenuContent
        align={isAvatar ? "end" : "start"}
        side={isAvatar ? "bottom" : "top"}
        sideOffset={isAvatar ? 4 : 8}
        className={isAvatar ? "stg:w-60" : undefined}
      >
        {isAvatar && (
          <>
            {/* Who is signed in, which the circle alone no longer says. */}
            <MenuGroup aria-label="Signed in as" className="stg:flex stg:max-w-64 stg:min-w-0 stg:flex-col stg:px-1.5 stg:py-1">
              {user ? (
                <>
{name !== undefined && <span
                    // eslint-disable-next-line stigmer/no-main-tokens-in-sidebar -- the menu is portaled content (popover context)
                    className="stg:text-foreground stg:truncate stg:text-sm stg:font-medium">{name}</span>}
                  <span
                    // eslint-disable-next-line stigmer/no-main-tokens-in-sidebar -- the menu is portaled content (popover context)
                    className={cn("stg:truncate", name !== undefined ? "stg:text-muted-foreground stg:text-xs" : "stg:text-foreground stg:text-sm stg:font-medium")}>
                    {user.email}
                  </span>
                </>
              ) : (
                <span
                  // eslint-disable-next-line stigmer/no-main-tokens-in-sidebar -- the menu is portaled content (popover context)
                  className="stg:text-muted-foreground stg:text-sm">Local mode</span>
              )}
            </MenuGroup>
            {(hasContentBeforeSignOut || showSignOut) && <MenuSeparator />}
          </>
        )}
        {showSettings && (
          <MenuItem onClick={onSettingsClick}>
            <Settings className="stg:size-4" />
            Settings
          </MenuItem>
        )}

        {showSettings && showColorScheme && <MenuSeparator />}

        {showColorScheme && (
          <ColorSchemeSection
            colorMode={colorMode}
            onColorModeChange={onColorModeChange}
          />
        )}

        {extraItems && (
          <>
            {(showSettings || showColorScheme) && <MenuSeparator />}
            {extraItems}
          </>
        )}

        {showSignOut && (
          <>
            {hasContentBeforeSignOut && <MenuSeparator />}
            <MenuItem onClick={onSignOut}>
              <LogOut className="stg:size-4" />
              Sign out
            </MenuItem>
          </>
        )}
      </MenuContent>
    </Menu>
  );
}

// ---------------------------------------------------------------------------
// Internal sub-components
// ---------------------------------------------------------------------------

function ColorSchemeSection({
  colorMode,
  onColorModeChange,
}: {
  colorMode: ColorMode;
  onColorModeChange: (mode: ColorMode) => void;
}) {
  return (
    <MenuGroup aria-label="Color scheme">
      <MenuLabel>
        <SunMoon className="stg:mr-1 stg:inline stg:size-3 stg:align-[-2px]" />
        Color Scheme
      </MenuLabel>
      <MenuRadioGroup
        value={colorMode}
        onValueChange={(val) => onColorModeChange(val as ColorMode)}
      >
        <MenuRadioItem value="light">Light</MenuRadioItem>
        <MenuRadioItem value="dark">Dark</MenuRadioItem>
        <MenuRadioItem value="system">System</MenuRadioItem>
      </MenuRadioGroup>
    </MenuGroup>
  );
}

function UserAvatar({ name }: { name?: string }) {
  const initial = name ? name.charAt(0).toUpperCase() : null;

  return (
    <div
      className={cn(
        "stg:bg-sidebar-accent stg:text-sidebar-accent-foreground stg:border-sidebar-border",
        "stg:flex stg:size-6 stg:shrink-0 stg:items-center stg:justify-center stg:rounded-full stg:border",
      )}
    >
      {initial ? (
        <span className="stg:text-xs stg:font-medium">{initial}</span>
      ) : (
        <User className="stg:size-3.5" />
      )}
    </div>
  );
}
