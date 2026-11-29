import { useCallback, useEffect, useState } from "react";
import NumberFlow from "@number-flow/react";
import { toast } from "sonner";
import { reminderAPI } from "../../services/api/reminderApi";
import type { DoseAction, InAppReminderNotification } from "../../types/reminder";

export default function ReminderInbox() {
  const [items, setItems] = useState<InAppReminderNotification[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [pending, setPending] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const { data } = await reminderAPI.getUnreadNotifications();
      setItems(data.notifications);
      setError("");
    } catch {
      setError("Could not load reminders.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    const refresh = () => { if (document.visibilityState === "visible") void load(); };
    document.addEventListener("visibilitychange", refresh);
    return () => document.removeEventListener("visibilitychange", refresh);
  }, [load]);

  const act = async (item: InAppReminderNotification, status?: DoseAction) => {
    if (pending) return;
    setPending(item.id);
    setError("");
    try {
      if (status && item.reminderJobId) {
        await reminderAPI.logDose(item.reminderJobId, status);
      } else {
        await reminderAPI.markNotificationRead(item.id);
      }
      toast.dismiss(item.id);
      await load();
    } catch {
      setError(status ? "Could not record this dose. Please try again." : "Could not dismiss this reminder. Please try again.");
    } finally {
      setPending(null);
    }
  };

  return <section aria-labelledby="reminder-inbox-title">
    <h2 id="reminder-inbox-title">Reminder inbox <span aria-label={`${items.length} unread reminders`}><NumberFlow value={items.length} aria-hidden="true" /></span></h2>
    {loading && <p role="status">Loading reminders…</p>}
    {!loading && !error && items.length === 0 && <p className="care-home__meta">No unread reminders.</p>}
    {items.map((item) => <article className="care-home__card" key={item.id}>
      <strong>{item.title}</strong><p>{item.body}</p>
      <p className="care-home__meta">{new Date(item.createdAt).toLocaleString()}</p>
      <div className="care-home__actions">
        {item.type === "MEDICATION_REMINDER" && item.reminderJobId && <>
          <button disabled={pending !== null} onClick={() => void act(item, "TAKEN")}>Taken</button>
          <button disabled={pending !== null} onClick={() => void act(item, "SKIPPED")}>Skipped</button>
        </>}
        <button disabled={pending !== null} onClick={() => void act(item)}>Dismiss</button>
      </div>
    </article>)}
    {error && <div role="alert" className="care-home__card"><p>{error}</p><button className="care-home__retry" onClick={() => void load()}>Try again</button></div>}
  </section>;
}
