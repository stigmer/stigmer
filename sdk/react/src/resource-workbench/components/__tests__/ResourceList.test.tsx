/**
 * Pins the workbench list's row: each row is the `row` group a row's own act
 * reads to show while the row is pointed at (the agents list's Start
 * session), and a press on a control inside a row is that control's, not the
 * row's open.
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

import { ResourceList } from "../ResourceList.js";
import { ROW_GROUP } from "../../../internal/quiet-reveal.js";

afterEach(cleanup);

const ITEMS = [{ id: "agt_1", name: "Triage" }];

describe("ResourceList", () => {
  it("marks each row the row group", () => {
    render(<ResourceList items={ITEMS} renderRow={(item) => item.name} />);

    expect(screen.getByRole("listitem").className.split(" ")).toContain(ROW_GROUP);
  });

  it("opens a row on a press, but not on a button inside it", () => {
    const opened: string[] = [];
    render(
      <ResourceList
        items={ITEMS}
        renderRow={(item) => (
          <>
            {item.name}
            <button type="button">Start session</button>
          </>
        )}
        onRowClick={(item) => opened.push(item.id)}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Start session" }));
    expect(opened).toEqual([]);
    fireEvent.click(screen.getByText("Triage"));
    expect(opened).toEqual(["agt_1"]);
  });
});
