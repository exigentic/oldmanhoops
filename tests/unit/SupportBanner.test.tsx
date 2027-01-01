import { render, screen } from "@testing-library/react";
import { SupportBanner } from "@/app/_components/SupportBanner";

describe("SupportBanner", () => {
  it("links to Ko-fi in a new tab", () => {
    render(<SupportBanner />);
    const link = screen.getByRole("link", { name: "Help keep Old Man Hoops running" });
    expect(link).toHaveAttribute("href", "https://ko-fi.com/oldmanhoops");
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
  });

  it("hides the emoji from screen readers", () => {
    render(<SupportBanner />);
    expect(screen.getByText("💵")).toHaveAttribute("aria-hidden", "true");
  });
});
