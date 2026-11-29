import { Capacitor } from "@capacitor/core";
import { LocalNotifications } from "@capacitor/local-notifications";
import { reminderAPI } from "./api/reminderApi";

type SyncResult = "synced" | "denied" | "unsupported" | "inexact";
let pendingWork: Promise<unknown> = Promise.resolve();

function serialize<T>(work: () => Promise<T>): Promise<T> {
  const result = pendingWork.catch(() => undefined).then(work);
  pendingWork = result;
  return result;
}

function notificationId(jobId: string): number {
  let hash = 2166136261;
  for (const character of jobId) {
    hash = Math.imul(hash ^ character.charCodeAt(0), 16777619);
  }
  return (hash >>> 0) & 0x7fffffff;
}

export function syncNativeReminders(requestPermission = false): Promise<SyncResult> {
  if (!Capacitor.isNativePlatform()) return Promise.resolve("unsupported");
  return serialize(async () => {
    let permission = await LocalNotifications.checkPermissions();
    if (permission.display !== "granted" && requestPermission) {
      permission = await LocalNotifications.requestPermissions();
    }
    if (permission.display !== "granted") return "denied";

    const { data } = await reminderAPI.getUpcoming();
    const upcoming = data.reminders.filter((reminder) => new Date(reminder.scheduledFor).getTime() > Date.now());
    const ids = new Map<number, string>();
    for (const reminder of upcoming) {
      const id = notificationId(reminder.id);
      if (ids.has(id) && ids.get(id) !== reminder.id) throw new Error("Reminder notification ID collision");
      ids.set(id, reminder.id);
    }

    const pending = await LocalNotifications.getPending();
    const owned = pending.notifications.filter((notification) =>
      typeof notification.extra?.botonyReminderJobId === "string");
    for (const notification of pending.notifications) {
      const intendedJob = ids.get(notification.id);
      if (intendedJob && notification.extra?.botonyReminderJobId !== intendedJob) {
        throw new Error("Reminder notification ID collision");
      }
    }
    const existing = new Set(owned.map((notification) => notification.extra.botonyReminderJobId as string));
    const additions = upcoming.filter((reminder) => !existing.has(reminder.id)).map((reminder) => ({
      id: notificationId(reminder.id),
      title: "Medicine reminder",
      body: "Open Botony to review your reminder.",
      schedule: { at: new Date(reminder.scheduledFor), allowWhileIdle: true },
      extra: { botonyReminderJobId: reminder.id },
    }));
    const result = additions.length ? await LocalNotifications.schedule({ notifications: additions }) : undefined;
    const activeIds = new Set(upcoming.map((reminder) => reminder.id));
    const stale = owned.filter((notification) => !activeIds.has(notification.extra.botonyReminderJobId as string));
    if (stale.length) await LocalNotifications.cancel({ notifications: stale.map(({ id }) => ({ id })) });
    return result?.warning ? "inexact" : "synced";
  });
}

export function clearNativeReminders(): Promise<void> {
  if (!Capacitor.isNativePlatform()) return Promise.resolve();
  return serialize(async () => {
    const pending = await LocalNotifications.getPending();
    const owned = pending.notifications.filter((notification) =>
      typeof notification.extra?.botonyReminderJobId === "string");
    if (owned.length) await LocalNotifications.cancel({ notifications: owned.map(({ id }) => ({ id })) });
  });
}
