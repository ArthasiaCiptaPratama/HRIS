import { zodResolver } from "@hookform/resolvers/zod";
import { resolveLoginEmail } from "@hris/shared";
import { useReducer, useState } from "react";
import { useForm } from "react-hook-form";
import { Link, matchPath, Navigate, useSearchParams } from "react-router";
import { BrandLogo } from "@/components/brand-logo";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { env } from "@/lib/env";
import { isAbsenPath, isStandalone } from "@/lib/standalone";
import { supabase } from "@/lib/supabase";
import { useAuth } from "../auth-provider";
import {
  beginFormLogin,
  bindFormLogin,
  clearFreshLogin,
  isFormLoginPending,
  peekFreshLogin,
} from "../fresh-login";
import { type LoginForm, loginFormSchema } from "../schemas";

export function AuthCard({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="bg-muted/40 flex min-h-svh flex-col items-center justify-center gap-6 p-4">
      <BrandLogo className="h-32" />
      <Card className="w-full max-w-sm">
        <CardHeader>
          <CardTitle>
            {/* Judul halaman sebagai heading (aksesibilitas & pembaca layar). */}
            <h1>{title}</h1>
          </CardTitle>
          {description ? <CardDescription>{description}</CardDescription> : null}
        </CardHeader>
        <CardContent>{children}</CardContent>
      </Card>
    </div>
  );
}

// Match decoded paths using React Router semantics, including case and trailing slashes.
const NON_HRIS_ROUTES = ["/login", "/pilih-aplikasi"];

// Keep production navigation compatible. In DEV validate picker destinations against a fixed origin.
// TM-D32 restricts standalone destinations to Absen.
export function safeNext(next: string | null, standalone = isStandalone()): string {
  const safe = import.meta.env.DEV
    ? internalPath(next)
    : next?.startsWith("/") && !next.startsWith("//")
      ? next
      : null;
  if (standalone) return safe && isAbsenPath(safe.split(/[?#]/)[0] ?? "") ? safe : "/absen";
  return safe ?? "/";
}

// biome-ignore lint/suspicious/noControlCharactersInRegex: Reject control characters in redirect destinations.
const UNSAFE_CHARS = /[\\\u0000-\u001f\u007f]/;

function internalPath(next: string | null): string | null {
  if (!next?.startsWith("/") || next.startsWith("//") || UNSAFE_CHARS.test(next)) return null;
  const base = "http://hris.invalid";
  let url: URL;
  let decoded: string;
  try {
    url = new URL(next, base);
    decoded = decodeURIComponent(url.pathname);
  } catch {
    return null;
  }
  if (url.origin !== base || UNSAFE_CHARS.test(decoded)) return null;
  if (NON_HRIS_ROUTES.some((path) => matchPath({ path, end: true }, decoded))) return null;
  return next;
}

export function LoginPage() {
  const { session } = useAuth();
  const [params] = useSearchParams();
  const [error, setError] = useState<string | null>(null);
  const [, rerender] = useReducer((n: number) => n + 1, 0);
  const form = useForm<LoginForm>({
    resolver: zodResolver(loginFormSchema),
    defaultValues: { identifier: "", password: "" },
  });

  // `afterLogin`: tujuan ?next bisa milik akun sebelumnya (sesi dipakai bersama semua tab); bila akun yang
  // baru masuk tidak berhak, guard mengalihkan ke Beranda alih-alih "Akses ditolak".
  // HCS-D2: wait for the sign-in result so a session event from another tab cannot open the picker.
  if (session && (!import.meta.env.DEV || !isFormLoginPending())) {
    const next = safeNext(params.get("next"));
    if (import.meta.env.DEV) {
      if (isStandalone()) clearFreshLogin();
      else if (peekFreshLogin(session.user.id))
        return <Navigate to="/pilih-aplikasi" replace state={{ afterLogin: true, next }} />;
    }
    return <Navigate to={next} replace state={{ afterLogin: true }} />;
  }

  const nik = Boolean(env.VITE_LOGIN_EMAIL_DOMAIN);
  const onSubmit = form.handleSubmit(async ({ identifier, password }) => {
    setError(null);
    // D-048: NIK → alamat login turunan; email → apa adanya. Password langsung ke Supabase (D-033).
    const email = resolveLoginEmail(identifier, env.VITE_LOGIN_EMAIL_DOMAIN);
    if (!email) {
      form.setError("identifier", {
        message: nik ? "Masukkan NIP atau email yang valid." : "Email tidak valid.",
      });
      return;
    }
    if (import.meta.env.DEV) beginFormLogin();
    const { data, error: signInError } = await supabase.auth.signInWithPassword({
      email,
      password,
    });
    // Pesan generik: tidak membedakan akun tidak terdaftar vs password salah.
    if (import.meta.env.DEV) {
      if (!signInError && data?.session?.user.id) bindFormLogin(data.session.user.id);
      else clearFreshLogin();
      rerender();
    }
    if (signInError) {
      setError(`${nik ? "NIP/email" : "Email"} atau password salah, atau akun belum aktif.`);
    }
  });

  return (
    <AuthCard
      title="Masuk ke Akselerasi Arthasia"
      description={
        nik
          ? "Gunakan NIP (nomor induk pegawai) atau email, dan password akun Anda."
          : "Gunakan email dan password akun Anda."
      }
    >
      <form className="space-y-4" onSubmit={onSubmit} noValidate>
        {error ? (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        ) : null}
        <div className="space-y-2">
          <Label htmlFor="identifier">{nik ? "NIP atau email" : "Email"}</Label>
          <Input
            id="identifier"
            autoComplete="username"
            autoCapitalize="none"
            spellCheck={false}
            {...form.register("identifier")}
          />
          {form.formState.errors.identifier ? (
            <p className="text-destructive text-xs">{form.formState.errors.identifier.message}</p>
          ) : null}
        </div>
        <div className="space-y-2">
          <Label htmlFor="password">Password</Label>
          <Input
            id="password"
            type="password"
            autoComplete="current-password"
            {...form.register("password")}
          />
          {form.formState.errors.password ? (
            <p className="text-destructive text-xs">{form.formState.errors.password.message}</p>
          ) : null}
        </div>
        <Button type="submit" className="w-full" disabled={form.formState.isSubmitting}>
          {form.formState.isSubmitting ? "Memproses…" : "Masuk"}
        </Button>
        <p className="text-center text-sm">
          <Link
            className="text-muted-foreground underline-offset-4 hover:underline"
            to="/lupa-password"
          >
            Lupa password?
          </Link>
        </p>
      </form>
    </AuthCard>
  );
}
