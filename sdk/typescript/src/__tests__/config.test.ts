import { describe, it, expect } from "vitest";
import { validateConfig, type StigmerConfig } from "../config";

describe("validateConfig", () => {
  const validApiKeyConfig: StigmerConfig = {
    baseUrl: "https://api.stigmer.ai",
    apiKey: "stk_test_abc123",
  };

  const validTokenProviderConfig: StigmerConfig = {
    baseUrl: "https://api.stigmer.ai",
    getAccessToken: () => "token",
  };

  it("accepts a valid config with apiKey", () => {
    expect(() => validateConfig(validApiKeyConfig)).not.toThrow();
  });

  it("accepts a valid config with getAccessToken", () => {
    expect(() => validateConfig(validTokenProviderConfig)).not.toThrow();
  });

  it("rejects missing baseUrl", () => {
    expect(() =>
      validateConfig({ baseUrl: "", apiKey: "key" }),
    ).toThrow("stigmer: baseUrl is required");
  });

  it("rejects missing both apiKey and getAccessToken", () => {
    expect(() =>
      validateConfig({ baseUrl: "https://api.stigmer.ai" }),
    ).toThrow("stigmer: either apiKey or getAccessToken must be provided");
  });

  it("accepts missing both apiKey and getAccessToken on http://localhost", () => {
    expect(() =>
      validateConfig({ baseUrl: "http://localhost:7234" }),
    ).not.toThrow();
  });

  it("rejects empty apiKey without getAccessToken", () => {
    expect(() =>
      validateConfig({ baseUrl: "https://api.stigmer.ai", apiKey: "" }),
    ).toThrow("stigmer: either apiKey or getAccessToken must be provided");
  });

  it("rejects providing both apiKey and getAccessToken", () => {
    expect(() =>
      validateConfig({
        baseUrl: "https://api.stigmer.ai",
        apiKey: "stk_test_abc123",
        getAccessToken: () => "token",
      }),
    ).toThrow(
      "stigmer: apiKey and getAccessToken are mutually exclusive — provide one, not both",
    );
  });

  it("rejects providing both apiKey and getAccessToken on http://localhost", () => {
    expect(() =>
      validateConfig({
        baseUrl: "http://localhost:7234",
        apiKey: "stk_test_abc123",
        getAccessToken: () => "token",
      }),
    ).toThrow(
      "stigmer: apiKey and getAccessToken are mutually exclusive — provide one, not both",
    );
  });
});
