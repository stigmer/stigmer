/**
 * Pins the web console's account menu at the top bar's right end: the kit's
 * avatar trigger named for the menu (Settings where no one signs in),
 * Settings moving to the settings area, Sign out offered only to a
 * signed-in person, and "Get Desktop App"
 * starting the download. The kit's menu is the real one; the console's
 * router, theme, sign-in and download are stubbed.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";

const account = vi.hoisted(() => ({
  pushed: [] as string[],
  downloads: 0,
  signOuts: 0,
  user: { name: "Ada Lovelace", email: "ada@acme.example" } as null | {
    name: string;
    email: string;
  },
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: (href: string) => account.pushed.push(href) }),
}));

vi.mock("next-themes", () => ({
  useTheme: () => ({ theme: "light", setTheme: () => undefined }),
}));

vi.mock("@/auth", () => ({
  useAuth: () => ({
    user: account.user,
    logout: () => (account.signOuts += 1),
  }),
}));

vi.mock("@/lib/desktop-download", () => ({
  triggerDesktopDownload: () => (account.downloads += 1),
}));

import { UserMenu } from "../UserMenu";

beforeEach(() => {
  account.pushed = [];
  account.downloads = 0;
  account.signOuts = 0;
  account.user = { name: "Ada Lovelace", email: "ada@acme.example" };
});

async function open(trigger = "User menu") {
  render(<UserMenu />);
  fireEvent.click(screen.getByRole("button", { name: trigger }));
  await screen.findByRole("menu");
}

describe("the web console's account menu", () => {
  it("opens from the bar's avatar with the person's name and email", async () => {
    await open();
    expect(screen.getByText("Ada Lovelace")).toBeTruthy();
    expect(screen.getByText("ada@acme.example")).toBeTruthy();
  });

  it("moves to Settings when Settings is pressed", async () => {
    await open();
    fireEvent.click(screen.getByRole("menuitem", { name: /Settings/ }));
    expect(account.pushed).toEqual(["/settings"]);
  });

  it("starts the desktop app's download from Get Desktop App", async () => {
    await open();
    fireEvent.click(screen.getByRole("menuitem", { name: /Get Desktop App/ }));
    expect(account.downloads).toBe(1);
  });

  it("signs a signed-in person out", async () => {
    await open();
    fireEvent.click(screen.getByRole("menuitem", { name: /Sign out/ }));
    expect(account.signOuts).toBe(1);
  });

  it("offers no Sign out on a server where no one signs in, its trigger named Settings", async () => {
    account.user = null;
    await open("Settings");
    expect(screen.queryByRole("menuitem", { name: /Sign out/ })).toBeNull();
  });
});
