"use client";

import { useEffect } from "react";

interface GlobalErrorProps {
  readonly error: Error & { readonly digest?: string };
  readonly reset: () => void;
}

const focusVisibleCss = `
  button:focus-visible,
  a:focus-visible {
    outline: 2px solid var(--border-focus, #c1aaff);
    outline-offset: 2px;
  }
  body {
    margin: 0;
  }
`;

/**
 * Self contained root layout error boundary (Spec 0018, AC-7).
 * Uses inline dark theme fallbacks so it stays legible even when RootLayout
 * or globals.css fails to load. Never renders error.message or error.stack.
 */
export default function GlobalError({ error, reset }: GlobalErrorProps) {
  useEffect(() => {
    if (process.env.NODE_ENV === "development") {
      console.error(error);
    }
  }, [error]);

  return (
    <html lang="en">
      <head>
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>Something went wrong | Codebase Visualizer</title>
        <style>{focusVisibleCss}</style>
      </head>
      <body
        style={{
          minHeight: "100dvh",
          backgroundColor: "var(--surface-canvas, #101019)",
          color: "var(--text-primary, #f5f3ff)",
          fontFamily:
            'ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
          overflowY: "auto",
        }}
      >
        <main
          style={{
            minHeight: "100dvh",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            padding: "48px 24px",
            boxSizing: "border-box",
          }}
        >
          <section
            role="alert"
            style={{
              width: "100%",
              maxWidth: "32rem",
              borderRadius: "12px",
              border: "1px solid var(--border-subtle, #30303e)",
              backgroundColor: "var(--surface-panel, #181823)",
              padding: "32px",
              textAlign: "center",
              boxSizing: "border-box",
            }}
          >
            <p
              style={{
                margin: 0,
                fontSize: "12px",
                fontWeight: 600,
                letterSpacing: "0.1em",
                textTransform: "uppercase",
                color: "var(--text-secondary, #c0bacf)",
              }}
            >
              Application Error
            </p>
            <h1
              style={{
                margin: "12px 0 0",
                fontSize: "24px",
                fontWeight: 600,
                letterSpacing: "-0.02em",
                color: "var(--text-primary, #f5f3ff)",
              }}
            >
              Something went wrong
            </h1>
            <p
              style={{
                margin: "12px 0 0",
                fontSize: "14px",
                lineHeight: 1.6,
                color: "var(--text-secondary, #c0bacf)",
              }}
            >
              An unexpected error interrupted the application. You can try again
              or return to the workspace.
            </p>
            {error.digest ? (
              <p
                style={{
                  margin: "16px 0 0",
                  fontSize: "12px",
                  fontFamily: "ui-monospace, SFMono-Regular, monospace",
                  color: "var(--text-secondary, #c0bacf)",
                }}
              >
                Reference ID: {error.digest}
              </p>
            ) : null}
            <div
              style={{
                marginTop: "24px",
                display: "flex",
                flexWrap: "wrap",
                alignItems: "center",
                justifyContent: "center",
                gap: "12px",
              }}
            >
              <button
                type="button"
                onClick={reset}
                style={{
                  display: "inline-flex",
                  height: "40px",
                  alignItems: "center",
                  justifyContent: "center",
                  borderRadius: "8px",
                  border: "none",
                  backgroundColor: "var(--accent-primary, #754ce2)",
                  padding: "0 20px",
                  fontSize: "14px",
                  fontWeight: 500,
                  color: "var(--accent-primary-foreground, #ffffff)",
                  cursor: "pointer",
                }}
              >
                Try again
              </button>
              {/* Full navigation clears crashed client state on / */}
              {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
              <a
                href="/"
                style={{
                  display: "inline-flex",
                  height: "40px",
                  alignItems: "center",
                  justifyContent: "center",
                  borderRadius: "8px",
                  border: "1px solid var(--border-subtle, #30303e)",
                  backgroundColor: "transparent",
                  padding: "0 20px",
                  fontSize: "14px",
                  fontWeight: 500,
                  color: "var(--text-primary, #f5f3ff)",
                  textDecoration: "none",
                }}
              >
                Return to workspace
              </a>
            </div>
          </section>
        </main>
      </body>
    </html>
  );
}
