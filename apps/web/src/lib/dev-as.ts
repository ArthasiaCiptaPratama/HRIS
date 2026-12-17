/**
 * DEV-ONLY: kontrak "pindah app" lokal HRIS ⇄ HC Service. App asal membuka app ini dengan
 * `?devAs=<email akun uji>` (hanya `@arthasia.test`, tak pernah token). Parameter ditangkap sedini mungkin
 * (lib/supabase.ts, sebelum router mengalihkan ke /login atau /absen dan membuang query), disimpan di
 * sessionStorage tab, lalu dihapus dari URL. Konfirmasi & pembuatan sesi ada di panel DB dev
 * (features/system/components/dev-app-switch.tsx). Build produksi tak pernah memanggil modul ini.
 */
export const DEV_AS_PARAM = "devAs";
export const PENDING_DEV_AS_KEY = "hris.dev.pendingDevAs";
export const TEST_EMAIL_SUFFIX = "@arthasia.test";

const EMAIL_RE = /^[a-z0-9._%+-]+@arthasia\.test$/;

/** Email akun uji yang valid (huruf kecil, `@arthasia.test`), atau null. */
export function parseDevAs(raw: string | null | undefined): string | null {
  const email = raw?.trim().toLowerCase() ?? "";
  return EMAIL_RE.test(email) ? email : null;
}

/**
 * Ambil `?devAs=` dari URL tab ini: yang valid disimpan sebagai permintaan tertunda (yang tidak valid
 * menghapus permintaan lama), parameter selalu dihapus dari URL tanpa menambah riwayat.
 */
export function captureDevAs(win: Window = window): string | null {
  try {
    const url = new URL(win.location.href);
    if (!url.searchParams.has(DEV_AS_PARAM)) return null;
    const email = parseDevAs(url.searchParams.get(DEV_AS_PARAM));
    url.searchParams.delete(DEV_AS_PARAM);
    // URL absolut (origin sama): path berawalan `//` tidak lagi dibaca sebagai host lain.
    win.history.replaceState(win.history.state, "", url.href);
    // `devAs` eksplisit yang tidak valid juga membatalkan permintaan lama → tak ada konfirmasi akun lain.
    if (email) win.sessionStorage.setItem(PENDING_DEV_AS_KEY, email);
    else win.sessionStorage.removeItem(PENDING_DEV_AS_KEY);
    return email;
  } catch {
    return null;
  }
}

/** Permintaan `devAs` yang belum dikonfirmasi di tab ini, atau null. */
export function pendingDevAs(): string | null {
  try {
    return parseDevAs(sessionStorage.getItem(PENDING_DEV_AS_KEY));
  } catch {
    return null;
  }
}

export function clearPendingDevAs(): void {
  try {
    sessionStorage.removeItem(PENDING_DEV_AS_KEY);
  } catch {
    // abaikan
  }
}
