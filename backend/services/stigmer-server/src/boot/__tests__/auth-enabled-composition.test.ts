/**
 * Pins the auth-enabled modeled state end to end
 * through the REAL stack: a composed server with STIGMER_OIDC_ISSUER
 * pointing at a hermetic local issuer, real RS256 tokens, real gRPC.
 *
 * The full credential loop this proves is the multi-user self-host story:
 *   1. tokenless requests are UNAUTHENTICATED "authentication token
 *      missing" (wire contract copy) — except is_public methods (getServerInfo)
 *      and the gRPC health service by name (a Kubernetes grpc probe;
 *      stigmer#974);
 *   2. an OIDC access token authenticates; the caller's sub becomes the
 *      audit identity on resources it creates;
 *   3. an API key minted over that OIDC session authenticates as its
 *      owning user (the runner's credential lane — the runner
 *      presents exactly such a key via STIGMER_TOKEN);
 *   4. deleting the key revokes it on the very next request;
 *   5. garbage credentials keep the unclaimed-token rejection;
 *   6. the identity-account arms: an unprovisioned subject is
 *      idp-shaped (whoAmI NOT_FOUND, writes stamped with the raw sub);
 *      provisionMyAccount creates the account under the derived id with
 *      the issuer's userinfo profile; from then on the verifier resolves
 *      the subject to the account id and API keys minted before OR after
 *      provisioning answer whoAmI with the owner's account; no operator
 *      account exists under the posture;
 *   7. (stigmer/stigmer#1226, #1765) a provider that keeps profile claims
 *      out of its access tokens (Auth0's default) still has every write
 *      name the person: the account row, filled from userinfo at
 *      provisioning, names the caller on the OIDC lane and through a key
 *      minted from that session; and once that account is deleted, its
 *      key is refused on the very next request;
 *   8. the console the server serves is
 *      told the posture through /config.json — the issuer and audience
 *      this composition runs under, with the console client id the
 *      operator did NOT register here left empty — and the composition
 *      root WARNs at wiring time that the served console cannot sign in
 *      — the STIGMER_OAUTH_REDIRECT_URI precedent. Proven through
 *      compose.ts with STIGMER_CONSOLE_DIR at a fixture export, not
 *      through the lane alone (handler.test.ts covers that);
 *   9. an installed app is told, before sign-in, how to sign in:
 *      getServerInfo's native_sign_in carries this composition's issuer and
 *      audience with the native client STIGMER_OIDC_NATIVE_CLIENT_ID names;
 *  10. someone who signs in a new way with an email that already has an
 *      account is told so before a second one is made, in either order of
 *      the two ways, and only when the issuer confirms their email; a
 *      person an organization has already given a role goes straight in,
 *      and the separate call makes the second account on purpose.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createServer } from "node:http";
import type { Server } from "node:http";
import { once } from "node:events";

import { timestampDate } from "@bufbuild/protobuf/wkt";
import { Code, ConnectError, createClient } from "@connectrpc/connect";
import type { Client, Interceptor, Transport } from "@connectrpc/connect";
import { createGrpcTransport } from "@connectrpc/connect-node";
import { SignJWT, exportJWK, generateKeyPair } from "jose";
import type { GenerateKeyPairResult } from "jose";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { ApiResourceKind } from "@stigmer/apis/ai/stigmer/commons/apiresource/apiresourcekind/api_resource_kind_pb";
import { ApiKeyCommandController } from "@stigmer/apis/ai/stigmer/iam/apikey/v1/command_pb";
import { ApiKeyQueryController } from "@stigmer/apis/ai/stigmer/iam/apikey/v1/query_pb";
import { GrantCommandController } from "@stigmer/apis/ai/stigmer/iam/grant/v1/command_pb";
import { IdentityAccountCommandController } from "@stigmer/apis/ai/stigmer/iam/identityaccount/v1/command_pb";
import { IdentityAccountProvisioningMode } from "@stigmer/apis/ai/stigmer/iam/identityaccount/v1/enum_pb";
import { IdentityAccountQueryController } from "@stigmer/apis/ai/stigmer/iam/identityaccount/v1/query_pb";
import { PlatformQueryController } from "@stigmer/apis/ai/stigmer/platform/v1/server_info_pb";
import { OrganizationCommandController } from "@stigmer/apis/ai/stigmer/tenancy/organization/v1/command_pb";
import { ErrorInfoSchema } from "@stigmer/apis/google/rpc/error_details_pb";
import {
  Health,
  HealthCheckResponse_ServingStatus,
} from "@stigmer/apis/grpc/health/v1/health_pb";

import { loadConfig } from "../config.js";
import { composeServer } from "../compose.js";
import type { ComposedServer } from "../compose.js";
import { createLogger } from "../logger.js";
import {
  ACCOUNT_NOT_FOUND_FOR_CALLER_MESSAGE,
  USERINFO_UNAVAILABLE_PREFIX,
  accountIdFor,
} from "../../domain/identityaccount/constants.js";
import { AUTHENTICATION_TOKEN_MISSING_MESSAGE } from "../../pipeline/interceptors/auth.js";

const AUDIENCE = "https://api.stigmer.test/";
// The public native client the operator registered for installed apps.
const NATIVE_CLIENT_ID = "native-client-test";

let dir: string;
let issuerServer: Server;
let issuer: string;
let privateKey: GenerateKeyPairResult["privateKey"];
// A lever for the UNAVAILABLE arm: the issuer's /userinfo answers 503 for
// this subject while set. Undefined = every subject is served.
let userinfoRefusesSub: string | undefined;
// What the issuer's /userinfo answers for a subject whose access token
// carries no profile claims: the provider's own record, as Auth0 keeps it.
const userinfoEmailOf = new Map<string, string>();
// What the issuer's /userinfo states as `email_verified` for a subject; a
// subject not named here gets no such claim, as a provider that never says.
const userinfoEmailVerifiedOf = new Map<string, boolean>();
let server: ComposedServer;
let port: number;
// A key minted while its owner was still idp-shaped: its creator stamp is
// the raw sub. The identity-account arms prove that stamp resolves to the
// owner's account once one exists (the account's derived id).
let keyMintedBeforeProvisioning: string;
// Every WARN the composition root logged while wiring — the console
// sign-in arm (8) reads it.
const warnings: string[] = [];

function bearer(token: string): Interceptor {
  return (next) => (request) => {
    request.header.set("authorization", `Bearer ${token}`);
    return next(request);
  };
}

function transportWith(token?: string): Transport {
  return createGrpcTransport({
    baseUrl: `http://127.0.0.1:${port}`,
    interceptors: token !== undefined ? [bearer(token)] : [],
  });
}

/**
 * An access token for `sub`. With an `email` it carries the profile
 * claims; without one it carries none, as Auth0 mints them by default.
 */
async function mintOidcToken(sub: string, email?: string): Promise<string> {
  return new SignJWT(
    email !== undefined ? { email, name: "Composed Test User" } : {},
  )
    .setProtectedHeader({ alg: "RS256", kid: "test-key" })
    .setIssuer(issuer)
    .setAudience(AUDIENCE)
    .setSubject(sub)
    .setIssuedAt()
    .setExpirationTime("5m")
    .sign(privateKey);
}

beforeAll(async () => {
  const keys = await generateKeyPair("RS256");
  privateKey = keys.privateKey;
  const jwk = {
    ...(await exportJWK(keys.publicKey)),
    kid: "test-key",
    alg: "RS256",
  };
  issuerServer = createServer((req, res) => {
    if (req.url === "/.well-known/openid-configuration") {
      // The provisioning lane reads userinfo_endpoint from here —
      // never a guessed `<issuer>/userinfo`.
      res.setHeader("content-type", "application/json");
      res.end(
        JSON.stringify({
          issuer,
          jwks_uri: `${issuer}/jwks`,
          userinfo_endpoint: `${issuer}/userinfo`,
        }),
      );
      return;
    }
    if (req.url === "/jwks") {
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ keys: [jwk] }));
      return;
    }
    if (req.url === "/userinfo") {
      // The provisioning lane's profile source:
      // answers the bearer's own claims as an IdP would, given_name and
      // family_name included — the signature was already proven upstream.
      const header = req.headers.authorization ?? "";
      const token = header.startsWith("Bearer ")
        ? header.slice("Bearer ".length)
        : "";
      const payloadSegment = token.split(".")[1];
      if (payloadSegment === undefined) {
        res.statusCode = 401;
        res.end();
        return;
      }
      const claims = JSON.parse(
        Buffer.from(payloadSegment, "base64url").toString("utf8"),
      ) as { sub?: string; email?: string };
      if (
        userinfoRefusesSub !== undefined &&
        claims.sub === userinfoRefusesSub
      ) {
        res.statusCode = 503;
        res.end();
        return;
      }
      res.setHeader("content-type", "application/json");
      res.end(
        JSON.stringify({
          sub: claims.sub ?? "",
          email: claims.email ?? userinfoEmailOf.get(claims.sub ?? "") ?? "",
          email_verified: userinfoEmailVerifiedOf.get(claims.sub ?? ""),
          given_name: "Composed",
          family_name: "User",
          picture: `${issuer}/pictures/${encodeURIComponent(claims.sub ?? "")}`,
        }),
      );
      return;
    }
    res.statusCode = 404;
    res.end();
  });
  issuerServer.listen(0, "127.0.0.1");
  await once(issuerServer, "listening");
  const address = issuerServer.address();
  if (address === null || typeof address === "string") {
    throw new Error("issuer server did not bind a port");
  }
  issuer = `http://127.0.0.1:${address.port}`;

  dir = mkdtempSync(path.join(tmpdir(), "auth-enabled-test-"));
  // The smallest export the console lane discovers: the app shell alone.
  const consoleDir = path.join(dir, "console");
  mkdirSync(consoleDir, { recursive: true });
  writeFileSync(path.join(consoleDir, "index.html"), "<html>app shell</html>");
  server = await composeServer({
    config: loadConfig({
      STIGMER_MODEL_REGISTRY_REFRESH: "off",
      TEMPORAL_HOST_PORT: "127.0.0.1:1",
      DB_PATH: path.join(dir, "stigmer.db"),
      STORAGE_PATH: path.join(dir, "storage"),
      ARTIFACT_LOCAL_BASE_PATH: path.join(dir, "artifacts"),
      STIGMER_OIDC_ISSUER: issuer,
      STIGMER_OIDC_AUDIENCE: AUDIENCE,
      STIGMER_OIDC_NATIVE_CLIENT_ID: NATIVE_CLIENT_ID,
      // A help link whose words run past 40 characters: announced with the
      // default words, and warned at boot.
      STIGMER_HELP_URL: "https://help.acme.example/stigmer",
      STIGMER_HELP_LABEL: "Ask the platform team in the #stigmer-help channel",
      // The team's own addresses, one entry no address: dropped, and warned
      // at boot.
      STIGMER_INTERNAL_ACCOUNTS: "*@acme.example, the-platform-team",
      STIGMER_CONSOLE_DIR: consoleDir,
    }),
    logger: createLogger({
      level: "warn",
      pretty: false,
      write: (line) => {
        const entry = JSON.parse(line) as { level?: string; message?: string };
        if (entry.level === "warn" && entry.message !== undefined) {
          warnings.push(entry.message);
        }
      },
    }),
    portOverride: 0,
    host: "127.0.0.1",
  });
  port = await server.start();
});

afterAll(async () => {
  await server.shutdown();
  issuerServer.close();
  await once(issuerServer, "close");
  rmSync(dir, { recursive: true, force: true });
});

describe("the require-authentication posture on the wire", () => {
  it("a tokenless RPC is UNAUTHENTICATED with the byte-pinned copy", async () => {
    const query = createClient(ApiKeyQueryController, transportWith());
    const error = await query.list({}).catch((e: unknown) => e);
    expect(ConnectError.from(error).code).toBe(Code.Unauthenticated);
    expect(ConnectError.from(error).rawMessage).toBe(
      AUTHENTICATION_TOKEN_MISSING_MESSAGE,
    );
  });

  it("is_public methods stay reachable tokenless (getServerInfo), and it reports the posture", async () => {
    const platform = createClient(PlatformQueryController, transportWith());
    const info = await platform.getServerInfo({});
    expect(info.edition).not.toBe("");
    expect(info.authenticationRequired).toBe(true);
  });

  it("getServerInfo tells an installed app, before sign-in, the issuer, audience and native client to sign in with", async () => {
    const platform = createClient(PlatformQueryController, transportWith());
    const info = await platform.getServerInfo({});
    expect(info.nativeSignIn).toEqual(
      expect.objectContaining({ issuer, audience: AUDIENCE, clientId: NATIVE_CLIENT_ID }),
    );
  });

  it("the gRPC health service stays reachable tokenless — a Kubernetes grpc probe survives the posture (stigmer#974)", async () => {
    const health = createClient(Health, transportWith());
    const response = await health.check({ service: "" });
    expect(response.status).toBe(HealthCheckResponse_ServingStatus.SERVING);
  });

  it("a garbage bearer keeps the unclaimed-token rejection", async () => {
    const query = createClient(
      ApiKeyQueryController,
      transportWith("not-a-credential"),
    );
    const error = await query.list({}).catch((e: unknown) => e);
    expect(ConnectError.from(error).code).toBe(Code.Unauthenticated);
    expect(ConnectError.from(error).rawMessage).toBe(
      "the presented token was not accepted by any configured identity verifier",
    );
  });
});

describe("the console the server serves is told the posture", () => {
  it("/config.json carries the issuer and audience this composition verifies against, with the unregistered console client id empty", async () => {
    const response = await fetch(`http://127.0.0.1:${port}/config.json`);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      apiUrl: "",
      appUrl: "",
      authMode: "oidc",
      oidcIssuer: issuer,
      oidcClientId: "",
      oidcAudience: AUDIENCE,
    });
  });

  it("getServerInfo announces the operator's help link before sign-in, with the default words for a label too long", async () => {
    const platform = createClient(PlatformQueryController, transportWith());
    const info = await platform.getServerInfo({});
    expect(info.help).toEqual(expect.objectContaining({ url: "https://help.acme.example/stigmer", label: "Get help" }));
    expect(warnings).toContainEqual(expect.stringContaining("STIGMER_HELP_LABEL is longer than 40 characters"));
  });

  it("the composition root WARNs at boot about an internal-accounts entry that is no address, naming it", () => {
    expect(warnings).toContainEqual(expect.stringContaining("STIGMER_INTERNAL_ACCOUNTS entry 'the-platform-team' is not an address"));
  });

  it("the onboarding count refuses a signed-in person who is no platform operator, with the annotation's copy", async () => {
    const token = await mintOidcToken("auth0|counting-person", "counter@example.com");
    const error = await createClient(PlatformQueryController, transportWith(token))
      .getOnboardingFunnel({ fromDate: "2026-11-01", toDate: "2026-11-07" })
      .catch((e: unknown) => e);
    expect(ConnectError.from(error).code).toBe(Code.PermissionDenied);
    expect(ConnectError.from(error).rawMessage).toBe("only platform operators can read onboarding counts");
  });

  it("the composition root WARNs at wiring time that the served console cannot sign in without STIGMER_OIDC_CONSOLE_CLIENT_ID", () => {
    expect(warnings).toContainEqual(
      expect.stringContaining("STIGMER_OIDC_CONSOLE_CLIENT_ID"),
    );
  });
});

describe("the full credential loop (OIDC login → API key → revocation)", () => {
  let apiKeyPlaintext: string;
  let apiKeyId: string;

  it("an OIDC token authenticates and its sub becomes the audit identity", async () => {
    const oidcToken = await mintOidcToken(
      "auth0|loop-user",
      "loop@example.com",
    );
    const command: Client<typeof ApiKeyCommandController> = createClient(
      ApiKeyCommandController,
      transportWith(oidcToken),
    );
    const created = await command.create({
      apiVersion: "iam.stigmer.ai/v1",
      kind: "ApiKey",
      metadata: { name: "loop key", org: "local" },
      spec: {},
    });
    apiKeyPlaintext = created.spec?.keyHash ?? "";
    apiKeyId = created.metadata?.id ?? "";
    expect(apiKeyPlaintext.startsWith("stk_")).toBe(true);
    expect(created.status?.audit?.specAudit?.createdBy?.id).toBe(
      "auth0|loop-user",
    );
    expect(created.status?.audit?.specAudit?.createdBy?.email).toBe(
      "loop@example.com",
    );
  });

  it("the minted API key authenticates as its owning user (the runner's lane)", async () => {
    const query = createClient(
      ApiKeyQueryController,
      transportWith(apiKeyPlaintext),
    );
    const fetched = await query.get({ value: apiKeyId });
    expect(fetched.metadata?.id).toBe(apiKeyId);

    // A write over the key stamps the OWNER's identity on the audit — the
    // key is the user, not a second principal.
    const command = createClient(
      ApiKeyCommandController,
      transportWith(apiKeyPlaintext),
    );
    const second = await command.create({
      apiVersion: "iam.stigmer.ai/v1",
      kind: "ApiKey",
      metadata: { name: "minted over the api key", org: "local" },
      spec: {},
    });
    expect(second.status?.audit?.specAudit?.createdBy?.id).toBe(
      "auth0|loop-user",
    );
    keyMintedBeforeProvisioning = second.spec?.keyHash ?? "";
  });

  it("deleting the key revokes it on the very next request", async () => {
    const oidcToken = await mintOidcToken(
      "auth0|loop-user",
      "loop@example.com",
    );
    const command = createClient(
      ApiKeyCommandController,
      transportWith(oidcToken),
    );
    await command.delete({ value: apiKeyId });

    const query = createClient(
      ApiKeyQueryController,
      transportWith(apiKeyPlaintext),
    );
    const error = await query.list({}).catch((e: unknown) => e);
    expect(ConnectError.from(error).code).toBe(Code.Unauthenticated);
    expect(ConnectError.from(error).rawMessage).toBe("invalid token");
  });
});

describe("identity accounts under the OIDC posture", () => {
  const SUB = "auth0|loop-user";
  const accountId = accountIdFor(SUB);

  it("no operator account exists under an authentication posture — the boot-time ensure is trusted-local only", async () => {
    const rows = await server.store.listResources(
      ApiResourceKind.identity_account,
    );
    expect(rows).toHaveLength(0);
  });

  it("whoAmI for an unprovisioned subject is NOT_FOUND with the cloud's copy, and its writes stay stamped with the raw sub", async () => {
    const token = await mintOidcToken(SUB, "loop@example.com");
    const query = createClient(
      IdentityAccountQueryController,
      transportWith(token),
    );
    const error = await query.whoAmI({}).catch((e: unknown) => e);
    expect(ConnectError.from(error).code).toBe(Code.NotFound);
    expect(ConnectError.from(error).rawMessage).toBe(
      ACCOUNT_NOT_FOUND_FOR_CALLER_MESSAGE,
    );
  });

  it("provisionMyAccount creates the account under the derived id with the userinfo profile", async () => {
    const token = await mintOidcToken(SUB, "loop@example.com");
    const command = createClient(
      IdentityAccountCommandController,
      transportWith(token),
    );
    const account = await command.provisionMyAccount({});
    expect(account.metadata?.id).toBe(accountId);
    expect(account.metadata?.name).toBe("loop@example.com");
    expect(account.spec).toMatchObject({
      idpId: SUB,
      email: "loop@example.com",
      firstName: "Composed",
      lastName: "User",
      provisioningMode: IdentityAccountProvisioningMode.direct,
      isMachineAccount: false,
    });
    // The account is created BY the subject it is for: the stamp is the
    // sub the verifier admitted idp-shaped — no account existed yet.
    expect(account.status?.audit?.specAudit?.createdBy?.id).toBe(SUB);
  });

  it("from the next request on, the verifier resolves the subject to the account id — whoAmI answers and writes are stamped with it", async () => {
    const token = await mintOidcToken(SUB, "loop@example.com");
    const query = createClient(
      IdentityAccountQueryController,
      transportWith(token),
    );
    const me = await query.whoAmI({});
    expect(me.metadata?.id).toBe(accountId);

    const keys = createClient(ApiKeyCommandController, transportWith(token));
    const key = await keys.create({
      apiVersion: "iam.stigmer.ai/v1",
      kind: "ApiKey",
      metadata: { name: "minted after provisioning", org: "local" },
      spec: {},
    });
    expect(key.status?.audit?.specAudit?.createdBy?.id).toBe(accountId);
    expect(key.status?.audit?.specAudit?.createdBy?.email).toBe(
      "loop@example.com",
    );

    // Over that key, whoAmI is the owner's account — the key is the user.
    const overKey = createClient(
      IdentityAccountQueryController,
      transportWith(key.spec?.keyHash ?? ""),
    );
    expect((await overKey.whoAmI({})).metadata?.id).toBe(accountId);
  });

  it("a key minted BEFORE provisioning still resolves to the owner's account — the raw-sub stamp derives to the same id", async () => {
    const overEarlyKey = createClient(
      IdentityAccountQueryController,
      transportWith(keyMintedBeforeProvisioning),
    );
    expect((await overEarlyKey.whoAmI({})).metadata?.id).toBe(accountId);
  });

  it("provisionMyAccount is idempotent for a provisioned subject", async () => {
    const token = await mintOidcToken(SUB, "loop@example.com");
    const command = createClient(
      IdentityAccountCommandController,
      transportWith(token),
    );
    const before = (
      await server.store.listResources(ApiResourceKind.identity_account)
    ).length;
    const again = await command.provisionMyAccount({});
    expect(again.metadata?.id).toBe(accountId);
    expect(
      (await server.store.listResources(ApiResourceKind.identity_account))
        .length,
    ).toBe(before);
  });

  it("two concurrent first logins for one subject end in exactly one account", async () => {
    const token = await mintOidcToken("auth0|racer", "racer@example.com");
    const command = createClient(
      IdentityAccountCommandController,
      transportWith(token),
    );
    const before = (
      await server.store.listResources(ApiResourceKind.identity_account)
    ).length;
    const [a, b] = await Promise.all([
      command.provisionMyAccount({}),
      command.provisionMyAccount({}),
    ]);
    expect(a.metadata?.id).toBe(accountIdFor("auth0|racer"));
    expect(b.metadata?.id).toBe(a.metadata?.id);
    expect(
      (await server.store.listResources(ApiResourceKind.identity_account))
        .length,
    ).toBe(before + 1);
  });

  it("a userinfo failure is UNAVAILABLE with the cloud's copy, and no account is created", async () => {
    // A real token (the verifier must admit it) whose subject the issuer's
    // /userinfo refuses while the lever is set.
    const token = await mintOidcToken(
      "auth0|userinfo-down",
      "down@example.com",
    );
    userinfoRefusesSub = "auth0|userinfo-down";
    try {
      const command = createClient(
        IdentityAccountCommandController,
        transportWith(token),
      );
      const error = await command
        .provisionMyAccount({})
        .catch((e: unknown) => e);
      expect(ConnectError.from(error).code).toBe(Code.Unavailable);
      expect(
        ConnectError.from(error).rawMessage.startsWith(
          USERINFO_UNAVAILABLE_PREFIX,
        ),
      ).toBe(true);
      const query = createClient(
        IdentityAccountQueryController,
        transportWith(token),
      );
      const missing = await query.whoAmI({}).catch((e: unknown) => e);
      expect(ConnectError.from(missing).code).toBe(Code.NotFound);
    } finally {
      userinfoRefusesSub = undefined;
    }
  });
});

describe("every write names the person, whatever the token carries (stigmer/stigmer#1226, #1765)", () => {
  const QUIET = "auth0|quiet-provider";

  it("a token with no profile claims stamps the account's email and name, on the OIDC lane and through a key minted from it", async () => {
    userinfoEmailOf.set(QUIET, "quiet@example.com");
    const token = await mintOidcToken(QUIET);
    const account = await createClient(
      IdentityAccountCommandController,
      transportWith(token),
    ).provisionMyAccount({});
    expect(account.spec?.email).toBe("quiet@example.com");

    const key = await createClient(
      ApiKeyCommandController,
      transportWith(token),
    ).create({
      apiVersion: "iam.stigmer.ai/v1",
      kind: "ApiKey",
      metadata: { name: "minted without profile claims", org: "local" },
      spec: {},
    });
    expect(key.status?.audit?.specAudit?.createdBy).toMatchObject({
      id: accountIdFor(QUIET),
      email: "quiet@example.com",
      displayName: "Composed User",
    });

    const overKey = await createClient(
      ApiKeyCommandController,
      transportWith(key.spec?.keyHash ?? ""),
    ).create({
      apiVersion: "iam.stigmer.ai/v1",
      kind: "ApiKey",
      metadata: { name: "minted over the key", org: "local" },
      spec: {},
    });
    expect(overKey.status?.audit?.specAudit?.createdBy).toMatchObject({
      id: accountIdFor(QUIET),
      email: "quiet@example.com",
      displayName: "Composed User",
    });
  });

  it("once the key owner's account is deleted, the key is refused on the very next request with the unknown-key copy", async () => {
    const DEPARTING = "auth0|departing";
    const token = await mintOidcToken(DEPARTING, "departing@example.com");
    const account = await createClient(
      IdentityAccountCommandController,
      transportWith(token),
    ).provisionMyAccount({});
    const accountToken = await mintOidcToken(
      DEPARTING,
      "departing@example.com",
    );
    const key = await createClient(
      ApiKeyCommandController,
      transportWith(accountToken),
    ).create({
      apiVersion: "iam.stigmer.ai/v1",
      kind: "ApiKey",
      metadata: { name: "outlives its owner", org: "local" },
      spec: {},
    });
    const overKey = createClient(
      IdentityAccountQueryController,
      transportWith(key.spec?.keyHash ?? ""),
    );
    expect((await overKey.whoAmI({})).metadata?.id).toBe(account.metadata?.id);

    await createClient(
      IdentityAccountCommandController,
      transportWith(accountToken),
    ).delete({ value: account.metadata?.id ?? "" });

    const error = await overKey.whoAmI({}).catch((e: unknown) => e);
    expect(ConnectError.from(error).code).toBe(Code.Unauthenticated);
    expect(ConnectError.from(error).rawMessage).toBe("invalid token");
  });
});

describe("someone who signs in a new way with an email that already has an account", () => {
  const command = async (sub: string) =>
    createClient(
      IdentityAccountCommandController,
      transportWith(await mintOidcToken(sub)),
    );
  const accountCount = async () =>
    (await server.store.listResources(ApiResourceKind.identity_account)).length;
  /** A sign-in the issuer knows by `email`, saying whether it confirmed it (undefined = never says). */
  const signIn = (sub: string, email: string, verified?: boolean) => {
    userinfoEmailOf.set(sub, email);
    if (verified !== undefined) userinfoEmailVerifiedOf.set(sub, verified);
    return command(sub);
  };
  const refusalOf = async (call: Promise<unknown>): Promise<ConnectError> => {
    const outcome = await call.then(
      () => undefined,
      (e: unknown) => ConnectError.from(e),
    );
    if (outcome === undefined) throw new Error("the call was not refused");
    return outcome;
  };

  it.each([
    ["Google first, then a password", "google-oauth2|one", "auth0|one", "one@example.com"],
    ["a password first, then Google", "auth0|two", "google-oauth2|two", "two@example.com"],
  ])("%s: refused with the first account's date, and nothing is written", async (_case, first, second, email) => {
    const older = await (await signIn(first, email, true)).provisionMyAccount({});
    const before = await accountCount();

    const again = await signIn(second, email, true);
    const refusal = await refusalOf(again.provisionMyAccount({}));

    const createdAt = older.status?.audit?.specAudit?.createdAt;
    if (createdAt === undefined) throw new Error("the first account has no creation stamp");
    const madeAt = timestampDate(createdAt).toISOString();
    expect(refusal.code).toBe(Code.FailedPrecondition);
    expect(refusal.rawMessage).toBe(
      `This email already has a Stigmer account, made on ${madeAt.slice(0, 10)}. Sign in the way you did then, for example with Google or a password. To start a separate account instead, open the console.`,
    );
    expect(refusal.findDetails(ErrorInfoSchema)).toEqual([
      expect.objectContaining({
        reason: "EMAIL_HAS_ACCOUNT",
        domain: "stigmer.ai",
        metadata: { created_at: madeAt },
      }),
    ]);
    expect(await accountCount()).toBe(before);

    // Asked again next time, and never once they have an account.
    expect((await refusalOf(again.provisionMyAccount({}))).code).toBe(Code.FailedPrecondition);
    const separate = await again.provisionMySeparateAccount({});
    expect(separate.metadata?.id).toBe(accountIdFor(second));
    expect(separate.spec?.email).toBe(email);
    expect((await again.provisionMyAccount({})).metadata?.id).toBe(accountIdFor(second));
    expect(await accountCount()).toBe(before + 1);
  });

  it.each([
    ["the provider says the email is not confirmed", false],
    ["the provider says nothing about it", undefined],
  ])("%s: an account is made as before, and nothing says the address has one", async (_case, verified) => {
    const email = `unproven-${String(verified)}@example.com`;
    await (await signIn(`auth0|proven-${String(verified)}`, email, true)).provisionMyAccount({});
    const account = await (
      await signIn(`google-oauth2|unproven-${String(verified)}`, email, verified)
    ).provisionMyAccount({});
    expect(account.metadata?.id).toBe(accountIdFor(`google-oauth2|unproven-${String(verified)}`));
  });

  it("someone already given a role on an organization goes straight in: an accepted invitation is not stranded", async () => {
    const email = "invited@example.com";
    const owner = await signIn("auth0|invited-first", email, true);
    await owner.provisionMyAccount({});
    const ownerTransport = transportWith(await mintOidcToken("auth0|invited-first"));
    const organization = await createClient(OrganizationCommandController, ownerTransport).create({
      apiVersion: "tenancy.stigmer.ai/v1",
      kind: "Organization",
      metadata: { name: "Invited Team" },
      spec: {},
    });
    await createClient(GrantCommandController, ownerTransport).create({
      principal: { kind: "identity_account", id: accountIdFor("google-oauth2|invited") },
      resource: { kind: "organization", id: organization.metadata?.id ?? "" },
      relation: "member",
    });

    const account = await (
      await signIn("google-oauth2|invited", email, true)
    ).provisionMyAccount({});
    expect(account.metadata?.id).toBe(accountIdFor("google-oauth2|invited"));
  });

  it("the separate call admits nobody the first one refuses: no token, no account", async () => {
    const refusal = await refusalOf(
      createClient(IdentityAccountCommandController, transportWith()).provisionMySeparateAccount({}),
    );
    expect(refusal.code).toBe(Code.Unauthenticated);
  });
});
