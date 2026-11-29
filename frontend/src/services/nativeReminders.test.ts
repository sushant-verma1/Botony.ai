import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  native: vi.fn(() => true),
  checkPermissions: vi.fn(),
  requestPermissions: vi.fn(),
  getPending: vi.fn(),
  schedule: vi.fn(),
  cancel: vi.fn(),
  getUpcoming: vi.fn(),
}));
vi.mock("@capacitor/core", () => ({ Capacitor: { isNativePlatform: mocks.native } }));
vi.mock("@capacitor/local-notifications", () => ({ LocalNotifications: mocks }));
vi.mock("./api/reminderApi", () => ({ reminderAPI: { getUpcoming: mocks.getUpcoming } }));
import { clearNativeReminders, syncNativeReminders } from "./nativeReminders";

beforeEach(() => {
  vi.clearAllMocks();
  mocks.native.mockReturnValue(true);
  mocks.checkPermissions.mockResolvedValue({ display: "granted" });
  mocks.getPending.mockResolvedValue({ notifications: [] });
  mocks.getUpcoming.mockResolvedValue({ data: { reminders: [] } });
  mocks.schedule.mockResolvedValue({ notifications: [] });
  mocks.cancel.mockResolvedValue(undefined);
});

describe("Android reminder synchronization", () => {
  it("does not schedule when notification permission is denied", async () => {
    mocks.checkPermissions.mockResolvedValue({ display: "denied" });
    expect(await syncNativeReminders()).toBe("denied");
    expect(mocks.getUpcoming).not.toHaveBeenCalled();
  });

  it("schedules future jobs and removes stale owned notifications", async () => {
    mocks.getUpcoming.mockResolvedValue({ data: { reminders: [{
      id: "job-new", scheduleId: "schedule", scheduledFor: "2099-01-01T08:00:00.000Z",
      medication: { name: "Example", strength: null },
    }] } });
    mocks.getPending.mockResolvedValue({ notifications: [
      { id: 42, extra: { botonyReminderJobId: "old-job" } },
      { id: 43, extra: { anotherFeature: true } },
    ] });
    expect(await syncNativeReminders()).toBe("synced");
    expect(mocks.schedule).toHaveBeenCalledWith(expect.objectContaining({ notifications: [
      expect.objectContaining({ extra: { botonyReminderJobId: "job-new" } }),
    ] }));
    expect(mocks.cancel).toHaveBeenCalledWith({ notifications: [{ id: 42 }] });
  });

  it("preserves existing alarms when updating fails", async () => {
    mocks.getUpcoming.mockRejectedValue(new Error("offline"));
    await expect(syncNativeReminders()).rejects.toThrow("offline");
    expect(mocks.cancel).not.toHaveBeenCalled();
  });

  it("clears only Botony reminders on logout", async () => {
    mocks.getPending.mockResolvedValue({ notifications: [
      { id: 42, extra: { botonyReminderJobId: "job" } },
      { id: 43, extra: { anotherFeature: true } },
    ] });
    await clearNativeReminders();
    expect(mocks.cancel).toHaveBeenCalledWith({ notifications: [{ id: 42 }] });
  });
});
