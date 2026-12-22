/**
 * A listed part's standing row draws nothing for a part everyone who may
 * use the agent has: only a deleted, hidden or narrower part earns a row.
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { PartStandingRow } from "../part-rows";

afterEach(cleanup);

describe("PartStandingRow", () => {
  it("draws nothing for a part that is fine", () => {
    const { container } = render(
      <PartStandingRow
        kind="skill"
        standing={{ kind: "fine" }}
        icon={null}
        name="refunds"
      />,
    );
    expect(container.childElementCount).toBe(0);
  });

  it("names a deleted part by its kind, with what it means", () => {
    const { getByText } = render(
      <PartStandingRow
        kind="skill"
        standing={{ kind: "deleted" }}
        icon={null}
        name=""
      />,
    );
    expect(getByText("deleted skill")).toBeTruthy();
    expect(
      getByText("Deleted since it was added. Conversations run without it."),
    ).toBeTruthy();
  });
});
