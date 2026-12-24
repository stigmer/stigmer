/**
 * The version picker every place asks a version with: follow the current
 * version (empty), follow a tag (the tag), or stay on one version (its
 * hash). It reads the agent's whole history while open, so its tag and
 * version lists name every version, an old one included; a tag no version
 * holds stays shown as stored; pressing the way already chosen keeps what
 * it holds; and with no tags, Follow a tag says to tag a version first.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { create } from "@bufbuild/protobuf";
import { AgentVersionEntrySchema } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/version_pb";
import { FetchCacheContext } from "@stigmer/react-core/internal";
import { useState, type ReactNode } from "react";
import { orgWrapper } from "../../../organization/__tests__/org-fixture";
import { AgentVersionField } from "../AgentVersionPicker";

afterEach(cleanup);

const hash = (n: number) => String(n).repeat(64);

/** Versions 9 to 1, three a page; version 8 holds `stable`, version 2 `legacy` (unless `untagged`). */
function history(untagged = false) {
  const all = [9, 8, 7, 6, 5, 4, 3, 2, 1].map((n) =>
    create(AgentVersionEntrySchema, {
      versionHash: hash(n),
      number: n,
      isCurrent: n === 9,
      ...(!untagged && n === 8 ? { tag: "stable" } : {}),
      ...(!untagged && n === 2 ? { tag: "legacy" } : {}),
    }),
  );
  return vi.fn(async (req: { pageToken?: string }) => {
    const start = req.pageToken === undefined || req.pageToken === "" ? 0 : Number(req.pageToken);
    return { entries: all.slice(start, start + 3), nextPageToken: start + 3 < all.length ? String(start + 3) : "" };
  });
}

function renderField(initial = "", untagged = false, listVersions: ReturnType<typeof vi.fn> = history(untagged)) {
  const onChange = vi.fn();
  function Field() {
    const [value, setValue] = useState(initial);
    return (
      <AgentVersionField
        agentOrg="org_acme"
        agentSlug="ledger"
        value={value}
        onChange={(next) => {
          onChange(next);
          setValue(next);
        }}
      />
    );
  }
  const Org = orgWrapper({ agent: { listVersions } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <FetchCacheContext.Provider value={null}>
      <Org>{children}</Org>
    </FetchCacheContext.Provider>
  );
  render(<Field />, { wrapper });
  return { onChange };
}

const optionTexts = (select: HTMLElement) => within(select).getAllByRole("option").map((option) => option.textContent);

describe("AgentVersionPicker", () => {
  it("follows the current version by default, naming it", async () => {
    renderField();
    const current = await screen.findByRole("radio", { name: /Follow the current version/ });
    expect(current.getAttribute("aria-checked")).toBe("true");
    expect(await screen.findByText("Version 9 today. Moves with every save of the agent.")).toBeTruthy();
  });

  it("lists every tag, an old version's included, and stores the tag", async () => {
    const { onChange } = renderField();
    const follow = await screen.findByRole("radio", { name: /Follow a tag/ });
    await waitFor(() => expect((follow as HTMLInputElement).disabled).toBe(false));
    fireEvent.click(follow);
    expect(onChange).toHaveBeenLastCalledWith("stable");
    const select = screen.getByRole("combobox", { name: "Tag" });
    await waitFor(() => expect(optionTexts(select)).toEqual(["stable, on version 8", "legacy, on version 2"]));
    fireEvent.change(select, { target: { value: "legacy" } });
    expect(onChange).toHaveBeenLastCalledWith("legacy");
  });

  it("keeps the tag picked when its way is pressed again", async () => {
    const { onChange } = renderField("legacy");
    const follow = await screen.findByRole("radio", { name: /Follow a tag/ });
    await waitFor(() => expect((follow as HTMLInputElement).disabled).toBe(false));
    onChange.mockClear();
    fireEvent.click(follow);
    expect(onChange).not.toHaveBeenCalled();
    expect((screen.getByRole("combobox", { name: "Tag" }) as HTMLSelectElement).value).toBe("legacy");
  });

  it("lists every version to stay on, and stores its hash", async () => {
    const { onChange } = renderField();
    const stay = await screen.findByRole("radio", { name: /Stay on one version/ });
    await waitFor(() => expect((stay as HTMLInputElement).disabled).toBe(false));
    fireEvent.click(stay);
    expect(onChange).toHaveBeenLastCalledWith(hash(9));
    const select = screen.getByRole("combobox", { name: "Version to stay on" });
    await waitFor(() => expect(within(select).getAllByRole("option")).toHaveLength(9));
    expect(optionTexts(select)[0]).toBe("Version 9 (current)");
    expect(optionTexts(select)[1]).toBe("Version 8 · stable");
    fireEvent.change(select, { target: { value: hash(1) } });
    expect(onChange).toHaveBeenLastCalledWith(hash(1));
  });

  it("keeps a stored tag no version holds shown as it is stored", async () => {
    renderField("nightly");
    const select = await screen.findByRole("combobox", { name: "Tag" });
    await waitFor(() => expect(optionTexts(select)).toEqual(["nightly, on no version", "stable, on version 8", "legacy, on version 2"]));
  });

  it("claims no tags and offers neither a tag nor a version while the history is unread", async () => {
    renderField("", false, vi.fn(() => new Promise<never>(() => undefined)));
    const follow = await screen.findByRole("radio", { name: /Follow a tag/ });
    expect((follow as HTMLInputElement).disabled).toBe(true);
    expect((screen.getByRole("radio", { name: /Stay on one version/ }) as HTMLInputElement).disabled).toBe(true);
    expect(screen.queryByText(/no tags yet/)).toBeNull();
    expect(screen.getByRole("radio", { name: /Follow the current version/ }).getAttribute("aria-checked")).toBe("true");
  });

  it("says to tag a version first when the agent has no tags", async () => {
    renderField("", true);
    await waitFor(() => expect(screen.getByText("This agent has no tags yet. Tag a version on Versions first.")).toBeTruthy());
    expect((screen.getByRole("radio", { name: /Follow a tag/ }) as HTMLInputElement).disabled).toBe(true);
  });
});
