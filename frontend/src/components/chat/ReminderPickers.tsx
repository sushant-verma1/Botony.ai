import { useState } from "react";
import { CalendarDays } from "lucide-react";
import { Button } from "../ui/button";
import { Calendar } from "../ui/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "../ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../ui/select";

function parseDate(value: string): Date | undefined {
  if (!value) return undefined;
  const [year, month, day] = value.split("-").map(Number);
  return new Date(year, month - 1, day);
}

function dateValue(date: Date): string {
  return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, "0"), String(date.getDate()).padStart(2, "0")].join("-");
}

export function ReminderDatePicker({ id, value, onChange, min, disabled, optional }: {
  id: string; value: string; onChange: (value: string) => void;
  min?: string; disabled?: boolean; optional?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const selected = parseDate(value);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger render={<Button id={id} type="button" variant="outline" disabled={disabled} className="h-11 w-full justify-start bg-background font-normal" />}>
        <CalendarDays aria-hidden="true" className="size-4 text-muted-foreground" />
        {selected ? selected.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }) : "Choose date"}
      </PopoverTrigger>
      <PopoverContent align="start" className="w-auto p-2">
        <Calendar mode="single" selected={selected} defaultMonth={selected ?? parseDate(min ?? "")} disabled={min ? { before: parseDate(min)! } : undefined} onSelect={(date) => { if (date) { onChange(dateValue(date)); setOpen(false); } }} />
        {optional && value && <Button type="button" variant="ghost" className="w-full" onClick={() => { onChange(""); setOpen(false); }}>Clear date</Button>}
      </PopoverContent>
    </Popover>
  );
}

export function ReminderTimePicker({ value, onChange, disabled }: {
  value: string; onChange: (value: string) => void; disabled?: boolean;
}) {
  const [hour, minute] = value.split(":");
  const hour24 = Number(hour);
  const hour12 = String(hour24 % 12 || 12).padStart(2, "0");
  const period = hour24 >= 12 ? "PM" : "AM";

  function updateTime(nextHour: string, nextMinute: string, nextPeriod: string) {
    const convertedHour = (Number(nextHour) % 12) + (nextPeriod === "PM" ? 12 : 0);
    onChange(`${String(convertedHour).padStart(2, "0")}:${nextMinute}`);
  }

  return (
    <div className="flex items-center gap-2">
      <Select value={hour12} onValueChange={(next) => { if (typeof next === "string") updateTime(next, minute, period); }} disabled={disabled}>
        <SelectTrigger id="reminder-time" aria-label="Hour" className="h-11 w-full bg-background"><SelectValue /></SelectTrigger>
        <SelectContent data-lenis-prevent>{Array.from({ length: 12 }, (_, index) => String(index + 1).padStart(2, "0")).map((item) => <SelectItem key={item} value={item}>{item}</SelectItem>)}</SelectContent>
      </Select>
      <span aria-hidden="true" className="font-medium">:</span>
      <Select value={minute} onValueChange={(next) => { if (typeof next === "string") updateTime(hour12, next, period); }} disabled={disabled}>
        <SelectTrigger aria-label="Minute" className="h-11 w-full bg-background"><SelectValue /></SelectTrigger>
        <SelectContent data-lenis-prevent>{Array.from({ length: 60 }, (_, index) => String(index).padStart(2, "0")).map((item) => <SelectItem key={item} value={item}>{item}</SelectItem>)}</SelectContent>
      </Select>
      <Select value={period} onValueChange={(next) => { if (typeof next === "string") updateTime(hour12, minute, next); }} disabled={disabled}>
        <SelectTrigger aria-label="AM or PM" className="h-11 w-full bg-background"><SelectValue /></SelectTrigger>
        <SelectContent>
          <SelectItem value="AM">AM</SelectItem>
          <SelectItem value="PM">PM</SelectItem>
        </SelectContent>
      </Select>
    </div>
  );
}