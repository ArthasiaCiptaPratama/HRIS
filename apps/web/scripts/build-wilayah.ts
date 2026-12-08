/**
 * Membangun data wilayah statis untuk wizard onboarding (W1a, keputusan K1) dari `db/wilayah.sql` repo
 * cahyadsn/wilayah (MIT; Kepmendagri No 300.2.2-2430 Tahun 2025). Sumber & versi: public/wilayah/README.md.
 *
 *   bun scripts/build-wilayah.ts <path/wilayah.sql>
 *
 * Keluaran (dimuat bertahap oleh web, tidak masuk bundle JS) di `public/wilayah/<VERSION>/`:
 *   provinsi.json          [[kode, nama], …]
 *   kab/<prov>.json        [[kode, nama], …]                       kabupaten/kota satu provinsi
 *   kec/<kab>.json         [[kode, nama, [[kode, nama], …]], …]    kecamatan + kelurahan/desa satu kab/kota
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { WILAYAH_VERSION } from "../src/features/onboarding/wilayah-version.ts";

const source = process.argv[2];
if (!source) {
  process.stderr.write("Pakai: bun scripts/build-wilayah.ts <path/wilayah.sql>\n");
  process.exit(1);
}
const sql = readFileSync(source, "utf8");
const rows = [...sql.matchAll(/\('([0-9.]+)','((?:[^'\\]|\\.|'')*)'\)/g)].map(
  (m) => [m[1] as string, (m[2] as string).replace(/''/g, "'").replace(/\\'/g, "'")] as const,
);

type Pair = [string, string];
const provinces: Pair[] = [];
const regencies = new Map<string, Pair[]>();
const districts = new Map<string, [string, string, Pair[]][]>();
const villages = new Map<string, Pair[]>();
for (const [code, name] of rows) {
  const parts = code.split(".");
  const parent = parts.slice(0, -1).join(".");
  if (parts.length === 1) provinces.push([code, name]);
  else if (parts.length === 2)
    regencies.set(parent, [...(regencies.get(parent) ?? []), [code, name]]);
  else if (parts.length === 3) {
    const list = districts.get(parent) ?? [];
    list.push([code, name, []]);
    districts.set(parent, list);
  } else if (parts.length === 4)
    villages.set(parent, [...(villages.get(parent) ?? []), [code, name]]);
}
for (const list of districts.values()) {
  for (const district of list) district[2] = villages.get(district[0]) ?? [];
}

const byName = (a: { 1: string }, b: { 1: string }) => a[1].localeCompare(b[1], "id");
const out = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "public",
  "wilayah",
  WILAYAH_VERSION,
);
rmSync(out, { recursive: true, force: true });
mkdirSync(join(out, "kab"), { recursive: true });
mkdirSync(join(out, "kec"), { recursive: true });
writeFileSync(join(out, "provinsi.json"), JSON.stringify(provinces.sort(byName)));
for (const [prov, list] of regencies)
  writeFileSync(join(out, "kab", `${prov}.json`), JSON.stringify(list.sort(byName)));
for (const [regency, list] of districts) {
  for (const d of list) d[2].sort(byName);
  writeFileSync(join(out, "kec", `${regency}.json`), JSON.stringify(list.sort(byName)));
}
const villageCount = [...villages.values()].reduce((n, l) => n + l.length, 0);
process.stdout.write(
  `${provinces.length} provinsi · ${[...regencies.values()].flat().length} kab/kota · ` +
    `${[...districts.values()].flat().length} kecamatan · ${villageCount} kel/desa → ${out}\n`,
);
