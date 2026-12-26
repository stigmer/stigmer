// Pin selection of the upgraded server when terminating pods and
// unrelated containers with the same image still appear in the list.
import assert from "node:assert/strict";
import { test } from "node:test";
import { serverPodForImage } from "./install-operator.mjs";

test("the upgrade waits for the new server image even when an old pod is still listed", () => {
  const image = "server:smoke-2";
  const old = { metadata: {}, spec: { containers: [{ name: "server", image: "server:smoke-1" }, { name: "sidecar", image }] } };
  const current = { metadata: {}, spec: { containers: [{ name: "server", image }] } };
  const terminating = { ...current, metadata: { deletionTimestamp: "2026-12-08T16:07:53Z" } };
  assert.equal(serverPodForImage([old, terminating], image), undefined);
  assert.equal(serverPodForImage([old, terminating, current], image), current);
});
