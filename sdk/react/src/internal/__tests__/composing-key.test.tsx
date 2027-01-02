/**
 * Enter and Escape while an input method composes a word (日本語, 中文)
 * belong to the input method, in every field that acts on them: the chat
 * box, a staff reply, the people, model and time zone pickers, and the
 * inline text editors. Each case presses the key as Chrome and Firefox
 * report it (`isComposing`), as Safari reports the Enter that ends a
 * composition (`isComposing: false`, key code 229), and with `isComposing`
 * alone, then presses the plain key, which still acts.
 */
import { create } from "@bufbuild/protobuf";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { ApiResourceRefViewSchema, PrincipalAccessSchema } from "@stigmer/apis/ai/stigmer/iam/grant/v1/io_pb";
import type { Stigmer } from "@stigmer/client";
import { StigmerContext } from "@stigmer/react-core";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { noMyVaultClient } from "../../__tests__/helpers/no-my-vault";

const person = vi.hoisted(() => ({ current: [] as unknown[] }));
vi.mock("../../grant/useResourceAccess.js", () => ({
  useResourceAccess: () => ({ members: person.current, isLoading: false, isRefetching: false, error: null, refetch: () => {} }),
}));
vi.mock("../../team/useTeamList.js", () => ({
  useTeamList: () => ({ teams: [], isLoading: false, error: null }),
}));

import { SessionComposer } from "../../composer/SessionComposer";
import { ConversationComposer } from "../../conversation/ConversationComposer";
import { PrincipalPicker } from "../../grant/PrincipalPicker";
import { InlineEditText } from "../../inline-edit/InlineEditText";
import { InlineEditTextarea } from "../../inline-edit/InlineEditTextarea";
import { ModelRegistryContext } from "../../models/ModelRegistryContext";
import { ModelSelector } from "../../models/ModelSelector";
import { REGISTRY } from "../../models/__tests__/readiness-fixture";
import { TimeZoneField } from "../../routine/TimeZoneField";

const COMPOSING = [
  ["as Chrome and Firefox report it", { isComposing: true, keyCode: 229 }],
  ["as Safari reports it", { isComposing: false, keyCode: 229 }],
  ["with isComposing alone", { isComposing: true, keyCode: 13 }],
] as const;

const WORD = "日本語で";

function renderSessionComposer(props: Partial<React.ComponentProps<typeof SessionComposer>> = {}) {
  const onSubmit = vi.fn();
  const client = {
    file: { uploadFile: vi.fn(), delete: vi.fn() },
    vault: noMyVaultClient(),
    config: { baseUrl: "http://localhost:8080" },
  } as unknown as Stigmer;
  render(
    <StigmerContext.Provider value={client}>
      <ModelRegistryContext.Provider value={{ models: [], isLoading: false, error: null, refetch: vi.fn() }}>
        <SessionComposer onSubmit={onSubmit} {...props} />
      </ModelRegistryContext.Provider>
    </StigmerContext.Provider>,
  );
  return onSubmit;
}

beforeAll(() => {
  if (!("ResizeObserver" in globalThis)) {
    (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
  }
});

afterEach(() => {
  cleanup();
  person.current = [];
});

describe.each(COMPOSING)("a key press inside a composition, %s", (_, composing) => {
  it("keeps the chat box's message", () => {
    const onSubmit = renderSessionComposer();
    const box = screen.getByRole<HTMLTextAreaElement>("textbox");
    fireEvent.change(box, { target: { value: WORD } });

    fireEvent.keyDown(box, { key: "Enter", ...composing });
    expect(onSubmit).not.toHaveBeenCalled();
    expect(box.value).toBe(WORD);

    fireEvent.keyDown(box, { key: "Enter", keyCode: 13 });
    expect(onSubmit).toHaveBeenCalledOnce();
  });

  it("keeps the chat box in editing mode on Escape", () => {
    const onCancelEdit = vi.fn();
    renderSessionComposer({ isEditing: true, onCancelEdit });
    const box = screen.getByRole("textbox");

    fireEvent.keyDown(box, { key: "Escape", ...composing });
    expect(onCancelEdit).not.toHaveBeenCalled();

    fireEvent.keyDown(box, { key: "Escape", keyCode: 27 });
    expect(onCancelEdit).toHaveBeenCalledOnce();
  });

  it("keeps a staff reply", () => {
    const onSend = vi.fn().mockReturnValue(new Promise(() => {}));
    render(<ConversationComposer onSend={onSend} isSending={false} onOpenTemplatePicker={() => {}} disabledReason={null} />);
    const box = screen.getByRole("textbox");
    fireEvent.change(box, { target: { value: WORD } });

    fireEvent.keyDown(box, { key: "Enter", ...composing });
    expect(onSend).not.toHaveBeenCalled();

    fireEvent.keyDown(box, { key: "Enter", keyCode: 13 });
    expect(onSend).toHaveBeenCalledOnce();
  });

  it("picks no one in the people picker", () => {
    person.current = [
      create(PrincipalAccessSchema, {
        principal: create(ApiResourceRefViewSchema, { kind: "identity_account", id: "ida_1", name: "田中 花子", email: "hanako@example.com" }),
      }),
    ];
    const onChange = vi.fn();
    render(<PrincipalPicker org="acme" value={null} onChange={onChange} />);
    const search = screen.getByRole("combobox");
    fireEvent.change(search, { target: { value: "田" } });

    fireEvent.keyDown(search, { key: "Enter", ...composing });
    expect(onChange).not.toHaveBeenCalled();

    fireEvent.keyDown(search, { key: "Enter", keyCode: 13 });
    expect(onChange).toHaveBeenCalledOnce();
  });

  it("saves nothing in the inline text editor", () => {
    const onSave = vi.fn().mockResolvedValue(true);
    render(<InlineEditText value="Digest" onSave={onSave} />);
    fireEvent.click(screen.getByRole("button", { name: "Digest" }));
    const field = screen.getByRole("textbox");
    fireEvent.change(field, { target: { value: WORD } });

    fireEvent.keyDown(field, { key: "Enter", ...composing });
    expect(onSave).not.toHaveBeenCalled();

    fireEvent.keyDown(field, { key: "Enter", keyCode: 13 });
    expect(onSave).toHaveBeenCalledWith(WORD);
  });

  it("picks no model and keeps the model list open", async () => {
    const onValueChange = vi.fn();
    render(
      <ModelRegistryContext.Provider value={REGISTRY}>
        <ModelSelector value={undefined} onValueChange={onValueChange} harness="stigmer" />
      </ModelRegistryContext.Provider>,
    );
    fireEvent.click(screen.getAllByRole("button")[0]!);
    const search = await screen.findByRole("searchbox", { name: "Search models" });
    fireEvent.change(search, { target: { value: "gpt" } });

    fireEvent.compositionStart(search);
    fireEvent.keyDown(search, { key: "Enter", ...composing });
    fireEvent.keyDown(search, { key: "Escape", ...composing });
    fireEvent.compositionEnd(search);
    expect(onValueChange).not.toHaveBeenCalled();
    expect(screen.queryByRole("searchbox", { name: "Search models" })).not.toBeNull();

    fireEvent.keyDown(search, { key: "Enter", keyCode: 13 });
    expect(onValueChange).toHaveBeenCalledOnce();
  });

  it("picks no time zone and keeps the zone list open", () => {
    const onChange = vi.fn();
    render(<TimeZoneField value="UTC" onChange={onChange} />);
    const input = screen.getByRole("combobox", { name: "Time zone" });
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "tokyo" } });

    fireEvent.keyDown(input, { key: "Enter", ...composing });
    fireEvent.keyDown(input, { key: "Escape", ...composing });
    expect(onChange).not.toHaveBeenCalled();
    expect(input.getAttribute("aria-expanded")).toBe("true");

    fireEvent.keyDown(input, { key: "Enter", keyCode: 13 });
    expect(onChange).toHaveBeenCalledWith("Asia/Tokyo");
  });

  it("neither saves nor drops the text in the inline text area", () => {
    const onSave = vi.fn().mockResolvedValue(true);
    render(<InlineEditTextarea value="Digest" onSave={onSave} />);
    fireEvent.click(screen.getByRole("button"));
    const field = screen.getByRole<HTMLTextAreaElement>("textbox");
    fireEvent.change(field, { target: { value: WORD } });

    fireEvent.keyDown(field, { key: "Enter", ctrlKey: true, ...composing });
    fireEvent.keyDown(field, { key: "Escape", ...composing });
    expect(onSave).not.toHaveBeenCalled();
    expect(screen.getByRole<HTMLTextAreaElement>("textbox").value).toBe(WORD);

    fireEvent.keyDown(field, { key: "Enter", ctrlKey: true, keyCode: 13 });
    expect(onSave).toHaveBeenCalledWith(WORD);
  });
});
