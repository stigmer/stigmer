// The API phase against a real composed server: this library with no
// edition unit (several organizations) and a hermetic sign-in issuer
// (each person their own token), the self-host shape of
// src/boot/__tests__/auth-enabled-composition.test.ts. The structure is
// made whole by the people the record names, and a second run finds
// everything and makes nothing. The library has no per-resource grants
// (the Enterprise and Cloud editions serve them), so the people who save
// versions of an agent Ada made are made admins of the two organizations
// first; on the cloud they are editors of that agent. The cloud's
// permission records are not here: they are proven by walking the seeded
// cloud stack.
// Domain: development tool (the sample organization).
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { once } from "node:events";
import { tmpdir } from "node:os";
import path from "node:path";

import { createClient } from "@connectrpc/connect";
import { createGrpcTransport } from "@connectrpc/connect-node";
import {
  exportJWK,
  generateKeyPair,
  SignJWT,
  type GenerateKeyPairResult,
} from "jose";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { GrantCommandController } from "@stigmer/apis/ai/stigmer/iam/grant/v1/command_pb";
import { IdentityAccountCommandController } from "@stigmer/apis/ai/stigmer/iam/identityaccount/v1/command_pb";
import { IdentityAccountQueryController } from "@stigmer/apis/ai/stigmer/iam/identityaccount/v1/query_pb";

import {
  composeServer,
  type ComposedServer,
} from "../../../src/boot/compose.js";
import { loadConfig } from "../../../src/boot/config.js";
import { createLogger } from "../../../src/boot/logger.js";
import { ensureOrgs, skillVersionsOf, versionsOf } from "../api.js";
import { checkChart } from "../check.js";
import { Signers, type FilePerson } from "../people.js";
import { PEOPLE } from "../record/agents.js";
import { SCENES } from "../scenes.js";
import { seedStructure } from "../structure.js";

const AUDIENCE = "https://api.sample.test/";

let dir: string;
let issuerServer: Server;
let issuer: string;
let privateKey: GenerateKeyPairResult["privateKey"];
let server: ComposedServer;
let signers: Signers;

async function tokenFor(
  sub: string,
  email: string,
  name: string,
): Promise<string> {
  return new SignJWT({ email, name })
    .setProtectedHeader({ alg: "RS256", kid: "sample" })
    .setIssuer(issuer)
    .setAudience(AUDIENCE)
    .setSubject(sub)
    .setIssuedAt()
    .setExpirationTime("30m")
    .sign(privateKey);
}

beforeAll(async () => {
  const keys = await generateKeyPair("RS256");
  privateKey = keys.privateKey;
  const jwk = {
    ...(await exportJWK(keys.publicKey)),
    kid: "sample",
    alg: "RS256",
  };
  issuerServer = createServer((req, res) => {
    res.setHeader("content-type", "application/json");
    if (req.url === "/.well-known/openid-configuration") {
      res.end(
        JSON.stringify({
          issuer,
          jwks_uri: `${issuer}/jwks`,
          userinfo_endpoint: `${issuer}/userinfo`,
        }),
      );
    } else if (req.url === "/jwks") {
      res.end(JSON.stringify({ keys: [jwk] }));
    } else if (req.url === "/userinfo") {
      const payload = (req.headers.authorization ?? "").split(".")[1] ?? "";
      const claims = JSON.parse(
        Buffer.from(payload, "base64url").toString("utf8"),
      ) as { sub?: string; email?: string; name?: string };
      res.end(
        JSON.stringify({
          sub: claims.sub,
          email: claims.email,
          email_verified: true,
          name: claims.name,
        }),
      );
    } else {
      res.statusCode = 404;
      res.end();
    }
  });
  issuerServer.listen(0, "127.0.0.1");
  await once(issuerServer, "listening");
  const address = issuerServer.address();
  if (address === null || typeof address === "string")
    throw new Error("the issuer bound no port");
  issuer = `http://127.0.0.1:${address.port}`;

  dir = mkdtempSync(path.join(tmpdir(), "sample-org-"));
  server = await composeServer({
    config: loadConfig({
      STIGMER_MODEL_REGISTRY_REFRESH: "off",
      TEMPORAL_HOST_PORT: "127.0.0.1:1",
      DB_PATH: path.join(dir, "stigmer.db"),
      STORAGE_PATH: path.join(dir, "storage"),
      ARTIFACT_LOCAL_BASE_PATH: path.join(dir, "artifacts"),
      STIGMER_OIDC_ISSUER: issuer,
      STIGMER_OIDC_AUDIENCE: AUDIENCE,
    }),
    logger: createLogger({
      level: "error",
      pretty: false,
      write: () => undefined,
    }),
    portOverride: 0,
    host: "127.0.0.1",
  });
  const port = await server.start();
  const api = `http://127.0.0.1:${port}`;

  const people: Record<string, FilePerson> = {};
  for (const [key, person] of Object.entries(PEOPLE)) {
    const email = `${person.local}@sample.example`;
    const token = await tokenFor(`sample|${key}`, email, person.name || key);
    const transport = createGrpcTransport({
      baseUrl: api,
      interceptors: [
        (next) => (request) => (
          request.header.set("authorization", `Bearer ${token}`),
          next(request)
        ),
      ],
    });
    await createClient(
      IdentityAccountCommandController,
      transport,
    ).provisionMyAccount({});
    people[key] = { email, token };
  }
  signers = new Signers({
    api,
    fixtures: "",
    providerKeys: { anthropic: "sk-ant-sample", openai: "sk-sample" },
    people,
  });
}, 120_000);

afterAll(async () => {
  await server?.shutdown();
  issuerServer?.close();
  if (dir !== undefined) rmSync(dir, { recursive: true, force: true });
});

describe("the sample organization's structure through the API", () => {
  it("makes every organization and agent as their makers, and a second run makes nothing", async () => {
    const orgs = await ensureOrgs(signers, () => undefined);
    for (const org of ["acme", "acme-lab"]) {
      for (const who of ["grace", "katherine", "build", "deploy"]) {
        await signers.as("ada", GrantCommandController).create({
          principal: {
            kind: "identity_account",
            id:
              (await signers.as(who, IdentityAccountQueryController).whoAmI({}))
                .metadata?.id ?? "",
          },
          relation: "admin",
          resource: { kind: "organization", id: orgs[org] ?? "" },
        });
      }
    }
    const said: string[] = [];
    const made = await seedStructure(signers, (line) => said.push(line));
    expect(Object.keys(made.orgs).sort()).toEqual([
      "acme",
      "acme-lab",
      "acme-new",
      "globex",
    ]);
    for (const scene of SCENES)
      expect(made.agents[`${scene.org}/${scene.slug}`]).toMatch(/.+/);
    expect(made.hashes["acme/ledger-reviewer"]).toHaveLength(8);
    expect(made.hashes["acme-lab/invoice-matcher"]).toHaveLength(60);

    const ledger = await versionsOf(
      signers,
      "ada",
      made.orgs.acme ?? "",
      "ledger-reviewer",
    );
    const makers = ledger.map((v) => v.appliedBy?.id ?? "");
    expect(new Set(makers).size).toBeGreaterThan(1);

    // chart-of-accounts as drawn: three versions by two people, its three users each their own way.
    const chart = await skillVersionsOf(
      signers,
      "ada",
      made.orgs.acme ?? "",
      "chart-of-accounts",
    );
    expect(chart.map((v) => v.number)).toEqual([1, 2, 3]);
    expect(new Set(chart.map((v) => v.pushedBy?.id ?? "")).size).toBe(2);
    expect(made.hashes["acme/support-triage"]).toHaveLength(2);
    expect(made.hashes["acme/month-end-close"]).toHaveLength(2);
    expect(made.hashes["globex/globex-controller"]).toHaveLength(1);
    const checked: string[] = [];
    expect(
      await checkChart(signers, made, (line) => checked.push(line)),
      checked.join("\n"),
    ).toBe(0);

    const again: string[] = [];
    const second = await seedStructure(signers, (line) => again.push(line));
    // The only line a second run prints is what this server does not keep.
    expect(again.filter((line) => !line.startsWith("this server"))).toEqual([]);
    expect(second.hashes).toEqual(made.hashes);
    expect(second.skills).toEqual(made.skills);
  }, 600_000);
});
