"use client";

import { useEffect } from "react";

interface ErrorBoundaryProps {
  readonly error: Error & { readonly digest?: string };
  readonly reset: () => void;
}

/**
 * Segment level error recovery boundary (Spec 0018, AC-6).
 * Displays a safe generic message and optional opaque digest while never
 * exposing raw error messages or stack traces to visitors.
 */
export default function ErrorBoundary({ error, reset }: ErrorBoundaryProps) {
  useEffect(() => {
    if (process.env.NODE_ENV === "development") {
      console.error(error);
    }
  }, [error]);

  return (
    <div className="h-dvh overflow-y-auto bg-[var(--surface-canvas)] text-[var(--text-primary)]">
      <main className="mx-auto flex min-h-full max-w-lg flex-col items-center justify-center px-6 py-12">
        <section
          role="alert"
          className="w-full rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--surface-panel)] p-8 text-center shadow-[var(--shadow-md)]"
        >
          <p className="font-mono text-xs font-semibold uppercase tracking-widest text-[var(--text-secondary)]">
            Application Error
          </p>
          <h1 className="mt-3 text-2xl font-semibold tracking-tight text-[var(--text-primary)]">
            Something went wrong
          </h1>
          <p className="mt-3 text-sm leading-relaxed text-[var(--text-secondary)]">
            An unexpected error interrupted this view. You can try loading it
            again or return to the workspace.
          </p>
          {error.digest ? (
            <p className="mt-4 font-mono text-xs text-[var(--text-secondary)]">
              Reference ID: {error.digest}
            </p>
          ) : null}
          <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={reset}
              className="inline-flex h-10 items-center justify-center rounded-[var(--radius-md)] bg-[var(--accent-primary)] px-5 text-sm font-medium text-[var(--accent-primary-foreground)] transition-colors hover:bg-[var(--accent-primary-hover)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--border-focus)]"
            >
              Try again
            </button>
            {/* Full navigation clears crashed client state on / */}
            {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
            <a
              href="/"
              className="inline-flex h-10 items-center justify-center rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--surface-panel-secondary)] px-5 text-sm font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--surface-hover)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--border-focus)]"
            >
              Return to workspace
            </a>
          </div>
        </section>
      </main>
    </div>
  );
}
