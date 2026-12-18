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

    it("accepts exact minimum length boundaries and rejects one character shorter (AC-1)", () => {
      const minShort = `ghp_${"a".repeat(16)}`;
      const tooShort = `ghp_${"a".repeat(15)}`;
      const minFineGrained = `github_pat_${"a".repeat(14)}`;
      const tooShortFineGrained = `github_pat_${"a".repeat(13)}`;

      expect(validateServerGithubToken(minShort)).toBe(minShort);
      expect(validateServerGithubToken(tooShort)).toBeUndefined();
      expect(validateServerGithubToken(minFineGrained)).toBe(minFineGrained);
      expect(validateServerGithubToken(tooShortFineGrained)).toBeUndefined();
    });

    it("rejects placeholder tokens case insensitively even with valid prefix and length (AC-1)", () => {
      expect(
        validateServerGithubToken("ghp_YOUR_TOKEN_1234567890"),
      ).toBeUndefined();
      expect(
        validateServerGithubToken("github_pat_Placeholder_123456"),
      ).toBeUndefined();
      expect(
        validateServerGithubToken("gho_REPLACE_WITH_REAL_1234"),
      ).toBeUndefined();
    });

    it("rejects empty strings, unknown prefixes, and invalid body characters (AC-1)", () => {
      expect(validateServerGithubToken("")).toBeUndefined();
      expect(
        validateServerGithubToken("ghr_1234567890abcdef1234"),
      ).toBeUndefined();
      expect(
        validateServerGithubToken("ghp_12345678-90abcdef1234"),
      ).toBeUndefined();
      expect(
        validateServerGithubToken("ghp_12345678 90abcdef1234"),
      ).toBeUndefined();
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

    it("falls back to server token when cookie and body tokens are whitespace only (AC-2)", () => {
      const result = resolveIngestGithubToken({
        cookieToken: "   ",
        bodyToken: "\t\n",
        envToken: "ghp_server_token_1234567890",
      });

      expect(result.source).toBe("server");
      expect(result.token).toBe("ghp_server_token_1234567890");
    });

    it("returns none with empty activeSecrets when all inputs are missing or blank (AC-1)", () => {
      const result = resolveIngestGithubToken({
        cookieToken: undefined,
        bodyToken: "",
        envToken: "   ",
      });

      expect(result.source).toBe("none");
      expect(result.token).toBeUndefined();
      expect(result.activeSecrets).toEqual([]);
    });

    it("deduplicates activeSecrets while keeping both raw and trimmed variants for redaction (AC-6)", () => {
      const rawServer = "  ghp_shared_token_1234567890  ";
      const trimmed = "ghp_shared_token_1234567890";

      const result = resolveIngestGithubToken({
        cookieToken: trimmed,
        bodyToken: trimmed,
        envToken: rawServer,
      });

      expect(result.activeSecrets).toEqual([trimmed, rawServer]);
    });

    it("retains placeholder envToken in activeSecrets while falling back to none (AC-1, AC-6)", () => {
      const placeholder = "github_pat_replace_with_public_only_token";

      const result = resolveIngestGithubToken({
        envToken: placeholder,
      });

      expect(result.source).toBe("none");
      expect(result.token).toBeUndefined();
      expect(result.activeSecrets).toEqual([placeholder]);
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

    it("returns trimmed valid GITHUB_TOKEN without logging a warning (AC-1)", () => {
      vi.stubEnv("GITHUB_TOKEN", "  github_pat_1234567890abcdef  ");
      const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});

      const token = readServerGithubToken();

      expect(token).toBe("github_pat_1234567890abcdef");
      expect(warnSpy).not.toHaveBeenCalled();
    });

    it("returns undefined silently when GITHUB_TOKEN is unset, empty, or whitespace (AC-1)", () => {
      const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});

      vi.stubEnv("GITHUB_TOKEN", "");
      expect(readServerGithubToken()).toBeUndefined();

      vi.stubEnv("GITHUB_TOKEN", "   ");
      expect(readServerGithubToken()).toBeUndefined();

      vi.stubEnv("GITHUB_TOKEN", undefined as unknown as string);
      expect(readServerGithubToken()).toBeUndefined();

      expect(warnSpy).not.toHaveBeenCalled();
    });

    it("logs a single redacted warning when GITHUB_TOKEN is a placeholder value (AC-1, AC-6)", () => {
      const placeholder = "github_pat_replace_with_public_only_token";
      vi.stubEnv("GITHUB_TOKEN", placeholder);
      const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});

      const token = readServerGithubToken();

      expect(token).toBeUndefined();
      expect(warnSpy).toHaveBeenCalledTimes(1);
      expect(warnSpy.mock.calls[0]?.[0]).not.toContain(placeholder);
    });
  });
});
