// Pins what a failed install test says of the pods that were told to stop
// and have not (kind-cluster.mjs, terminatingPods): only those pods, each
// with when it was told, how long it may take and what holds it. And that
// the section never throws: it is printed from inside a failure's handler,
// where an error of its own would replace the failure. Also pins that a
// cluster the test creates pulls Docker Hub's images through Google's copy
// first, in every node, once the cluster exists, that start fails at once
// when that cannot be done, and that a cluster the caller names is left as
// found (#3872), with stand-in kind and docker commands that record what
// they are given. Run via `npm run test:scripts`.

import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { test } from "node:test";

import { createKindCluster, DOCKER_HUB_MIRROR_HOSTS, terminatingPods, terminatingPodsSection } from "./kind-cluster.mjs";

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

/**
 * Stand-in kind and docker commands first on PATH for one call of `body`:
 * each appends its arguments to `calls` as one line, `kind get nodes` lists
 * `nodes`, and a `docker exec -i <node> cp /dev/stdin <path>` keeps what it
 * was given in `<node>.stdin`, or exits 1 when `refuseWrite` is set.
 */
async function withStandIns(body, { nodes = ["test-control-plane", "test-worker"], refuseWrite = false } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "kind-cluster-test-"));
  const calls = join(dir, "calls");
  writeFileSync(
    join(dir, "kind"),
    `#!/bin/sh\necho "kind $*" >> "${calls}"\nif [ "$1 $2" = "get nodes" ]; then printf '${nodes.map((node) => `${node}\\n`).join("")}'; fi\n`,
  );
  writeFileSync(
    join(dir, "docker"),
    `#!/bin/sh\necho "docker $*" >> "${calls}"\nif [ "$2" = "-i" ]; then ${refuseWrite ? "cat > /dev/null; exit 1" : `cat > "${dir}/$3.stdin"`}; fi\n`,
  );
  chmodSync(join(dir, "kind"), 0o755);
  chmodSync(join(dir, "docker"), 0o755);
  const path = process.env.PATH;
  process.env.PATH = `${dir}:${path}`;
  try {
    await body({
      calls: () => (existsSync(calls) ? readFileSync(calls, "utf8").trimEnd().split("\n") : []),
      stdin: (node) => readFileSync(join(dir, `${node}.stdin`), "utf8"),
    });
  } finally {
    process.env.PATH = path;
    rmSync(dir, { recursive: true, force: true });
  }
}

test("a created cluster's every node pulls Docker Hub's images from Google's copy first, written once the cluster exists", async () => {
  await withStandIns(async ({ calls, stdin }) => {
    const logged = [];
    const cluster = createKindCluster({ prefix: "mirror-test", log: (line) => logged.push(line) });
    try {
      await cluster.start();
      const certs = "/etc/containerd/certs.d/docker.io";
      const made = calls();
      assert.match(made[0], new RegExp(`^kind create cluster --name ${cluster.name} `), "the cluster is created first");
      assert.deepEqual(made.slice(1), [
        `kind get nodes --name ${cluster.name}`,
        `docker exec test-control-plane mkdir -p ${certs}`,
        `docker exec -i test-control-plane cp /dev/stdin ${certs}/hosts.toml`,
        `docker exec test-worker mkdir -p ${certs}`,
        `docker exec -i test-worker cp /dev/stdin ${certs}/hosts.toml`,
      ]);
      for (const node of ["test-control-plane", "test-worker"]) {
        assert.equal(
          stdin(node),
          'server = "https://registry-1.docker.io"\n\n[host."https://mirror.gcr.io"]\n  capabilities = ["pull", "resolve"]\n',
          `${node}: the mirror is the host asked first, Docker Hub the server fallen back to`,
        );
      }
      assert.equal(stdin("test-worker"), DOCKER_HUB_MIRROR_HOSTS);
      assert.deepEqual(logged, [
        `kind create cluster ${cluster.name}`,
        "Docker Hub's images pulled through mirror.gcr.io first, Docker Hub second, on test-control-plane, test-worker",
      ]);
    } finally {
      await cluster.stop();
    }
  });
});

test("a cluster the caller names is left as found: start runs no command", async () => {
  await withStandIns(async ({ calls }) => {
    const cluster = createKindCluster({ existing: "theirs", log: () => {} });
    await cluster.start();
    await cluster.stop();
    assert.deepEqual(calls(), []);
  });
});

test("start fails at once when kind lists no nodes, or a node refuses the hosts file", async () => {
  await withStandIns(
    async () => {
      const cluster = createKindCluster({ prefix: "mirror-test", log: () => {} });
      try {
        await assert.rejects(cluster.start(), new RegExp(`kind lists no nodes for the cluster ${cluster.name} it just created`));
      } finally {
        await cluster.stop();
      }
    },
    { nodes: [] },
  );
  await withStandIns(
    async ({ calls }) => {
      const cluster = createKindCluster({ prefix: "mirror-test", log: () => {} });
      try {
        await assert.rejects(cluster.start(), /Command failed: docker exec -i test-control-plane cp \/dev\/stdin/);
        assert.ok(!calls().some((line) => line.includes("test-worker")), "no node after the refusing one is written");
      } finally {
        await cluster.stop();
      }
    },
    { refuseWrite: true },
  );
});
