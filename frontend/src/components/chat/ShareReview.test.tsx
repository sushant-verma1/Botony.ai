import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import ShareReview from "./ShareReview";

describe("review before sharing", () => {
  it("shares only the text the user reviewed and edited", async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "share", { configurable: true, value: share });
    render(<ShareReview text="Original summary" />);
    fireEvent.click(screen.getByRole("button", { name: "Review for sharing" }));
    expect(share).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText("Text for your doctor"), { target: { value: "Corrected summary" } });
    fireEvent.click(screen.getByRole("button", { name: "Share reviewed text" }));
    await waitFor(() => expect(share).toHaveBeenCalledWith({ text: "Corrected summary" }));
  });
});
