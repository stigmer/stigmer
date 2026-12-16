// Pins what a failed install test says of the pods that were told to stop
// and have not (kind-cluster.mjs, terminatingPods): only those pods, each
// with when it was told, how long it may take and what holds it. And that
// the section never throws: it is printed from inside a failure's handler,
// where an error of its own would replace the failure. Run via
// `npm run test:scripts`.

import assert from "node:assert/strict";
import { test } from "node:test";

import { terminatingPods, terminatingPodsSection } from "./kind-cluster.mjs";

const running = {
  metadata: { namespace: "app", name: "server" },
  spec: { nodeName: "node-1" },
};
const worker = {
  metadata: {
    namespace: "app-sandboxes",
    name: "worker",
    deletionTimestamp: "2026-12-16T11:00:00Z",
    deletionGracePeriodSeconds: 3600,
  },
  spec: { nodeName: "node-1" },
};
const held = {
  metadata: {
    namespace: "app",
    name: "held",
    deletionTimestamp: "2026-12-16T10:00:00Z",
    deletionGracePeriodSeconds: 0,
    finalizers: ["example.com/a", "example.com/b"],
  },
  spec: {},
};

test("only the pods told to stop are listed, with when, for how long and what holds them", () => {
  assert.deepEqual(terminatingPods({ items: [running, worker, held] }), [
    "app-sandboxes/worker on node-1: told to stop at 2026-12-16T10:00:00Z, may take 3600 s (until 2026-12-16T11:00:00Z), finalizers: none",
    "app/held on no node: told to stop at 2026-12-16T10:00:00Z, may take 0 s (until 2026-12-16T10:00:00Z), finalizers: example.com/a, example.com/b",
  ]);
});

test("the section has a heading when a pod is stopping, and is empty when none is", () => {
  assert.deepEqual(
    terminatingPodsSection(JSON.stringify({ items: [running, worker] })),
    [
      "--- pods told to stop that have not ---",
      ...terminatingPods({ items: [worker] }),
    ],
  );
  assert.deepEqual(
    terminatingPodsSection(JSON.stringify({ items: [running] })),
    [],
  );
});

test("a list that cannot be read prints nothing and never throws", () => {
  for (const printed of [
    undefined,
    null,
    "",
    "error: the server is gone",
    "null",
    "{}",
    JSON.stringify({
      items: [{ metadata: { deletionTimestamp: "not a date" } }],
    }),
  ]) {
    assert.deepEqual(terminatingPodsSection(printed), []);
  }
});
