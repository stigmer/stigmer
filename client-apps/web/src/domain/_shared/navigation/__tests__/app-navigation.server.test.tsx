// @vitest-environment node
/**
 * Pins the app navigation's first answer where there is no browser: the
 * static export renders every page on the server first, so the provider
 * must start from the root path with no query instead of reading `window`.
 */
import { describe, it, expect, vi } from "vitest";
import { renderToString } from "react-dom/server";

vi.mock("next/navigation", () => ({ usePathname: () => "/" }));

import { AppNavigationProvider, useAppNavigation } from "../app-navigation";

function Address() {
  const { currentPath, currentSearch } = useAppNavigation();
  return <output>{`${currentPath}|${currentSearch}`}</output>;
}

describe("AppNavigationProvider on the server", () => {
  it("starts at the root path with no query", () => {
    const html = renderToString(
      <AppNavigationProvider>
        <Address />
      </AppNavigationProvider>,
    );
    expect(html).toContain("<output>/|</output>");
  });
});
