/**
 * Pins how an access row names a person (stigmer/stigmer#3585): the first
 * line is the name, else the email, else the id; the second line is the
 * email only when it says something the first line did not. Someone who
 * signed up with only an email, whose name is that email, reads once, as
 * the Members page reads them; a person with a name and a different email
 * shows both. The permission gate is stubbed: its own tests prove it.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { create } from "@bufbuild/protobuf";
import {
  PrincipalAccessSchema,
  type PrincipalAccess,
} from "@stigmer/apis/ai/stigmer/iam/grant/v1/io_pb";

vi.mock("../PermissionGate.js", () => ({
  PermissionGate: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

import { AccessRow } from "../AccessRow";

function person(name: string, email: string): PrincipalAccess {
  return create(PrincipalAccessSchema, {
    principal: { kind: "identity_account", id: "ia-ada", relation: "", name, email },
  });
}

function renderRow(entry: PrincipalAccess) {
  return render(
    <ul>
      <AccessRow
        entry={entry}
        grantGate={{ kind: "agent", id: "x1" }}
        onRemove={async () => {}}
        isRemoving={false}
      />
    </ul>,
  );
}

afterEach(cleanup);

describe("AccessRow names a person once", () => {
  it("shows an email-only sign-up's email once, not as name and again beneath it", () => {
    renderRow(person("ada@acme.example", "ada@acme.example"));
    expect(screen.getAllByText("ada@acme.example")).toHaveLength(1);
  });

  it("shows a named person's name with their email beneath it", () => {
    renderRow(person("Ada Lovelace", "ada@acme.example"));
    expect(screen.getByText("Ada Lovelace")).toBeTruthy();
    expect(screen.getByText("ada@acme.example")).toBeTruthy();
  });

  it("shows the email alone when the person has no name", () => {
    renderRow(person("", "ada@acme.example"));
    expect(screen.getAllByText("ada@acme.example")).toHaveLength(1);
  });
});
