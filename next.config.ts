import type { NextConfig } from "next";

/**
 * Baseline security headers for every response. The Content-Security-Policy is
 * set per request in src/middleware.ts because it carries a fresh nonce.
 */
const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "X-Frame-Options", value: "DENY" },
  {
    key: "Permissions-Policy",
    value: "camera=(), microphone=(), geolocation=()",
  },
];

const snapshotCacheHeaders = [
  {
    key: "Cache-Control",
    value: "public, max-age=3600, stale-while-revalidate=86400",
  },
];

const nextConfig: NextConfig = {
  async headers() {
    return [
      { source: "/:path*", headers: securityHeaders },
      { source: "/snapshots/:path*", headers: snapshotCacheHeaders },
    ];
  },
};

export default nextConfig;
