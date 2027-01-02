// Status toasts use the kit's regular text and surface rather than Sonner's
// rich colours. Pin their typography and icon-only status colours on the
// rendered toast so the contrast problem cannot return unnoticed.

import { act, cleanup, render, screen } from "@testing-library/react";
import { toast } from "sonner";
import { afterEach, describe, expect, it } from "vitest";
import { StigmerToaster } from "../StigmerToaster";

afterEach(() => {
  cleanup();
  toast.dismiss();
});

describe("StigmerToaster", () => {
  it.each([
    ["success", "stg:text-status-ready"],
    ["warning", "stg:text-status-degraded"],
    ["error", "stg:text-destructive"],
  ] as const)("keeps %s status colour on the icon only", async (kind, iconClass) => {
    render(<StigmerToaster />);
    const title = kind + " title";
    const description = kind + " description";

    act(() => {
      toast[kind](title, { description });
    });

    const titleElement = await screen.findByText(title);
    const toastElement = titleElement.closest("[data-sonner-toast]");
    expect(toastElement).not.toBeNull();
    expect(toastElement?.getAttribute("data-rich-colors")).not.toBe("true");
    expect(titleElement.classList.contains("stg:text-sm")).toBe(true);
    expect(titleElement.classList.contains("stg:leading-5!")).toBe(true);
    const descriptionElement = screen.getByText(description);
    expect(descriptionElement.classList.contains("stg:text-xs")).toBe(true);
    expect(descriptionElement.classList.contains("stg:leading-4!")).toBe(true);
    const icon = toastElement?.querySelector("[data-icon] svg");
    expect(icon?.classList.contains(iconClass)).toBe(true);
    expect(toastElement?.classList.contains(iconClass)).toBe(false);
  });
});
