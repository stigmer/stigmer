// Pins the version-mismatch decision (stigmer#3919): the line appears
// only for a local stack whose server reports a different release
// version than the CLI, and the probe that asks a running server its
// version answers null, quickly and without throwing, when the server
// does not answer at all or answers too slowly. The client and launch
// tests pin where the line is shown; these pin the rule itself.

import { createServer as createHttp2Server, type Http2Server, type ServerHttp2Session } from "node:http2";
import { createServer, type AddressInfo, type Server, type Socket } from "node:net";
import { create } from "@bufbuild/protobuf";
import type { ConnectRouter } from "@connectrpc/connect";
import { connectNodeAdapter } from "@connectrpc/connect-node";
import {
  GetServerInfoOutputSchema,
  PlatformQueryController,
  ServerEdition,
} from "@stigmer/apis/ai/stigmer/platform/v1/server_info_pb";
import { afterEach, describe, expect, it } from "vitest";
import { freePort } from "../../__test-utils__/ports.js";
import { SERVER_PORT } from "../constants.js";
import { isLocalStackAddress, probeLocalServerVersion, versionMismatchLine } from "../version-warning.js";

describe("isLocalStackAddress", () => {
  it.each([
    ["localhost:" + SERVER_PORT, undefined, true],
    ["127.0.0.1:" + SERVER_PORT, "environment", true],
    ["localhost:" + SERVER_PORT, "local", true],
    ["api.stigmer.ai:443", "cloud", false],
    ["stigmer.acme.internal:" + SERVER_PORT, "selfhost", false],
    ["10.0.0.5:" + SERVER_PORT, "environment", false],
  ])("%s from %s is local: %s", (address, source, local) => {
    expect(isLocalStackAddress(address, source)).toBe(local);
  });
});

describe("versionMismatchLine", () => {
  it("names both versions and the restart command when they differ", () => {
    expect(versionMismatchLine("0.4.4", "0.4.5")).toBe(
      "The local Stigmer server is 0.4.4 and this CLI is 0.4.5. Restart it to upgrade: stigmer down && stigmer up",
    );
  });

  it.each([
    ["the same version", "0.4.5", "0.4.5"],
    ["a development CLI build", "0.4.4", "0.0.0-dev"],
    ["a development server build", "0.0.0-dev", "0.4.5"],
    ["a server run from a build, reporting bare dev", "dev", "0.4.5"],
    ["a dev-channel server build", "0.4.4-dev.20261222120000", "0.4.5"],
    ["a dev-channel CLI build", "0.4.4", "0.4.5-dev.20261222120000"],
    ["a version carrying control characters", "0.4.4\u001b[2K", "0.4.5"],
    ["an empty server version", "", "0.4.5"],
    ["an unread server version", null, "0.4.5"],
  ])("says nothing for %s", (_name, serverVersion, cliVersion) => {
    expect(versionMismatchLine(serverVersion, cliVersion)).toBeNull();
  });
});

describe("probeLocalServerVersion", () => {
  let server: Server | undefined;
  let backend: Http2Server | undefined;
  const sessions = new Set<ServerHttp2Session>();
  const sockets: Socket[] = [];

  afterEach(async () => {
    if (backend !== undefined) {
      for (const session of sessions) session.destroy();
      sessions.clear();
      await new Promise<void>((resolve) => backend!.close(() => resolve()));
      backend = undefined;
    }
    if (server !== undefined) {
      // The probe's dangling request holds its connection open; closing
      // the listener alone would wait for it.
      for (const socket of sockets.splice(0)) socket.destroy();
      await new Promise<void>((resolve) => server!.close(() => resolve()));
    }
    server = undefined;
  });

  it("reads the version from a server that answers getServerInfo over real HTTP", async () => {
    const routes = (router: ConnectRouter) => {
      router.service(PlatformQueryController, {
        getServerInfo: () =>
          create(GetServerInfoOutputSchema, { edition: ServerEdition.oss, version: "0.4.4" }),
      });
    };
    backend = createHttp2Server(connectNodeAdapter({ routes }));
    backend.on("session", (session) => {
      sessions.add(session);
      session.on("close", () => sessions.delete(session));
    });
    await new Promise<void>((resolve) => backend!.listen(0, "127.0.0.1", resolve));
    const port = (backend.address() as AddressInfo).port;

    expect(await probeLocalServerVersion(1_000, port)).toBe("0.4.4");
  });

  it("answers null when nothing listens on the port", async () => {
    expect(await probeLocalServerVersion(1_000, await freePort())).toBeNull();
  });

  it("answers null within the timeout when the server never replies", async () => {
    server = createServer((socket) => sockets.push(socket));
    await new Promise<void>((resolve) => server!.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    const port = typeof address === "object" && address !== null ? address.port : 0;

    const started = Date.now();
    expect(await probeLocalServerVersion(100, port)).toBeNull();
    expect(Date.now() - started).toBeLessThan(1_000);
  });
});
