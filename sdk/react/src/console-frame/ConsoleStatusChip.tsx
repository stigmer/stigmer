"use client";
// The top bar's status: how something on this computer stands (the desktop
// app's agents: starting, ready, working, stopped, couldn't start). A dot in
// the status hues the status pill uses (grey before anything runs, green
// while it runs, red when it stopped), the state in a few words and the one
// act that helps. Below 1024px the bar has no room for words, so the chip is
// its dot alone, its words on hover, and pressing it opens a small popover
// with the words, the reason and the act: an act must stay reachable. A
// reason (why it stopped) always lives in that popover; at 1024px and up the
// words open it when there is one. The host passes the words; the chip only
// draws them.

import { Popover } from "@base-ui/react/popover";
import { cn } from "@stigmer/design-tokens";
import { Button } from "../button/Button.js";
import { useStigmerPortalContainer } from "../portal-container.js";
import { Tooltip, TooltipContent, TooltipTrigger } from "../internal/tooltip.js";
import { useMatchesMedia } from "../internal/useMatchesMedia.js";

/** How the chip's subject stands: before anything runs, running, or stopped. */
export type ConsoleStatusTone = "quiet" | "live" | "alert";

/** Props for {@link ConsoleStatusChip}. */
export interface ConsoleStatusChipProps {
  /** How it stands; picks the dot's hue. */
  readonly tone: ConsoleStatusTone;
  /** The state in a few words ("Agents ready"). */
  readonly label: string;
  /** Why, when it stopped or couldn't start. */
  readonly detail?: string;
  /** The one act that helps ("Restart", "Try again"). */
  readonly action?: {
    readonly label: string;
    readonly onClick: () => void;
    readonly busy?: boolean;
  };
  /** Additional CSS class names merged onto the chip. */
  readonly className?: string;
}

/** Below this width the bar keeps the dot alone (the bar's own fold point). */
const COMPACT = "(max-width: 1023.98px)";

const DOT: Record<ConsoleStatusTone, string> = {
  quiet: "stg:bg-status-pending stg:opacity-60",
  live: "stg:bg-status-ready",
  alert: "stg:bg-status-failed",
};

const CHIP =
  "stg:inline-flex stg:h-7 stg:min-w-0 stg:items-center stg:gap-1.5 stg:rounded-md stg:px-2 stg:text-xs stg:text-muted-foreground";

const PRESSABLE =
  "stg:cursor-pointer stg:transition-colors stg:hover:bg-accent-hover stg:hover:text-foreground stg:focus-visible:ring-2 stg:focus-visible:ring-ring stg:focus-visible:outline-none stg:motion-reduce:transition-none";

/**
 * The top bar's status chip: a dot, the state, and its act; below 1024px the
 * dot alone, opening the words, the reason and the act. Pass it as
 * `ConsoleTopBar`'s `status`.
 *
 * @example
 * ```tsx
 * function Agents({ restart }: { restart: () => void }) {
 *   return (
 *     <ConsoleStatusChip
 *       tone="alert"
 *       label="Agents stopped"
 *       detail="The agents' process exited."
 *       action={{ label: "Restart", onClick: restart }}
 *     />
 *   );
 * }
 * ```
 */
export function ConsoleStatusChip({
  tone,
  label,
  detail,
  action,
  className,
}: ConsoleStatusChipProps) {
  const compact = useMatchesMedia(COMPACT);
  const portalContainer = useStigmerPortalContainer();
  const dot = (
    <span
      aria-hidden="true"
      className={cn("stg:size-1.5 stg:shrink-0 stg:rounded-full", DOT[tone])}
    />
  );
  const act =
    action !== undefined ? (
      <Button
        variant="outline"
        size="xs"
        onClick={action.onClick}
        disabled={action.busy === true}
        aria-busy={action.busy === true}
      >
        {action.label}
      </Button>
    ) : null;

  // Wide, and nothing more to say than the words: the chip is the words.
  if (!compact && detail === undefined) {
    return (
      <div className={cn(CHIP, className)}>
        {dot}
        <span role="status" className="stg:truncate">
          {label}
        </span>
        {act}
      </div>
    );
  }

  const trigger = compact ? (
    <Popover.Trigger
      aria-label={label}
      className={cn(CHIP, PRESSABLE, "stg:justify-center stg:px-0 stg:w-7")}
    >
      {dot}
    </Popover.Trigger>
  ) : (
    <Popover.Trigger className={cn(CHIP, PRESSABLE, "stg:px-1.5")}>
      {dot}
      <span className="stg:truncate">{label}</span>
    </Popover.Trigger>
  );

  return (
    <div className={cn("stg:inline-flex stg:min-w-0 stg:items-center stg:gap-1.5", className)}>
      {/* The state, said when it changes; the trigger only names it. */}
      <span role="status" className="stg:sr-only">
        {label}
      </span>
      <Popover.Root>
        {compact ? (
          <Tooltip>
            <TooltipTrigger render={<span className="stg:inline-flex" />}>
              {trigger}
            </TooltipTrigger>
            <TooltipContent side="bottom">{label}</TooltipContent>
          </Tooltip>
        ) : (
          trigger
        )}
        <Popover.Portal container={portalContainer}>
          <Popover.Positioner sideOffset={4} align="end" className="stg:isolate stg:z-popover">
            {/* With no act inside, the popup takes the focus itself; its
                border marks it, so the browser's own ring (a blue one in the
                desktop's WebKit) is turned off. */}
            <Popover.Popup className="stg:border-border stg:bg-popover stg:text-popover-foreground stg:z-popover stg:flex stg:max-w-72 stg:flex-col stg:gap-2 stg:rounded-lg stg:border stg:p-3 stg:shadow-md stg:outline-none">
              <Popover.Title className="stg:m-0 stg:flex stg:items-center stg:gap-2 stg:text-sm stg:font-medium">
                {dot}
                {label}
              </Popover.Title>
              {detail !== undefined && (
                <Popover.Description className="stg:text-muted-foreground stg:m-0 stg:text-xs stg:break-words">
                  {detail}
                </Popover.Description>
              )}
              {act !== null && <div className="stg:flex">{act}</div>}
            </Popover.Popup>
          </Popover.Positioner>
        </Popover.Portal>
      </Popover.Root>
      {!compact && act}
    </div>
  );
}
