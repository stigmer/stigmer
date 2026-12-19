/**
 * Pins the memory capture-eligibility gate: the authorizeMemoryCapture
 * capability's three
 * verdicts (admit stashes the proved claims, refuse answers the
 * byte-pinned PERMISSION_DENIED copy, no-opinion falls through to the
 * first-party allow-list), the capture org handed to the capability, the
 * org-mismatch throw propagating untouched, and the allow-list itself
 * (stigmer#1406): trusted-local and OIDC callers admit; machine,
 * minted-user-token and every other caller class — runner, the hosted
 * edition's guest / channel / schedule lanes, a class no edition has
 * named yet — refuse, with the capability absent or answering
 * no-opinion. The claim counts only on a platform token (stigmer#1312):
 * the refusing cases carry tokens signed by the envelope every Stigmer
 * lane mints through, and another issuer's token carrying the same claim
 * is admitted.
 */
import { generateKeyPairSync } from "node:crypto";

import { describe, expect, it } from "vitest";
import { Code, ConnectError } from "@connectrpc/connect";
import { create } from "@bufbuild/protobuf";

import { MemorySchema } from "@stigmer/apis/ai/stigmer/agentic/memory/v1/api_pb";
import { ApiResourceKind } from "@stigmer/apis/ai/stigmer/commons/apiresource/apiresourcekind/api_resource_kind_pb";

import type { CallerIdentity } from "../../../extensions/identity.js";
import { signPlatformToken } from "../../../platformtoken/envelope.js";
import { platformTokenKeyRingFromPem } from "../../../platformtoken/key-ring.js";
import type { SigningPlatformTokenKeyRing } from "../../../platformtoken/key-ring.js";
import type {
  MemoryCaptureDecision,
  RunnerCredentialProvider,
} from "../../../runnerauth/runner-credential-provider.js";
import { RequestContext } from "../../request-context.js";
import {
  MEMORY_CAPTURE_CALLER_MESSAGE,
  memoryCaptureCredentialOf,
  newGuardMemoryCaptureStep,
} from "../guard-memory-capture.js";

const LOCAL_USER: CallerIdentity = {
  identityId: "local",
  callerClass: "user",
  issuer: "",
  rawToken: "",
};

/**
 * Every caller class that is not a person at the console, CLI or SDK:
 * the OSS runner and machine classes, the hosted edition's minted lanes
 * (their class is their token_type), and a class no edition names yet.
 */
const NON_PERSON_CLASSES = [
  "machine",
  "runner",
  "guest",
  "channel",
  "schedule",
  "a_lane_added_later",
];

/** A cloud-shaped caller whose class is its token_type (sandbox lane). */
const SANDBOX_CALLER: CallerIdentity = {
  identityId: "ida_human",
  callerClass: "sandbox",
  issuer: "stigmer",
  rawToken: "opaque-to-oss",
};

function memoryCtx(
  caller: CallerIdentity,
  org = "org_acme",
): RequestContext<typeof MemorySchema> {
  return new RequestContext(
    MemorySchema,
    create(MemorySchema, {
      metadata: { name: "m", org },
      spec: { content: "fact" },
    }),
    caller,
    ApiResourceKind.memory,
  );
}

/** A provider whose only relevant surface is the capture capability. */
function providerWith(
  decide?: (
    caller: CallerIdentity,
    org: string,
  ) => MemoryCaptureDecision | Promise<MemoryCaptureDecision>,
): RunnerCredentialProvider {
  return {
    isEnabled: () => false,
    mint: () => {
      throw new Error("not under test");
    },
    verify: () => {
      throw new Error("not under test");
    },
    ...(decide === undefined ? {} : { authorizeMemoryCapture: decide }),
  };
}

const { privateKey, publicKey } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
});
const built = platformTokenKeyRingFromPem({
  privateKeyPem: privateKey.export({ format: "pem", type: "pkcs8" }).toString(),
  publicKeyPems: [publicKey.export({ format: "pem", type: "spki" }).toString()],
});
if (built.signer === undefined) throw new Error("fixture ring must sign");
const ring: SigningPlatformTokenKeyRing = { ...built, signer: built.signer };

/** A platform token, signed as every Stigmer-minted lane signs it. */
function mintedToken(claims: Record<string, string>): string {
  return signPlatformToken(ring, { sub: "ida_minted", ...claims }).token;
}

/** Another issuer's JWT: the claims as given, never signed by the ring. */
function jwtWith(payload: Record<string, unknown>): string {
  const segment = (value: object) =>
    Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${segment({ alg: "RS256", typ: "JWT" })}.${segment(payload)}.signature`;
}

/** An OIDC login whose issuer happens to stamp a minted_by claim. */
const FOREIGN_CLAIM_CALLER: CallerIdentity = {
  identityId: "ida_oidc",
  callerClass: "user",
  issuer: "https://issuer.example",
  rawToken: jwtWith({
    iss: "https://issuer.example",
    sub: "ida_oidc",
    minted_by: "ida_minter",
  }),
};

async function rejectionOf(run: void | Promise<void>): Promise<unknown> {
  return Promise.resolve(run).then(
    () => {
      throw new Error("expected the step to refuse");
    },
    (error: unknown) => error,
  );
}

describe("GuardMemoryCapture with the capability composed", () => {
  it("a capability that answers with a promise is awaited — the built-in provider reads the run's row for the session", async () => {
    const step = newGuardMemoryCaptureStep<typeof MemorySchema>(
      providerWith(() =>
        Promise.resolve({
          verdict: "admit" as const,
          subjectIdentityAccountId: "ida_human",
          provedSessionId: "ses_from_row",
        }),
      ),
    );
    const ctx = memoryCtx(SANDBOX_CALLER);
    await step.execute(ctx);
    expect(memoryCaptureCredentialOf(ctx)?.provedSessionId).toBe(
      "ses_from_row",
    );
  });

  it("admit stashes the proved claims for ResolveMemoryDefaults", async () => {
    const step = newGuardMemoryCaptureStep<typeof MemorySchema>(
      providerWith(() => ({
        verdict: "admit",
        subjectIdentityAccountId: "ida_human",
        provedSessionId: "ses_proved",
      })),
    );
    const ctx = memoryCtx(SANDBOX_CALLER);
    await step.execute(ctx);
    expect(memoryCaptureCredentialOf(ctx)).toEqual({
      subjectIdentityAccountId: "ida_human",
      provedSessionId: "ses_proved",
    });
  });

  it("refuse answers the byte-pinned PERMISSION_DENIED copy", async () => {
    const step = newGuardMemoryCaptureStep<typeof MemorySchema>(
      providerWith(() => ({ verdict: "refuse" })),
    );
    const error = await rejectionOf(step.execute(memoryCtx(SANDBOX_CALLER)));
    expect(error).toBeInstanceOf(ConnectError);
    expect((error as ConnectError).code).toBe(Code.PermissionDenied);
    expect((error as ConnectError).rawMessage).toBe(
      MEMORY_CAPTURE_CALLER_MESSAGE,
    );
  });

  it("a refusal from the capability is final, for a person the allow-list would have admitted too", async () => {
    const step = newGuardMemoryCaptureStep<typeof MemorySchema>(
      providerWith(() => ({ verdict: "refuse" })),
    );
    const error = await rejectionOf(step.execute(memoryCtx(LOCAL_USER)));
    expect((error as ConnectError).code).toBe(Code.PermissionDenied);
  });

  it("hands the capability the caller and the capture org", async () => {
    const observed: Array<{ caller: CallerIdentity; org: string }> = [];
    const step = newGuardMemoryCaptureStep<typeof MemorySchema>(
      providerWith((caller, org) => {
        observed.push({ caller, org });
        return { verdict: "no-opinion" };
      }),
    );
    // No opinion on a caller that is not a person: the allow-list refuses
    // it after the capability has seen the request.
    await expect(
      step.execute(memoryCtx(SANDBOX_CALLER, "org_zeta")),
    ).rejects.toThrowError(MEMORY_CAPTURE_CALLER_MESSAGE);
    expect(observed).toEqual([{ caller: SANDBOX_CALLER, org: "org_zeta" }]);
  });

  it("an org-mismatch throw from the capability propagates untouched", async () => {
    const mismatch = new ConnectError(
      "memory capture is scoped to the session's organization",
      Code.PermissionDenied,
    );
    const step = newGuardMemoryCaptureStep<typeof MemorySchema>(
      providerWith(() => {
        throw mismatch;
      }),
    );
    expect(
      await rejectionOf(step.execute(memoryCtx(SANDBOX_CALLER, "org_other"))),
    ).toBe(mismatch);
  });

  it("no-opinion falls through: minted_by carriers still refuse", async () => {
    const step = newGuardMemoryCaptureStep<typeof MemorySchema>(
      providerWith(() => ({ verdict: "no-opinion" })),
    );
    const minted: CallerIdentity = {
      identityId: "ida_guest",
      callerClass: "guest",
      issuer: "stigmer",
      rawToken: mintedToken({ minted_by: "ida_minter" }),
    };
    await expect(step.execute(memoryCtx(minted))).rejects.toThrowError(
      MEMORY_CAPTURE_CALLER_MESSAGE,
    );
  });

  it.each(NON_PERSON_CLASSES)(
    "no-opinion falls through: a %s caller is refused, with or without the claim",
    async (callerClass) => {
      const step = newGuardMemoryCaptureStep<typeof MemorySchema>(
        providerWith(() => ({ verdict: "no-opinion" })),
      );
      for (const rawToken of [
        "",
        mintedToken({ minted_by: "ida_minter" }),
      ]) {
        await expect(
          step.execute(memoryCtx({ ...LOCAL_USER, callerClass, rawToken })),
        ).rejects.toThrowError(MEMORY_CAPTURE_CALLER_MESSAGE);
      }
    },
  );

  it("no-opinion falls through: another issuer's minted_by claim is admitted", async () => {
    // Both editions' capabilities answer no-opinion for a person, so this
    // is the path an OIDC login takes in production.
    const step = newGuardMemoryCaptureStep<typeof MemorySchema>(
      providerWith(() => ({ verdict: "no-opinion" })),
    );
    await step.execute(memoryCtx(FOREIGN_CLAIM_CALLER));
  });

  it("internal and in-process callers never consult the capability", async () => {
    const step = newGuardMemoryCaptureStep<typeof MemorySchema>(
      providerWith(() => {
        throw new Error("must not be consulted");
      }),
    );
    await step.execute(
      memoryCtx({
        identityId: "internal",
        callerClass: "internal",
        issuer: "",
        rawToken: "",
      }),
    );
    await step.execute(memoryCtx({ ...LOCAL_USER, origin: "in-process" }));
  });
});

describe("GuardMemoryCapture without the capability (the allow-list alone)", () => {
  it("admits trusted-local and OIDC callers", async () => {
    const step = newGuardMemoryCaptureStep<typeof MemorySchema>(providerWith());
    await step.execute(memoryCtx(LOCAL_USER));
    await step.execute(
      memoryCtx({
        identityId: "ida_oidc",
        callerClass: "user",
        issuer: "https://issuer.example",
        rawToken: jwtWith({ sub: "ida_oidc" }),
      }),
    );
  });

  it("refuses machine callers and minted_by carriers", async () => {
    const step = newGuardMemoryCaptureStep<typeof MemorySchema>(providerWith());
    await expect(
      step.execute(memoryCtx({ ...LOCAL_USER, callerClass: "machine" })),
    ).rejects.toThrowError(MEMORY_CAPTURE_CALLER_MESSAGE);
    await expect(
      step.execute(
        memoryCtx({
          ...LOCAL_USER,
          rawToken: mintedToken({ minted_by: "ida_minter" }),
        }),
      ),
    ).rejects.toThrowError(MEMORY_CAPTURE_CALLER_MESSAGE);
  });

  it("admits a minted_by claim on a token Stigmer did not issue", async () => {
    const step = newGuardMemoryCaptureStep<typeof MemorySchema>(providerWith());
    await step.execute(memoryCtx(FOREIGN_CLAIM_CALLER));
  });

  it("admits a platform token whose minted_by is empty", async () => {
    const step = newGuardMemoryCaptureStep<typeof MemorySchema>(providerWith());
    await step.execute(
      memoryCtx({
        ...LOCAL_USER,
        issuer: "stigmer",
        rawToken: mintedToken({ minted_by: "" }),
      }),
    );
  });

  it("refuses a runner-shaped caller no capability classifies", async () => {
    // A runner acting for a person captures only through a provider that
    // proves whose run it is (the capability's admit). Unclassified, it is
    // not the person, so the allow-list refuses it (stigmer#1406) — the
    // trusted-local laptop's runner is not this caller: no verifier claims
    // its token there, so it arrives as the operator (pipeline/interceptors/auth.ts).
    const step = newGuardMemoryCaptureStep<typeof MemorySchema>(providerWith());
    await expect(step.execute(memoryCtx(SANDBOX_CALLER))).rejects.toThrowError(
      MEMORY_CAPTURE_CALLER_MESSAGE,
    );
  });

  it.each(NON_PERSON_CLASSES)(
    "refuses a %s caller, with or without the claim",
    async (callerClass) => {
      const step =
        newGuardMemoryCaptureStep<typeof MemorySchema>(providerWith());
      for (const rawToken of [
        "",
        mintedToken({ minted_by: "ida_minter" }),
      ]) {
        await expect(
          step.execute(memoryCtx({ ...LOCAL_USER, callerClass, rawToken })),
        ).rejects.toThrowError(MEMORY_CAPTURE_CALLER_MESSAGE);
      }
    },
  );
});
