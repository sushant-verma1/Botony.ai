import { beforeEach, describe, expect, it, vi } from "vitest";

const { measurements, appointments } = vi.hoisted(() => ({
  measurements: vi.fn(),
  appointments: vi.fn(),
}));
vi.mock("../config/db.js", () => ({
  prisma: {
    healthMeasurement: { findMany: measurements },
    healthAppointment: { findMany: appointments },
  },
}));

import { buildHealthContext } from "./health-context.service.js";

describe("buildHealthContext", () => {
  beforeEach(() => {
    measurements.mockReset();
    appointments.mockReset();
  });

  it("uses the patient's own measurement and requested type", async () => {
    measurements.mockResolvedValue([{
      type: "BLOOD_PRESSURE", value: 120, secondaryValue: 80,
      unit: "mmHg", measuredAt: new Date("2026-11-01T00:00:00Z"),
    }]);
    const context = await buildHealthContext("patient-1", "What is my blood pressure?");
    expect(measurements).toHaveBeenCalledWith(expect.objectContaining({
      where: { userId: "patient-1", type: { in: ["BLOOD_PRESSURE"] } },
    }));
    expect(context).toContain('"value":120');
    expect(context).toContain('"secondaryValue":80');
    expect(appointments).not.toHaveBeenCalled();
  });

  it("limits appointment lookup to the patient", async () => {
    appointments.mockResolvedValue([]);
    await buildHealthContext("patient-1", "Show my appointments");
    expect(appointments).toHaveBeenCalledWith(expect.objectContaining({ where: { userId: "patient-1" } }));
    expect(measurements).not.toHaveBeenCalled();
  });

  it("does not retrieve records for a general question", async () => {
    expect(await buildHealthContext("patient-1", "What is blood pressure?")).toBeUndefined();
    expect(measurements).not.toHaveBeenCalled();
  });
});
