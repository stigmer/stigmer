/**
 * Pins the config loader's lenient env semantics: defaults on absence,
 * defaults on malformed values (silently — the leniency is contract),
 * an empty string is absent, explicit values win. The model-registry
 * refresh switch is only disabled by the literal "off", and the ready line is only turned on by
 * the literal "stdout". The Temporal connection settings are
 * the security exception: their reader (`@stigmer/temporal-codecs`) fails
 * the boot on a contradiction, and its own suite pins each rule; here the
 * config only has to carry its result. The sandbox runner lists are a
 * second exception, pinned below: a listed variable the server does not
 * have, a name on both lists, a runner secret on the plain list, or a name
 * a driver sets itself fails the boot; under a driver that starts a runner
 * image, so do HOME, the server's release and the Node settings the runner
 * layer clears at start, which `local-process` passes through. The OIDC
 * issuer is a third: https, or http on this machine's loopback alone, or the
 * boot fails. The wait for a sandbox with room is a fourth: a whole number
 * of seconds, 0 or more, or the boot fails. A bucket is a fifth: when either
 * store is s3, a missing bucket, access key ID or secret fails the boot,
 * naming the variable.
 */
import { describe, expect, it } from "vitest";

import {
  DEFAULT_GRPC_PORT,
  DEFAULT_MODEL_REGISTRY_UPSTREAM,
  defaultSandboxRunnerImage,
  loadConfig,
  MIN_SHARED_RUNNER_KEY_LENGTH,
  resolveSandboxRunnerImage,
} from "../config.js";

describe("STIGMER_SANDBOX_WAIT_SECONDS", () => {
  it("is 15 minutes unset, takes a whole number of seconds, 0 included", () => {
    expect(loadConfig({}).sandboxWaitSeconds).toBe(900);
    expect(loadConfig({ STIGMER_SANDBOX_WAIT_SECONDS: "" }).sandboxWaitSeconds).toBe(900);
    expect(loadConfig({ STIGMER_SANDBOX_WAIT_SECONDS: "120" }).sandboxWaitSeconds).toBe(120);
    expect(loadConfig({ STIGMER_SANDBOX_WAIT_SECONDS: "0" }).sandboxWaitSeconds).toBe(0);
  });

  it("fails the boot on anything else, naming the setting", () => {
    for (const value of ["-1", "15m", "1.5", "ten"]) {
      expect(() => loadConfig({ STIGMER_SANDBOX_WAIT_SECONDS: value }), value).toThrow(/STIGMER_SANDBOX_WAIT_SECONDS is ".*"; it takes a whole number of seconds/);
    }
  });
});

describe("STIGMER_SHARED_RUNNER_KEY", () => {
  it("is off unset or empty, and carries a long enough key", () => {
    expect(loadConfig({}).sharedRunnerKey).toBe("");
    expect(loadConfig({ STIGMER_SHARED_RUNNER_KEY: "  " }).sharedRunnerKey).toBe("");
    const key = "a".repeat(MIN_SHARED_RUNNER_KEY_LENGTH);
    expect(loadConfig({ STIGMER_SHARED_RUNNER_KEY: key }).sharedRunnerKey).toBe(key);
  });

  it("fails the boot on a short key, naming the setting and never echoing the value", () => {
    const short = "s3cr3t-but-short";
    let message = "";
    try {
      loadConfig({ STIGMER_SHARED_RUNNER_KEY: short });
    } catch (error) {
      message = error instanceof Error ? error.message : String(error);
    }
    expect(message).toMatch(/STIGMER_SHARED_RUNNER_KEY is 16 characters long; a shared-runner key must be at least 32/);
    expect(message).not.toContain(short);
  });
});

describe("an s3 store's settings", () => {
  const complete = {
    S3_BUCKET: "stigmer-artifacts",
    S3_ACCESS_KEY_ID: "test-access-key",
    S3_SECRET_ACCESS_KEY: "test-secret-key",
  };

  it("fails the boot without each required setting, naming it, for either store on s3", () => {
    for (const store of ["ARTIFACT_STORAGE_TYPE", "SKILL_ARTIFACT_STORAGE_TYPE"]) {
      for (const missing of ["S3_BUCKET", "S3_ACCESS_KEY_ID", "S3_SECRET_ACCESS_KEY"]) {
        expect(() => loadConfig({ ...complete, [missing]: "", [store]: "s3" }), `${store} ${missing}`).toThrow(
          `invalid S3 configuration: ${missing} is required when a storage type is s3`,
        );
      }
    }
  });

  it("loads a complete one, the endpoint left empty for AWS S3 itself", () => {
    const config = loadConfig({ ...complete, ARTIFACT_STORAGE_TYPE: "s3" });
    expect(config.s3Bucket).toBe("stigmer-artifacts");
    expect(config.s3Endpoint).toBe("");
  });

  it("asks nothing of a local store", () => {
    expect(() => loadConfig({ ARTIFACT_STORAGE_TYPE: "local" })).not.toThrow();
  });
});

describe("loadConfig", () => {
  it("returns the defaults for an empty environment", () => {
    const config = loadConfig({});
    expect(config.grpcPort).toBe(DEFAULT_GRPC_PORT);
    expect(config.logLevel).toBe("info");
    expect(config.env).toBe("local");
    expect(config.modelRegistryUpstream).toBe(DEFAULT_MODEL_REGISTRY_UPSTREAM);
    expect(config.modelRegistryRefreshEnabled).toBe(true);
  });

  it("reads explicit values", () => {
    const config = loadConfig({
      GRPC_PORT: "9000",
      LOG_LEVEL: "debug",
      ENV: "production",
      STIGMER_MODEL_REGISTRY_UPSTREAM: "http://127.0.0.1:1234",
    });
    expect(config.grpcPort).toBe(9000);
    expect(config.logLevel).toBe("debug");
    expect(config.env).toBe("production");
    expect(config.modelRegistryUpstream).toBe("http://127.0.0.1:1234");
  });

  it.each([
    ["not-a-number", DEFAULT_GRPC_PORT],
    ["7234x", DEFAULT_GRPC_PORT],
    ["", DEFAULT_GRPC_PORT],
  ])(
    "falls back on malformed GRPC_PORT %j to the default port",
    (raw, expected) => {
      expect(loadConfig({ GRPC_PORT: raw }).grpcPort).toBe(expected);
    },
  );

  it("treats empty-string env values as absent", () => {
    expect(loadConfig({ LOG_LEVEL: "" }).logLevel).toBe("info");
  });

  // The loopback default must survive any future refactor — a changed
  // default would
  // silently expose every bare-metal install's artifact lane.
  it("defaults the artifact file server host to loopback", () => {
    expect(loadConfig({}).artifactHttpHost).toBe("127.0.0.1");
  });

  it("reads an explicit ARTIFACT_HTTP_HOST (the container override)", () => {
    expect(loadConfig({ ARTIFACT_HTTP_HOST: "0.0.0.0" }).artifactHttpHost).toBe(
      "0.0.0.0",
    );
    // Empty string is absent, per the lenient loader.
    expect(loadConfig({ ARTIFACT_HTTP_HOST: "" }).artifactHttpHost).toBe(
      "127.0.0.1",
    );
  });

  // stigmer#2945: unset leaves the unified port's bind to the sign-in
  // posture (boot/listen-host.ts), so a server without sign-in stays on
  // loopback; the container images set it.
  it("reads GRPC_HOST, and leaves it to the sign-in posture when unset or blank", () => {
    expect(loadConfig({}).grpcHost).toBeUndefined();
    expect(loadConfig({ GRPC_HOST: "" }).grpcHost).toBeUndefined();
    expect(loadConfig({ GRPC_HOST: " 0.0.0.0 " }).grpcHost).toBe("0.0.0.0");
  });

  // stigmer#1089: the artifact lane's port and serve URL follow the unified
  // port the composition binds (boot/artifact-lane.ts), so the loader keeps
  // only what the operator set and derives nothing.
  it("leaves an unset or malformed ARTIFACT_HTTP_PORT unset, for the lane to derive", () => {
    expect(loadConfig({}).artifactHttpPort).toBeUndefined();
    expect(loadConfig({ GRPC_PORT: "0" }).artifactHttpPort).toBeUndefined();
    expect(loadConfig({ ARTIFACT_HTTP_PORT: "7300x" }).artifactHttpPort).toBeUndefined();
    expect(loadConfig({ ARTIFACT_HTTP_PORT: "7300" }).artifactHttpPort).toBe(7300);
    expect(loadConfig({ ARTIFACT_HTTP_PORT: "0" }).artifactHttpPort).toBe(0);
  });

  it("leaves an unset ARTIFACT_LOCAL_SERVE_URL empty, for the bound lane to answer", () => {
    expect(loadConfig({}).artifactLocalServeUrl).toBe("");
    expect(
      loadConfig({ ARTIFACT_LOCAL_SERVE_URL: "https://artifacts.stigmer.test" })
        .artifactLocalServeUrl,
    ).toBe("https://artifacts.stigmer.test");
  });

  // The console's public PKCE client
  // id is lenient on purpose — a CLI-only self-host that set the issuer
  // before this knob existed must keep booting on upgrade, and the served
  // console reports the gap itself.
  describe("temporalConnection (the STIGMER_TEMPORAL_* settings)", () => {
    it("is a plaintext connection when nothing is set", () => {
      expect(loadConfig({}).temporalConnection).toEqual({});
    });

    it("carries an API key, which implies TLS", () => {
      expect(loadConfig({ STIGMER_TEMPORAL_API_KEY: "k-1" }).temporalConnection).toEqual({
        tls: {},
        apiKey: "k-1",
      });
    });

    it("fails the boot on half a client pair", () => {
      expect(() =>
        loadConfig({ STIGMER_TEMPORAL_TLS_CLIENT_CERT_DATA: "-----BEGIN CERTIFICATE-----" }),
      ).toThrow(/mutual TLS needs both/);
    });
  });

  // stigmer#1357: the address runners are told to dial is its own fact.
  // Defaulting it to the server's own address keeps every co-located
  // install byte-identical; a clustered server overrides it for runners
  // that cannot resolve the cluster-internal name it dials itself.
  describe("runnerBootstrapTemporalAddress (STIGMER_RUNNER_BOOTSTRAP_TEMPORAL_ADDRESS)", () => {
    it("defaults to the address the server dials", () => {
      expect(loadConfig({}).runnerBootstrapTemporalAddress).toBe("localhost:7233");
      expect(
        loadConfig({ TEMPORAL_HOST_PORT: "temporal.internal:7233" }).runnerBootstrapTemporalAddress,
      ).toBe("temporal.internal:7233");
    });

    it("reads an explicit value, leaving the server's own address alone", () => {
      const config = loadConfig({
        TEMPORAL_HOST_PORT: "temporal.internal:7233",
        STIGMER_RUNNER_BOOTSTRAP_TEMPORAL_ADDRESS: "temporal.example.com:7233",
      });
      expect(config.runnerBootstrapTemporalAddress).toBe("temporal.example.com:7233");
      expect(config.temporalHostPort).toBe("temporal.internal:7233");
    });

    it("treats an empty string as absent", () => {
      expect(
        loadConfig({
          TEMPORAL_HOST_PORT: "temporal.internal:7233",
          STIGMER_RUNNER_BOOTSTRAP_TEMPORAL_ADDRESS: "",
        }).runnerBootstrapTemporalAddress,
      ).toBe("temporal.internal:7233");
    });
  });

  // stigmer#1374: the bridge runners are told to connect their built-in
  // tools to. Unset publishes none, so every install that sets nothing
  // keeps its runners on the local child; a set value is checked at boot
  // by the issuer's rule, since runners send each turn's credential to it.
  describe("runnerBootstrapMcpBridgeEndpoint (STIGMER_RUNNER_BOOTSTRAP_MCP_BRIDGE_ENDPOINT)", () => {
    const NAME = "STIGMER_RUNNER_BOOTSTRAP_MCP_BRIDGE_ENDPOINT";

    it("defaults to none", () => {
      expect(loadConfig({}).runnerBootstrapMcpBridgeEndpoint).toBe("");
    });

    it("reads an https URL, trimmed", () => {
      expect(
        loadConfig({ [NAME]: " https://mcp.example.com " }).runnerBootstrapMcpBridgeEndpoint,
      ).toBe("https://mcp.example.com");
    });

    it("treats an empty or blank string as absent", () => {
      expect(loadConfig({ [NAME]: "" }).runnerBootstrapMcpBridgeEndpoint).toBe("");
      expect(loadConfig({ [NAME]: "   " }).runnerBootstrapMcpBridgeEndpoint).toBe("");
    });

    it.each(["http://localhost:7234", "http://127.0.0.1:8080/mcp", "http://[::1]:7234"])(
      "takes plaintext on loopback: %s",
      (endpoint) => {
        expect(loadConfig({ [NAME]: endpoint }).runnerBootstrapMcpBridgeEndpoint).toBe(endpoint);
      },
    );

    it("refuses a value that is not a URL", () => {
      expect(() => loadConfig({ [NAME]: "mcp.example.com" })).toThrow(
        /STIGMER_RUNNER_BOOTSTRAP_MCP_BRIDGE_ENDPOINT "mcp\.example\.com" is not a valid URL/,
      );
    });

    it.each(["http://mcp.example.com", "http://0.0.0.0:7234", "ftp://mcp.example.com"])(
      "refuses anything but https off loopback: %s",
      (endpoint) => {
        expect(() => loadConfig({ [NAME]: endpoint })).toThrow(
          /must be an https URL .*http is accepted only on localhost, 127\.0\.0\.1 or \[::1\]/,
        );
      },
    );
  });

  describe("STIGMER_OIDC_ISSUER (https, or http on loopback only)", () => {
    const AUDIENCE = { STIGMER_OIDC_AUDIENCE: "https://stigmer.example.com/" };

    it("takes an https issuer", () => {
      expect(
        loadConfig({
          ...AUDIENCE,
          STIGMER_OIDC_ISSUER: "https://auth.example.com/realms/main",
        }).oidcIssuer,
      ).toBe("https://auth.example.com/realms/main");
    });

    it.each([
      "http://localhost:8080/realms/test",
      "http://127.0.0.1:43123",
      "http://[::1]:43123/issuer",
    ])("takes an http issuer on this machine's loopback: %s", (issuer) => {
      expect(
        loadConfig({ ...AUDIENCE, STIGMER_OIDC_ISSUER: issuer }).oidcIssuer,
      ).toBe(issuer);
    });

    it.each([
      "http://auth.example.com/realms/main",
      "http://10.0.0.7:8080",
      "http://0.0.0.0:8080",
      "ftp://auth.example.com",
    ])("refuses %s at boot, naming the https rule and the loopback exception", (issuer) => {
      expect(() =>
        loadConfig({ ...AUDIENCE, STIGMER_OIDC_ISSUER: issuer }),
      ).toThrow(
        /must be an https URL .*http is accepted only on localhost, 127\.0\.0\.1 or \[::1\]/,
      );
    });
  });

  describe("STIGMER_OIDC_DISCOVERY_URL (where the issuer's document is fetched from)", () => {
    const OIDC = {
      STIGMER_OIDC_ISSUER: "https://stigmer.example.com/idp/realms/stigmer",
      STIGMER_OIDC_AUDIENCE: "https://stigmer.example.com",
    };

    it("is empty by default", () => {
      expect(loadConfig(OIDC).oidcDiscoveryUrl).toBe("");
    });

    it("takes an in-cluster http address beside an https issuer", () => {
      const inside = "http://stigmer-keycloak.stigmer.svc:8080/idp/realms/stigmer";
      expect(
        loadConfig({ ...OIDC, STIGMER_OIDC_DISCOVERY_URL: inside }).oidcDiscoveryUrl,
      ).toBe(inside);
    });

    it.each(["not a url", "ftp://keycloak:8080"])("refuses %s at boot", (address) => {
      expect(() =>
        loadConfig({ ...OIDC, STIGMER_OIDC_DISCOVERY_URL: address }),
      ).toThrow(/STIGMER_OIDC_DISCOVERY_URL .* is not an http or https URL/);
    });

    it("refuses an address without an issuer", () => {
      expect(() =>
        loadConfig({ STIGMER_OIDC_DISCOVERY_URL: "http://keycloak:8080/realms/x" }),
      ).toThrow(/STIGMER_OIDC_DISCOVERY_URL is set without STIGMER_OIDC_ISSUER/);
    });
  });

  describe("STIGMER_OIDC_CONSOLE_CLIENT_ID (the console's sign-in client)", () => {
    const OIDC = {
      STIGMER_OIDC_ISSUER: "https://auth.example.com/realms/main",
      STIGMER_OIDC_AUDIENCE: "https://stigmer.example.com/",
    };

    it("is empty when absent, and the issuer alone still boots", () => {
      expect(loadConfig(OIDC).oidcConsoleClientId).toBe("");
    });

    it("reads the explicit value", () => {
      expect(
        loadConfig({
          ...OIDC,
          STIGMER_OIDC_CONSOLE_CLIENT_ID: "stigmer-console",
        }).oidcConsoleClientId,
      ).toBe("stigmer-console");
    });

    it("treats an empty string as absent", () => {
      expect(
        loadConfig({ ...OIDC, STIGMER_OIDC_CONSOLE_CLIENT_ID: "" })
          .oidcConsoleClientId,
      ).toBe("");
    });

    it("is carried even without an issuer — the posture, not this knob, decides whether it is used", () => {
      expect(
        loadConfig({ STIGMER_OIDC_CONSOLE_CLIENT_ID: "stigmer-console" })
          .oidcConsoleClientId,
      ).toBe("stigmer-console");
    });
  });

  it("disables the model-registry refresh only for the literal 'off'", () => {
    expect(
      loadConfig({ STIGMER_MODEL_REGISTRY_REFRESH: "off" })
        .modelRegistryRefreshEnabled,
    ).toBe(false);
    expect(
      loadConfig({ STIGMER_MODEL_REGISTRY_REFRESH: "false" })
        .modelRegistryRefreshEnabled,
    ).toBe(true);
    expect(loadConfig({}).modelRegistryRefreshEnabled).toBe(true);
  });

  it("announces the ready line only for the word 'stdout'", () => {
    expect(loadConfig({ STIGMER_READY_LINE: "stdout" }).readyLine).toBe(
      "stdout",
    );
    for (const value of ["1", "true", "STDOUT", ""]) {
      expect(
        loadConfig({ STIGMER_READY_LINE: value }).readyLine,
      ).toBeUndefined();
    }
    expect(loadConfig({}).readyLine).toBeUndefined();
  });

  it("limits a routine to 30 hand fires an hour unless the operator names a number", () => {
    expect(loadConfig({}).routineFiresPerHour).toBe(30);
    expect(loadConfig({ STIGMER_ROUTINE_FIRES_PER_HOUR: "5" }).routineFiresPerHour).toBe(5);
    expect(loadConfig({ STIGMER_ROUTINE_FIRES_PER_HOUR: "0" }).routineFiresPerHour).toBe(0);
    for (const value of ["", "lots", "5x"]) {
      expect(loadConfig({ STIGMER_ROUTINE_FIRES_PER_HOUR: value }).routineFiresPerHour).toBe(30);
    }
  });

  it("bounds the Postgres pool at 20 connections and a 10 s checkout unless the operator names positive values", () => {
    const defaults = loadConfig({});
    expect(defaults.databasePoolMax).toBe(20);
    expect(defaults.databasePoolCheckoutTimeoutMs).toBe(10_000);
    const set = loadConfig({
      DATABASE_POOL_MAX: "40",
      DATABASE_POOL_CHECKOUT_TIMEOUT_MS: "2500",
    });
    expect(set.databasePoolMax).toBe(40);
    expect(set.databasePoolCheckoutTimeoutMs).toBe(2500);
    for (const value of ["", "0", "-5", "many", "5x"]) {
      const malformed = loadConfig({
        DATABASE_POOL_MAX: value,
        DATABASE_POOL_CHECKOUT_TIMEOUT_MS: value,
      });
      expect(malformed.databasePoolMax).toBe(20);
      expect(malformed.databasePoolCheckoutTimeoutMs).toBe(10_000);
    }
  });

  it("caps a File at 500 MB unless the operator names a positive size", () => {
    expect(loadConfig({}).fileMaxBytes).toBe(500 * 1024 * 1024);
    expect(loadConfig({ FILE_MAX_BYTES: "1048576" }).fileMaxBytes).toBe(1048576);
    for (const value of ["", "0", "-5", "big", "5x"]) {
      expect(loadConfig({ FILE_MAX_BYTES: value }).fileMaxBytes).toBe(500 * 1024 * 1024);
    }
  });

  describe("the sandbox runner image (STIGMER_SANDBOX_RUNNER_IMAGE)", () => {
    it("defaults to the image of the server's own release", () => {
      expect(defaultSandboxRunnerImage("3.41.0")).toBe(
        "ghcr.io/stigmer/runner:v3.41.0",
      );
      expect(defaultSandboxRunnerImage("3.42.0-rc.1")).toBe(
        "ghcr.io/stigmer/runner:v3.42.0-rc.1",
      );
    });

    it("follows latest when no image of the server's version is published", () => {
      for (const version of [
        "dev",
        "0.0.0-dev",
        "3.42.0-dev.20261003120000.g58ac1f2",
        "0.0.0-local.20261004150608",
      ]) {
        expect(defaultSandboxRunnerImage(version)).toBe(
          "ghcr.io/stigmer/runner:latest",
        );
      }
    });

    it("records only the image the operator names, empty for the composition's default", () => {
      expect(loadConfig({}).sandboxRunnerImage).toBe("");
      expect(
        loadConfig({ STIGMER_SANDBOX_RUNNER_IMAGE: "registry.example/runner@sha256:abc" })
          .sandboxRunnerImage,
      ).toBe("registry.example/runner@sha256:abc");
    });

    it("refuses the Docker driver's latest default on an arm64 machine, naming the setting that fixes it", () => {
      // `latest` is published for linux/amd64 alone, so a non-release server
      // on arm64 would otherwise boot and fail its first conversation inside
      // Docker. The three points the operator needs ride in the one message.
      expect(() =>
        resolveSandboxRunnerImage("", "docker", "0.0.0-local.20261004150608", "arm64"),
      ).toThrow(/linux\/amd64 only/);
      expect(() =>
        resolveSandboxRunnerImage("", "docker", "0.0.0-local.20261004150608", "arm64"),
      ).toThrow(/this machine|on arm64/);
      expect(() =>
        resolveSandboxRunnerImage("", "docker", "0.0.0-local.20261004150608", "arm64"),
      ).toThrow(/STIGMER_SANDBOX_RUNNER_IMAGE/);
      expect(() =>
        resolveSandboxRunnerImage("", "docker", "0.0.0-local.20261004150608", "arm64"),
      ).toThrow(/docker pull --platform linux\/amd64 ghcr\.io\/stigmer\/runner:latest/);
    });

    it("uses an image the operator names as it is, on any machine", () => {
      expect(
        resolveSandboxRunnerImage(
          "registry.example/runner@sha256:abc",
          "docker",
          "0.0.0-local.20261004150608",
          "arm64",
        ),
      ).toBe("registry.example/runner@sha256:abc");
    });

    it("leaves a release tag, an amd64 machine and every other driver as they were", () => {
      expect(resolveSandboxRunnerImage("", "docker", "3.41.0", "arm64")).toBe(
        "ghcr.io/stigmer/runner:v3.41.0",
      );
      expect(
        resolveSandboxRunnerImage("", "docker", "0.0.0-local.20261004150608", "x64"),
      ).toBe("ghcr.io/stigmer/runner:latest");
      for (const driver of ["", "local-process", "agent-sandbox", "substrate"]) {
        expect(
          resolveSandboxRunnerImage("", driver, "0.0.0-local.20261004150608", "arm64"),
        ).toBe("ghcr.io/stigmer/runner:latest");
      }
    });
  });

  describe("the sandbox runner lists (STIGMER_SANDBOX_RUNNER_ENV / _SECRETS)", () => {
    it("are empty by default", () => {
      const config = loadConfig({});
      expect(config.sandboxRunnerEnv).toEqual({});
      expect(config.sandboxRunnerSecretEnv).toEqual({});
    });

    it("take each listed name's value from the server's environment", () => {
      const config = loadConfig({
        STIGMER_SANDBOX_RUNNER_ENV: "ANTHROPIC_BASE_URL",
        STIGMER_SANDBOX_RUNNER_SECRETS: " ANTHROPIC_API_KEY , OPENAI_API_KEY ,",
        ANTHROPIC_BASE_URL: "http://gateway.example:8080",
        ANTHROPIC_API_KEY: "sk-a",
        OPENAI_API_KEY: "sk-b",
      });
      expect(config.sandboxRunnerEnv).toEqual({ ANTHROPIC_BASE_URL: "http://gateway.example:8080" });
      expect(config.sandboxRunnerSecretEnv).toEqual({ ANTHROPIC_API_KEY: "sk-a", OPENAI_API_KEY: "sk-b" });
    });

    it("fail the boot on a listed name the server does not set", () => {
      expect(() => loadConfig({ STIGMER_SANDBOX_RUNNER_SECRETS: "ANTHROPIC_API_KEY" })).toThrow(
        /lists ANTHROPIC_API_KEY, but this server's environment does not set it/,
      );
    });

    it("fail the boot on a name in both lists, a malformed name, a secret listed as plain, or a name a driver sets itself", () => {
      expect(() =>
        loadConfig({ STIGMER_SANDBOX_RUNNER_ENV: "K", STIGMER_SANDBOX_RUNNER_SECRETS: "K", K: "v" }),
      ).toThrow(/in both/);
      expect(() => loadConfig({ STIGMER_SANDBOX_RUNNER_ENV: "NOT-A-NAME" })).toThrow(/not an environment variable name/);
      expect(() => loadConfig({ STIGMER_SANDBOX_RUNNER_ENV: "ANTHROPIC_API_KEY", ANTHROPIC_API_KEY: "sk" })).toThrow(
        /one of the runner's secrets/,
      );
      for (const owned of ["STIGMER_TOKEN", "STIGMER_TASK_QUEUE", "STIGMER_TEMPORAL_API_KEY"]) {
        expect(() => loadConfig({ STIGMER_SANDBOX_RUNNER_SECRETS: owned, [owned]: "x" })).toThrow(
          /every sandbox driver sets itself/,
        );
      }
    });

    it("fail the boot, under a driver that starts a runner image, on HOME, the server's release and a Node setting the runner layer clears at start", () => {
      for (const driver of ["agent-sandbox", "docker", "substrate", "a-composition-driver"]) {
        for (const list of ["STIGMER_SANDBOX_RUNNER_ENV", "STIGMER_SANDBOX_RUNNER_SECRETS"]) {
          for (const owned of ["HOME", "STIGMER_SERVER_RELEASE"]) {
            expect(() => loadConfig({ SANDBOX_PROVISIONER_TYPE: driver, [list]: owned, [owned]: "x" })).toThrow(
              `${list} lists ${owned}, which the ${driver} sandbox driver sets itself — remove it from the list`,
            );
          }
          for (const cleared of ["NODE_OPTIONS", "NODE_PATH"]) {
            expect(() =>
              loadConfig({ SANDBOX_PROVISIONER_TYPE: driver, [list]: cleared, [cleared]: "--max-old-space-size=4096" }),
            ).toThrow(
              `${list} lists ${cleared}, which the runner layer clears when the runner starts, so the runner's Node and the commands its agents run never see it — remove it from the list`,
            );
          }
        }
      }
    });

    it("pass HOME, the server's release and the Node settings through for local-process, which starts no runner image", () => {
      const config = loadConfig({
        SANDBOX_PROVISIONER_TYPE: "local-process",
        STIGMER_SANDBOX_RUNNER_ENV: "HOME,STIGMER_SERVER_RELEASE,NODE_OPTIONS,NODE_PATH",
        HOME: "/home/op",
        STIGMER_SERVER_RELEASE: "3.42.0",
        NODE_OPTIONS: "--max-old-space-size=4096",
        NODE_PATH: "/opt/lib",
      });
      expect(config.sandboxRunnerEnv).toEqual({
        HOME: "/home/op",
        STIGMER_SERVER_RELEASE: "3.42.0",
        NODE_OPTIONS: "--max-old-space-size=4096",
        NODE_PATH: "/opt/lib",
      });
    });
  });

  describe("STIGMER_RUNNER_PROVIDERS", () => {
    it("is undefined when unset: the server cannot tell what its runners reach", () => {
      expect(loadConfig({}).runnerProviders).toBeUndefined();
    });

    it("is empty when set to nothing: the runners reach no provider", () => {
      expect(loadConfig({ STIGMER_RUNNER_PROVIDERS: "" }).runnerProviders).toEqual(new Set());
      expect(loadConfig({ STIGMER_RUNNER_PROVIDERS: " , " }).runnerProviders).toEqual(new Set());
    });

    it("holds the listed providers, spaces trimmed", () => {
      expect(loadConfig({ STIGMER_RUNNER_PROVIDERS: "anthropic, openai, google" }).runnerProviders).toEqual(
        new Set(["anthropic", "openai", "google"]),
      );
    });

    it("refuses a name that is not a provider, so a typo never reads as a missing one", () => {
      expect(() => loadConfig({ STIGMER_RUNNER_PROVIDERS: "anthropic,gemini" })).toThrow(
        'STIGMER_RUNNER_PROVIDERS lists "gemini", which is not a model provider — list any of anthropic, openai, google',
      );
    });
  });
});

describe("retired settings", () => {
  it("stops a boot that still sets STIGMER_SANDBOX_TEMPORAL_ADDRESS, naming what replaced it", () => {
    expect(() => loadConfig({ STIGMER_SANDBOX_TEMPORAL_ADDRESS: "temporal:7233" })).toThrow(
      "STIGMER_SANDBOX_TEMPORAL_ADDRESS is retired: a sandbox's runner reaches Temporal only through the Stigmer server, at STIGMER_SANDBOX_BACKEND_ENDPOINT; remove the setting",
    );
    expect(() => loadConfig({ STIGMER_SANDBOX_TEMPORAL_ADDRESS: "" })).toThrow(/is retired/);
  });

  it("stops a boot that still sets STIGMER_SANDBOX_SUBSTRATE_STORAGE_LOCATION, naming Substrate's own store", () => {
    expect(() =>
      loadConfig({ STIGMER_SANDBOX_SUBSTRATE_STORAGE_LOCATION: "gs://ate-snapshots/stigmer" }),
    ).toThrow(
      "STIGMER_SANDBOX_SUBSTRATE_STORAGE_LOCATION is retired: Agent Substrate v1.0 stores every snapshot under its API server's own --snapshot-location and refuses a template that names one; remove the setting",
    );
  });
});
