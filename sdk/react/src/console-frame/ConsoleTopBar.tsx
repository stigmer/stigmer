"use client";

// The console's top bar: one 48px row over every signed-in page, holding
// where you are (the mark, the organization) and where you can go (the six
// areas), with the desktop app's agents' status, help, the Beta mark and
// your account at its right, so the console reads as a place a team
// manages its agents. The areas come from CONSOLE_AREAS, and the bar lights
// the one that owns the current address. Below 1024px the web console folds
// the areas into a sheet; below 1280px the desktop app keeps three of them
// beside a "More" menu, because its bar also holds the agents' status, whose
// longest words beside a long organization name need that room. Each app
// says which it is, so the bar never guesses where it runs. The bar keeps no
// state between visits.

import type { ReactNode } from "react";
import { ChevronDown, LifeBuoy, Menu as MenuGlyph } from "lucide-react";
import { Menu as MenuPrimitive } from "@base-ui/react/menu";
import { cn } from "@stigmer/design-tokens";
import type { Organization } from "@stigmer/apis/ai/stigmer/tenancy/organization/v1/api_pb";
import { OrgSwitcher } from "../organization/OrgSwitcher.js";
import { HelpLink } from "../help/HelpLink.js";
import { useHelpLink, useSingleOrg } from "../server-info.js";
import { useStigmerPortalContainer } from "../portal-container.js";
import { iconButtonClasses } from "../button/buttonClasses.js";
import { BETA_LINE, BETA_URL, BETA_WORD } from "../internal/beta.js";
import { BetaMark } from "../internal/beta-mark.js";
import { tagClasses } from "../internal/surface/Tag.js";
import { StigmerMark } from "../internal/StigmerMark.js";
import { useMatchesMedia } from "../internal/useMatchesMedia.js";
import {
  Menu,
  MenuContent,
  MenuLinkItem,
  MenuTrigger,
} from "../internal/menu.js";
import type { RenderNavLink } from "./types.js";
import {
  CONSOLE_AREAS,
  activeConsoleArea,
  type ConsoleArea,
  type ConsoleAreaId,
} from "./areas.js";
import { WantsHumanCount, wantsHumanWords } from "./WantsHumanCount.js";
import { tabLinkClassName } from "./tab-link.js";

/** The kit's phone width: below its `sm` step (640px). */
const PHONE = "(max-width: 639.98px)";

/** How many areas the desktop app keeps on the row below 1280px; the rest go under "More". */
const KEPT_WHEN_NARROW = 3;

/** Props for {@link ConsoleTopBar}. */
export interface ConsoleTopBarProps {
  /** The current address; the area that owns it is lit. */
  readonly pathname: string;
  /**
   * Renders each link (the mark and every area) as the host's own link
   * element: `next/link` in the web console, a `react-router` link in the
   * desktop app. Apply the given `className` and `aria-current` verbatim.
   */
  readonly renderLink: RenderNavLink;
  /** The account control at the right end: `<UserMenu variant="avatar" … />`. */
  readonly account: ReactNode;
  /** The desktop app's agents' status, drawn before help; the web console has none. */
  readonly status?: ReactNode;
  /**
   * How many conversations want a person right now
   * (`useConversationsWantsHumanCount`), shown beside Conversations. Data
   * as props, as the bar's other inputs are.
   */
  readonly wantsHumanCount?: number;
  /** Called after the organization switches, with the new one. */
  readonly onOrgChanged?: (org: Organization) => void;
  /**
   * What the areas do when the bar runs short. `menu` (the web console):
   * below 1024px they fold into a sheet opened from a button after the
   * organization, which also holds help and Beta on a phone. `more` (the
   * desktop app): below 1280px the first three stay and the rest go under a
   * "More" menu, leaving room for the agents' status.
   * @default "menu"
   */
  readonly narrow?: "menu" | "more";
  /** Additional CSS class names merged onto the bar. */
  readonly className?: string;
}

/**
 * The console's top bar: the Stigmer mark (to Home), the organization
 * switcher (left out on a server that holds one organization), the six
 * areas with the current one lit, then the host's status, help, the Beta
 * mark and the account.
 *
 * @example
 * ```tsx
 * import { ConsoleTopBar, UserMenu } from "@stigmer/react-sdk/console";
 *
 * function TopBar({ pathname, waiting }: { pathname: string; waiting: number }) {
 *   return (
 *     <ConsoleTopBar
 *       pathname={pathname}
 *       wantsHumanCount={waiting}
 *       renderLink={({ id, href, children, active: _active, ...rest }) => (
 *         <a key={id} href={href} {...rest}>
 *           {children}
 *         </a>
 *       )}
 *       account={<UserMenu variant="avatar" user={{ name: "Ada Lovelace", email: "ada@acme.example" }} />}
 *     />
 *   );
 * }
 * ```
 */
export function ConsoleTopBar({
  pathname,
  renderLink,
  account,
  status,
  wantsHumanCount = 0,
  onOrgChanged,
  narrow = "menu",
  className,
}: ConsoleTopBarProps) {
  // A server that holds one organization never shows it; the switcher waits
  // for the server's answer rather than flash.
  const singleOrg = useSingleOrg();
  const active = activeConsoleArea(pathname);
  const folds = narrow === "menu";

  return (
    <header
      className={cn(
        "stg:border-border stg:bg-background stg:text-foreground stg:flex stg:h-12 stg:shrink-0 stg:items-center stg:gap-1 stg:border-b stg:pr-3 stg:pl-4",
        className,
      )}
    >
      {renderLink({
        id: "stigmer-home",
        href: CONSOLE_AREAS[0].href,
        active: false,
        "aria-current": undefined,
        className:
          "stg:inline-flex stg:size-8 stg:shrink-0 stg:items-center stg:justify-center stg:rounded-md stg:text-foreground stg:focus-visible:ring-ring stg:focus-visible:ring-2 stg:focus-visible:outline-none",
        children: (
          <>
            <StigmerMark size={24} />
            <span className="stg:sr-only">Stigmer home</span>
          </>
        ),
      })}

      {singleOrg === false && (
        <>
          <span
            aria-hidden="true"
            className="stg:text-muted-foreground-subtle stg:px-1 stg:text-lg stg:select-none"
          >
            /
          </span>
          <OrgSwitcher
            onOrgChanged={onOrgChanged}
            className="stg:max-sm:max-w-[40vw]"
          />
        </>
      )}

      {folds && (
        <AreaSheet
          active={active}
          renderLink={renderLink}
          wantsHumanCount={wantsHumanCount}
          className="stg:lg:hidden"
        />
      )}

      <nav
        aria-label="Main navigation"
        className={cn(
          "stg:ml-3 stg:flex stg:gap-0.5 stg:self-stretch",
          folds && "stg:max-lg:hidden",
        )}
      >
        {CONSOLE_AREAS.map((area, index) =>
          renderLink({
            id: area.id,
            href: area.href,
            active: area.id === active,
            "aria-current": area.id === active ? "page" : undefined,
            className: cn(
              tabLinkClassName(area.id === active),
              !folds && index >= KEPT_WHEN_NARROW && "stg:max-xl:hidden",
            ),
            children: (
              <AreaLabel area={area} wantsHumanCount={wantsHumanCount} />
            ),
          }),
        )}
        {!folds && (
          <MoreAreas
            areas={CONSOLE_AREAS.slice(KEPT_WHEN_NARROW)}
            active={active}
            renderLink={renderLink}
            wantsHumanCount={wantsHumanCount}
          />
        )}
      </nav>

      <div className="stg:ml-auto stg:flex stg:shrink-0 stg:items-center stg:gap-1">
        {status}
        {/* On a phone the web console's help and Beta move into the areas' sheet. */}
        <HelpLink
          variant="icon"
          className={folds ? "stg:max-sm:hidden" : undefined}
        />
        <span className={cn("stg:flex", folds && "stg:max-sm:hidden")}>
          <BetaMark />
        </span>
        <div className="stg:ml-1.5 stg:flex">{account}</div>
      </div>
    </header>
  );
}

/** An area's name, with the wants-a-person count beside Conversations. */
function AreaLabel({
  area,
  wantsHumanCount,
}: {
  readonly area: ConsoleArea;
  readonly wantsHumanCount: number;
}) {
  return (
    <>
      {area.label}
      {area.id === "conversations" && wantsHumanCount > 0 && (
        <WantsHumanCount count={wantsHumanCount} />
      )}
    </>
  );
}

/** A row of the sheet or the More menu: the area's mark, its name, and its count. */
function areaMenuRow(
  area: ConsoleArea,
  active: ConsoleAreaId | null,
  renderLink: RenderNavLink,
  wantsHumanCount: number,
) {
  const lit = area.id === active;
  const Icon = area.icon;
  return (
    <MenuLinkItem
      key={area.id}
      className={cn(
        "stg:gap-2.5 stg:px-2 stg:py-2.5",
        lit && "stg:bg-muted stg:font-medium",
      )}
      render={renderLink({
        id: area.id,
        href: area.href,
        active: lit,
        "aria-current": lit ? "page" : undefined,
        className: "",
        children: (
          <>
            <Icon
              className="stg:text-muted-foreground stg:size-4"
              aria-hidden="true"
            />
            <span className="stg:flex-1">{area.label}</span>
            {area.id === "conversations" && wantsHumanCount > 0 && (
              <WantsHumanCount count={wantsHumanCount} />
            )}
          </>
        ),
      })}
    />
  );
}

/**
 * The web console's areas below 1024px: a button after the organization
 * that opens a sheet under the bar, over a backdrop, listing every area
 * (and on a phone, where the bar has room for neither, help and Beta).
 * Escape and a press outside close it, and the focus returns to the
 * button; nothing about it is remembered.
 */
function AreaSheet({
  active,
  renderLink,
  wantsHumanCount,
  className,
}: {
  readonly active: ConsoleAreaId | null;
  readonly renderLink: RenderNavLink;
  readonly wantsHumanCount: number;
  readonly className: string;
}) {
  const portalContainer = useStigmerPortalContainer();
  const help = useHelpLink();
  // On a phone the bar has no room for help or Beta, so the sheet holds them.
  const phone = useMatchesMedia(PHONE);
  const waiting = wantsHumanCount > 0;

  return (
    <MenuPrimitive.Root>
      <MenuPrimitive.Trigger
        aria-label={
          waiting ? `Areas, ${wantsHumanWords(wantsHumanCount)}` : "Areas"
        }
        className={cn(
          iconButtonClasses("ghost", "sm"),
          "stg:relative stg:ml-1",
          className,
        )}
      >
        <MenuGlyph className="stg:size-4" aria-hidden="true" />
        {waiting && (
          <span
            aria-hidden="true"
            className="stg:bg-destructive stg:ring-background stg:absolute stg:top-1 stg:right-1 stg:size-[7px] stg:rounded-full stg:ring-2"
          />
        )}
      </MenuPrimitive.Trigger>
      <MenuPrimitive.Portal container={portalContainer}>
        <MenuPrimitive.Backdrop className="stg:bg-backdrop stg:fixed stg:inset-0 stg:top-12 stg:z-40" />
        <MenuPrimitive.Positioner
          className="stg:isolate stg:z-50 stg:outline-none"
          side="bottom"
          align="start"
          sideOffset={8}
          collisionPadding={0}
        >
          <MenuPrimitive.Popup className="stg:bg-popover stg:text-popover-foreground stg:border-border stg:w-screen stg:border-b stg:px-3 stg:pt-2 stg:pb-3 stg:shadow-md stg:outline-none">
            {CONSOLE_AREAS.map((area) =>
              areaMenuRow(area, active, renderLink, wantsHumanCount),
            )}
            {phone && (
              <>
                <MenuPrimitive.Separator className="stg:bg-border stg:-mx-1 stg:my-1 stg:h-px" />
                {help !== undefined && (
                  <MenuLinkItem
                    href={help.url}
                    {...(help.url.startsWith("mailto:")
                      ? {}
                      : { target: "_blank", rel: "noopener noreferrer" })}
                    className="stg:gap-2.5 stg:px-2 stg:py-2.5"
                  >
                    <LifeBuoy
                      className="stg:text-muted-foreground stg:size-4"
                      aria-hidden="true"
                    />
                    {help.label}
                  </MenuLinkItem>
                )}
                {/* A touch has no tooltip, so the row says the whole line the mark's tooltip says. */}
                <MenuLinkItem
                  href={BETA_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label={BETA_LINE}
                  className="stg:items-start stg:gap-2.5 stg:px-2 stg:py-2.5"
                >
                  <span className={tagClasses()}>{BETA_WORD}</span>
                  <span className="stg:text-muted-foreground">{BETA_LINE}</span>
                </MenuLinkItem>
              </>
            )}
          </MenuPrimitive.Popup>
        </MenuPrimitive.Positioner>
      </MenuPrimitive.Portal>
    </MenuPrimitive.Root>
  );
}

/**
 * The desktop app's areas past the first three, below 1280px: a "More" menu
 * at the row's end, lit (with its underline) when the current area is one
 * of them.
 */
function MoreAreas({
  areas,
  active,
  renderLink,
  wantsHumanCount,
}: {
  readonly areas: readonly ConsoleArea[];
  readonly active: ConsoleAreaId | null;
  readonly renderLink: RenderNavLink;
  readonly wantsHumanCount: number;
}) {
  const holdsActive = areas.some((area) => area.id === active);
  return (
    <Menu>
      <MenuTrigger
        className={cn(
          tabLinkClassName(holdsActive),
          "stg:cursor-pointer stg:xl:hidden",
        )}
      >
        More
        <ChevronDown className="stg:size-3.5" aria-hidden="true" />
      </MenuTrigger>
      <MenuContent align="start" className="stg:w-56">
        {areas.map((area) =>
          areaMenuRow(area, active, renderLink, wantsHumanCount),
        )}
      </MenuContent>
    </Menu>
  );
}
