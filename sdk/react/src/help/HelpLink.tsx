"use client";

// Where a person stuck on this server asks for help, drawn where they look
// for it: an icon in the console's top bar, and a line under a sign-in
// button, an invite or a failure ("Stuck? Ask IT on Slack"). The
// address and its words are the server operator's (`getServerInfo`'s
// `help`, read through `useHelpLink`); nothing about any deployment's help
// is written here, and without one both forms draw nothing.

import { useContext } from "react";
import { LifeBuoy } from "lucide-react";
import { StigmerContext } from "@stigmer/react-core";
import { cn } from "@stigmer/design-tokens";
import type { HelpLink as HelpLinkValue } from "@stigmer/client";
import { useHelpLink } from "../server-info.js";
import { iconButtonClasses } from "../button/buttonClasses.js";
import { Tooltip, TooltipContent, TooltipTrigger } from "../internal/tooltip.js";
import { useShowHelpLink } from "./help-link-context.js";

/** Props for {@link HelpLink}. */
export interface HelpLinkProps {
  /**
   * `icon`: the help mark alone, a 32px button for the console's top bar,
   * named by the words and showing them on hover. `line`: "Stuck? <words>"
   * in small muted text, under an act.
   * @default "line"
   */
  readonly variant?: "icon" | "line";
  readonly className?: string;
}

/**
 * The connected server's help link, or nothing when its operator set none,
 * and nothing outside a `StigmerProvider` (a page that failed before its
 * client was made), so it is safe on any error screen.
 *
 * Place it on your own console's screens: the top bar (`icon`), under a
 * sign-in button or a gate's "Try again" (`line`). A web address
 * opens in a new tab; a `mailto:` address opens in place. Never place it
 * inside an app you make for your own users: the link is where your
 * server's operator answers, not where your users get help.
 *
 * @example
 * ```tsx
 * import { HelpLink } from "@stigmer/react-sdk/console";
 *
 * function SignInFoot({ onRetry }: { onRetry: () => void }) {
 *   return (
 *     <>
 *       <button type="button" onClick={onRetry}>
 *         Try again
 *       </button>
 *       <HelpLink variant="line" />
 *     </>
 *   );
 * }
 * ```
 */
export function HelpLink(props: HelpLinkProps) {
  return useContext(StigmerContext) === null ? null : <ServerHelpLink {...props} />;
}

/** {@link HelpLink} inside a provider: reads the server's answer. */
function ServerHelpLink({ variant = "line", className }: HelpLinkProps) {
  const help = useHelpLink();
  if (help === undefined) return null;
  return variant === "icon" ? (
    <HelpIcon help={help} className={className} />
  ) : (
    <HelpLine help={help} className={className} />
  );
}

/**
 * The line a failed notice ends with, when the host turned it on
 * (`StigmerProvider`'s `showHelpLink`). Split from the notice so a notice
 * outside a console reads no server at all. @internal
 */
export function FailureHelpLine() {
  return useShowHelpLink() ? <HelpLink variant="line" className="stg:mt-2" /> : null;
}

/** A web address opens beside the console; a mail address opens the mail app in place. */
function linkTarget(url: string): { target?: "_blank"; rel?: string } {
  return url.startsWith("mailto:") ? {} : { target: "_blank", rel: "noopener noreferrer" };
}

function HelpIcon({ help, className }: { readonly help: HelpLinkValue; readonly className: string | undefined }) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <a
            href={help.url}
            {...linkTarget(help.url)}
            aria-label={help.label}
            className={cn(iconButtonClasses("ghost", "sm"), "stg:no-underline", className)}
          >
            <LifeBuoy className="stg:size-4" aria-hidden="true" />
          </a>
        }
      />
      <TooltipContent side="bottom">{help.label}</TooltipContent>
    </Tooltip>
  );
}

function HelpLine({ help, className }: { readonly help: HelpLinkValue; readonly className: string | undefined }) {
  return (
    <p className={cn("stg:m-0 stg:text-xs stg:text-muted-foreground", className)}>
      Stuck?{" "}
      <a
        href={help.url}
        {...linkTarget(help.url)}
        className="stg:text-foreground stg:underline stg:decoration-border stg:underline-offset-4 stg:hover:decoration-foreground stg:focus-visible:outline-none stg:focus-visible:ring-2 stg:focus-visible:ring-ring stg:rounded-sm"
      >
        {help.label}
      </a>
    </p>
  );
}
