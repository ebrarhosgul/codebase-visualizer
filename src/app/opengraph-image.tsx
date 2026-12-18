import { ImageResponse } from "next/og";
import { SITE_SEO_CONFIG, getSiteHost } from "@/lib/seo/metadata";

export const alt = `${SITE_SEO_CONFIG.title} — ${SITE_SEO_CONFIG.tagline}`;
export const size = {
  width: 1200,
  height: 630,
};
export const contentType = "image/png";

/**
 * Dynamically generates the 1200x630 Open Graph and Twitter preview card using
 * design.md palette tokens and Satori's built-in font (zero network fetches).
 */
export default function OpenGraphImage(): ImageResponse {
  const siteHost = getSiteHost();

  return new ImageResponse(
    <div
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        flexDirection: "column",
        justifyContent: "space-between",
        backgroundColor: "#101019",
        color: "#f5f3ff",
        padding: "56px 64px",
        fontFamily: "sans-serif",
      }}
    >
      {/* Top brand badge */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: "12px",
            padding: "8px 16px",
            borderRadius: "9999px",
            backgroundColor: "#37304f",
            border: "1px solid #b59aff",
            color: "#d1beff",
            fontSize: "18px",
            fontWeight: 600,
          }}
        >
          <span>AST Architecture Explorer</span>
        </div>
        <div
          style={{
            display: "flex",
            color: "#c0bacf",
            fontSize: "18px",
          }}
        >
          <span>TypeScript &amp; JavaScript</span>
        </div>
      </div>

      {/* Center content: title, tagline, and stylized dependency graph */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: "48px",
        }}
      >
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            maxWidth: "600px",
            gap: "20px",
          }}
        >
          <div
            style={{
              fontSize: "64px",
              fontWeight: 700,
              lineHeight: 1.08,
              letterSpacing: "-0.02em",
              color: "#f5f3ff",
            }}
          >
            {SITE_SEO_CONFIG.title}
          </div>
          <div
            style={{
              fontSize: "26px",
              lineHeight: 1.4,
              color: "#c0bacf",
            }}
          >
            {SITE_SEO_CONFIG.tagline}
          </div>
        </div>

        {/* Stylized architecture graph card */}
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            justifyContent: "center",
            gap: "20px",
            padding: "28px",
            borderRadius: "16px",
            backgroundColor: "#181823",
            border: "1px solid #30303e",
            width: "400px",
          }}
        >
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              padding: "14px 18px",
              borderRadius: "10px",
              backgroundColor: "#37304f",
              border: "1px solid #754ce2",
            }}
          >
            <span
              style={{ fontSize: "18px", fontWeight: 600, color: "#f5f3ff" }}
            >
              src/app/layout.tsx
            </span>
            <span style={{ fontSize: "14px", color: "#d1beff" }}>UI</span>
          </div>

          <div
            style={{
              display: "flex",
              justifyContent: "center",
              color: "#754ce2",
              fontSize: "20px",
              fontWeight: 700,
            }}
          >
            ↓
          </div>

          <div
            style={{
              display: "flex",
              gap: "12px",
            }}
          >
            <div
              style={{
                display: "flex",
                flexDirection: "column",
                flex: 1,
                padding: "12px 14px",
                borderRadius: "10px",
                backgroundColor: "#242332",
                border: "1px solid #484658",
              }}
            >
              <span
                style={{ fontSize: "15px", fontWeight: 600, color: "#f5f3ff" }}
              >
                graph/
              </span>
              <span style={{ fontSize: "13px", color: "#c0bacf" }}>
                Dagre Layout
              </span>
            </div>
            <div
              style={{
                display: "flex",
                flexDirection: "column",
                flex: 1,
                padding: "12px 14px",
                borderRadius: "10px",
                backgroundColor: "#242332",
                border: "1px solid #484658",
              }}
            >
              <span
                style={{ fontSize: "15px", fontWeight: 600, color: "#f5f3ff" }}
              >
                parser/
              </span>
              <span style={{ fontSize: "13px", color: "#c0bacf" }}>
                ts-morph AST
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Footer */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          borderTop: "1px solid #30303e",
          paddingTop: "20px",
          color: "#c0bacf",
          fontSize: "18px",
        }}
      >
        <span>{siteHost}</span>
        <span style={{ color: "#d1beff" }}>Free · No Server Storage</span>
      </div>
    </div>,
    {
      ...size,
    },
  );
}
