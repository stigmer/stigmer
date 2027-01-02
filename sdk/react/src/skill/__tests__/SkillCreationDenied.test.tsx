/**
 * A member who reaches the upload-skill page directly is told who uploads
 * skills, what to ask for and what an admin will need, with nothing to
 * press: only the organization's admins hold `can_create_skill`.
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { StigmerContext } from "@stigmer/react-core";
import { SkillCreationDenied } from "../SkillCreationDenied";

afterEach(cleanup);

function renderDenied(org?: string) {
  const client = { organization: { get: async () => ({ metadata: { id: "org_acme", name: "Acme" } }) } };
  const wrapper = ({ children }: { children: ReactNode }) => <StigmerContext.Provider value={client as never}>{children}</StigmerContext.Provider>;
  render(<SkillCreationDenied {...(org !== undefined ? { org } : {})} />, { wrapper });
}

describe("SkillCreationDenied", () => {
  it("names the organization's admins as who uploads, says what to ask for, and offers nothing to press", async () => {
    renderDenied("org_acme");

    expect(await screen.findByRole("heading", { name: "Only admins of Acme upload skills" })).toBeTruthy();
    expect(screen.getByText(/^Ask an admin of Acme to upload the know-how your agents need\./)).toBeTruthy();
    expect(screen.getByText("What an admin will need: a .zip that holds")).toBeTruthy();
    expect(screen.getByText(/Up to 100 MB zipped/)).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("says this organization without one named", () => {
    renderDenied();
    expect(screen.getByRole("heading", { name: "Only admins of this organization upload skills" })).toBeTruthy();
  });
});
