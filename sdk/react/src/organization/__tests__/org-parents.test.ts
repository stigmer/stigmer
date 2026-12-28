/**
 * Pins how a person's organizations name the parent above theirs
 * (`org-parents.ts`): by the parent's id and by its slug, from the parent
 * the server filled on a child's read; nothing for an organization none of
 * theirs is a child of, for a read with no parent filled (a server from
 * before it), and for no organizations or an empty key.
 */
import { describe, expect, it } from "vitest";
import { create } from "@bufbuild/protobuf";
import { OrganizationSchema } from "@stigmer/apis/ai/stigmer/tenancy/organization/v1/api_pb";
import { parentBySlug, parentOf } from "../org-parents";

const GLOBEX = create(OrganizationSchema, {
  metadata: { id: "org_globex", slug: "globex", name: "Globex" },
  spec: { parentOrg: "org_acme" },
  status: { parent: { slug: "acme", name: "Acme" } },
});
const UNFILLED = create(OrganizationSchema, { metadata: { id: "org_initech", slug: "initech" }, spec: { parentOrg: "org_umbrella" } });

describe("parentOf", () => {
  it("names the parent a child organization's read carries, by its id", () => {
    expect(parentOf([UNFILLED, GLOBEX], "org_acme")).toEqual({ id: "org_acme", slug: "acme", name: "Acme" });
  });

  it("names nothing it wasn't told: another id, a read with no parent filled, no organizations, no id", () => {
    expect(parentOf([GLOBEX], "org_other")).toBeUndefined();
    expect(parentOf([UNFILLED], "org_umbrella")).toBeUndefined();
    expect(parentOf(undefined, "org_acme")).toBeUndefined();
    expect(parentOf([GLOBEX], "")).toBeUndefined();
  });
});

describe("parentBySlug", () => {
  it("names the parent by its slug, with the id the child stores", () => {
    expect(parentBySlug([UNFILLED, GLOBEX], "acme")).toEqual({ id: "org_acme", slug: "acme", name: "Acme" });
  });

  it("names nothing for another slug, no organizations, or no slug", () => {
    expect(parentBySlug([GLOBEX], "initech")).toBeUndefined();
    expect(parentBySlug(undefined, "acme")).toBeUndefined();
    expect(parentBySlug([GLOBEX], "")).toBeUndefined();
  });
});
