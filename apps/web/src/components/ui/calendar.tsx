import { ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";
import { DayPicker } from "react-day-picker";
// Hanya locale Indonesia: barrel `react-day-picker/locale` memuat ±200 locale (muat dingin lambat).
import { id as idLocale } from "react-day-picker/locale/id";
import { dayLabel, weekdayShort } from "@/lib/calendar-dates";
import { cn } from "@/lib/utils";

const navButton =
  "inline-flex size-8 items-center justify-center rounded-md border bg-background outline-none transition-colors hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:opacity-50";

type CalendarProps = React.ComponentProps<typeof DayPicker>;

/**
 * Kalender (react-day-picker, gaya shadcn): bahasa Indonesia, pekan mulai Senin
 * (header Sen–Min), hari ini disorot, mode `single` / `range`. Tanpa impor stylesheet.
 */
function Calendar({ className, classNames, showOutsideDays = true, ...props }: CalendarProps) {
  return (
    <DayPicker
      locale={idLocale}
      weekStartsOn={1}
      showOutsideDays={showOutsideDays}
      className={cn("p-1", className)}
      formatters={{ formatWeekdayName: weekdayShort }}
      labels={{
        labelDayButton: (date, modifiers) =>
          `${dayLabel(date)}${modifiers.today ? ", hari ini" : ""}${modifiers.selected ? ", dipilih" : ""}`,
        labelPrevious: () => "Bulan sebelumnya",
        labelNext: () => "Bulan berikutnya",
        labelMonthDropdown: () => "Pilih bulan",
        labelYearDropdown: () => "Pilih tahun",
      }}
      classNames={{
        root: "w-fit text-sm",
        months: "relative flex flex-col gap-2",
        month: "flex flex-col gap-2",
        month_caption: "flex h-8 items-center justify-center px-8",
        caption_label: "flex items-center text-sm font-medium",
        dropdowns: "flex items-center gap-1.5",
        dropdown_root: "relative flex h-8 items-center rounded-md border px-2 hover:bg-accent",
        dropdown: "absolute inset-0 cursor-pointer opacity-0",
        nav: "absolute inset-x-0 top-0 flex items-center justify-between",
        button_previous: navButton,
        button_next: navButton,
        month_grid: "w-full border-collapse",
        weekdays: "flex",
        weekday: "w-9 text-center text-xs font-normal text-muted-foreground",
        week: "mt-1 flex w-full",
        day: "relative size-9 p-0 text-center text-sm",
        day_button:
          "inline-flex size-9 items-center justify-center rounded-md font-normal outline-none transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50",
        today: "[&>button]:font-semibold [&>button]:ring-1 [&>button]:ring-brand/60",
        outside: "text-muted-foreground/60",
        disabled: "text-muted-foreground/40 [&>button]:pointer-events-none",
        hidden: "invisible",
        selected: "[&>button]:bg-brand [&>button]:text-brand-foreground",
        range_start: "rounded-l-md bg-brand/15",
        range_middle:
          "bg-brand/15 [&>button]:bg-transparent [&>button]:text-foreground [&>button]:hover:bg-brand/25",
        range_end: "rounded-r-md bg-brand/15",
        ...classNames,
      }}
      components={{
        Chevron: ({ orientation, className: c }) =>
          orientation === "left" ? (
            <ChevronLeft className={cn("size-4", c)} aria-hidden />
          ) : orientation === "down" ? (
            <ChevronDown className={cn("ml-0.5 size-3.5 opacity-60", c)} aria-hidden />
          ) : (
            <ChevronRight className={cn("size-4", c)} aria-hidden />
          ),
      }}
      {...props}
    />
  );
}

export { Calendar };
