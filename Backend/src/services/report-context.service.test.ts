import { beforeEach, describe, expect, it, vi } from "vitest";

const { findMany, extractPdfText } = vi.hoisted(() => ({
  findMany: vi.fn(),
  extractPdfText: vi.fn(),
}));
vi.mock("../config/db.js", () => ({ prisma: { medicalReport: { findMany } } }));
vi.mock("./attachment.service.js", () => ({ extractPdfText }));

import { buildReportContext, validateReportCitations } from "./report-context.service.js";

describe("buildReportContext", () => {
  beforeEach(() => {
    findMany.mockReset();
    extractPdfText.mockReset();
  });

  it("retrieves a relevant passage with its original page and owner filter", async () => {
    findMany.mockResolvedValue([{ id: "report-1", attachment: { id: "file-1" } }]);
    extractPdfText.mockResolvedValue("[Page 1]\nOther values\n\n[Page 2]\nFerritin 22 ng/mL");
    const context = await buildReportContext("patient-1", "What was my ferritin in my report?");
    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ userId: "patient-1", status: "READY" }),
    }));
    expect(context).toContain("report report-1, page 2");
    expect(context).toContain("Ferritin 22 ng/mL");
  });

  it("reports unreadable reports instead of inventing evidence", async () => {
    findMany.mockResolvedValue([{ id: "report-1", attachment: { id: "file-1" } }]);
    extractPdfText.mockRejectedValue(new Error("unavailable"));
    const context = await buildReportContext("patient-1", "What was in my report?");
    expect(context).toContain("No matching report passage");
    expect(context).toContain("could not be searched");
  });

  it("does not fetch reports for unrelated questions", async () => {
    expect(await buildReportContext("patient-1", "What is a headache?")).toBeUndefined();
    expect(findMany).not.toHaveBeenCalled();
  });
});

describe("validateReportCitations", () => {
  const context = '[{"source":"report report-1, page 2"}]';

  it("accepts an answer citing an available source", () => {
    const answer = "Ferritin was 22 [report report-1, page 2].";
    expect(validateReportCitations(answer, context)).toBe(answer);
  });

  it("rejects missing or fabricated report sources", () => {
    expect(validateReportCitations("Ferritin was 22.", context)).toContain("could not verify");
    expect(validateReportCitations("Ferritin was 22 [report other, page 2].", context)).toContain("could not verify");
    expect(validateReportCitations("Ferritin was 22.", "No matching report passage.")).toContain("could not find");
  });
});
