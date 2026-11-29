import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import ReminderInbox from "./ReminderInbox";
import { reminderAPI } from "../../services/api/reminderApi";

vi.mock("@number-flow/react", () => ({ default: ({ value }: { value: number }) => <span>{value}</span> }));
vi.mock("sonner", () => ({ toast: { dismiss: vi.fn() } }));
vi.mock("../../services/api/reminderApi", () => ({
  reminderAPI: { getUnreadNotifications: vi.fn(), logDose: vi.fn(), markNotificationRead: vi.fn() },
}));

const notifications = [
  { id: "patient", type: "MEDICATION_REMINDER", title: "Medicine reminder", body: "Time for your medicine", createdAt: "2026-01-01T10:00:00Z", reminderJobId: "job-1" },
  { id: "caregiver", type: "CAREGIVER_MEDICATION_REMINDER", title: "Caregiver reminder", body: "A reminder", createdAt: "2026-01-01T10:00:00Z", reminderJobId: "job-2" },
] as const;

describe("ReminderInbox", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(reminderAPI.getUnreadNotifications).mockResolvedValue({ data: { notifications } } as never);
    vi.mocked(reminderAPI.logDose).mockResolvedValue({} as never);
    vi.mocked(reminderAPI.markNotificationRead).mockResolvedValue({} as never);
  });

  it("records a patient dose without exposing dose controls for caregiver reminders", async () => {
    render(<ReminderInbox />);
    await screen.findByText("Caregiver reminder");
    expect(screen.getAllByRole("button", { name: "Taken" })).toHaveLength(1);
    expect(screen.getAllByRole("button", { name: "Skipped" })).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Taken" }));
    await waitFor(() => expect(reminderAPI.logDose).toHaveBeenCalledWith("job-1", "TAKEN"));
    expect(reminderAPI.markNotificationRead).not.toHaveBeenCalled();
  });

  it("leaves a failed action visible for retry", async () => {
    vi.mocked(reminderAPI.logDose).mockRejectedValueOnce(new Error("offline"));
    render(<ReminderInbox />);
    await screen.findByText("Medicine reminder");
    fireEvent.click(screen.getByRole("button", { name: "Skipped" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not record this dose");
    expect(screen.getByText("Medicine reminder")).toBeInTheDocument();
  });
});
