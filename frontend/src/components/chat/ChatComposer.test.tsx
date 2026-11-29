import { useState } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import ChatComposer from "./ChatComposer";

function Composer() {
  const [value, setValue] = useState("");
  return <ChatComposer value={value} onChange={setValue} onSubmit={vi.fn()}
    onFilesPicked={vi.fn()} attachments={[]} onRemoveAttachment={vi.fn()}
    onAnalyzeAttachment={vi.fn()} disabled={false} sending={false}
    enterSends maxLength={3000} />;
}

describe("Wispr Flow input", () => {
  it("focuses the message field and explains how to use the Flow Bubble", () => {
    render(<Composer />);
    fireEvent.click(screen.getByRole("button", { name: "Speak with Wispr Flow" }));
    const field = screen.getByPlaceholderText("Describe your symptoms...");
    expect(field).toHaveFocus();
    expect(screen.getByRole("status")).toHaveTextContent("Tap the Wispr Flow Bubble to speak");
    expect(screen.getByRole("link", { name: "Set up Wispr Flow" })).toHaveAttribute("href", expect.stringContaining("docs.wisprflow.ai"));
    fireEvent.change(field, { target: { value: "Mujhe roz 8 baje yaad dilana" } });
    expect(field).toHaveValue("Mujhe roz 8 baje yaad dilana");
    expect(screen.getByRole("button", { name: "Send" })).toBeEnabled();
  });
});


describe("prescription photos", () => {
  it("opens the camera input and prepares a request for review", () => {
    const onFilesPicked = vi.fn();
    const onChange = vi.fn();
    render(<ChatComposer value="" onChange={onChange} onSubmit={vi.fn()}
      onFilesPicked={onFilesPicked} attachments={[]} onRemoveAttachment={vi.fn()}
      onAnalyzeAttachment={vi.fn()} disabled={false} sending={false}
      enterSends maxLength={3000} />);
    const photo = new File(["image"], "prescription.jpg", { type: "image/jpeg" });
    const input = screen.getByLabelText("Prescription photo");
    expect(input).toHaveAttribute("capture", "environment");
    fireEvent.change(input, { target: { files: [photo] } });
    expect(onFilesPicked).toHaveBeenCalledWith([photo]);
    expect(onChange).toHaveBeenCalledWith(expect.stringContaining("only clearly visible"));
  });

  it("does not send a message when the attached photo failed to upload", () => {
    render(<ChatComposer value="Read my prescription" onChange={vi.fn()} onSubmit={vi.fn()}
      onFilesPicked={vi.fn()} attachments={[{ attachmentId: "a", name: "photo.jpg", kind: "IMAGE", status: "error" }]}
      onRemoveAttachment={vi.fn()} onAnalyzeAttachment={vi.fn()} disabled={false} sending={false}
      enterSends maxLength={3000} />);
    expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
  });
});
