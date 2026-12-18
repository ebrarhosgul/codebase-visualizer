import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import ErrorBoundary from "./error";

describe("ErrorBoundary", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("renders safe recovery UI, calls reset, displays optional digest, and redacts message and stack", () => {
    vi.stubEnv("NODE_ENV", "production");
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const reset = vi.fn();
    const error = Object.assign(new Error("SUPER_SECRET_TOKEN_123"), {
      digest: "digest-abc-123",
    });

    const { container } = render(<ErrorBoundary error={error} reset={reset} />);

    const wrapper = container.firstElementChild;
    expect(wrapper?.className).toContain("h-dvh");
    expect(wrapper?.className).toContain("overflow-y-auto");
    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "Something went wrong" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Reference ID: digest-abc-123"),
    ).toBeInTheDocument();
    expect(container.textContent).not.toContain("SUPER_SECRET_TOKEN_123");
    expect(
      screen.getByRole("link", { name: "Return to workspace" }),
    ).toHaveAttribute("href", "/");
    expect(errorSpy).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(reset).toHaveBeenCalledTimes(1);
  });

  it("logs errors to console only in development", () => {
    vi.stubEnv("NODE_ENV", "development");
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const error = new Error("dev diagnostic");

    render(<ErrorBoundary error={error} reset={vi.fn()} />);

    expect(errorSpy).toHaveBeenCalledWith(error);
  });

  it("omits Reference ID when digest is absent and never leaks error stack", () => {
    vi.stubEnv("NODE_ENV", "production");
    const error = new Error("hidden message");
    error.stack = "Error: hidden message\n    at secretFile.ts:42:7";

    const { container } = render(
      <ErrorBoundary error={error} reset={vi.fn()} />,
    );

    expect(screen.queryByText(/Reference ID:/)).not.toBeInTheDocument();
    expect(container.textContent).not.toContain("hidden message");
    expect(container.textContent).not.toContain("secretFile.ts");
  });
});
