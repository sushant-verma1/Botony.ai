import { useEffect, useState } from "react";
import ReminderInbox from "./ReminderInbox";
import { medicationAPI, type Medication } from "../../services/api/medicationApi";
import { reminderAPI, type UpcomingReminder } from "../../services/api/reminderApi";
import { healthAPI, type HealthAppointment, type HealthMeasurement } from "../../services/api/healthApi";
import { careCircleAPI, type CareAccess } from "../../services/api/careCircleApi";

type Section = "medicines" | "tracker" | "care";
interface Props {
  section: Section;
  refreshKey: string;
  onBack: () => void;
  onManageMedicines: () => void;
  onSchedule: () => void;
  onTrack: () => void;
  onCare: () => void;
}

export default function CareHome({ section, refreshKey, onBack, onManageMedicines, onSchedule, onTrack, onCare }: Props) {
  const [medicines, setMedicines] = useState<Medication[]>([]);
  const [upcoming, setUpcoming] = useState<UpcomingReminder[]>([]);
  const [readings, setReadings] = useState<HealthMeasurement[]>([]);
  const [trackerView, setTrackerView] = useState<"readings" | "appointments">("readings");
  const [appointments, setAppointments] = useState<HealthAppointment[]>([]);
  const [invited, setInvited] = useState<CareAccess[]>([]);
  const [received, setReceived] = useState<CareAccess[]>([]);
  const [errors, setErrors] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    let active = true;
    const requests = section === "medicines"
      ? [
          medicationAPI.list().then(({ data }) => { if (active) setMedicines(data.medications.filter((item) => item.status === "ACTIVE")); }),
          reminderAPI.getUpcoming().then(({ data }) => { if (active) setUpcoming(data.reminders); }),
        ]
      : section === "tracker"
        ? [
            healthAPI.listMeasurements().then(({ data }) => { if (active) setReadings(data.measurements); }),
            healthAPI.listAppointments().then(({ data }) => { if (active) setAppointments(data.appointments); }),
          ]
        : [careCircleAPI.list().then(({ data }) => { if (active) { setInvited(data.asRecipient); setReceived(data.asCaregiver); } })];
    Promise.allSettled(requests).then((results) => {
      if (!active) return;
      const labels = section === "medicines" ? ["medicines", "upcoming reminders"] : section === "tracker" ? ["readings", "appointments"] : ["care circle"];
      setErrors(results.flatMap((result, index) => result.status === "rejected" ? [labels[index]] : []));
      setLoading(false);
    });
    return () => { active = false; };
  }, [section, revision, refreshKey]);

  const person = (value: CareAccess["caregiver"] | CareAccess["recipient"]) =>
    value ? [value.firstName, value.lastName].filter(Boolean).join(" ") || value.email : "Unknown person";
  const empty = (name: string, message: string) => !loading && !errors.includes(name) && <p className="care-home__meta">{message}</p>;

  return <main className="care-home"><div className="care-home__inner"><button className="care-home__back" onClick={onBack}>Back to chat</button>
    {section === "medicines" && <>
      <h1>Medicines</h1><p className="care-home__intro">Your medicines and reminders, together.</p>
      <div className="care-home__actions"><button onClick={onManageMedicines}>Manage medicines</button><button onClick={onSchedule}>Schedule reminder</button></div>
      <ReminderInbox />
      <h2>Upcoming reminders</h2>
      {upcoming.map((item) => <div className="care-home__card" key={item.id}><strong>{item.medication.name} {item.medication.strength}</strong><p className="care-home__meta">{new Date(item.scheduledFor).toLocaleString()}</p></div>)}
      {!upcoming.length && empty("upcoming reminders", "No upcoming reminders.")}
      <h2>Active medicines</h2>
      {medicines.map((item) => <div className="care-home__card" key={item.id}><strong>{item.name} {item.strength}</strong><p className="care-home__meta">{item.schedules.length ? item.schedules.flatMap((schedule) => schedule.times.map((time) => `${time} · ${schedule.timezone}`)).join(", ") : "No reminder schedule yet"}</p></div>)}
      {!medicines.length && empty("medicines", "No medicines added yet.")}
    </>}
    {section === "tracker" && <>
      <h1>Health tracker</h1><p className="care-home__intro">Keep your readings and appointments close.</p>
      <div className="care-home__actions"><button onClick={onTrack}>Add a reading or appointment</button></div>
      <div className="tracker-segments" role="group" aria-label="Health records"><button type="button" aria-pressed={trackerView === "readings"} onClick={() => setTrackerView("readings")}>Readings</button><button type="button" aria-pressed={trackerView === "appointments"} onClick={() => setTrackerView("appointments")}>Appointments</button></div>
      {trackerView === "readings" && <section><h2>Recent readings</h2>
      {readings.map((item) => <div className="care-home__card" key={item.id}><strong>{item.label || item.type.replaceAll("_", " ").toLowerCase()}</strong><p>{item.value}{item.secondaryValue ? `/${item.secondaryValue}` : ""} {item.unit}</p><p className="care-home__meta">{new Date(item.measuredAt).toLocaleString()}</p></div>)}
      {!readings.length && empty("readings", "No readings yet.")}
      </section>}
      {trackerView === "appointments" && <section><h2>Appointments</h2>
      {appointments.map((item) => <div className="care-home__card" key={item.id}><strong>{item.title}</strong><p className="care-home__meta">{new Date(item.startsAt).toLocaleString()}{item.provider ? ` · ${item.provider}` : ""}</p></div>)}
      {!appointments.length && empty("appointments", "No appointments yet.")}</section>}
    </>}
    {section === "care" && <>
      <h1>Care circle</h1><p className="care-home__intro">Choose who can see the records you share.</p>
      <div className="care-home__actions"><button onClick={onCare}>Manage care circle</button></div>
      <h2>People you invited</h2>
      {invited.map((item) => <div className="care-home__card" key={item.id}><strong>{person(item.caregiver)}</strong><p className="care-home__meta">{item.status.toLowerCase()} · {item.permissions.map((permission) => permission.replace("VIEW_", "").replaceAll("_", " ").toLowerCase()).join(", ")}</p></div>)}
      {!invited.length && empty("care circle", "No invitations yet.")}
      <h2>Invitations for you</h2>
      {received.map((item) => <div className="care-home__card" key={item.id}><strong>{person(item.recipient)}</strong><p className="care-home__meta">{item.status.toLowerCase()} · {item.permissions.map((permission) => permission.replace("VIEW_", "").replaceAll("_", " ").toLowerCase()).join(", ")}</p></div>)}
      {!received.length && empty("care circle", "No invitations for you.")}
    </>}
    {loading && <p role="status" className="care-home__meta">Loading…</p>}
    {errors.length > 0 && <div className="care-home__card" role="alert"><p>Could not load {errors.join(" and ")}.</p><button className="care-home__retry" onClick={() => { setLoading(true); setRevision((value) => value + 1); }}>Try again</button></div>}
  </div></main>;
}
