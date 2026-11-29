import { useEffect, useState } from "react";
import axios from "axios";
import { toast } from "sonner";
import api from "../../services/api/api";
import { medicationAPI, type Medication } from "../../services/api/medicationApi";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "../ui/field";
import { CalendarDays, Clock3, Pill } from "lucide-react";
import { ReminderDatePicker, ReminderTimePicker } from "./ReminderPickers";

export default function ManualScheduleForm({ open, onCreated }: { open: boolean; onCreated: () => void }) {
  const [medications, setMedications] = useState<Medication[]>([]);
  const [medicationId, setMedicationId] = useState("");
  const [name, setName] = useState("");
  const [strength, setStrength] = useState("");
  const [time, setTime] = useState("08:00");
  const [startsOn, setStartsOn] = useState(() => new Intl.DateTimeFormat("en-CA").format(new Date()));
  const [endsOn, setEndsOn] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    let active = true;
    medicationAPI.list().then(({ data }) => {
      if (active) setMedications(data.medications.filter((item) => item.status === "ACTIVE"));
    }).catch(() => { if (active) setError("Could not load saved medicines."); });
    return () => { active = false; };
  }, [open]);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (endsOn && endsOn < startsOn) {
      setError("End date must be on or after the start date.");
      return;
    }
    setSaving(true);
    setError("");
    try {
      let id = medicationId;
      if (!id) {
        const { data } = await medicationAPI.create({ name: name.trim(), ...(strength.trim() ? { strength: strength.trim() } : {}) });
        id = data.medication.id;
        setMedicationId(id);
        setMedications((current) => [...current, data.medication]);
      }
      await api.post(`/medications/${id}/schedules`, {
        times: [time],
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        startsOn,
        ...(endsOn ? { endsOn } : {}),
      });
      toast.success("Medicine reminder created");
      setMedicationId("");
      setName("");
      setStrength("");
      onCreated();
    } catch (cause) {
      setError(axios.isAxiosError(cause) ? cause.response?.data?.message || "Could not save reminder. Please try again." : "Could not save reminder. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-5">
      <FieldGroup className="gap-4">
        <Field>
          <FieldLabel htmlFor="reminder-medicine">Medicine</FieldLabel>
          <div className="relative">
            <Pill aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <select
              id="reminder-medicine"
              className="h-11 w-full appearance-auto rounded-lg border border-input bg-background pl-10 pr-3 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
              value={medicationId}
              onChange={(event) => setMedicationId(event.target.value)}
              disabled={saving}
            >
              <option value="">Add a new medicine</option>
              {medications.map((medicine) => (
                <option key={medicine.id} value={medicine.id}>
                  {medicine.name}{medicine.strength ? ` · ${medicine.strength}` : ""}
                </option>
              ))}
            </select>
          </div>
        </Field>

        {!medicationId && (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field>
              <FieldLabel htmlFor="reminder-name">Medicine name</FieldLabel>
              <Input id="reminder-name" className="h-11" required maxLength={120} value={name} onChange={(event) => setName(event.target.value)} placeholder="e.g. Vitamin D" disabled={saving} />
            </Field>
            <Field>
              <FieldLabel htmlFor="reminder-strength">Strength <span className="font-normal text-muted-foreground">(optional)</span></FieldLabel>
              <Input id="reminder-strength" className="h-11" maxLength={100} value={strength} onChange={(event) => setStrength(event.target.value)} placeholder="e.g. 1000 IU" disabled={saving} />
            </Field>
          </div>
        )}

        <div className="rounded-xl border border-border bg-muted/30 p-4">
          <div className="mb-4 flex items-start gap-3">
            <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-background text-foreground"><Clock3 aria-hidden="true" className="size-4" /></span>
            <div><p className="text-sm font-medium">Daily schedule</p><p className="mt-1 text-xs text-muted-foreground">Choose when you would like to be reminded.</p></div>
          </div>
          <FieldGroup className="gap-4">
            <Field>
              <FieldLabel htmlFor="reminder-time">Time</FieldLabel>
              <ReminderTimePicker value={time} onChange={setTime} disabled={saving} />
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field>
                <FieldLabel htmlFor="reminder-start">Start date</FieldLabel>
                <ReminderDatePicker id="reminder-start" value={startsOn} onChange={setStartsOn} disabled={saving} />
              </Field>
              <Field>
                <FieldLabel htmlFor="reminder-end">End date <span className="font-normal text-muted-foreground">(optional)</span></FieldLabel>
                <ReminderDatePicker id="reminder-end" value={endsOn} onChange={setEndsOn} min={startsOn} disabled={saving} optional />
              </Field>
            </div>
            <FieldDescription className="flex items-center gap-2 text-xs"><CalendarDays aria-hidden="true" className="size-3.5 shrink-0" /> Time zone: {Intl.DateTimeFormat().resolvedOptions().timeZone}</FieldDescription>
          </FieldGroup>
        </div>
      </FieldGroup>

      {error && <FieldError role="alert">{error}</FieldError>}

      <Button type="submit" className="h-11 w-full rounded-full" disabled={saving}>
        {saving ? "Creating reminder..." : "Create reminder"}
      </Button>
    </form>
  );
}