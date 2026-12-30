// Whether a CSS media query matches the window now, kept current as the
// window changes. For the rare part whose contents (not only its look)
// differ by window width: a hidden element would still take keyboard focus
// in a menu, so the part leaves it out instead. A page that sizes to its own
// box measures that box instead (./useIsNarrowerThan.ts).

import { useCallback, useSyncExternalStore } from "react";

/**
 * Whether `query` matches; `false` where there is no window (a server
 * render), so the first paint draws the wide form.
 */
export function useMatchesMedia(query: string): boolean {
  const subscribe = useCallback(
    (onChange: () => void) => {
      const list = window.matchMedia(query);
      list.addEventListener("change", onChange);
      return () => list.removeEventListener("change", onChange);
    },
    [query],
  );
  return useSyncExternalStore(
    subscribe,
    () => window.matchMedia(query).matches,
    () => false,
  );
}
