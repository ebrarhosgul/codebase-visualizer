/**
 * Canonical SEO and AEO metadata configuration, FAQ items, and JSON-LD builders
 * for Codebase Visualizer (Spec 0016).
 */

export const DEFAULT_SITE_URL = "https://codebase-visualizer-ebrar.vercel.app";

export interface FaqItem {
  readonly question: string;
  readonly answer: string;
}

export interface SiteSeoConfig {
  readonly siteName: string;
  readonly title: string;
  readonly description: string;
  readonly tagline: string;
  readonly authorName: string;
  readonly keywords: readonly string[];
  readonly featureList: readonly string[];
}

export const SITE_SEO_CONFIG: SiteSeoConfig = {
  siteName: "Codebase Visualizer",
  title: "Codebase Visualizer",
  description:
    "Turn any public GitHub repository into an interactive architecture map. Inspect module dependencies, explore source files side by side, and trace code paths.",
  tagline: "Interactive architecture maps from GitHub repositories",
  authorName: "Ebrar Hosgul",
  keywords: [
    "codebase visualizer",
    "GitHub architecture map",
    "dependency graph",
    "AST code analysis",
    "TypeScript visualizer",
    "JavaScript dependency tree",
    "software architecture explorer",
    "Next.js codebase map",
  ],
  featureList: [
    "In memory TypeScript and JavaScript AST dependency extraction",
    "Interactive hierarchical architecture graph with layer filtering",
    "Bidirectional deep linking between graph nodes and Monaco source code",
    "Natural language path tracing and zero friction demo exploration",
    "Client side IndexedDB repository caching",
  ],
} as const;

export const FAQ_ITEMS: readonly FaqItem[] = [
  {
    question: "What does Codebase Visualizer do?",
    answer:
      "Turns any public GitHub repository into an interactive architecture map with side by side source code inspection and natural language path tracing.",
  },
  {
    question: "Which languages and frameworks are supported?",
    answer:
      "Supports TypeScript and JavaScript repositories including Next.js, React, and Node.js codebases parsed in memory via AST analysis.",
  },
  {
    question: "Is my repository data stored on a server?",
    answer:
      "Public repositories are fetched and parsed in memory on demand, with optional client side IndexedDB caching in your browser.",
  },
  {
    question: "Is Codebase Visualizer free to use?",
    answer:
      "Yes, Codebase Visualizer is free to use in any modern desktop or mobile browser.",
  },
] as const;

/**
 * Resolves the canonical site origin from NEXT_PUBLIC_SITE_URL.
 * Validates with new URL(), rejects non HTTP(S) protocols or embedded
 * credentials, strips any path or trailing slash to parsed.origin, and falls
 * back to DEFAULT_SITE_URL when unset or invalid.
 */
export function getSiteUrl(
  rawUrl: string | undefined = process.env.NEXT_PUBLIC_SITE_URL,
): string {
  const trimmed = rawUrl?.trim();
  if (!trimmed) {
    return DEFAULT_SITE_URL;
  }

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return DEFAULT_SITE_URL;
    }
    if (parsed.username !== "" || parsed.password !== "") {
      return DEFAULT_SITE_URL;
    }
    return parsed.origin;
  } catch {
    return DEFAULT_SITE_URL;
  }
}

/**
 * Derives the host (including port if present) from NEXT_PUBLIC_SITE_URL via
 * getSiteUrl(). Falls back to the default production host when unset or invalid.
 */
export function getSiteHost(
  rawUrl: string | undefined = process.env.NEXT_PUBLIC_SITE_URL,
): string {
  return new URL(getSiteUrl(rawUrl)).host;
}

/**
 * Formats the shared SEO configuration and FAQ items into a concise llms.txt
 * markdown summary for AI answer engines and crawlers.
 */
export function buildLlmsTxt(siteUrl: string): string {
  const normalizedUrl = getSiteUrl(siteUrl);
  const featureLines = SITE_SEO_CONFIG.featureList.map(
    (feature) => `- ${feature}`,
  );
  const faqLines = FAQ_ITEMS.flatMap((item) => [
    `### ${item.question}`,
    item.answer,
    "",
  ]);

  return [
    `# ${SITE_SEO_CONFIG.title}`,
    "",
    `> ${SITE_SEO_CONFIG.description}`,
    "",
    "## Features",
    "",
    ...featureLines,
    "",
    "## Links",
    "",
    `- [Workspace](${normalizedUrl}/)`,
    `- [Sitemap](${normalizedUrl}/sitemap.xml)`,
    `- [Robots](${normalizedUrl}/robots.txt)`,
    "",
    "## Frequently Asked Questions",
    "",
    ...faqLines,
  ]
    .join("\n")
    .trimEnd()
    .concat("\n");
}

export interface JsonLdGraph {
  readonly "@context": "https://schema.org";
  readonly "@graph": readonly [
    {
      readonly "@type": "SoftwareApplication";
      readonly name: string;
      readonly description: string;
      readonly url: string;
      readonly image: string;
      readonly applicationCategory: "DeveloperApplication";
      readonly operatingSystem: "Any";
      readonly offers: {
        readonly "@type": "Offer";
        readonly price: "0";
        readonly priceCurrency: "USD";
      };
      readonly featureList: readonly string[];
      readonly author: {
        readonly "@type": "Person";
        readonly name: string;
        readonly url: string;
      };
    },
    {
      readonly "@type": "FAQPage";
      readonly mainEntity: ReadonlyArray<{
        readonly "@type": "Question";
        readonly name: string;
        readonly acceptedAnswer: {
          readonly "@type": "Answer";
          readonly text: string;
        };
      }>;
    },
  ];
}

/**
 * Builds the combined SoftwareApplication and FAQPage JSON-LD graph for
 * search engines and AI answer engines.
 */
export function buildJsonLdGraph(siteUrl: string): JsonLdGraph {
  const normalizedSiteUrl = getSiteUrl(siteUrl);
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "SoftwareApplication",
        name: SITE_SEO_CONFIG.title,
        description: SITE_SEO_CONFIG.description,
        url: `${normalizedSiteUrl}/`,
        image: `${normalizedSiteUrl}/opengraph-image`,
        applicationCategory: "DeveloperApplication",
        operatingSystem: "Any",
        offers: {
          "@type": "Offer",
          price: "0",
          priceCurrency: "USD",
        },
        featureList: SITE_SEO_CONFIG.featureList,
        author: {
          "@type": "Person",
          name: SITE_SEO_CONFIG.authorName,
          url: normalizedSiteUrl,
        },
      },
      {
        "@type": "FAQPage",
        mainEntity: FAQ_ITEMS.map((item) => ({
          "@type": "Question",
          name: item.question,
          acceptedAnswer: {
            "@type": "Answer",
            text: item.answer,
          },
        })),
      },
    ],
  };
}

/**
 * Serializes a JSON-LD object safely for inline <script> injection by escaping
 * '<' characters so closing script tags cannot break out.
 */
export function serializeJsonLd(data: unknown): string {
  return JSON.stringify(data).replace(/</g, "\\u003c");
}
