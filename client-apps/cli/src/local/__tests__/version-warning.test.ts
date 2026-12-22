// Pins the version-mismatch decision (stigmer#3919): the line appears
// only for a local stack whose server reports a different release
// version than the CLI, and the probe that asks a running server its
// version answers null, quickly and without throwing, when the server
// does not answer at all or answers too slowly. The client and launch
// tests pin where the line is shown; these pin the rule itself.

import { createServer, type Server, type Socket } from "node:net";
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
    ["an empty server version", "", "0.4.5"],
    ["an unread server version", null, "0.4.5"],
  ])("says nothing for %s", (_name, serverVersion, cliVersion) => {
    expect(versionMismatchLine(serverVersion, cliVersion)).toBeNull();
  });
});

describe("probeLocalServerVersion", () => {
  let server: Server | undefined;
  const sockets: Socket[] = [];

  afterEach(async () => {
    if (server !== undefined) {
      // The probe's dangling request holds its connection open; closing
      // the listener alone would wait for it.
      for (const socket of sockets.splice(0)) socket.destroy();
      await new Promise<void>((resolve) => server!.close(() => resolve()));
    }
    server = undefined;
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
