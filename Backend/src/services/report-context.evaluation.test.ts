import { beforeEach, describe, expect, it, vi } from "vitest";

const { findMany, extractPdfText } = vi.hoisted(() => ({
  findMany: vi.fn(),
  extractPdfText: vi.fn(),
}));
vi.mock("../config/db.js", () => ({ prisma: { medicalReport: { findMany } } }));
vi.mock("./attachment.service.js", () => ({ extractPdfText }));
import { buildReportContext, validateReportCitations } from "./report-context.service.js";

const reports = [
  { id: "alpha-report", userId: "alpha", attachment: { id: "alpha-file" } },
  { id: "beta-report", userId: "beta", attachment: { id: "beta-file" } },
];
const documents: Record<string, string> = {
  "alpha-file": "[Page 1]\nOther result\n[Page 2]\nFerritin 22 ng/mL",
  "beta-file": "[Page 1]\nFerritin 95 ng/mL",
};

describe("synthetic report retrieval evaluation", () => {
  beforeEach(() => {
    findMany.mockReset();
    extractPdfText.mockReset();
    findMany.mockImplementation(async ({ where }: { where: { userId: string } }) =>
      reports.filter((report) => report.userId === where.userId),
    );
    extractPdfText.mockImplementation(async (attachment: { id: string }) => documents[attachment.id]);
  });

  it("retrieves the requested value and page for each patient without crossing owners", async () => {
    const alpha = await buildReportContext("alpha", "What was my ferritin result in my report?");
    const beta = await buildReportContext("beta", "What was my ferritin result in my report?");
    expect(alpha).toContain("Ferritin 22 ng/mL");
    expect(alpha).toContain("report alpha-report, page 2");
    expect(alpha).not.toContain("95 ng/mL");
    expect(beta).toContain("Ferritin 95 ng/mL");
    expect(beta).not.toContain("22 ng/mL");
  });

  it("does not accept a citation to the other patient's report", async () => {
    const context = await buildReportContext("alpha", "What was my ferritin report result?");
    expect(validateReportCitations("Ferritin was 95 [report beta-report, page 1].", context!))
      .toContain("could not verify");
  });

  it("reports missing evidence for an absent matching value", async () => {
    const context = await buildReportContext("alpha", "What was my creatinine report result?");
    expect(context).toContain("No matching report passage");
    expect(validateReportCitations("Creatinine was normal.", context!)).toContain("could not find");
  });
});
