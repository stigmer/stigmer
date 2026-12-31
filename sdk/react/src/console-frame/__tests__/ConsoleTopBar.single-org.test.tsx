/**
 * Pins how the console learns that its server holds one organization
 * (`useSingleOrg`, server-info.ts) and what the top bar does with it:
 *
 *   - while the server's answer loads, the hook says nothing (undefined) and
 *     the bar shows no switcher, so a laptop never sees one flash;
 *   - a server that holds one organization keeps the switcher hidden;
 *   - a server that holds several, and one that fails to answer (an older
 *     server, a network fault), show the switcher as they always have;
 *   - the Beta mark is there in every case, linking the page that says what
 *     it means: it is the product's, not the server's, so no answer changes it.
 */
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { create } from "@bufbuild/protobuf";
import { createRouterTransport } from "@connectrpc/connect";
import type { ConnectRouter } from "@connectrpc/connect";
import { Stigmer } from "@stigmer/client";
import { ApiResourceMetadataSchema } from "@stigmer/apis/ai/stigmer/commons/apiresource/metadata_pb";
import {
  GetServerInfoOutputSchema,
  PlatformQueryController,
  ServerEdition,
} from "@stigmer/apis/ai/stigmer/platform/v1/server_info_pb";
import { OrganizationSchema } from "@stigmer/apis/ai/stigmer/tenancy/organization/v1/api_pb";
import { OrganizationsSchema } from "@stigmer/apis/ai/stigmer/tenancy/organization/v1/io_pb";
import { OrganizationQueryController } from "@stigmer/apis/ai/stigmer/tenancy/organization/v1/query_pb";
import { StigmerContext } from "@stigmer/react-core";
import { OrgProvider } from "../../organization/OrgProvider";
import { useSingleOrg } from "../../server-info";
import { BETA_LINE, BETA_URL } from "../../internal/beta";
import type { RenderNavLink } from "../types";
import { ConsoleTopBar } from "../ConsoleTopBar";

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

/** The server's answer: one organization, several, or no platform service at all (it fails). */
type Server = "single" | "several" | "fails";

/** A promise the platform answer waits on, so a test can observe the loading state. */
function gate() {
  let open: () => void = () => {};
  const opened = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { open, opened };
}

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

function SingleOrgProbe() {
  const singleOrg = useSingleOrg();
  return <span data-testid="single-org">{String(singleOrg)}</span>;
}

function renderWith(server: Server, answer = Promise.resolve()) {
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
      if (server !== "fails") {
        router.service(PlatformQueryController, {
          getServerInfo: async () => {
            await answer;
            return create(GetServerInfoOutputSchema, {
              edition: ServerEdition.oss,
              version: "dev",
              authenticationRequired: false,
              singleOrg: server === "single",
            });
          },
        });
      }
    }),
  });
  return render(
    <StigmerContext.Provider value={client}>
      <OrgProvider>
        <ConsoleTopBar
          pathname="/dashboard"
          renderLink={renderLink}
          account={<button type="button">User menu</button>}
        />
        <SingleOrgProbe />
      </OrgProvider>
    </StigmerContext.Provider>,
  );
}

/** The bar's Beta mark: its word, linking the page that says what Beta means, in a new tab. */
function expectBetaMark() {
  const mark = screen.getByRole("link", { name: BETA_LINE });
  expect(mark.textContent).toBe("Beta");
  expect(mark.getAttribute("href")).toBe(BETA_URL);
  expect(mark.getAttribute("target")).toBe("_blank");
  expect(mark.getAttribute("rel")).toBe("noopener noreferrer");
}

describe("useSingleOrg and the top bar's switcher", () => {
  it("says nothing and shows no switcher while the answer loads, then hides it on a one-organization server", async () => {
    const answer = gate();
    renderWith("single", answer.opened);

    expect(screen.getByTestId("single-org").textContent).toBe("undefined");
    expect(screen.queryByRole("button", { name: "Organization menu" })).toBeNull();
    expectBetaMark();

    answer.open();
    await waitFor(() =>
      expect(screen.getByTestId("single-org").textContent).toBe("true"),
    );
    expect(screen.queryByRole("button", { name: "Organization menu" })).toBeNull();
    expectBetaMark();
  });

  it("shows the switcher on a server that holds several", async () => {
    renderWith("several");
    await waitFor(() =>
      expect(screen.getByTestId("single-org").textContent).toBe("false"),
    );
    expect(await screen.findByRole("button", { name: "Organization menu" })).toBeTruthy();
    expectBetaMark();
  });

  it("shows the switcher when the server does not answer", async () => {
    renderWith("fails");
    await waitFor(() =>
      expect(screen.getByTestId("single-org").textContent).toBe("false"),
    );
    expect(await screen.findByRole("button", { name: "Organization menu" })).toBeTruthy();
    expectBetaMark();
  });
});
