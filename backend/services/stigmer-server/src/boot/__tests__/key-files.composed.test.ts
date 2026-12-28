/**
 * Pins what a start does with key files that changed since the last one
 * (stigmer#2957), on a composed server started more than once over one home
 * and one store:
 *
 *   - an encryption key file with another mode (a copy, a restored backup)
 *     stops the start with the `chmod` that mends it. The file keeps its key,
 *     so after that chmod every secret saved before is read again;
 *   - the encryption, runner-token and platform-token key files, each cut
 *     short, stop the start with the file's name and stay as they were;
 *   - the operator's server still starts when its pod is replaced. Its volume
 *     is mounted with an fsGroup (deploy/operator/internal/render/server.go),
 *     which adds group bits to every file's mode at each mount, and the
 *     download-link key is the one it reads from there: the operator sets
 *     the others in the environment.
 *
 * The secret is written and read over the wire: a person's My vault takes
 * it, and the runner's own values fetch, with a run's credential, opens it.
 */
import { randomBytes } from "node:crypto";
import {
  chmodSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  truncateSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { create } from "@bufbuild/protobuf";
import { createClient } from "@connectrpc/connect";
import { createGrpcTransport } from "@connectrpc/connect-node";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { RunSchema } from "@stigmer/apis/ai/stigmer/agentic/run/v1/api_pb";
import {
  RunPhase,
  RunValueDeclarerKind,
  RunValueOrigin,
} from "@stigmer/apis/ai/stigmer/agentic/run/v1/enum_pb";
import { SessionSchema } from "@stigmer/apis/ai/stigmer/agentic/session/v1/api_pb";
import { VaultCommandController } from "@stigmer/apis/ai/stigmer/agentic/vault/v1/command_pb";
import { VaultValueController } from "@stigmer/apis/ai/stigmer/agentic/vault/v1/values_pb";
import { ApiResourceKind } from "@stigmer/apis/ai/stigmer/commons/apiresource/apiresourcekind/api_resource_kind_pb";

import {
  DOWNLOAD_URL_KEY_ENV_VAR,
  DOWNLOAD_URL_KEY_FILE_NAME,
} from "../../artifactstorage/url-signer.js";
import { seedOrganizations } from "../../domain/organization/__tests__/support.js";
import {
  ENCRYPTION_KEY_ENV_VAR,
  ENCRYPTION_KEY_FILE_NAME,
} from "../../encryption/encryption.js";
import { namedKeyFilePath } from "../../encryption/key-manager.js";
import {
  baseConfig,
  fakeVerifier,
  silentLogger,
  transportFor,
} from "../../extensions/__tests__/composed-support.js";
import type { ServerExtension } from "../../extensions/registry.js";
import {
  PLATFORM_TOKEN_KEY_ENV_VAR,
  PLATFORM_TOKEN_KEY_FILE_NAME,
} from "../../platformtoken/key-ring.js";
import { newExecutionScopedRunnerCredentialProvider } from "../../runnerauth/runner-credential-provider.js";
import {
  RUNNER_TOKEN_KEY_ENV_VAR,
  RUNNER_TOKEN_KEY_FILE_NAME,
  RunnerAuthService,
} from "../../runnerauth/runnerauth.js";
import { composeServer } from "../compose.js";
import type { ComposedServer } from "../compose.js";
import { loadConfig } from "../config.js";

const ORG = "acme";
const SESSION_ID = "ses_key_files";
const RUN_ID = "run_key_files";
const SECRET = "ghp_saved_before_the_restart";

/** The bits a mount adds to a file's mode for a pod with an fsGroup. */
const FS_GROUP_BITS = 0o060;

// A server that signs people in makes the platform-token key too.
const signIn: ServerExtension = {
  name: "fake-sign-in",
  requireAuthentication: true,
  identityVerifiers: [fakeVerifier],
};

interface Started {
  readonly server: ComposedServer;
  readonly port: number;
}

let home: string;
let running: Started | undefined;

/** Starts the server over `home`: its keys under ~/.stigmer, its store and files beside them. */
async function start(
  extensions: ReadonlyArray<ServerExtension> = [],
): Promise<Started> {
  const server = await composeServer({
    config: loadConfig(baseConfig(home)),
    logger: silentLogger,
    extensions,
    portOverride: 0,
    host: "127.0.0.1",
  });
  running = { server, port: await server.start() };
  return running;
}

async function stop(): Promise<void> {
  await running?.server.shutdown();
  running = undefined;
}

/**
 * What a start comes to: the words it is refused with, or "started". Words,
 * because a failed `rejects` prints what resolved, and a composed server is
 * too large to print.
 */
async function outcomeOfStart(
  extensions: ReadonlyArray<ServerExtension> = [],
): Promise<string> {
  try {
    await start(extensions);
    return "started";
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

/** Saves SECRET in the operator's My vault, and records a live run that uses it. */
async function saveSecretAndRun(at: Started): Promise<void> {
  const transport = createGrpcTransport({
    baseUrl: `http://127.0.0.1:${at.port}`,
  });
  const org = (await seedOrganizations(transport, [ORG])).get(ORG)!;
  const vault = await createClient(
    VaultCommandController,
    transport,
  ).setSecrets({
    vault: { org: ORG, vault: { case: "mine", value: true } },
    secrets: { GITHUB_TOKEN: { value: SECRET, description: "" } },
  });
  const person =
    vault.spec?.owner.case === "person" ? vault.spec.owner.value : "";
  await at.server.store.saveResource(
    ApiResourceKind.session,
    SESSION_ID,
    SessionSchema,
    create(SessionSchema, {
      metadata: { id: SESSION_ID, org },
      spec: { includeMyVault: true },
    }),
  );
  await at.server.store.saveResource(
    ApiResourceKind.run,
    RUN_ID,
    RunSchema,
    create(RunSchema, {
      metadata: { id: RUN_ID, name: RUN_ID, org },
      spec: { target: { case: "sessionId", value: SESSION_ID } },
      status: {
        phase: RunPhase.RUN_IN_PROGRESS,
        credentials: {
          person,
          sources: [
            {
              key: "GITHUB_TOKEN",
              declarer: { kind: RunValueDeclarerKind.AGENT, name: "Helper" },
              origin: RunValueOrigin.MY_VAULT,
              vaultId: vault.metadata!.id,
              entry: "GITHUB_TOKEN",
            },
          ],
        },
      },
    }),
  );
}

/** The run's secret as the runner fetches it when the run's work starts. */
async function secretAsTheRunnerReadsIt(at: Started): Promise<string> {
  const signing = readFileSync(namedKeyFilePath(RUNNER_TOKEN_KEY_FILE_NAME));
  const credentials = newExecutionScopedRunnerCredentialProvider(
    RunnerAuthService.create(signing),
  );
  const credential = await credentials.mintRunCredential!(RUN_ID);
  const values = await createClient(
    VaultValueController,
    transportFor(at.port, credential),
  ).fetchValues({ executionId: RUN_ID });
  return values.agent["GITHUB_TOKEN"] ?? "";
}

beforeEach(() => {
  home = mkdtempSync(path.join(tmpdir(), "key-files-"));
  vi.stubEnv("HOME", home);
  for (const variable of [
    ENCRYPTION_KEY_ENV_VAR,
    RUNNER_TOKEN_KEY_ENV_VAR,
    PLATFORM_TOKEN_KEY_ENV_VAR,
    DOWNLOAD_URL_KEY_ENV_VAR,
  ]) {
    vi.stubEnv(variable, "");
  }
});

afterEach(async () => {
  await stop();
  vi.unstubAllEnvs();
  rmSync(home, { recursive: true, force: true });
});

describe.skipIf(process.platform === "win32")(
  "a start over key files that changed",
  () => {
    it("is refused while the encryption key file has mode 0644, and reads every secret again after the chmod it names", async () => {
      await saveSecretAndRun(await start());
      await stop();
      expect(await secretAsTheRunnerReadsIt(await start())).toBe(SECRET);
      await stop();

      const keyFile = namedKeyFilePath(ENCRYPTION_KEY_FILE_NAME);
      const key = readFileSync(keyFile);
      chmodSync(keyFile, 0o644);
      expect(await outcomeOfStart()).toContain(`chmod 600 '${keyFile}'`);
      expect(readFileSync(keyFile).equals(key)).toBe(true);

      chmodSync(keyFile, 0o600);
      expect(await secretAsTheRunnerReadsIt(await start())).toBe(SECRET);
    });

    it.each([
      ENCRYPTION_KEY_FILE_NAME,
      RUNNER_TOKEN_KEY_FILE_NAME,
      PLATFORM_TOKEN_KEY_FILE_NAME,
    ])(
      "is refused while %s is cut short, and leaves it as it was",
      async (fileName) => {
        await start([signIn]);
        await stop();

        const keyFile = namedKeyFilePath(fileName);
        truncateSync(keyFile, 16);
        const cut = readFileSync(keyFile);
        expect(await outcomeOfStart([signIn])).toContain(
          `the key file '${keyFile}' is 16 bytes long`,
        );
        expect(readFileSync(keyFile).equals(cut)).toBe(true);
      },
    );

    it("still goes ahead in the operator's pod, whose volume loosens the download-link key file at each mount", async () => {
      vi.stubEnv(ENCRYPTION_KEY_ENV_VAR, randomBytes(32).toString("base64"));
      vi.stubEnv(RUNNER_TOKEN_KEY_ENV_VAR, randomBytes(32).toString("base64"));
      await start();
      await stop();

      const keyFile = namedKeyFilePath(DOWNLOAD_URL_KEY_FILE_NAME);
      chmodSync(keyFile, (statSync(keyFile).mode & 0o777) | FS_GROUP_BITS);
      expect(await outcomeOfStart()).toBe("started");
    });
  },
);
