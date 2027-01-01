/**
 * Pins the desktop skill page's comparison in the router's own address: the
 * versions `?compare=` names are read from it; opening or closing a
 * comparison is a step in the history and starts the file over, and picking
 * other versions replaces the step and keeps the file.
 */
import { describe, expect, it } from "vitest";
import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter, useLocation, useNavigate, useNavigationType } from "react-router-dom";
import { useSkillCompareAddress } from "../useSkillCompareAddress";

function hostAt(entry: string) {
  return ({ children }: { children: ReactNode }) => <MemoryRouter initialEntries={[entry]}>{children}</MemoryRouter>;
}

function useHost() {
  return { address: useSkillCompareAddress(), location: useLocation(), navigate: useNavigate(), type: useNavigationType() };
}

describe("desktop useSkillCompareAddress", () => {
  it("reads the versions the location names, and none on the bare page", () => {
    expect(renderHook(useHost, { wrapper: hostAt("/library/skills/acme/triage?compare=2..3") }).result.current.address.compare).toEqual({ from: "2", to: "3" });
    expect(renderHook(useHost, { wrapper: hostAt("/library/skills/acme/triage") }).result.current.address.compare).toBeNull();
  });

  it("opens a comparison as a step in the history, starting the file over", () => {
    const { result } = renderHook(useHost, { wrapper: hostAt("/library/skills/acme/triage?file=SKILL.md") });
    act(() => result.current.address.onCompareChange({ from: "1", to: "2" }));
    expect(result.current.location.search).toBe("?compare=1..2");
    expect(result.current.type).toBe("PUSH");
  });

  it("replaces the step for other versions, keeping the file, and closes as a step", () => {
    const { result } = renderHook(useHost, { wrapper: hostAt("/library/skills/acme/triage?compare=1..2&file=SKILL.md") });
    act(() => result.current.address.onCompareChange({ from: "1", to: "3" }));
    expect(result.current.location.search).toBe("?compare=1..3&file=SKILL.md");
    expect(result.current.type).toBe("REPLACE");
    act(() => result.current.address.onCompareChange(null));
    expect(result.current.location.search).toBe("");
    expect(result.current.type).toBe("PUSH");
  });
});
