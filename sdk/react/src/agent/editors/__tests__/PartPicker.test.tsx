/**
 * PartPicker, the search list behind the agent's Skills, Plugins and
 * Subagents editors: the search box filters as typed; each row says its line
 * and offers Add, or "On this agent" with Remove; what the agent has from
 * another organization leads the list while it matches what is typed, by
 * name or slug; a hidden row is never
 * offered; a limit holds Add and says why; while the list reads it says so,
 * and an empty or unmatched list says that; Done closes it; a refused pick
 * keeps the server's sentence.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { create } from "@bufbuild/protobuf";
import {
  SearchResultSchema,
  type SearchResult,
} from "@stigmer/apis/ai/stigmer/search/v1/io_pb";
import type { UseResourceSearchReturn } from "@stigmer/react-core";
import { PartPicker, type PartPickerProps } from "../PartPicker";

afterEach(cleanup);

const RESULTS = [
  create(SearchResultSchema, {
    id: "a",
    org: "o",
    slug: "alpha",
    name: "Alpha",
    description: "First.",
  }),
  create(SearchResultSchema, {
    id: "b",
    org: "o",
    slug: "beta",
    name: "Beta",
    description: "",
  }),
];

function search(
  overrides: Partial<UseResourceSearchReturn> = {},
): UseResourceSearchReturn {
  return {
    results: RESULTS,
    isLoading: false,
    isRefetching: false,
    error: null,
    query: "",
    setQuery: vi.fn(),
    refetch: vi.fn(),
    ...overrides,
  };
}

function renderPicker(props: Partial<PartPickerProps> = {}) {
  const onAdd = vi.fn(async () => true);
  const onRemove = vi.fn(async () => true);
  const onDone = vi.fn();
  const s = props.search ?? search();
  render(
    <PartPicker
      what="skills"
      search={s}
      isOn={(result: SearchResult) => result.id === "b"}
      onAdd={onAdd}
      onRemove={onRemove}
      busy={false}
      onDone={onDone}
      {...props}
    />,
  );
  return { onAdd, onRemove, onDone, search: s };
}

describe("PartPicker", () => {
  it("offers Add beside what the agent lacks and Remove beside what it has", async () => {
    const { onAdd, onRemove } = renderPicker();
    expect(screen.getByText("First.")).toBeTruthy();
    expect(screen.getByText("On this agent")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Add Alpha" }));
    await waitFor(() => expect(onAdd).toHaveBeenCalledWith(RESULTS[0]));
    fireEvent.click(screen.getByRole("button", { name: "Remove Beta" }));
    await waitFor(() => expect(onRemove).toHaveBeenCalledWith(RESULTS[1]));
  });

  it("leads with what the agent has from elsewhere while it matches what is typed", () => {
    const other = create(SearchResultSchema, {
      id: "g",
      org: "globex",
      slug: "ledger-rules",
      name: "globex/ledger-rules",
    });
    const isOn = (result: SearchResult) => result.id === "g";
    renderPicker({ elsewhere: [other], isOn });
    const rows = screen.getAllByRole("listitem");
    expect(rows[0]?.textContent).toContain("globex/ledger-rules");
    expect(
      screen.getByRole("button", { name: "Remove globex/ledger-rules" }),
    ).toBeTruthy();
    cleanup();

    renderPicker({
      elsewhere: [other],
      isOn,
      search: search({ query: "LEDGER" }),
    });
    expect(screen.getByText("globex/ledger-rules")).toBeTruthy();
    cleanup();
    renderPicker({
      elsewhere: [create(SearchResultSchema, { ...other, name: "Rules" })],
      isOn,
      search: search({ query: "ledger" }),
    });
    expect(screen.getByText("Rules")).toBeTruthy();
    cleanup();
    renderPicker({
      elsewhere: [other],
      isOn,
      search: search({ query: "zzz" }),
    });
    expect(screen.queryByText("globex/ledger-rules")).toBeNull();
  });

  it("searches as the person types", () => {
    const { search: s } = renderPicker();
    fireEvent.change(
      screen.getByRole("searchbox", {
        name: "Search your organization's skills",
      }),
      { target: { value: "al" } },
    );
    expect(s.setQuery).toHaveBeenCalledWith("al");
  });

  it("never offers a hidden row, and holds Add at a limit, saying why", () => {
    renderPicker({
      hide: (result) => result.id === "b",
      full: "An agent lists at most 20 subagents.",
    });
    expect(screen.queryByText("Beta")).toBeNull();
    expect(
      (screen.getByRole("button", { name: "Add Alpha" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    expect(
      screen.getByText("An agent lists at most 20 subagents."),
    ).toBeTruthy();
  });

  it("says while the list reads, when the organization has none, and when nothing matches", () => {
    renderPicker({ search: search({ results: [], isLoading: true }) });
    expect(
      screen.getByText("Reading your organization's skills…"),
    ).toBeTruthy();
    cleanup();
    renderPicker({ search: search({ results: [] }) });
    expect(
      screen.getByText("Your organization has no skills yet."),
    ).toBeTruthy();
    cleanup();
    renderPicker({ search: search({ results: [], query: "zeta " }) });
    expect(screen.getByText('No skills match "zeta".')).toBeTruthy();
  });

  it("says a save is running, and closes on Done", () => {
    const { onDone } = renderPicker({ busy: true });
    expect(screen.getByText("Saving…")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it("keeps a refused pick's sentence under the list", () => {
    renderPicker({
      trouble: { kind: "refused", message: "skill 'alpha' is private" },
    });
    expect(screen.getByText("skill 'alpha' is private")).toBeTruthy();
  });
});
