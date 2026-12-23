/**
 * Pins the Environment picker against an in-process server:
 * - the first row says what applies when the field is left empty, and
 *   choosing it clears the field;
 * - the rows below it are the Environments the caller can view, by name,
 *   and choosing one names it by its organization and slug;
 * - a stored choice the caller cannot view stays listed by its slug, so the
 *   select shows the value it holds;
 * - a list that can't be read says so under the select, with Try again
 *   reading it again, and the first row stays choosable.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { create } from "@bufbuild/protobuf";
import { createRouterTransport } from "@connectrpc/connect";
import { Stigmer } from "@stigmer/client";
import { EnvironmentSchema } from "@stigmer/apis/ai/stigmer/agentic/environment/v1/api_pb";
import { EnvironmentListSchema } from "@stigmer/apis/ai/stigmer/agentic/environment/v1/io_pb";
import { EnvironmentQueryController } from "@stigmer/apis/ai/stigmer/agentic/environment/v1/query_pb";
import { StigmerContext } from "@stigmer/react-core";
import { FetchCacheContext } from "@stigmer/react-core/internal";
import { EnvironmentPicker } from "../EnvironmentPicker";

const ORG = "org_acme";

const DATA_SCIENCE = create(EnvironmentSchema, {
  metadata: { id: "env_ds", org: ORG, slug: "data-science", name: "Data science" },
});
const BASE_TOOLS = create(EnvironmentSchema, {
  metadata: { id: "env_bt", org: ORG, slug: "base-tools", name: "" },
});

function clientListing(list: () => ReturnType<typeof create<typeof EnvironmentListSchema>> = () => create(EnvironmentListSchema, { entries: [DATA_SCIENCE, BASE_TOOLS], nextPageToken: "" })) {
  return new Stigmer({
    baseUrl: "/",
    getAccessToken: () => "t",
    customTransport: createRouterTransport(({ service }) => {
      service(EnvironmentQueryController, { list });
    }),
  });
}

function Providers({ children }: { children: ReactNode }) {
  return (
    <FetchCacheContext.Provider value={null}>
      <StigmerContext.Provider value={clientListing()}>{children}</StigmerContext.Provider>
    </FetchCacheContext.Provider>
  );
}

afterEach(cleanup);

describe("EnvironmentPicker", () => {
  it("offers the inherited row first, then the caller's Environments by name", async () => {
    render(
      <EnvironmentPicker
        org={ORG}
        value={undefined}
        onChange={() => {}}
        defaultLabel="Default: base-tools (the organization's default)"
      />,
      { wrapper: Providers },
    );
    await waitFor(() => expect(screen.getByRole("option", { name: "Data science" })).toBeTruthy());
    const options = screen.getAllByRole("option").map((option) => option.textContent);
    expect(options).toEqual(["Default: base-tools (the organization's default)", "Data science", "base-tools"]);
    expect((screen.getByRole("combobox", { name: "Environment" }) as HTMLSelectElement).value).toBe("");
  });

  it("names a chosen Environment by organization and slug, and clears the field on the inherited row", async () => {
    const onChange = vi.fn();
    render(<EnvironmentPicker org={ORG} value={{ org: ORG, slug: "base-tools" }} onChange={onChange} />, {
      wrapper: Providers,
    });
    await waitFor(() => expect(screen.getByRole("option", { name: "Data science" })).toBeTruthy());
    const select = screen.getByRole("combobox", { name: "Environment" });
    fireEvent.change(select, { target: { value: "data-science" } });
    expect(onChange).toHaveBeenLastCalledWith({ org: ORG, slug: "data-science" });
    fireEvent.change(select, { target: { value: "" } });
    expect(onChange).toHaveBeenLastCalledWith(undefined);
  });

  it("keeps a stored choice the caller cannot view, by its slug", async () => {
    render(<EnvironmentPicker org={ORG} value={{ org: ORG, slug: "private-box" }} onChange={() => {}} />, {
      wrapper: Providers,
    });
    await waitFor(() => expect(screen.getByRole("option", { name: "Data science" })).toBeTruthy());
    expect(screen.getByRole("option", { name: "private-box" })).toBeTruthy();
    expect((screen.getByRole("combobox", { name: "Environment" }) as HTMLSelectElement).value).toBe("private-box");
  });

  it("says the list can't be read, and Try again reads it again", async () => {
    let calls = 0;
    const client = clientListing(() => {
      calls += 1;
      if (calls === 1) throw new Error("unavailable");
      return create(EnvironmentListSchema, { entries: [DATA_SCIENCE], nextPageToken: "" });
    });
    render(
      <FetchCacheContext.Provider value={null}>
        <StigmerContext.Provider value={client}>
          <EnvironmentPicker org={ORG} value={undefined} onChange={() => {}} />
        </StigmerContext.Provider>
      </FetchCacheContext.Provider>,
    );
    expect((await screen.findByRole("alert")).textContent).toMatch(/^Couldn't read your organization's environments\./);
    expect(screen.getByRole("option", { name: "Default: none" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(screen.getByRole("option", { name: "Data science" })).toBeTruthy());
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
