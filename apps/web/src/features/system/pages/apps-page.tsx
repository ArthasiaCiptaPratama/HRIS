import { Headset, LogOut, Users } from "lucide-react";
import { Navigate, useNavigate, useSearchParams } from "react-router";
import { BrandLogo } from "@/components/brand-logo";
import { Button } from "@/components/ui/button";
import { Card, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { useAuth } from "@/features/auth/auth-provider";
import { safeNext } from "@/features/auth/pages/login-page";
import { hcAccountEmail, hcDevUrl } from "@/features/system/components/dev-app-switch";
import { parseDevAs } from "@/lib/dev-as";

// DEV-ONLY: portal "Pilih Aplikasi" setelah login lokal. HRIS satu-satunya pintu login; HC Service dibuka
// dengan akun yang sama lewat `?devAs=` (hanya akun uji @arthasia.test). Di luar DEV halaman ini
// mengalihkan ke Beranda (router juga tidak memuat modul ini).
export function AppsPage() {
  const { session, signOut } = useAuth();
  const navigate = useNavigate();
  const [params] = useSearchParams();

  if (!import.meta.env.DEV) return <Navigate to="/" replace />;

  const email = hcAccountEmail(session?.user.email);
  const isTestAccount = parseDevAs(email) !== null;
  // Tujuan HRIS: ?next yang aman (internal saja; di aplikasi layar utama selalu /absen), bukan /apps sendiri.
  const next = safeNext(params.get("next"));
  const hrisTarget = next.startsWith("/apps") ? "/" : next;

  return (
    <div className="bg-muted/40 flex min-h-svh flex-col items-center justify-center gap-6 p-4">
      <BrandLogo className="h-32" />
      <div className="space-y-1 text-center">
        <h1 className="text-2xl font-semibold tracking-tight">Pilih Aplikasi</h1>
        <p className="text-muted-foreground text-sm">
          Masuk sebagai <span className="text-foreground font-medium">{email ?? "akun Anda"}</span>
        </p>
      </div>
      <div className="grid w-full max-w-2xl gap-4 sm:grid-cols-2">
        <Card>
          <CardHeader>
            <Users className="text-muted-foreground mb-2 size-6" />
            <CardTitle>HRIS</CardTitle>
            <CardDescription>
              Data karyawan, kehadiran, cuti, lembur, dan penggajian perusahaan.
            </CardDescription>
          </CardHeader>
          <CardFooter className="mt-auto">
            <Button
              className="w-full"
              onClick={() => navigate(hrisTarget, { replace: true, state: { afterLogin: true } })}
            >
              Masuk HRIS
            </Button>
          </CardFooter>
        </Card>
        <Card>
          <CardHeader>
            <Headset className="text-muted-foreground mb-2 size-6" />
            <CardTitle>HC Service</CardTitle>
            <CardDescription>Layanan Human Capital, dibuka dengan akun yang sama.</CardDescription>
          </CardHeader>
          <CardFooter className="mt-auto">
            <Button
              className="w-full"
              variant="outline"
              disabled={!isTestAccount}
              onClick={() => window.location.assign(hcDevUrl(email))}
            >
              {isTestAccount ? "Masuk HC Service" : "Hanya akun uji di mode lokal"}
            </Button>
          </CardFooter>
        </Card>
      </div>
      <Button variant="ghost" size="sm" onClick={() => void signOut()}>
        <LogOut className="size-4" />
        Keluar
      </Button>
    </div>
  );
}
