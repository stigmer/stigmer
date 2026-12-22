// ---------------------------------------------------------------------------
// Toaster colour mode — the desktop's toasts follow the app's colour mode
//
// App.test.tsx replaces the kit with stand-ins, so it can only pin that the
// app mounts the kit's toaster. This file renders the real `StigmerToaster`
// the way the app does (inside `StigmerProvider`, bottom-right) and pins what
// a person sees: a toast is dark in Dark, light in Light, and switching the
// mode while the app is open switches the toast with it.
// ---------------------------------------------------------------------------

import { afterEach, describe, expect, it } from "vitest";
import { act, cleanup, render, waitFor } from "@testing-library/react";
import { toast } from "sonner";
import type { Stigmer } from "@stigmer/client";
import { StigmerProvider, StigmerToaster } from "@stigmer/react-sdk";

afterEach(() => {
  toast.dismiss();
  cleanup();
});

// The provider fetches the model registry on mount; a null credential keeps
// that from blocking or reaching the network, as in the kit's own tests.
function makeClient(): Stigmer {
  return {
    baseUrl: "https://example.test",
    getAuthCredential: async () => null,
    fetch: (async () => {
      throw new Error("network disabled in test");
    }) as unknown as typeof globalThis.fetch,
  } as unknown as Stigmer;
}

function AppToaster({ colorMode }: { colorMode: "light" | "dark" }) {
  return (
    <StigmerProvider client={makeClient()} colorMode={colorMode}>
      <StigmerToaster position="bottom-right" />
    </StigmerProvider>
  );
}

async function toasterTheme(): Promise<string | null> {
  const toaster = await waitFor(() => {
    const element = document.querySelector("[data-sonner-toaster]");
    expect(element).not.toBeNull();
    return element as HTMLElement;
  });
  return toaster.getAttribute("data-sonner-theme");
}

describe("desktop toaster colour mode", () => {
  it("shows a toast in dark colours when the app is in Dark, in the bottom-right corner", async () => {
    render(<AppToaster colorMode="dark" />);

    act(() => {
      toast.error("Couldn't check for updates. Try again later.");
    });

    expect(await toasterTheme()).toBe("dark");
    const toaster = document.querySelector("[data-sonner-toaster]");
    expect(toaster?.getAttribute("data-y-position")).toBe("bottom");
    expect(toaster?.getAttribute("data-x-position")).toBe("right");
  });

  it("shows a toast in light colours when the app is in Light", async () => {
    render(<AppToaster colorMode="light" />);

    act(() => {
      toast.error("Couldn't check for updates. Try again later.");
    });

    expect(await toasterTheme()).toBe("light");
  });

  it("follows the colour mode when the person switches it", async () => {
    const { rerender } = render(<AppToaster colorMode="light" />);

    act(() => {
      toast.error("Couldn't check for updates. Try again later.");
    });
    expect(await toasterTheme()).toBe("light");

    rerender(<AppToaster colorMode="dark" />);

    await waitFor(() =>
      expect(
        document
          .querySelector("[data-sonner-toaster]")
          ?.getAttribute("data-sonner-theme"),
      ).toBe("dark"),
    );
  });
});
