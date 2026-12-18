import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import GlobalError from "./global-error";

describe("GlobalError", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("renders a self contained HTML document with viewport meta, title, focus style, and dark fallbacks", () => {
    const error = Object.assign(new Error("SENSITIVE_DB_PASSWORD"), {
      digest: "global-digest-42",
    });

    const markup = renderToStaticMarkup(
      <GlobalError error={error} reset={vi.fn()} />,
    );

    expect(markup).toContain('<html lang="en">');
    expect(markup).toContain('name="viewport"');
    expect(markup).toContain(
      "<title>Something went wrong | Codebase Visualizer</title>",
    );
    expect(markup).toContain(":focus-visible");
    expect(markup).toContain("#101019");
    expect(markup).toContain("#181823");
    expect(markup).toContain("#30303e");
    expect(markup).toContain("#f5f3ff");
    expect(markup).toContain("#c0bacf");
    expect(markup).toContain("#754ce2");
    expect(markup).toContain("#ffffff");
    expect(markup).toContain("Reference ID: global-digest-42");
    expect(markup).not.toContain("SENSITIVE_DB_PASSWORD");
  });

  it("invokes reset, links home, and logs only in development", () => {
    vi.stubEnv("NODE_ENV", "development");
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const reset = vi.fn();
    const error = new Error("ROOT_SECRET");

    const { container } = render(<GlobalError error={error} reset={reset} />, {
      container: document.documentElement,
    });

    expect(container.textContent).not.toContain("ROOT_SECRET");
    expect(
      screen.getByRole("link", { name: "Return to workspace" }),
    ).toHaveAttribute("href", "/");
    expect(errorSpy).toHaveBeenCalledWith(error);

    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(reset).toHaveBeenCalledTimes(1);
  });

  it("omits Reference ID when digest is absent and suppresses console logging in production", () => {
    vi.stubEnv("NODE_ENV", "production");
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const error = new Error("PROD_SECRET");
    error.stack = "Error: PROD_SECRET\n    at internal.ts:99:1";

    const { container } = render(
      <GlobalError error={error} reset={vi.fn()} />,
      {
        container: document.documentElement,
      },
    );

    expect(screen.queryByText(/Reference ID:/)).not.toBeInTheDocument();
    expect(container.textContent).not.toContain("PROD_SECRET");
    expect(container.textContent).not.toContain("internal.ts");
    expect(errorSpy).not.toHaveBeenCalled();
  });
});
