import { CalendarDays } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { dayLabelShort, fromIso, toIso } from "@/lib/calendar-dates";
import { cn } from "@/lib/utils";
import { Calendar } from "./calendar";

/**
 * Pemilih satu tanggal, sepasang dengan `DateRangePicker`: tombol "Senin, 25 Nov 2026" yang membuka
 * kalender Indonesia. Nilai string `YYYY-MM-DD` tanpa konversi zona waktu; tidak bergantung pada
 * format tanggal bawaan browser (en-US → MM/DD/YYYY).
 */
export function DatePicker({
  id,
  value,
  onChange,
  disabled,
  invalid,
  placeholder = "Pilih tanggal",
  defaultMonth,
  ariaLabel,
  years,
}: {
  id?: string;
  value: string;
  onChange: (next: string) => void;
  disabled?: boolean;
  invalid?: boolean;
  placeholder?: string;
  /** Bulan yang dibuka saat belum ada nilai (`YYYY-MM-DD`). */
  defaultMonth?: string;
  ariaLabel?: string;
  /** Rentang tahun untuk pilihan bulan & tahun di kepala kalender (mis. tanggal lahir). */
  years?: [from: number, to: number];
}) {
  const [open, setOpen] = useState(false);
  const date = fromIso(value);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          id={id}
          type="button"
          variant="outline"
          disabled={disabled}
          aria-invalid={invalid ? true : undefined}
          aria-label={ariaLabel}
          className={cn("w-full justify-start px-3 font-normal", !date && "text-muted-foreground")}
        >
          <CalendarDays aria-hidden />
          <span className="truncate">{date ? dayLabelShort(date) : placeholder}</span>
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-auto p-3" aria-label="Pilih tanggal">
        <Calendar
          mode="single"
          selected={date}
          defaultMonth={date ?? fromIso(defaultMonth)}
          {...(years
            ? {
                captionLayout: "dropdown" as const,
                startMonth: new Date(years[0], 0),
                endMonth: new Date(years[1], 11),
              }
            : {})}
          onDayClick={(day) => {
            onChange(toIso(day));
            setOpen(false);
          }}
        />
      </PopoverContent>
    </Popover>
  );
}
