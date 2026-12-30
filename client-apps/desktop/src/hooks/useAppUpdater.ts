import { useEffect, useRef, useCallback } from "react";
import { check, type Update } from "@tauri-apps/plugin-updater";
import { relaunch } from "@tauri-apps/plugin-process";
import { listen } from "@tauri-apps/api/event";
import { toast } from "sonner";

const INITIAL_DELAY_MS = 5_000;
const CHECK_INTERVAL_MS = 4 * 60 * 60 * 1_000; // 4 hours

/** Tauri event emitted by "Check for Updates" in the app menu and the system tray. */
const CHECK_EVENT = "check-for-update";

/**
 * Checks for app updates on startup (after a short delay) and periodically,
 * then shows a non-blocking toast when a new version is available.
 *
 * Also listens for the `check-for-update` Tauri event so the app menu and the
 * system tray can trigger a user-initiated check.
 *
 * The toast has a "Restart to update" action. Clicking it downloads the update,
 * installs it, and relaunches the app.
 *
 * Mount once in the authenticated app root.
 */
export function useAppUpdater(): void {
  const busyRef = useRef(false);

  const performCheck = useCallback(async (userInitiated: boolean) => {
    if (busyRef.current) return;
    busyRef.current = true;

    try {
      const update = await check();
      if (!update) {
        busyRef.current = false;
        if (userInitiated) {
          toast.success("You're on the latest version.", { id: "app-update" });
        }
        return;
      }

      busyRef.current = false;

      toast.info(`Update available: version ${update.version}`, {
        duration: Infinity,
        id: "app-update",
        closeButton: true,
        action: {
          label: "Restart to update",
          onClick: () => downloadAndRelaunch(update),
        },
      });
    } catch (err: unknown) {
      console.warn("[updater] Failed to check for updates:", err);
      busyRef.current = false;
      if (userInitiated) {
        toast.error("Couldn't check for updates. Try again later.", {
          id: "app-update",
        });
      }
    }
  }, []);

  useEffect(() => {
    const delay = setTimeout(() => performCheck(false), INITIAL_DELAY_MS);
    const interval = setInterval(() => performCheck(false), CHECK_INTERVAL_MS);

    const unlistenPromise = listen(CHECK_EVENT, () => {
      performCheck(true);
    });

    return () => {
      clearTimeout(delay);
      clearInterval(interval);
      unlistenPromise.then((unlisten) => unlisten());
    };
  }, [performCheck]);
}

async function downloadAndRelaunch(update: Update): Promise<void> {
  try {
    toast.loading("Downloading the update…", { id: "app-update" });
    await update.downloadAndInstall();
    await relaunch();
  } catch (err: unknown) {
    console.warn("[updater] Failed to download/install update:", err);
    toast.error("The update didn't install. Try again later.", {
      id: "app-update",
    });
  }
}
