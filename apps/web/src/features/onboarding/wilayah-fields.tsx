import { useQuery } from "@tanstack/react-query";
import { type ReactNode, useState } from "react";
import { LazySelect } from "@/components/lazy-select";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { WILAYAH_VERSION } from "./wilayah-version";

// W1a (K1): wilayah Kepmendagri 2025 dari file statis `public/wilayah/<versi>/` (dimuat bertahap per tingkat,
// tidak masuk bundle JS, di-cache selama sesi). Yang disimpan tetap NAMA wilayah (kolom teks yang ada); bila
// tidak ada di daftar atau daftar gagal dimuat, isian bisa diketik sendiri.

const base = `${import.meta.env.BASE_URL}wilayah/${WILAYAH_VERSION}/`;

type Pair = [code: string, name: string];
type District = [code: string, name: string, villages: Pair[]];

async function load<T>(path: string): Promise<T> {
  const res = await fetch(`${base}${path}`);
  // Rewrite SPA mengembalikan index.html (200) untuk file yang tidak ada → periksa jenis isi.
  if (!res.ok || !res.headers.get("content-type")?.includes("json"))
    throw new Error("Daftar wilayah tidak tersedia.");
  return (await res.json()) as T;
}

const forever = { staleTime: Number.POSITIVE_INFINITY, gcTime: Number.POSITIVE_INFINITY, retry: 1 };
const useList = <T,>(path: string | null) =>
  useQuery({
    queryKey: ["wilayah", WILAYAH_VERSION, path],
    queryFn: () => load<T>(path as string),
    enabled: path !== null,
    ...forever,
  });

const norm = (text: string) => text.toLowerCase().replace(/\s+/g, " ").trim();
/**
 * Pencocokan longgar (UX audit #2): abaikan juga spasi dan tanda baca, mis. hasil import "Kota Palangka Raya" =
 * daftar Kemendagri "Kota Palangkaraya". Hanya dipakai bila tidak ada yang cocok persis dan kandidatnya tunggal,
 * supaya nama yang memang berbeda karena spasi ("Kota Baru" vs "Kotabaru") tidak tertukar.
 */
const loose = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
const find = <T extends [string, string, ...unknown[]]>(list: T[] | undefined, name: string) => {
  if (!name || !list) return undefined;
  const exact = list.find((item) => norm(item[1]) === norm(name));
  if (exact) return exact;
  // Cocok longgar hanya bila kandidatnya tunggal; lebih dari satu (ambigu) → tidak cocok → ketik sendiri.
  const candidates = list.filter((item) => loose(item[1]) === loose(name));
  return candidates.length === 1 ? candidates[0] : undefined;
};

export interface WilayahValue {
  province: string;
  city: string;
  district: string;
  village: string;
}
export const EMPTY_WILAYAH: WilayahValue = { province: "", city: "", district: "", village: "" };

const LEVELS = [
  ["province", "Provinsi"],
  ["city", "Kabupaten/kota"],
  ["district", "Kecamatan"],
  ["village", "Kelurahan/desa"],
] as const satisfies readonly [keyof WilayahValue, string][];

export function WilayahFields({
  idPrefix,
  value,
  onChange,
  locked,
  field,
  labelSuffix = "",
}: {
  /** Id field = `${idPrefix}Province` dst. (dipakai pemetaan error API). */
  idPrefix: string;
  value: WilayahValue;
  onChange: (next: WilayahValue) => void;
  locked: Partial<Record<keyof WilayahValue, boolean>>;
  field: (id: string, label: string, control: ReactNode) => ReactNode;
  /** Pembeda label bila ada dua alamat di satu halaman, mis. " (KTP)". */
  labelSuffix?: string;
}) {
  const provinces = useList<Pair[]>("provinsi.json");
  const province = find(provinces.data, value.province);
  const cities = useList<Pair[]>(province ? `kab/${province[0]}.json` : null);
  const city = find(cities.data, value.city);
  const districts = useList<District[]>(city ? `kec/${city[0]}.json` : null);
  const district = find(districts.data, value.district);
  const failed = provinces.isError || cities.isError || districts.isError;

  // Nilai terisi (mis. hasil import) yang tidak ada di daftar → tingkat itu & di bawahnya diketik sendiri.
  const unmatched = (filled: string, list: unknown[] | undefined, match: unknown) =>
    Boolean(filled) && list !== undefined && !match;
  const unmatchedAt = [
    unmatched(value.province, provinces.data, province),
    unmatched(value.city, cities.data, city),
    unmatched(value.district, districts.data, district),
    unmatched(value.village, district?.[2], find(district?.[2], value.village)),
  ];
  const autoManual = unmatchedAt.some(Boolean);
  const [manualChosen, setManualChosen] = useState(false);
  const manual = manualChosen || autoManual || failed;
  // Kembali ke daftar mungkin bila tingkat pertama yang tak cocok tidak terkunci (tingkat terkunci yang tak cocok
  // membuat daftar di bawahnya tidak bisa dimuat).
  const firstUnmatched = unmatchedAt.indexOf(true);
  const firstUnmatchedKey = firstUnmatched >= 0 ? LEVELS[firstUnmatched]?.[0] : undefined;
  const canPickList = firstUnmatchedKey ? !locked[firstUnmatchedKey] : manualChosen;

  const options = {
    province: provinces.data,
    city: cities.data,
    district: districts.data,
    village: district?.[2],
  };
  const pick = (key: keyof WilayahValue, code: string) => {
    const name = options[key]?.find((item) => item[0] === code)?.[1] ?? "";
    // Tingkat di bawahnya dikosongkan saat tingkat atas berganti.
    const index = LEVELS.findIndex(([k]) => k === key);
    const next = { ...value, [key]: name };
    for (const [lower] of LEVELS.slice(index + 1)) if (!locked[lower]) next[lower] = "";
    onChange(next);
  };
  const id = (key: keyof WilayahValue) => `${idPrefix}${key[0]?.toUpperCase()}${key.slice(1)}`;

  return (
    <div className="space-y-2">
      <div className="grid gap-4 sm:grid-cols-2">
        {LEVELS.map(([key, label], index) => {
          const parentKey = index > 0 ? LEVELS[index - 1]?.[0] : undefined;
          const list = options[key];
          const current = find(list as Pair[] | undefined, value[key]);
          const control =
            manual || locked[key] ? (
              <Input
                id={id(key)}
                value={value[key]}
                disabled={locked[key]}
                maxLength={100}
                onChange={(e) => onChange({ ...value, [key]: e.target.value })}
              />
            ) : (
              <LazySelect
                id={id(key)}
                value={current?.[0] ?? ""}
                options={(list ?? []).map(([code, name]) => ({ value: code, label: name }))}
                searchable
                placeholder={
                  parentKey && !value[parentKey]
                    ? `Pilih ${LEVELS[index - 1]?.[1].toLowerCase()} dulu`
                    : list
                      ? `Pilih ${label.toLowerCase()}`
                      : "Memuat…"
                }
                onChange={(code) => pick(key, code)}
              />
            );
          return <div key={key}>{field(id(key), `${label}${labelSuffix}`, control)}</div>;
        })}
      </div>
      {failed ? (
        <p className="text-muted-foreground text-xs">Daftar wilayah gagal dimuat; ketik sendiri.</p>
      ) : !manual ? (
        <Button
          type="button"
          variant="link"
          size="sm"
          className="h-auto px-0"
          onClick={() => setManualChosen(true)}
        >
          Tidak ada di daftar? Ketik sendiri
        </Button>
      ) : canPickList ? (
        <Button
          type="button"
          variant="link"
          size="sm"
          className="h-auto px-0"
          onClick={() => {
            // Kembali ke daftar: isian yang tidak cocok (dan tingkat di bawahnya) dikosongkan, kecuali terkunci.
            if (firstUnmatched >= 0) {
              const next = { ...value };
              for (const [key] of LEVELS.slice(firstUnmatched)) if (!locked[key]) next[key] = "";
              onChange(next);
            }
            setManualChosen(false);
          }}
        >
          Pilih dari daftar
        </Button>
      ) : null}
    </div>
  );
}
