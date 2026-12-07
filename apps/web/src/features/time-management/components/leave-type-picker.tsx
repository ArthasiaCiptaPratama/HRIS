import { LEAVE_CATEGORY_LABELS, type LeaveCategory } from "@hris/shared";
import {
  ArrowLeft,
  CalendarDays,
  Camera,
  ClipboardList,
  FileText,
  Scissors,
  Stethoscope,
  Timer,
} from "lucide-react";
import { type ComponentType, useEffect, useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import type { LeaveRequest, LeaveType } from "../leave-api";
import { todayIn } from "./display";
import { useLocationRule } from "./location-photo";

// TM-D77: pemilih jenis dua langkah (kelompok = category). Murni berbasis props supaya dipakai ulang
// (pengajuan, lengkapi lapor cepat, draf). Mode `wizard` (langkah/split) dan `compact` (daftar radio).

const GROUP_ORDER: LeaveCategory[] = ["ANNUAL", "SICK", "PERMIT"];
const GROUP_ICON: Record<LeaveCategory, ComponentType<{ className?: string }>> = {
  ANNUAL: CalendarDays,
  SICK: Stethoscope,
  PERMIT: ClipboardList,
};
const GROUP_TITLE: Record<LeaveCategory, string> = {
  ANNUAL: "Cuti tahunan",
  SICK: "Sakit",
  PERMIT: "Izin",
};
const SEARCH_MIN = 6;

export interface LeaveGroup {
  category: LeaveCategory;
  types: LeaveType[];
}

/** Kelompok per kategori (urutan Cuti tahunan, Sakit, Izin); kelompok tanpa jenis aktif dibuang. */
export function groupLeaveTypes(types: LeaveType[]): LeaveGroup[] {
  return GROUP_ORDER.map((category) => ({
    category,
    types: types.filter((t) => t.isActive && t.category === category),
  })).filter((g) => g.types.length > 0);
}

/** Maks 3 jenis aktif unik dari pengajuan terbaru (createdAt menurun). */
export function recentLeaveTypes(requests: LeaveRequest[], active: LeaveType[]): LeaveType[] {
  const seen = new Set<string>();
  const out: LeaveType[] = [];
  for (const r of [...requests].sort((a, b) => b.createdAt.localeCompare(a.createdAt))) {
    const t = active.find((x) => x.id === r.type.id);
    if (!t || seen.has(t.id)) continue;
    seen.add(t.id);
    out.push(t);
    if (out.length === 3) break;
  }
  return out;
}

function Chip({
  icon: Icon,
  children,
}: {
  icon: ComponentType<{ className?: string }>;
  children: string;
}) {
  return (
    <span className="bg-muted text-foreground inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-xs">
      <Icon className="size-3 shrink-0" aria-hidden /> {children}
    </span>
  );
}

/** Syarat sebuah jenis dari datanya; foto lokasi hanya bila jenis wajib DAN saklar server menyala. */
export function TypeChips({ type, photoOn }: { type: LeaveType; photoOn: boolean }) {
  return (
    <span className="flex flex-wrap gap-1">
      {type.documentLabel ? <Chip icon={FileText}>{`Berkas: ${type.documentLabel}`}</Chip> : null}
      {type.maxDaysPerRequest === 0 ? (
        <Chip icon={Scissors}>Memotong cuti tahunan</Chip>
      ) : type.maxDaysPerRequest ? (
        <Chip icon={Timer}>{`Jatah ${type.maxDaysPerRequest} hari`}</Chip>
      ) : null}
      {type.requiresLocationPhoto && photoOn ? (
        <Chip icon={Camera}>Foto lokasi saat cuti</Chip>
      ) : null}
    </span>
  );
}

/** Saklar server foto lokasi lewat logika yang sama dengan form (`useLocationRule`). */
function usePhotoOn() {
  const today = todayIn();
  return useLocationRule(true, today, today).switchOn;
}

function TypeRow({
  type,
  selected,
  onSelect,
  photoOn,
  plain,
}: {
  type: LeaveType;
  selected: boolean;
  onSelect: () => void;
  photoOn: boolean;
  /** Hanya nama jenis, tanpa keterangan & chip syarat. */
  plain?: boolean | undefined;
}) {
  const id = useId();
  if (plain) {
    return (
      // biome-ignore lint/a11y/useSemanticElements: kartu pilihan, bukan input radio asli
      <button
        type="button"
        role="radio"
        aria-checked={selected}
        onClick={onSelect}
        className={cn(
          "hover:bg-muted/50 focus-visible:ring-ring min-h-12 w-full rounded-lg border px-3 py-2 text-left text-base font-medium outline-none focus-visible:ring-2 md:min-h-10 md:text-sm",
          selected && "border-primary bg-primary/5",
        )}
      >
        {type.name}
      </button>
    );
  }
  return (
    // biome-ignore lint/a11y/useSemanticElements: kartu pilihan berisi chip, bukan input radio asli
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      aria-describedby={id}
      onClick={onSelect}
      className={cn(
        "hover:bg-muted/50 focus-visible:ring-ring flex min-h-12 w-full flex-col items-start gap-1 rounded-lg border px-3 py-2 text-left text-base outline-none focus-visible:ring-2 md:text-sm",
        selected && "border-primary bg-primary/5",
      )}
    >
      <span className="font-medium">{type.name}</span>
      <span id={id} className="flex flex-col gap-1">
        {type.description ? (
          <span className="text-muted-foreground line-clamp-1 text-sm md:text-xs">
            {type.description}
          </span>
        ) : null}
        <TypeChips type={type} photoOn={photoOn} />
      </span>
    </button>
  );
}

function TypeList({
  types,
  value,
  onSelect,
  photoOn,
  placeholder = "Cari izin, mis. duka",
}: {
  types: LeaveType[];
  value: string;
  onSelect: (t: LeaveType) => void;
  photoOn: boolean;
  placeholder?: string;
}) {
  const [q, setQ] = useState("");
  const needle = q.trim().toLowerCase();
  const shown = needle
    ? types.filter((t) => `${t.name} ${t.description ?? ""}`.toLowerCase().includes(needle))
    : types;
  return (
    <div className="space-y-2">
      {types.length > SEARCH_MIN ? (
        <Input
          type="search"
          aria-label={placeholder}
          placeholder={placeholder}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          className="h-12 text-base md:h-9 md:text-sm"
        />
      ) : null}
      <div role="radiogroup" aria-label="Jenis" className="space-y-2">
        {shown.map((t) => (
          <TypeRow
            key={t.id}
            type={t}
            selected={t.id === value}
            onSelect={() => onSelect(t)}
            photoOn={photoOn}
          />
        ))}
      </div>
      {shown.length === 0 ? (
        <p className="text-muted-foreground text-sm">Tidak ada jenis yang cocok.</p>
      ) : null}
    </div>
  );
}

/** Layar "Sebelum mulai": syarat jenis terpilih + Lanjut isi / Ganti jenis. */
export function TypePrerequisites({
  type,
  photoOn,
  onConfirm,
  onChange,
}: {
  type: LeaveType;
  photoOn: boolean;
  onConfirm: () => void;
  onChange?: () => void;
}) {
  const items = [
    type.documentLabel ? `${type.documentLabel}.` : null,
    type.requiresLocationPhoto && photoOn
      ? "Foto lokasi dengan kamera saat cuti berlangsung, paling lambat hari terakhir."
      : null,
  ].filter((x): x is string => x !== null);
  return (
    <section aria-label="Sebelum mulai" className="bg-muted/50 space-y-3 rounded-lg p-4">
      <div>
        <h3 className="font-medium">{type.name}</h3>
        {type.description ? (
          <p className="text-muted-foreground text-sm">{type.description}</p>
        ) : null}
      </div>
      <div className="text-sm">
        {items.length ? (
          <>
            <p className="text-muted-foreground">Yang perlu disiapkan</p>
            <ol className="list-decimal space-y-1 pl-5">
              {items.map((i) => (
                <li key={i}>{i}</li>
              ))}
            </ol>
          </>
        ) : (
          <p className="text-muted-foreground">Tidak ada yang perlu disiapkan</p>
        )}
      </div>
      <div className="flex flex-wrap gap-2">
        <Button variant="brand" className="min-h-12 md:min-h-9" onClick={onConfirm}>
          Lanjut isi
        </Button>
        {onChange ? (
          <Button variant="outline" className="min-h-12 md:min-h-9" onClick={onChange}>
            Ganti jenis
          </Button>
        ) : null}
      </div>
    </section>
  );
}

function groupSub(g: LeaveGroup, annualLeft: number | null | undefined): string {
  if (g.category === "ANNUAL")
    return `${annualLeft != null ? `Sisa ${annualLeft} hari · ` : ""}memotong saldo`;
  if (g.category === "SICK") {
    const doc = g.types[0]?.documentLabel;
    return `Tidak memotong saldo${doc ? ` · perlu ${doc}` : ""}`;
  }
  const short = g.types
    .slice(0, 2)
    .map((t) => t.name.replace(/^Izin /, ""))
    .join(", ");
  return `${short}${g.types.length > 2 ? ", …" : ""} · ${g.types.length} jenis`;
}

function GroupCard({
  group,
  annualLeft,
  selected,
  onSelect,
}: {
  group: LeaveGroup;
  annualLeft: number | null | undefined;
  selected?: boolean;
  onSelect: () => void;
}) {
  const id = useId();
  const Icon = GROUP_ICON[group.category];
  return (
    <button
      type="button"
      aria-describedby={id}
      aria-pressed={selected ?? false}
      onClick={onSelect}
      className={cn(
        "hover:bg-muted/50 focus-visible:ring-ring flex min-h-16 w-full items-center gap-3 rounded-xl border p-3 text-left outline-none focus-visible:ring-2",
        selected && "border-primary bg-primary/5",
      )}
    >
      <Icon className="text-primary size-6 shrink-0" aria-hidden />
      <span className="min-w-0">
        <span className="block text-base font-medium">{GROUP_TITLE[group.category]}</span>
        <span id={id} className="text-muted-foreground block text-sm">
          {groupSub(group, annualLeft)}
        </span>
      </span>
    </button>
  );
}

export interface LeaveTypePickerProps {
  /** Semua jenis (yang tidak aktif disaring di sini). */
  types: LeaveType[];
  loading?: boolean;
  /** Sisa saldo cuti tahunan untuk keterangan kartu. */
  annualLeft?: number | null | undefined;
  /** "Terakhir dipakai" (lihat `recentLeaveTypes`). */
  recent?: LeaveType[];
  /** `steps` = satu langkah per layar (HP); `split` = dua kolom (desktop). */
  layout?: "steps" | "split";
  /** Dipanggil saat "Lanjut isi". */
  onConfirm: (type: LeaveType) => void;
}

/** Pemilih wizard: kelompok → jenis → syarat → Lanjut isi. */
export function LeaveTypePicker({
  types,
  loading,
  annualLeft,
  recent = [],
  layout = "steps",
  onConfirm,
}: LeaveTypePickerProps) {
  const photoOn = usePhotoOn();
  const groups = groupLeaveTypes(types);
  const [category, setCategory] = useState<LeaveCategory | null>(null);
  const [selected, setSelected] = useState<LeaveType | null>(null);
  const [step, setStep] = useState<"group" | "type" | "ready">("group");
  const heading = useRef<HTMLHeadingElement>(null);
  const first = useRef(true);
  // biome-ignore lint/correctness/useExhaustiveDependencies: efek sengaja dipicu perubahan `step`
  useEffect(() => {
    // Fokus pindah ke judul tiap langkah (bukan saat pertama tampil: dialog sudah mengatur fokus).
    if (first.current) first.current = false;
    else heading.current?.focus();
  }, [step]);

  if (loading) return <Skeleton className="h-40" />;
  if (groups.length === 0) return <p className="text-sm">Belum ada jenis cuti aktif.</p>;
  const group = groups.find((g) => g.category === category) ?? null;

  const pickGroup = (g: LeaveGroup) => {
    setCategory(g.category);
    const only = g.types.length === 1 ? (g.types[0] ?? null) : null;
    setSelected(only);
    setStep(only ? "ready" : "type");
  };
  const pickType = (t: LeaveType) => {
    setCategory(t.category as LeaveCategory);
    setSelected(t);
    setStep("ready");
  };
  const back = () => {
    const oneType = group?.types.length === 1;
    setSelected(null);
    setStep(step === "ready" && !oneType ? "type" : "group");
    if (step === "type" || oneType) setCategory(null);
  };

  const cards = groups.map((g) => (
    <GroupCard
      key={g.category}
      group={g}
      annualLeft={annualLeft}
      selected={layout === "split" ? g.category === category : undefined}
      onSelect={() => pickGroup(g)}
    />
  ));
  const recentRow = recent.length ? (
    <div className="space-y-1.5">
      <p className="text-muted-foreground text-sm">Terakhir dipakai</p>
      <div className="flex flex-wrap gap-2">
        {recent.map((t) => (
          <Button
            key={t.id}
            variant="outline"
            className="min-h-12 rounded-full md:min-h-9"
            onClick={() => pickType(t)}
          >
            {t.name}
          </Button>
        ))}
      </div>
    </div>
  ) : null;

  if (layout === "split") {
    return (
      <div className="grid gap-4 md:grid-cols-[14rem_1fr]">
        <div className="space-y-2">
          <h3 className="text-sm font-medium">Pilih kelompok</h3>
          {cards}
          {recentRow}
        </div>
        <div className="min-w-0 space-y-3">
          {group ? (
            <>
              {group.types.length > 1 ? (
                <TypeList
                  types={group.types}
                  value={selected?.id ?? ""}
                  onSelect={setSelected}
                  photoOn={photoOn}
                />
              ) : null}
              {selected ? (
                <TypePrerequisites
                  type={selected}
                  photoOn={photoOn}
                  onConfirm={() => onConfirm(selected)}
                />
              ) : null}
            </>
          ) : (
            <p className="text-muted-foreground text-sm">Pilih kelompok di kiri</p>
          )}
        </div>
      </div>
    );
  }

  const title =
    step === "group" ? "Pilih kelompok" : step === "type" ? "Pilih jenis izin" : "Sebelum mulai";
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2">
        {step !== "group" ? (
          <Button
            variant="ghost"
            size="icon"
            className="size-12 md:size-9"
            aria-label="Kembali"
            onClick={back}
          >
            <ArrowLeft />
          </Button>
        ) : null}
        <h3 ref={heading} tabIndex={-1} className="text-base font-medium outline-none">
          {title}
        </h3>
      </div>
      {step === "group" ? (
        <>
          {recentRow}
          <div className="space-y-2">{cards}</div>
        </>
      ) : step === "type" && group ? (
        <TypeList
          types={group.types}
          value={selected?.id ?? ""}
          onSelect={pickType}
          photoOn={photoOn}
        />
      ) : selected ? (
        <TypePrerequisites
          type={selected}
          photoOn={photoOn}
          onConfirm={() => onConfirm(selected)}
          onChange={() => {
            setSelected(null);
            setCategory(null);
            setStep("group");
          }}
        />
      ) : null}
    </div>
  );
}

/**
 * Mode ringkas: satu daftar radio per kategori; `allowNone` menambah "Belum tahu / isi nanti";
 * `plain` = hanya nama jenis (lapor cepat: jenis cuma draf, syarat dibaca saat melengkapi).
 */
export function CompactTypePicker({
  types,
  value,
  onChange,
  allowNone,
  loading,
  plain,
}: {
  types: LeaveType[];
  value: string;
  onChange: (id: string) => void;
  allowNone?: boolean;
  loading?: boolean;
  plain?: boolean;
}) {
  const photoOn = usePhotoOn();
  const groups = groupLeaveTypes(types);
  const [q, setQ] = useState("");
  if (loading) return <Skeleton className="h-24" />;
  const all = groups.flatMap((g) => g.types);
  const needle = q.trim().toLowerCase();
  const match = (t: LeaveType) =>
    !needle || `${t.name} ${t.description ?? ""}`.toLowerCase().includes(needle);
  return (
    <div className="space-y-2">
      {all.length > SEARCH_MIN ? (
        <Input
          type="search"
          aria-label="Cari jenis, mis. duka"
          placeholder="Cari jenis, mis. duka"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          className="h-12 text-base md:h-9 md:text-sm"
        />
      ) : null}
      <div role="radiogroup" aria-label="Jenis" className={plain ? "space-y-2" : "space-y-3"}>
        {allowNone ? (
          // biome-ignore lint/a11y/useSemanticElements: kartu pilihan, bukan input radio asli
          <button
            type="button"
            role="radio"
            aria-checked={value === ""}
            onClick={() => onChange("")}
            className={cn(
              "hover:bg-muted/50 focus-visible:ring-ring min-h-12 w-full rounded-lg border px-3 py-2 text-left text-base outline-none focus-visible:ring-2 md:text-sm",
              value === "" && "border-primary bg-primary/5",
            )}
          >
            Belum tahu / isi nanti
          </button>
        ) : null}
        {groups.map((g) => {
          const list = g.types.filter(match);
          return list.length ? (
            <div key={g.category} className="space-y-1.5">
              <p className="text-muted-foreground text-xs font-medium">
                {LEAVE_CATEGORY_LABELS[g.category]}
              </p>
              {list.map((t) => (
                <TypeRow
                  key={t.id}
                  type={t}
                  selected={t.id === value}
                  onSelect={() => onChange(t.id)}
                  photoOn={photoOn}
                  plain={plain}
                />
              ))}
            </div>
          ) : null;
        })}
      </div>
    </div>
  );
}
