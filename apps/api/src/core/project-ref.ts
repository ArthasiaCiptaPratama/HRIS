// Menentukan project Supabase pemilik sebuah URL. Dipakai env.ts (penjaga target) dan script.

/** Keputusan pengguna 2026-11-23: `Arthasia Main Database` (Singapura) = produksi. */
export const PRODUCTION_PROJECT_REF = "olhoflvrweegmygbeezg";

const LOCAL_HOSTNAMES = new Set(["localhost", "127.0.0.1", "0.0.0.0", "::1"]);

/** True bila hostname jelas lokal (localhost/loopback). Tak terurai → dianggap lokal (tidak memblokir). */
export function isLocalHostname(hostname: string | undefined): boolean {
  if (hostname === undefined) return true;
  const bare = hostname.replace(/^\[/, "").replace(/\]$/, "");
  return LOCAL_HOSTNAMES.has(bare) || bare.endsWith(".localhost");
}

function parseUrl(url: string | undefined): URL | null {
  try {
    return new URL(url ?? "");
  } catch {
    return null;
  }
}

/** Parameter URL yang mengalahkan host/user di `pg` atau Prisma, sehingga host yang terbaca menipu. */
const TARGET_PARAMS = ["host", "hostaddr", "port", "user", "options"];

/** Project pemilik URL Postgres: `local`, ref Supabase, atau null bila tidak bisa dipastikan. */
export function databaseProjectRef(url: string | undefined): string | null {
  const parsed = parseUrl(url);
  if (!parsed || !/^postgres(ql)?:$/.test(parsed.protocol) || !parsed.hostname) return null;
  if ([...parsed.searchParams.keys()].some((key) => TARGET_PARAMS.includes(key.toLowerCase())))
    return null;
  if (isLocalHostname(parsed.hostname)) return "local";
  const direct = /^db\.([a-z0-9]+)\.supabase\.co$/.exec(parsed.hostname);
  if (direct) return direct[1] ?? null;
  // Host pooler dipakai bersama semua project; ref hanya ada di nama user.
  if (!/^[a-z0-9-]+\.pooler\.supabase\.com$/.test(parsed.hostname)) return null;
  return /^postgres\.([a-z0-9]+)$/.exec(parsed.username)?.[1] ?? null;
}

/** Project pemilik SUPABASE_URL: `local`, ref, atau null bila tidak bisa dipastikan. */
export function supabaseProjectRef(url: string | undefined): string | null {
  const parsed = parseUrl(url);
  if (!parsed || !/^https?:$/.test(parsed.protocol)) return null;
  if (isLocalHostname(parsed.hostname)) return "local";
  if (parsed.protocol !== "https:") return null;
  return /^([a-z0-9]+)\.supabase\.co$/.exec(parsed.hostname)?.[1] ?? null;
}
