import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import NotFound from "./not-found";

describe("NotFound", () => {
  it("renders a branded 404 recovery screen with a scrollable container and home link", () => {
    const { container } = render(<NotFound />);

    const wrapper = container.firstElementChild;
    expect(wrapper?.className).toContain("h-dvh");
    expect(wrapper?.className).toContain("overflow-y-auto");
    expect(
      screen.getByRole("heading", { name: "Page not found" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("main")).toBeInTheDocument();
    expect(screen.getByText("404 Not Found")).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Return to workspace" }),
    ).toHaveAttribute("href", "/");
  });
});
