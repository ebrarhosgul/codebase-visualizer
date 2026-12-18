import { redactGithubTokens } from "./token-redaction";

/**
 * Origin of the active GitHub token for a single ingestion request.
 */
export type GithubTokenSource = "cookie" | "body" | "server" | "none";

/**
 * Resolved GitHub token state for a request, retaining all known secrets
 * for downstream redaction even if a server token is downgraded on 401.
 */
export interface ResolvedGithubToken {
  readonly token: string | undefined;
  readonly source: GithubTokenSource;
  readonly activeSecrets: readonly string[];
}

/**
 * Inputs for resolving the effective GitHub token for an ingestion request.
 */
export interface ResolveIngestGithubTokenInput {
  readonly cookieToken?: string;
  readonly bodyToken?: string;
  readonly envToken?: string;
}

const SHORT_PREFIX_SERVER_TOKEN_PATTERN = /^(?:ghp|gho|ghu)_[A-Za-z0-9_]{16,}$/;
const FINE_GRAINED_SERVER_TOKEN_PATTERN = /^github_pat_[A-Za-z0-9_]{14,}$/;
const PLACEHOLDER_TOKEN_PATTERN = /replace[_-]with|your[_-]token|placeholder/i;

/**
 * Validates and trims a server-side `GITHUB_TOKEN` value.
 * Accepts `ghp_`, `gho_`, `ghu_` (>= 20 chars) and `github_pat_` (>= 25 chars)
 * with `[A-Za-z0-9_]` body characters. Rejects `ghs_` installation tokens,
 * placeholders, and empty or whitespace values.
 */
export function validateServerGithubToken(
  rawToken: string | undefined,
): string | undefined {
  if (!rawToken || typeof rawToken !== "string") {
    return undefined;
  }

  const trimmed = rawToken.trim();
  if (!trimmed) {
    return undefined;
  }

  if (PLACEHOLDER_TOKEN_PATTERN.test(trimmed)) {
    return undefined;
  }

  if (
    SHORT_PREFIX_SERVER_TOKEN_PATTERN.test(trimmed) ||
    FINE_GRAINED_SERVER_TOKEN_PATTERN.test(trimmed)
  ) {
    return trimmed;
  }

  return undefined;
}

/**
 * Purely resolves the effective GitHub token with strict precedence:
 * 1. Decrypted visitor `github_pat` cookie
 * 2. Trimmed non-empty request body `githubToken`
 * 3. Validated server `GITHUB_TOKEN`
 * 4. Unauthenticated (`undefined`)
 */
export function resolveIngestGithubToken(
  input: ResolveIngestGithubTokenInput,
): ResolvedGithubToken {
  const activeSecrets: string[] = [];
  const seenSecrets = new Set<string>();

  const recordSecret = (value: string | undefined) => {
    if (!value) {
      return;
    }
    const trimmed = value.trim();
    if (!trimmed) {
      return;
    }
    if (!seenSecrets.has(value)) {
      seenSecrets.add(value);
      activeSecrets.push(value);
    }
    if (!seenSecrets.has(trimmed)) {
      seenSecrets.add(trimmed);
      activeSecrets.push(trimmed);
    }
  };

  recordSecret(input.cookieToken);
  recordSecret(input.bodyToken);
  recordSecret(input.envToken);

  const trimmedCookie = input.cookieToken?.trim();
  if (trimmedCookie) {
    return {
      token: trimmedCookie,
      source: "cookie",
      activeSecrets,
    };
  }

  const trimmedBody = input.bodyToken?.trim();
  if (trimmedBody) {
    return {
      token: trimmedBody,
      source: "body",
      activeSecrets,
    };
  }

  const validEnvToken = validateServerGithubToken(input.envToken);
  if (validEnvToken) {
    return {
      token: validEnvToken,
      source: "server",
      activeSecrets,
    };
  }

  return {
    token: undefined,
    source: "none",
    activeSecrets,
  };
}

/**
 * Thin edge wrapper reading `process.env.GITHUB_TOKEN`.
 * Logs a single redacted warning if a non-empty value is malformed,
 * and returns the trimmed valid token or `undefined`.
 */
export function readServerGithubToken(): string | undefined {
  const raw = process.env.GITHUB_TOKEN;
  if (!raw || !raw.trim()) {
    return undefined;
  }

  const validated = validateServerGithubToken(raw);
  if (!validated) {
    const safeWarning = redactGithubTokens(
      "[github] Ignoring malformed GITHUB_TOKEN environment variable; falling back to unauthenticated requests.",
      [raw],
    );
    console.warn(safeWarning);
    return undefined;
  }

  return validated;
}
