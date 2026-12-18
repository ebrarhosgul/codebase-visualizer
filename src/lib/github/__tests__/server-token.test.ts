import { afterEach, describe, expect, it, vi } from "vitest";
import {
  readServerGithubToken,
  resolveIngestGithubToken,
  validateServerGithubToken,
} from "../server-token";

describe("server-token", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  describe("validateServerGithubToken", () => {
    it("accepts valid ghp_, gho_, ghu_, and github_pat_ tokens and trims whitespace", () => {
      expect(validateServerGithubToken("  ghp_1234567890abcdef1234  ")).toBe(
        "ghp_1234567890abcdef1234",
      );
      expect(validateServerGithubToken("gho_1234567890abcdef1234")).toBe(
        "gho_1234567890abcdef1234",
      );
      expect(validateServerGithubToken("ghu_1234567890abcdef1234")).toBe(
        "ghu_1234567890abcdef1234",
      );
      expect(validateServerGithubToken("github_pat_1234567890abcdef")).toBe(
        "github_pat_1234567890abcdef",
      );
    });

    it("rejects ghs_ installation tokens, placeholders, short tokens, and whitespace", () => {
      expect(
        validateServerGithubToken("ghs_1234567890abcdef1234"),
      ).toBeUndefined();
      expect(
        validateServerGithubToken("replace-with-your-token-value"),
      ).toBeUndefined();
      expect(
        validateServerGithubToken(
          "github_pat_replace_with_public_only_read_only_token",
        ),
      ).toBeUndefined();
      expect(validateServerGithubToken("ghp_short")).toBeUndefined();
      expect(validateServerGithubToken("github_pat_short")).toBeUndefined();
      expect(validateServerGithubToken("   ")).toBeUndefined();
      expect(validateServerGithubToken(undefined)).toBeUndefined();
    });
  });

  describe("resolveIngestGithubToken", () => {
    it("enforces strict precedence: cookie > body > server > none", () => {
      const cookieWins = resolveIngestGithubToken({
        cookieToken: " ghp_cookie_token_1234567890 ",
        bodyToken: "ghp_body_token_1234567890",
        envToken: "ghp_server_token_1234567890",
      });
      expect(cookieWins.source).toBe("cookie");
      expect(cookieWins.token).toBe("ghp_cookie_token_1234567890");
      expect(cookieWins.activeSecrets).toContain("ghp_server_token_1234567890");

      const bodyWins = resolveIngestGithubToken({
        cookieToken: "   ",
        bodyToken: " ghp_body_token_1234567890 ",
        envToken: "ghp_server_token_1234567890",
      });
      expect(bodyWins.source).toBe("body");
      expect(bodyWins.token).toBe("ghp_body_token_1234567890");

      const serverFallback = resolveIngestGithubToken({
        cookieToken: undefined,
        bodyToken: "",
        envToken: " ghp_server_token_1234567890 ",
      });
      expect(serverFallback.source).toBe("server");
      expect(serverFallback.token).toBe("ghp_server_token_1234567890");

      const noneResult = resolveIngestGithubToken({
        envToken: "ghs_installation_token_123456",
      });
      expect(noneResult.source).toBe("none");
      expect(noneResult.token).toBeUndefined();
      expect(noneResult.activeSecrets).toContain(
        "ghs_installation_token_123456",
      );
    });
  });

  describe("readServerGithubToken", () => {
    it("logs a single redacted warning on malformed non-empty GITHUB_TOKEN and returns undefined", () => {
      vi.stubEnv("GITHUB_TOKEN", "ghs_bad_installation_token_1234567890");
      const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});

      const token = readServerGithubToken();
      expect(token).toBeUndefined();
      expect(warnSpy).toHaveBeenCalledTimes(1);
      expect(warnSpy.mock.calls[0]?.[0]).not.toContain("ghs_");
    });
  });
});
