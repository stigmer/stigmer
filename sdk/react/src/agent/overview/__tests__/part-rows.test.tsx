/**
 * A listed part's standing row draws nothing for a part everyone who may
 * use the agent has: only a deleted, hidden or narrower part earns a row.
 * A deleted reference is gone from the first draw, before any read answers.
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { create } from "@bufbuild/protobuf";
import { ApiResourceReferenceSchema } from "@stigmer/apis/ai/stigmer/commons/apiresource/io_pb";
import type { Skill } from "@stigmer/apis/ai/stigmer/agentic/skill/v1/api_pb";
import { PartStandingRow, readOf, standingOf } from "../part-rows";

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

describe("readOf", () => {
  it("says a deleted reference is deleted before any read answers, so its row never links to an empty slug", () => {
    const deleted = create(ApiResourceReferenceSchema, { org: "org_1", slug: "", id: "skl_gone" });
    const live = create(ApiResourceReferenceSchema, { org: "org_1", slug: "refunds" });
    expect(readOf([], deleted)).toEqual({ state: "deleted", ref: deleted });
    expect(standingOf(readOf<Skill>([], deleted), undefined, true)).toEqual({ kind: "deleted" });
    expect(readOf([], live)).toBeUndefined();
  });
});
