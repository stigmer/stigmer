/**
 * OrgSlugText reads an organization's slug from the id a row holds, and
 * draws nothing for an organization the person can't name: an id is never
 * text a person reads.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { OrgSlugText } from "../OrgSlugText";
import { GLOBEX_ID, orgWrapper } from "./org-fixture";

afterEach(cleanup);
beforeEach(() => localStorage.clear());

describe("OrgSlugText", () => {
  it("shows the slug of an organization the person can name, and nothing for any other", async () => {
    render(
      <p data-testid="orgs">
        <OrgSlugText orgId={GLOBEX_ID} />
        <OrgSlugText orgId="org_01jzzzzzzzzzzzzzzzzzzzzzzz" />
      </p>,
      { wrapper: orgWrapper() },
    );

    expect(await screen.findByText("globex")).toBeTruthy();
    expect(screen.getByTestId("orgs").textContent).toBe("globex");
  });
});
