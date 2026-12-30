/**
 * The console's top bar against a real client on an in-memory server: it
 * draws the six areas in order and lights the one that owns the address, it
 * counts the conversations that want a person with words a screen reader can
 * say, it leaves the organization out on a one-organization server, and it
 * folds its areas below 1024px the way each app asked (a sheet for the web
 * console, holding help and Beta on a phone; three areas and "More" for the desktop).
 */

import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { create } from "@bufbuild/protobuf";
import { createRouterTransport, type ConnectRouter } from "@connectrpc/connect";
import { Stigmer } from "@stigmer/client";
import { ApiResourceMetadataSchema } from "@stigmer/apis/ai/stigmer/commons/apiresource/metadata_pb";
import {
  GetServerInfoOutputSchema,
  HelpLinkSchema,
  PlatformQueryController,
  ServerEdition,
} from "@stigmer/apis/ai/stigmer/platform/v1/server_info_pb";
import { OrganizationSchema } from "@stigmer/apis/ai/stigmer/tenancy/organization/v1/api_pb";
import { OrganizationsSchema } from "@stigmer/apis/ai/stigmer/tenancy/organization/v1/io_pb";
import { OrganizationQueryController } from "@stigmer/apis/ai/stigmer/tenancy/organization/v1/query_pb";
import { StigmerContext } from "@stigmer/react-core";
import { OrgProvider } from "../../organization/OrgProvider";
import { openMenu } from "../../__tests__/helpers/open-menu";
import { BETA_LINE, BETA_URL } from "../../internal/beta";
import type { RenderNavLink } from "../types";
import { ConsoleTopBar, type ConsoleTopBarProps } from "../ConsoleTopBar";

beforeAll(() => {
  // happy-dom lacks ResizeObserver, which Base UI positioners observe.
  if (!("ResizeObserver" in globalThis)) {
    (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver =
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      };
  }
});

/** Whether the window is phone-wide, as the media queries the bar asks see it. */
let phoneWide = false;

beforeEach(() => {
  phoneWide = false;
  vi.spyOn(window, "matchMedia").mockImplementation(
    (query: string) =>
      ({
        matches: query.includes("max-width: 639") ? phoneWide : false,
        media: query,
        addEventListener: () => {},
        removeEventListener: () => {},
      }) as unknown as MediaQueryList,
  );
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const HELP = {
  url: "https://help.acme.example/stigmer",
  label: "Ask IT on Slack",
};

function renderBar(
  props: Partial<ConsoleTopBarProps> & {
    singleOrg?: boolean;
    help?: typeof HELP;
  } = {},
) {
  const { singleOrg = false, help = HELP, ...barProps } = props;
  const client = new Stigmer({
    baseUrl: "/",
    getAccessToken: () => "test-token",
    customTransport: createRouterTransport((router: ConnectRouter) => {
      router.service(OrganizationQueryController, {
        listMine: () =>
          create(OrganizationsSchema, {
            entries: [
              create(OrganizationSchema, {
                metadata: create(ApiResourceMetadataSchema, {
                  id: "org_acme",
                  slug: "acme",
                  name: "Acme",
                }),
              }),
            ],
            nextPageToken: "",
          }),
      });
      router.service(PlatformQueryController, {
        getServerInfo: () =>
          create(GetServerInfoOutputSchema, {
            edition: ServerEdition.oss,
            version: "dev",
            authenticationRequired: false,
            singleOrg,
            help: create(HelpLinkSchema, help),
          }),
      });
    }),
  });
  const renderLink: RenderNavLink = ({
    id,
    href,
    children,
    active: _active,
    entry: _entry,
    ...rest
  }) => (
    <a key={id} href={href} {...rest}>
      {children}
    </a>
  );
  function Providers({ children }: { children: ReactNode }) {
    return (
      <StigmerContext.Provider value={client}>
        <OrgProvider>{children}</OrgProvider>
      </StigmerContext.Provider>
    );
  }
  return render(
    <ConsoleTopBar
      pathname="/dashboard"
      renderLink={renderLink}
      account={<button type="button">User menu</button>}
      {...barProps}
    />,
    { wrapper: Providers },
  );
}

const nav = () => screen.getByRole("navigation", { name: "Main navigation" });

describe("ConsoleTopBar's row", () => {
  it("draws the six areas in order, each to its address, and the mark to Home", async () => {
    renderBar();
    const links = within(nav()).getAllByRole("link");
    expect(
      links.map((link) => [link.textContent, link.getAttribute("href")]),
    ).toEqual([
      ["Home", "/dashboard"],
      ["Conversations", "/conversations"],
      ["Library", "/library"],
      ["Models", "/models"],
      ["Marketplace", "/marketplace"],
      ["Settings", "/settings"],
    ]);
    expect(
      screen.getByRole("link", { name: "Stigmer home" }).getAttribute("href"),
    ).toBe("/dashboard");
    expect(await screen.findByRole("link", { name: HELP.label })).toBeTruthy();
    expect(screen.getByRole("button", { name: "User menu" })).toBeTruthy();
  });

  it.each([
    ["/dashboard", "Home"],
    ["/", "Conversations"],
    ["/sessions/ses_1", "Conversations"],
    ["/library/agents/acme/ledger-reviewer", "Library"],
    ["/settings/api-keys", "Settings"],
  ])("lights the area that owns %s", (pathname, label) => {
    renderBar({ pathname });
    const lit = within(nav())
      .getAllByRole("link")
      .filter((link) => link.getAttribute("aria-current") === "page");
    expect(lit.map((link) => link.textContent)).toEqual([label]);
  });

  it("lights nothing on an address no area owns", () => {
    renderBar({ pathname: "/login" });
    expect(
      within(nav())
        .queryAllByRole("link")
        .filter((link) => link.getAttribute("aria-current")),
    ).toHaveLength(0);
  });

  it("counts the conversations that want a person beside Conversations, capped at 99+ and said in full", () => {
    renderBar({ wantsHumanCount: 104 });
    const conversations = within(nav()).getByRole("link", {
      name: /Conversations/,
    });
    expect(conversations.textContent).toBe(
      "Conversations99+104 conversations need a human",
    );
  });

  it("speaks the singular for one conversation", () => {
    renderBar({ wantsHumanCount: 1 });
    expect(
      within(nav()).getByRole("link", { name: /Conversations/ }).textContent,
    ).toBe("Conversations11 conversation needs a human");
  });

  it("draws no count when nothing waits", () => {
    renderBar({ wantsHumanCount: 0 });
    expect(
      within(nav()).getByRole("link", { name: "Conversations" }).textContent,
    ).toBe("Conversations");
  });

  it("draws the organization on a server that holds several", async () => {
    renderBar({ singleOrg: false });
    expect(
      await screen.findByRole("button", { name: "Organization menu" }),
    ).toBeTruthy();
  });

  it("leaves the organization out on a server that holds one", async () => {
    renderBar({ singleOrg: true });
    await screen.findByRole("link", { name: HELP.label });
    expect(
      screen.queryByRole("button", { name: "Organization menu" }),
    ).toBeNull();
  });

  it("draws the host's status before help", async () => {
    renderBar({ status: <span>Agents ready</span> });
    const help = await screen.findByRole("link", { name: HELP.label });
    const status = screen.getByText("Agents ready");
    expect(
      status.compareDocumentPosition(help) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });
});

describe("ConsoleTopBar below 1024px", () => {
  it("folds the web console's areas into a sheet that lights the current one", async () => {
    renderBar({ pathname: "/models", wantsHumanCount: 2 });
    await openMenu(
      screen.getByRole("button", {
        name: "Areas, 2 conversations need a human",
      }),
    );
    const rows = await screen.findAllByRole("menuitem");
    expect(rows.map((row) => row.textContent)).toEqual([
      "Home",
      "Conversations22 conversations need a human",
      "Library",
      "Models",
      "Marketplace",
      "Settings",
    ]);
    expect(rows[3]?.getAttribute("aria-current")).toBe("page");
    expect(rows[3]?.getAttribute("href")).toBe("/models");
  });

  it("names the sheet's button plainly when nothing waits", () => {
    renderBar();
    expect(screen.getByRole("button", { name: "Areas" })).toBeTruthy();
  });

  it("holds help in the sheet on a phone only", async () => {
    phoneWide = true;
    renderBar();
    await screen.findByRole("link", { name: HELP.label });
    await openMenu(screen.getByRole("button", { name: "Areas" }));
    const help = await screen.findByRole("menuitem", { name: HELP.label });
    expect(help.getAttribute("href")).toBe(HELP.url);
    expect(help.getAttribute("target")).toBe("_blank");
  });

  it("leaves help and Beta out of the sheet when the bar has room for them", async () => {
    renderBar();
    await screen.findByRole("link", { name: HELP.label });
    await openMenu(screen.getByRole("button", { name: "Areas" }));
    await screen.findAllByRole("menuitem");
    expect(screen.queryByRole("menuitem", { name: HELP.label })).toBeNull();
    expect(screen.queryByRole("menuitem", { name: BETA_LINE })).toBeNull();
  });

  it("says Beta in the sheet on a phone, where the bar has no room for the mark, with its whole line", async () => {
    phoneWide = true;
    renderBar();
    await openMenu(screen.getByRole("button", { name: "Areas" }));
    const beta = await screen.findByRole("menuitem", { name: BETA_LINE });
    expect(beta.getAttribute("href")).toBe(BETA_URL);
    expect(beta.getAttribute("target")).toBe("_blank");
    expect(beta.textContent).toContain(BETA_LINE);
  });

  it("keeps three of the desktop app's areas and puts the rest under More, lit when it holds the current one", async () => {
    renderBar({ narrow: "more", pathname: "/settings/members" });
    expect(screen.queryByRole("button", { name: /^Areas/ })).toBeNull();
    const more = screen.getByRole("button", { name: "More" });
    expect(more.className).toContain("stg:font-medium");
    await openMenu(more);
    const rows = await screen.findAllByRole("menuitem");
    expect(rows.map((row) => row.textContent)).toEqual([
      "Models",
      "Marketplace",
      "Settings",
    ]);
    expect(rows[2]?.getAttribute("aria-current")).toBe("page");
  });

  it("keeps the desktop's More unlit when the current area stays on the row", () => {
    renderBar({ narrow: "more", pathname: "/library" });
    expect(
      screen.getByRole("button", { name: "More" }).className,
    ).not.toContain("stg:font-medium");
  });

  it("hides the desktop's last three row links below 1280px, More above it, and nothing on the web console's row", async () => {
    renderBar({ narrow: "more" });
    const hidden = within(nav())
      .getAllByRole("link")
      .filter((link) => link.className.includes("stg:max-xl:hidden"))
      .map((link) => link.textContent);
    expect(hidden).toEqual(["Models", "Marketplace", "Settings"]);
    expect(screen.getByRole("button", { name: "More" }).className).toContain("stg:xl:hidden");
    cleanup();
    renderBar({ narrow: "menu" });
    expect(nav().className).toContain("stg:max-lg:hidden");
    await waitFor(() =>
      expect(
        within(nav())
          .getAllByRole("link")
          .some((link) => link.className.includes("stg:max-lg:hidden")),
      ).toBe(false),
    );
  });
});
