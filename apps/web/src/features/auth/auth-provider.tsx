import type { Session } from "@supabase/supabase-js";
import { useQueryClient } from "@tanstack/react-query";
import { createContext, type ReactNode, useContext, useEffect, useMemo, useState } from "react";
import { wipePendingEdits } from "@/features/appraisal/draft-store";
import { wipeAllDrafts } from "@/features/onboarding/draft-vault";
import { supabase } from "@/lib/supabase";
import { clearFreshLogin } from "./fresh-login";

interface AuthState {
  session: Session | null;
  loading: boolean;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    // Akun terakhir yang terlihat di tab ini (untuk mendeteksi pergantian akun tanpa keluar).
    let lastUserId: string | undefined;
    supabase.auth.getSession().then(({ data }) => {
      if (!active) return;
      lastUserId ??= data.session?.user.id;
      setSession(data.session);
      setLoading(false);
    });
    const { data } = supabase.auth.onAuthStateChange((_event, next) => {
      setSession(next);
      setLoading(false);
      const userId = next?.user.id;
      const switched = Boolean(lastUserId && userId && userId !== lastUserId);
      if (userId) lastUserId = userId;
      // In DEV, forget the previous account at sign-out so a new form login can set its marker.
      else if (import.meta.env.DEV) lastUserId = undefined;
      // Isian penilaian bertahan saat sesi berakhir sendiri, tetapi hanya untuk akun yang sama.
      if (userId) wipePendingEdits(userId);
      // Data milik sesi lama tidak boleh terlihat oleh sesi berikutnya.
      if (!next) {
        if (import.meta.env.DEV) clearFreshLogin();
        queryClient.clear();
        // ONB-D7 W2c: salinan draf wizard di perangkat ikut dihapus (sesi berakhir di tab mana pun).
        void wipeAllDrafts();
      } else if (switched) {
        if (import.meta.env.DEV) clearFreshLogin();
        // Akun berganti tanpa keluar (mis. masuk akun lain di tab lain): salinan akun lama ikut dihapus.
        // Halaman terpasang ulang karena /me akun baru belum ada di cache.
        queryClient.clear();
        void wipeAllDrafts();
      }
    });
    return () => {
      active = false;
      data.subscription.unsubscribe();
    };
  }, [queryClient]);

  const value = useMemo<AuthState>(
    () => ({
      session,
      loading,
      // IAM-D? (KUTIPAN PENGGUNA 2026-12-01): Keluar / "Masuk dengan akun lain" hanya mengakhiri sesi di
      // perangkat/browser ini. Bawaan Supabase `global` mencabut sesi akun di semua perangkat.
      signOut: async () => {
        if (import.meta.env.DEV) clearFreshLogin();
        await supabase.auth.signOut({ scope: "local" });
        queryClient.clear();
        wipePendingEdits();
        await wipeAllDrafts();
      },
    }),
    [session, loading, queryClient],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const value = useContext(AuthContext);
  if (!value) throw new Error("useAuth must be used inside <AuthProvider>");
  return value;
}
