import { ExternalLink } from "lucide-react";
import { useEffect, useState } from "react";
import { useAuth } from "@/features/auth/auth-provider";
import { clearPendingDevAs, parseDevAs, pendingDevAs } from "@/lib/dev-as";
import {
  fetchTestAccounts,
  ROLE_TEXT,
  startTestSession,
  type TestAccount,
  tabAccountEmail,
} from "./dev-account-switcher";

// DEV-ONLY (bagian panel DB dev): "pindah app" lokal HRIS ⇄ HC Service. HRIS membuka HC dengan
// `?devAs=<email akun uji tab ini>` (tak pernah token); HC membuat sesinya sendiri. Arah sebaliknya:
// `?devAs=` ditangkap lib/dev-as.ts, dikonfirmasi di sini, lalu sesi dibuat lewat /dev/test-session HRIS.

export const HC_DEV_URL_DEFAULT = "http://localhost:5180";

/** VITE_HC_DEV_URL bila alamat http(s) yang valid; kosong/salah isi (mis. tanpa `http://`) → bawaan. */
function hcDevBase(): string {
  const value = (import.meta.env.VITE_HC_DEV_URL as string | undefined)?.trim() ?? "";
  return /^https?:\/\//i.test(value) && URL.canParse(value) ? value : HC_DEV_URL_DEFAULT;
}

/**
 * URL HC Service lokal; `?devAs=` hanya bila tab ini memakai akun uji. Email lain (mis. sesi login biasa
 * yang tersisa di kunci tab) tidak pernah dikirim.
 */
export function hcDevUrl(rawEmail: string | null): string {
  const email = parseDevAs(rawEmail);
  const url = new URL("/", hcDevBase());
  if (email) url.searchParams.set("devAs", email);
  return url.toString();
}

/** Email akun aktif: kunci sesi tab (akun uji) dulu, lalu email sesi Supabase (login biasa). */
export function hcAccountEmail(sessionEmail?: string | null): string | null {
  return tabAccountEmail() ?? sessionEmail ?? null;
}

export function OpenHcButton() {
  const { session } = useAuth();
  return (
    <button
      type="button"
      onClick={() =>
        window.open(hcDevUrl(hcAccountEmail(session?.user.email)), "_blank", "noopener")
      }
      className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-md border border-amber-300 bg-white px-2 py-1.5 font-medium text-amber-900 transition-colors hover:bg-amber-100 dark:bg-transparent dark:text-amber-200"
    >
      <ExternalLink className="size-3.5" />
      Buka HC
    </button>
  );
}

type PromptState =
  | { kind: "none" }
  | { kind: "loading"; email: string }
  | { kind: "confirm"; account: TestAccount }
  | { kind: "blocked"; message: string };

/** Konfirmasi permintaan `?devAs=` dari app lain. `local` = DB & Auth lokal (syarat sesi akun uji). */
export function DevAsPrompt({ local }: { local: boolean }) {
  const [state, setState] = useState<PromptState>(() => {
    const email = pendingDevAs();
    return email ? { kind: "loading", email } : { kind: "none" };
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (state.kind !== "loading") return;
    const { email } = state;
    // Tab sudah memakai akun itu: tak perlu bertanya.
    if (tabAccountEmail()?.toLowerCase() === email) {
      clearPendingDevAs();
      setState({ kind: "none" });
      return;
    }
    if (!local) {
      clearPendingDevAs();
      setState({
        kind: "blocked",
        message: `Tidak bisa masuk sebagai ${email}: akun uji hanya untuk DB & Auth lokal.`,
      });
      return;
    }
    let alive = true;
    void fetchTestAccounts().then((accounts) => {
      if (!alive) return;
      if (!accounts) {
        clearPendingDevAs();
        setState({
          kind: "blocked",
          message:
            "Daftar akun uji tidak bisa dibaca. Pastikan API lokal berjalan, lalu coba lagi.",
        });
        return;
      }
      const account = accounts.find((a) => a.email.toLowerCase() === email);
      if (account) {
        setState({ kind: "confirm", account });
      } else {
        clearPendingDevAs();
        setState({ kind: "blocked", message: `${email} bukan akun uji aktif.` });
      }
    });
    return () => {
      alive = false;
    };
  }, [state, local]);

  if (state.kind === "none" || state.kind === "loading") return null;

  const dismiss = () => {
    clearPendingDevAs();
    setState({ kind: "none" });
  };

  async function confirm(account: TestAccount) {
    setBusy(true);
    setError(null);
    clearPendingDevAs();
    try {
      await startTestSession(account);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Gagal masuk.");
      setBusy(false);
    }
  }

  return (
    <div
      role="dialog"
      aria-label="Masuk dari app lain"
      className="fixed top-3 left-1/2 z-[110] w-72 -translate-x-1/2 rounded-xl border border-amber-400/60 bg-amber-50/95 p-3 text-xs shadow-lg backdrop-blur dark:bg-amber-950/90"
    >
      {state.kind === "blocked" ? (
        <>
          <p className="text-amber-900 dark:text-amber-200">{state.message}</p>
          <button
            type="button"
            onClick={dismiss}
            className="mt-2 text-[11px] text-amber-700 underline dark:text-amber-300"
          >
            Tutup
          </button>
        </>
      ) : (
        <>
          <p className="font-semibold text-amber-900 dark:text-amber-200">
            Masuk sebagai {state.account.fullName || state.account.email}?
          </p>
          <p className="mt-0.5 font-mono text-[10px] text-amber-700 dark:text-amber-300">
            {state.account.email} · {ROLE_TEXT[state.account.role] ?? state.account.role}
          </p>
          <div className="mt-2 grid grid-cols-2 gap-1.5">
            <button
              type="button"
              disabled={busy}
              onClick={dismiss}
              className="rounded-md border border-amber-300 bg-white px-2 py-1 text-amber-900 hover:bg-amber-100 disabled:opacity-50 dark:bg-transparent dark:text-amber-200"
            >
              Batal
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void confirm(state.account)}
              className="rounded-md border border-amber-500 bg-amber-500 px-2 py-1 font-medium text-white disabled:opacity-50"
            >
              {busy ? "…" : "Masuk"}
            </button>
          </div>
          {error ? <p className="mt-1 text-[11px] text-red-600">{error}</p> : null}
        </>
      )}
    </div>
  );
}
