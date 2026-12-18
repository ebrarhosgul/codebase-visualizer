import type { Metadata, Viewport } from "next";
import { headers } from "next/headers";
import { Geist, Geist_Mono } from "next/font/google";
import {
  SITE_SEO_CONFIG,
  buildJsonLdGraph,
  getSiteUrl,
  serializeJsonLd,
} from "@/lib/seo/metadata";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

const siteUrl = getSiteUrl();

export const viewport: Viewport = {
  themeColor: "#101019",
};

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),
  title: SITE_SEO_CONFIG.title,
  description: SITE_SEO_CONFIG.description,
  keywords: [...SITE_SEO_CONFIG.keywords],
  authors: [{ name: SITE_SEO_CONFIG.authorName, url: siteUrl }],
  creator: SITE_SEO_CONFIG.authorName,
  robots: {
    index: true,
    follow: true,
  },
  alternates: {
    canonical: "/",
  },
  openGraph: {
    type: "website",
    locale: "en_US",
    url: "/",
    siteName: SITE_SEO_CONFIG.siteName,
    title: SITE_SEO_CONFIG.title,
    description: SITE_SEO_CONFIG.description,
  },
  twitter: {
    card: "summary_large_image",
    title: SITE_SEO_CONFIG.title,
    description: SITE_SEO_CONFIG.description,
  },
};

const jsonLdPayload = serializeJsonLd(buildJsonLdGraph(siteUrl));

const themeScript = `(function() {
  try {
    var key = 'codebase-visualizer-workspace';
    var raw = localStorage.getItem(key);
    var theme = 'dark';
    if (raw) {
      var parsed = JSON.parse(raw);
      if (parsed && parsed.state && parsed.state.theme) {
        theme = parsed.state.theme;
      }
    }
    if (theme === 'system') {
      var prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
      theme = prefersDark ? 'dark' : 'light';
    }
    var metaTheme = document.querySelector('meta[name="theme-color"]');
    if (theme === 'light') {
      document.documentElement.classList.remove('dark');
      document.documentElement.classList.add('light');
      if (metaTheme) metaTheme.setAttribute('content', '#f4f3fa');
    } else {
      document.documentElement.classList.remove('light');
      document.documentElement.classList.add('dark');
      if (metaTheme) metaTheme.setAttribute('content', '#101019');
    }
  } catch (e) {
    document.documentElement.classList.add('dark');
  }
})();`;

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  // Per response CSP nonce set by src/middleware.ts, so the inline theme
  // script is allowed to run under the policy.
  const nonce = (await headers()).get("x-nonce") ?? undefined;

  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} dark`}
      suppressHydrationWarning
    >
      <head>
        {/* Browsers blank the nonce attribute after parsing, so the client
            always sees "" where the server rendered the value. */}
        <script
          nonce={nonce}
          suppressHydrationWarning
          dangerouslySetInnerHTML={{ __html: themeScript }}
        />
        <script
          type="application/ld+json"
          nonce={nonce}
          suppressHydrationWarning
          dangerouslySetInnerHTML={{ __html: jsonLdPayload }}
        />
      </head>
      <body className="min-h-screen bg-[var(--surface-canvas)] text-[var(--text-primary)] antialiased font-sans">
        {children}
      </body>
    </html>
  );
}
