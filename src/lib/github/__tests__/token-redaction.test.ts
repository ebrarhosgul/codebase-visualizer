import { describe, expect, it } from "vitest";
import { redactErrorMessage, redactGithubTokens } from "../token-redaction";

describe("token-redaction", () => {
  it("scrubs ghp_, github_pat_, gho_, ghs_, and ghu_ token prefixes", () => {
    const input =
      "Failed with ghp_1234567890abcdef and github_pat_abcdefghij123456 and gho_abcdefghij12 and ghs_abcdefghij12 and ghu_abcdefghij12";
    const result = redactGithubTokens(input);

    expect(result).not.toContain("ghp_");
    expect(result).not.toContain("github_pat_");
    expect(result).not.toContain("gho_");
    expect(result).not.toContain("ghs_");
    expect(result).not.toContain("ghu_");
    expect(result).toBe(
      "Failed with [REDACTED] and [REDACTED] and [REDACTED] and [REDACTED] and [REDACTED]",
    );
  });

  it("scrubs Bearer and token authorization headers", () => {
    const input =
      "Header Bearer super_secret_value_123 and token another_secret_456";
    const result = redactGithubTokens(input);

    expect(result).not.toContain("super_secret_value_123");
    expect(result).not.toContain("another_secret_456");
    expect(result).toBe("Header [REDACTED] and [REDACTED]");
  });

  it("scrubs ?token= and &token= query parameters while preserving param key", () => {
    const input =
      "https://codeload.github.com/o/r/tar.gz/main?foo=1&token=secret_tarball_tok&bar=2 and ?token=another_tok";
    const result = redactGithubTokens(input);

    expect(result).not.toContain("secret_tarball_tok");
    expect(result).not.toContain("another_tok");
    expect(result).toBe(
      "https://codeload.github.com/o/r/tar.gz/main?foo=1&token=[REDACTED]&bar=2 and ?token=[REDACTED]",
    );
  });

  it("scrubs exact activeSecrets and URL-encoded forms", () => {
    const customSecret = "custom+secret/with=chars";
    const encodedSecret = encodeURIComponent(customSecret);
    const input = `raw=${customSecret} encoded=${encodedSecret}`;
    const result = redactGithubTokens(input, [customSecret]);

    expect(result).toBe("raw=[REDACTED] encoded=[REDACTED]");
  });

  it("safely extracts and redacts Error and non-Error values in redactErrorMessage", () => {
    const err = new Error("Upstream failed with ghp_secret1234567890abcdef");
    expect(redactErrorMessage(err)).toBe("Upstream failed with [REDACTED]");
    expect(
      redactErrorMessage("String error token custom_secret_val", [
        "custom_secret_val",
      ]),
    ).toBe("String error [REDACTED]");
  });
});
