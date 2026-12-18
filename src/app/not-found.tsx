import Link from "next/link";

/**
 * Branded 404 recovery page for unmatched routes (Spec 0018, AC-5).
 * Wraps content in an internal scrollable container so body overflow hidden
 * never clips the recovery action on short viewports.
 */
export default function NotFound() {
  return (
    <div className="h-dvh overflow-y-auto bg-[var(--surface-canvas)] text-[var(--text-primary)]">
      <main className="mx-auto flex min-h-full max-w-lg flex-col items-center justify-center px-6 py-12">
        <section className="w-full rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--surface-panel)] p-8 text-center shadow-[var(--shadow-md)]">
          <p className="font-mono text-xs font-semibold uppercase tracking-widest text-[var(--text-secondary)]">
            404 Not Found
          </p>
          <h1 className="mt-3 text-2xl font-semibold tracking-tight text-[var(--text-primary)]">
            Page not found
          </h1>
          <p className="mt-3 text-sm leading-relaxed text-[var(--text-secondary)]">
            The route you requested does not exist or may have moved. Head back
            to the workspace to explore a repository architecture map.
          </p>
          <div className="mt-6 flex justify-center">
            <Link
              href="/"
              className="inline-flex h-10 items-center justify-center rounded-[var(--radius-md)] bg-[var(--accent-primary)] px-5 text-sm font-medium text-[var(--accent-primary-foreground)] transition-colors hover:bg-[var(--accent-primary-hover)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--border-focus)]"
            >
              Return to workspace
            </Link>
          </div>
        </section>
      </main>
    </div>
  );
}
