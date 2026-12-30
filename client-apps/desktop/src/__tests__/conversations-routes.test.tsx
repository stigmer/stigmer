/**
 * Pins the desktop router's Conversations area: the launcher at `/`, a
 * session at /sessions/<id> and both From channels addresses all sit under
 * the area's layout route, so moving between them never remounts the area;
 * and the From channels routes load their page on demand, keeping the
 * workbench out of the first bundle. The page is stubbed and pinned by its
 * own suite.
 */
import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter, matchRoutes } from "react-router-dom";

vi.mock("@tauri-apps/plugin-http", () => ({ fetch: vi.fn() }));
vi.mock("@tauri-apps/plugin-deep-link", () => ({ onOpenUrl: vi.fn() }));
vi.mock("@choochmeque/tauri-plugin-notifications-api", () => ({
  isPermissionGranted: vi.fn().mockResolvedValue(false),
  requestPermission: vi.fn().mockResolvedValue("denied"),
  sendNotification: vi.fn(),
  onNotificationClicked: vi.fn().mockResolvedValue({ unregister: vi.fn() }),
}));
vi.mock("@tauri-apps/plugin-process", () => ({ exit: vi.fn() }));
vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: vi.fn(() => ({ listen: vi.fn().mockResolvedValue(() => {}) })),
}));
vi.mock("@tauri-apps/plugin-updater", () => ({ check: vi.fn().mockResolvedValue(null) }));

vi.mock("../pages/conversations/ChannelConversations", () => ({
  default: () => <p>from channels page</p>,
}));

import { router } from "../routes";
import { ConversationsArea } from "../pages/conversations/ConversationsArea";

function matched(path: string) {
  const matches = matchRoutes(router.routes, path) ?? [];
  expect(matches.length, `no desktop route matches ${path}`).toBeGreaterThan(0);
  return matches.map((m) => m.route);
}

describe("desktop routes — the Conversations area", () => {
  it.each(["/", "/sessions/ses_1", "/conversations", "/conversations/chn_1/wa%3A%2B15550100"])(
    "draws %s inside the area's layout",
    (path) => {
      const chain = matched(path);
      const layouts = chain.filter((r) => (r.element as { type?: unknown } | undefined)?.type === ConversationsArea);
      expect(layouts).toHaveLength(1);
    },
  );

  it("loads From channels on demand at both of its addresses", async () => {
    for (const path of ["/conversations", "/conversations/chn_1/wa%3A%2B15550100"]) {
      const leaf = matched(path).at(-1);
      const { unmount } = render(<MemoryRouter initialEntries={[path]}>{leaf?.element}</MemoryRouter>);
      expect(await screen.findByText("from channels page")).toBeTruthy();
      unmount();
    }
  });
});
