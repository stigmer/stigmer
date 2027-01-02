"use client";

import { CheckIcon, CircleAlert, TriangleAlert } from "lucide-react";
import { Toaster } from "sonner";
import { useColorMode } from "../color-mode.js";
import type { StigmerToasterProps } from "./types.js";

/**
 * Themed toast container for Stigmer SDK components.
 *
 * Uses `data-stgm-color-mode` (via {@link useColorMode}) instead of
 * `next-themes` so it works identically in the Stigmer Console and in
 * any third-party host application.
 *
 * Mount once near your `<StigmerProvider />`:
 * ```tsx
 * <StigmerProvider client={client}>
 *   <App />
 *   <StigmerToaster />
 * </StigmerProvider>
 * ```
 */
export function StigmerToaster(props: StigmerToasterProps) {
  const colorMode = useColorMode();

  return (
    <Toaster
      theme={colorMode}
      position="top-right"
      // Keep message text on the kit's regular surface; status lives on the icon.
      icons={{
        success: <CheckIcon aria-hidden className="stg:size-4 stg:text-status-ready" />,
        warning: <TriangleAlert aria-hidden className="stg:size-4 stg:text-status-degraded" />,
        error: <CircleAlert aria-hidden className="stg:size-4 stg:text-destructive" />,
      }}
      className="toaster stg:group"
      toastOptions={{
        classNames: {
          toast:
            // `toast` is sonner's own class (referenced by the group-[.toast]
            // variants below); `stg:group` is OUR marker so those variants
            // resolve against `.stg\:group` in the prefixed build.
            "stg:group toast stg:group-[.toaster]:bg-background stg:group-[.toaster]:text-foreground stg:group-[.toaster]:border-border stg:group-[.toaster]:shadow-lg",
          // Sonner sets line height on these slots with attribute selectors.
          // Override it so each size keeps the kit's paired leading.
          title: "stg:text-sm stg:leading-5!",
          description: "stg:text-xs stg:leading-4! stg:group-[.toast]:text-muted-foreground",
          actionButton:
            "stg:group-[.toast]:bg-primary stg:group-[.toast]:text-primary-foreground",
          cancelButton:
            "stg:group-[.toast]:bg-muted stg:group-[.toast]:text-muted-foreground",
        },
      }}
      {...props}
    />
  );
}
