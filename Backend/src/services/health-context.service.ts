import { prisma } from "../config/db.js";

const TYPES = [
  { pattern: /\b(?:blood pressure|bp)\b/i, type: "BLOOD_PRESSURE" },
  { pattern: /\b(?:blood glucose|blood sugar|glucose)\b/i, type: "BLOOD_GLUCOSE" },
  { pattern: /\bweight\b/i, type: "WEIGHT" },
  { pattern: /\b(?:heart rate|pulse)\b/i, type: "HEART_RATE" },
  { pattern: /\btemperature\b/i, type: "TEMPERATURE" },
] as const;

export async function buildHealthContext(userId: string, question: string): Promise<string | undefined> {
  if (!/\b(?:my|mine|i|me|recorded|logged)\b/i.test(question)) return undefined;
  const types = TYPES.filter(({ pattern }) => pattern.test(question)).map(({ type }) => type);
  const wantsAppointments = /\b(?:appointment|appointments|visit|visits)\b/i.test(question);
  if (!types.length && !wantsAppointments) return undefined;
  const [measurements, appointments] = await Promise.all([
    types.length ? prisma.healthMeasurement.findMany({
      where: { userId, type: { in: types } },
      select: { type: true, value: true, secondaryValue: true, unit: true, measuredAt: true },
      orderBy: { measuredAt: "desc" },
      take: 20,
    }) : [],
    wantsAppointments ? prisma.healthAppointment.findMany({
      where: { userId },
      select: { title: true, startsAt: true, timezone: true },
      orderBy: { startsAt: "desc" },
      take: 20,
    }) : [],
  ]);
  return `USER-RECORDED HEALTH DATA (may be incomplete): ${JSON.stringify({ measurements, appointments })}`;
}
