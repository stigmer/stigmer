import { describe, it, expect, beforeAll, afterEach } from "vitest";
import { render, screen, cleanup, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { create } from "@bufbuild/protobuf";
import { createRouterTransport } from "@connectrpc/connect";
import { Stigmer } from "@stigmer/client";
import { OrganizationSchema } from "@stigmer/apis/ai/stigmer/tenancy/organization/v1/api_pb";
import { OrganizationQueryController } from "@stigmer/apis/ai/stigmer/tenancy/organization/v1/query_pb";
import { OrganizationsSchema } from "@stigmer/apis/ai/stigmer/tenancy/organization/v1/io_pb";
import { ApiResourceMetadataSchema } from "@stigmer/apis/ai/stigmer/commons/apiresource/metadata_pb";
import { StigmerContext } from "@stigmer/react-core";
import { OrgProvider } from "../../organization/OrgProvider";
import { WorkspaceSidebar } from "../WorkspaceSidebar";
import { BETA_LINE } from "../../internal/beta";
import type { RecentActivityEntry } from "../../activity/types";
import type { RenderSidebarLink } from "../types";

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

afterEach(cleanup);

/** Frozen reference instant — fixtures must never read the real clock. */
const NOW = new Date("2026-07-20T11:00:00Z");

const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 3_600_000);

const ENTRIES: readonly RecentActivityEntry[] = [
  {
    id: "ses_today",
    subject: "Draft email copy for the Q3 launch",
    updatedAt: hoursAgo(2),
  },
  {
    id: "ses_yesterday",
    subject: "Reconcile the refund ledger",
    updatedAt: hoursAgo(26),
  },
];

/**
 * The default consumer seam under test: an anchor per row, tagged with the
 * row id so assertions can address rows the way real consumers do.
 */
const renderAnchor: RenderSidebarLink = ({
  id,
  href,
  className,
  children,
  "aria-current": ariaCurrent,
}) => (
  <a href={href} data-row-id={id} aria-current={ariaCurrent} className={className}>
    {children}
  </a>
);

function renderSidebar(ui: ReactNode) {
  const client = new Stigmer({
    baseUrl: "/",
    getAccessToken: () => "test-token",
    customTransport: createRouterTransport((router) => {
      router.service(OrganizationQueryController, {
        listMine: () =>
          create(OrganizationsSchema, {
            entries: [
              create(OrganizationSchema, {
                metadata: create(ApiResourceMetadataSchema, {
                  id: "org_acme",
                  slug: "acme",
                  name: "Acme Corp",
                }),
              }),
            ],
          }),
      });
    }),
  });
  return render(
    <StigmerContext.Provider value={client}>
      <OrgProvider>{ui}</OrgProvider>
    </StigmerContext.Provider>,
  );
}

function baseProps() {
  return {
    renderLink: renderAnchor,
    recentActivity: { entries: ENTRIES },
    footer: <span data-testid="footer-slot">footer</span>,
    now: NOW,
  };
}

describe("WorkspaceSidebar — Conversations badge", () => {
  const conversationsRow = (container: HTMLElement) =>
    container.querySelector<HTMLAnchorElement>('[data-row-id="conversations"]')!;

  it("shows the wants-human count on the Conversations row with a meaning-stating accessible name", () => {
    const { container } = renderSidebar(
      <WorkspaceSidebar {...baseProps()} conversationsBadgeCount={3} />,
    );

    const row = conversationsRow(container);
    expect(within(row).getByText("3")).toBeDefined();
    expect(within(row).getByText("3 conversations need a human")).toBeDefined();
  });

  it("speaks the singular for one conversation", () => {
    const { container } = renderSidebar(
      <WorkspaceSidebar {...baseProps()} conversationsBadgeCount={1} />,
    );

    expect(
      within(conversationsRow(container)).getByText("1 conversation needs a human"),
    ).toBeDefined();
  });

  it("hides the badge at zero and when the host passes no count", () => {
    const { container } = renderSidebar(
      <WorkspaceSidebar {...baseProps()} conversationsBadgeCount={0} />,
    );
    expect(
      within(conversationsRow(container)).queryByText(/need(s)? a human/),
    ).toBeNull();

    cleanup();

    const { container: without } = renderSidebar(
      <WorkspaceSidebar {...baseProps()} />,
    );
    expect(
      within(conversationsRow(without)).queryByText(/need(s)? a human/),
    ).toBeNull();
  });

  it("caps the visible number at 99+ while the accessible name keeps the real count", () => {
    const { container } = renderSidebar(
      <WorkspaceSidebar {...baseProps()} conversationsBadgeCount={104} />,
    );

    const row = conversationsRow(container);
    expect(within(row).getByText("99+")).toBeDefined();
    expect(within(row).queryByText("104")).toBeNull();
    expect(within(row).getByText("104 conversations need a human")).toBeDefined();
  });
});

describe("WorkspaceSidebar — primary navigation", () => {
  it("renders the five primary rows through renderLink with stable ids and hrefs", () => {
    const { container } = renderSidebar(<WorkspaceSidebar {...baseProps()} />);

    const row = (id: string) =>
      container.querySelector<HTMLAnchorElement>(`[data-row-id="${id}"]`);
    expect(row("new-session")?.getAttribute("href")).toBe("/");
    expect(row("dashboard")?.getAttribute("href")).toBe("/dashboard");
    expect(row("conversations")?.getAttribute("href")).toBe("/conversations");
    expect(row("library")?.getAttribute("href")).toBe("/library");
    expect(row("marketplace")?.getAttribute("href")).toBe("/marketplace");
  });

  it("marks only the active row with aria-current and the accent classes", () => {
    const { container } = renderSidebar(
      <WorkspaceSidebar {...baseProps()} activeNav="library" />,
    );

    const library = container.querySelector('[data-row-id="library"]')!;
    expect(library.getAttribute("aria-current")).toBe("page");
    expect(library.className.split(" ")).toContain("stg:bg-sidebar-accent");

    const dashboard = container.querySelector('[data-row-id="dashboard"]')!;
    expect(dashboard.getAttribute("aria-current")).toBeNull();
    // (hover:bg-sidebar-accent is fine — only the resting accent means active)
    expect(dashboard.className.split(" ")).not.toContain("stg:bg-sidebar-accent");
  });
});

describe("WorkspaceSidebar — recents", () => {
  it("buckets entries against the frozen `now`, never the live clock", () => {
    renderSidebar(<WorkspaceSidebar {...baseProps()} />);

    // 2h ago is Today; 26h ago is Yesterday — only under the frozen NOW.
    expect(screen.getByText("Today")).toBeTruthy();
    expect(screen.getByText("Yesterday")).toBeTruthy();
    expect(screen.getByText("2h")).toBeTruthy();
  });

  it("passes the entry to renderLink and routes every row to its session", () => {
    const seen: Record<string, string> = {};
    const spyLink: RenderSidebarLink = (props) => {
      if (props.entry) seen[props.entry.id] = props.href;
      return renderAnchor(props);
    };

    renderSidebar(<WorkspaceSidebar {...baseProps()} renderLink={spyLink} />);

    expect(seen).toEqual({
      ses_today: "/sessions/ses_today",
      ses_yesterday: "/sessions/ses_yesterday",
    });
  });

  it("highlights only the active session row", () => {
    const { container } = renderSidebar(
      <WorkspaceSidebar {...baseProps()} activeSessionId="ses_today" />,
    );

    const active = container.querySelector('[data-row-id="ses_today"]')!;
    expect(active.className).toContain("stg:bg-sidebar-accent");
    expect(active.getAttribute("aria-current")).toBe("page");
    const other = container.querySelector('[data-row-id="ses_yesterday"]')!;
    expect(other.getAttribute("aria-current")).toBeNull();
  });

  it("renders the per-entry accessory inside its row", () => {
    const { container } = renderSidebar(
      <WorkspaceSidebar
        {...baseProps()}
        renderEntryAccessory={(entry) =>
          entry.id === "ses_today" ? <span data-testid="run-dot" /> : null
        }
      />,
    );

    const row = container.querySelector('[data-row-id="ses_today"]')!;
    expect(within(row as HTMLElement).getByTestId("run-dot")).toBeTruthy();
  });
});

describe("WorkspaceSidebar — fetch states (the session list's, in its compact density)", () => {
  it("shows skeletons while loading", () => {
    renderSidebar(
      <WorkspaceSidebar
        {...baseProps()}
        recentActivity={{ entries: [], isLoading: true }}
      />,
    );
    expect(screen.getByText("Loading sessions")).toBeTruthy();
  });

  it("says the sessions couldn't be loaded on failure, and claims no empty list", () => {
    renderSidebar(
      <WorkspaceSidebar
        {...baseProps()}
        recentActivity={{ entries: [], error: new Error("backend down") }}
      />,
    );
    expect(screen.getByRole("alert").textContent).toBe("Couldn't load your sessions.");
    expect(screen.queryByText("No sessions yet")).toBeNull();
  });

  it("says what a session is when there are none", () => {
    renderSidebar(
      <WorkspaceSidebar {...baseProps()} recentActivity={{ entries: [] }} />,
    );
    expect(screen.getByText("No sessions yet")).toBeTruthy();
  });
});

describe("WorkspaceSidebar — chrome", () => {
  it("renders the footer slot and the collapse toggle with aria state", () => {
    renderSidebar(<WorkspaceSidebar {...baseProps()} isOpen={false} />);

    expect(screen.getByTestId("footer-slot")).toBeTruthy();
    const toggle = screen.getByLabelText("Collapse sidebar");
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    // The nav id is minted per mount; assert the association, not the value.
    const controlsId = toggle.getAttribute("aria-controls");
    expect(controlsId).toBeTruthy();
    expect(document.getElementById(controlsId!)?.tagName).toBe("NAV");
  });

  it("resolves the org switcher from the mocked transport", async () => {
    renderSidebar(<WorkspaceSidebar {...baseProps()} />);
    expect(await screen.findByText("Acme Corp")).toBeTruthy();
  });

  it("says Stigmer is in Beta in its top row, linking the page that says what it means", () => {
    renderSidebar(<WorkspaceSidebar {...baseProps()} />);
    const mark = screen.getByRole("link", { name: BETA_LINE });
    expect(mark.textContent).toBe("Beta");
    expect(mark.getAttribute("href")).toBe("https://stigmer.ai/docs/beta");
    expect(mark.getAttribute("target")).toBe("_blank");
    expect(mark.getAttribute("rel")).toBe("noopener noreferrer");
  });
});
