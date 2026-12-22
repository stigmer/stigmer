// Pins `pickSession`, the CLI's in-process mount of the terminal kit's
// SessionPicker: it passes the typed query on, resolves with the chosen entry
// or with `undefined` on cancel, and unmounts once. Ink's `render` is replaced
// by a stub that keeps the element, so the cases call the picker's callbacks
// directly and draw nothing; the picker's own list, filter and keys are pinned
// in `sdk/ink/src/__tests__/data-pickers.test.tsx`.
import type React from "react";
import { describe, expect, it, vi } from "vitest";
import type { RecentActivityEntry } from "@stigmer/apis/ai/stigmer/activity/v1/io_pb";
import type { PickSessionOptions } from "../ink.js";

let capturedElement: React.ReactElement | undefined;
const unmountMock = vi.fn();

vi.mock("ink", async () => {
  const actual = await vi.importActual<typeof import("ink")>("ink");
  return {
    ...actual,
    render: vi.fn((element: React.ReactElement) => {
      capturedElement = element;
      return {
        unmount: unmountMock,
        waitUntilExit: () => Promise.resolve(),
        rerender: vi.fn(),
        clear: vi.fn(),
        cleanup: vi.fn(),
      };
    }),
  };
});

import { pickSession } from "../ink.js";

function findSessionPicker(node: unknown): React.ReactElement<{
  initialQuery?: string;
  onSelect: (entry: RecentActivityEntry) => void;
  onCancel: () => void;
}> {
  if (!node || typeof node !== "object") {
    throw new Error("SessionPicker element not found");
  }
  const el = node as React.ReactElement<{ children?: React.ReactNode }>;
  const typeName = typeof el.type === "function" ? el.type.name : undefined;
  if (typeName === "SessionPicker") {
    return el as unknown as React.ReactElement<{
      initialQuery?: string;
      onSelect: (entry: RecentActivityEntry) => void;
      onCancel: () => void;
    }>;
  }
  if (el.props?.children) {
    return findSessionPicker(el.props.children);
  }
  throw new Error("SessionPicker element not found");
}

describe("pickSession", () => {
  const fakeClient = {} as PickSessionOptions["client"];

  it("resolves with the chosen RecentActivityEntry on select", async () => {
    unmountMock.mockClear();
    capturedElement = undefined;
    const entry = {
      id: "ses_picked",
      subject: "Deploy staging",
      updatedAt: { seconds: 1700000000n, nanos: 0 },
    } as RecentActivityEntry;

    const promise = pickSession({ client: fakeClient, initialQuery: "deploy" });
    const picker = findSessionPicker(capturedElement);
    expect(picker.props.initialQuery).toBe("deploy");
    picker.props.onSelect(entry);

    await expect(promise).resolves.toEqual(entry);
    expect(unmountMock).toHaveBeenCalledTimes(1);
  });

  it("resolves with undefined when cancelled", async () => {
    unmountMock.mockClear();
    capturedElement = undefined;

    const promise = pickSession({ client: fakeClient });
    const picker = findSessionPicker(capturedElement);
    picker.props.onCancel();

    await expect(promise).resolves.toBeUndefined();
    expect(unmountMock).toHaveBeenCalledTimes(1);
  });
});
