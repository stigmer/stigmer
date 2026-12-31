"use client";

/**
 * A link that moves in place through the app's own navigation: a real
 * `href`, so a modifier-click or middle-click opens a new tab, and a plain
 * click handed to `navigate`. For the addresses Next's `Link` cannot reach
 * without a reload under static export (a session's `/sessions/<id>`,
 * Conversations' `?list=`), which the app's navigation draws in place.
 */

import { type MouseEvent, type ReactElement, type ReactNode, useCallback } from "react";
import { useAppNavigation } from "./app-navigation";

/** What a kit part hands a link renderer: the address, its look and its content. */
export interface AppLinkProps {
  readonly href: string;
  readonly className?: string;
  readonly children: ReactNode;
  readonly "aria-current"?: "page" | undefined;
}

/** Allow modifier-clicks (Cmd/Ctrl, middle-click) to open in a new tab. */
export function isPlainClick(e: MouseEvent): boolean {
  return !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey && e.button === 0;
}

/** A link renderer for the kit's parts, stable while `navigate` is. */
export function useRenderAppLink(): (props: AppLinkProps) => ReactElement {
  const { navigate } = useAppNavigation();
  return useCallback(
    ({ href, className, children, "aria-current": ariaCurrent }: AppLinkProps) => (
      <a
        href={href}
        onClick={(e: MouseEvent) => {
          if (!isPlainClick(e)) return;
          e.preventDefault();
          navigate(href);
        }}
        aria-current={ariaCurrent}
        className={className}
      >
        {children}
      </a>
    ),
    [navigate],
  );
}
