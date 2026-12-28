// Pins that a credential-free http:// client, the local server setup,
// can make a real request through the browser transport and sends no
// Authorization header, rather than failing inside the auth interceptor.
import { describe, expect, it } from "vitest";
import { Stigmer } from "../stigmer.js";

describe("browser transport without a credential", () => {
  it("sends a real request with no Authorization header on an http:// base URL", async () => {
    const seen: Headers[] = [];
    const fetchStub: typeof globalThis.fetch = async (_input, init) => {
      seen.push(new Headers(init?.headers));
      return new Response(new Uint8Array(), {
        status: 200,
        headers: { "content-type": "application/proto" },
      });
    };

    const stigmer = new Stigmer({
      baseUrl: "http://localhost:7234",
      transport: "connect",
      fetch: fetchStub,
    });

    await stigmer.session.create({ name: "test", org: "test-org" });

    expect(seen).toHaveLength(1);
    expect(seen[0]!.has("Authorization")).toBe(false);
  });
});
