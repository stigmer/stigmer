/**
 * Pins the desktop skill page's open file in the router's own address: the
 * file and lines the location names are read from it, follow it when it
 * changes, and are written back in place (the history keeps one entry).
 */
import { describe, expect, it } from "vitest";
import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter, useLocation, useNavigate } from "react-router-dom";
import { useSkillFileAddress } from "../useSkillFileAddress";

function hostAt(entry: string) {
  return ({ children }: { children: ReactNode }) => <MemoryRouter initialEntries={[entry]}>{children}</MemoryRouter>;
}

function useHost() {
  return { address: useSkillFileAddress(), location: useLocation(), navigate: useNavigate() };
}

describe("desktop useSkillFileAddress", () => {
  it("reads the file and lines the location names", () => {
    const { result } = renderHook(useHost, { wrapper: hostAt("/library/skills/acme/triage?file=references%2Faccounts.csv#L2-L3") });
    expect(result.current.address.openFile).toEqual({ path: "references/accounts.csv", lines: { from: 2, to: 3 } });
  });

  it("names no file on the bare page", () => {
    const { result } = renderHook(useHost, { wrapper: hostAt("/library/skills/acme/triage") });
    expect(result.current.address.openFile).toBeUndefined();
  });

  it("writes a new file and lines back in place, keeping the page's other query", () => {
    const { result } = renderHook(useHost, { wrapper: hostAt("/library/skills/acme/triage?tab=overview") });
    act(() => result.current.address.onOpenFileChange({ path: "SKILL.md", lines: { from: 7, to: 7 } }));
    expect(result.current.location.pathname).toBe("/library/skills/acme/triage");
    expect(new URLSearchParams(result.current.location.search).get("tab")).toBe("overview");
    expect(result.current.address.openFile).toEqual({ path: "SKILL.md", lines: { from: 7, to: 7 } });
    expect(result.current.location.hash).toBe("#L7");
  });

  it("follows a navigation to other lines on the same page", () => {
    const { result } = renderHook(useHost, { wrapper: hostAt("/library/skills/acme/triage?file=SKILL.md") });
    act(() => result.current.navigate("/library/skills/acme/triage?file=SKILL.md#L4-L5"));
    expect(result.current.address.openFile).toEqual({ path: "SKILL.md", lines: { from: 4, to: 5 } });
  });
});
