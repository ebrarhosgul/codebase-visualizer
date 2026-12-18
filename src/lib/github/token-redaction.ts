const REDACTED_PLACEHOLDER = "[REDACTED]";

const GITHUB_SHORT_PREFIX_PATTERN =
  /\b(?:ghp|gho|ghs|ghu)_[A-Za-z0-9_]{10,}\b/g;
const GITHUB_PAT_PREFIX_PATTERN = /\bgithub_pat_[A-Za-z0-9_]{10,}\b/g;
const AUTH_HEADER_PATTERN = /\b(?:Bearer|token)\s+\S+/gi;
const QUERY_TOKEN_PATTERN = /([?&]token=)[^&\s]+/gi;

function replaceAllLiteral(
  input: string,
  needle: string,
  replacement: string,
): string {
  if (!needle) {
    return input;
  }
  return input.split(needle).join(replacement);
}

/**
 * Scrubs GitHub tokens, authorization headers, token query parameters, and
 * known active secrets (including URL-encoded forms) from arbitrary text.
 */
export function redactGithubTokens(
  text: string,
  activeSecrets: readonly string[] = [],
): string {
  if (!text) {
    return "";
  }

  let sanitized = text;

  const secretCandidates = new Set<string>();
  for (const secret of activeSecrets) {
    if (!secret) {
      continue;
    }
    secretCandidates.add(secret);
    const trimmed = secret.trim();
    if (trimmed) {
      secretCandidates.add(trimmed);
      const encoded = encodeURIComponent(trimmed);
      if (encoded !== trimmed) {
        secretCandidates.add(encoded);
      }
    }
    const rawEncoded = encodeURIComponent(secret);
    if (rawEncoded !== secret) {
      secretCandidates.add(rawEncoded);
    }
  }

  const orderedSecrets = Array.from(secretCandidates).sort(
    (a, b) => b.length - a.length,
  );
  for (const secret of orderedSecrets) {
    sanitized = replaceAllLiteral(sanitized, secret, REDACTED_PLACEHOLDER);
  }

  sanitized = sanitized
    .replace(QUERY_TOKEN_PATTERN, `$1${REDACTED_PLACEHOLDER}`)
    .replace(AUTH_HEADER_PATTERN, REDACTED_PLACEHOLDER)
    .replace(GITHUB_PAT_PREFIX_PATTERN, REDACTED_PLACEHOLDER)
    .replace(GITHUB_SHORT_PREFIX_PATTERN, REDACTED_PLACEHOLDER);

  return sanitized;
}

/**
 * Safely extracts an error message and scrubs all GitHub token material.
 */
export function redactErrorMessage(
  err: unknown,
  activeSecrets: readonly string[] = [],
): string {
  const rawMessage = err instanceof Error ? err.message : String(err);
  return redactGithubTokens(rawMessage, activeSecrets);
}
