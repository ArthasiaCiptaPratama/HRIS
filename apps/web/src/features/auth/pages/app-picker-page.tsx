import { useEffect, useState } from "react";
import { Navigate, useLocation, useNavigate } from "react-router";
import { portalOn, prefersPortal } from "@/features/ess/portal";
import { hcAccountEmail, hcDevUrl } from "@/features/system/components/dev-app-switch";
import { tmAccess } from "@/features/time-management/access";
import { parseDevAs } from "@/lib/dev-as";
import { useMe } from "../api";
import { useAuth } from "../auth-provider";
import { AppPickerDeck } from "../components/app-picker-deck";
import { clearFreshLogin, peekFreshLogin } from "../fresh-login";
import { safeNext } from "./login-page";

/** HCS-D2/D9: continue to HRIS or hand off the test account to HC in the same tab. */
export function AppPickerPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const me = useMe().data;
  // Read the marker on mount and clear it in an effect so reloads do not reuse it.
  const { session } = useAuth();
  const [fresh] = useState(() => peekFreshLogin(session?.user.id));
  const hcEmail = parseDevAs(hcAccountEmail(session?.user.email));
  useEffect(() => clearFreshLogin(), []);

  const state = location.state as { next?: string } | null;
  // Validate the destination again because history state can be edited.
  const next = safeNext(typeof state?.next === "string" ? state.next : null);

  // Attendance home (#102) and the mobile employee portal (ESS-D18) open Absen directly.
  if (
    fresh &&
    me &&
    (tmAccess.absenHome(me) || (portalOn() && tmAccess.punch(me) && prefersPortal()))
  )
    return <Navigate to="/absen" replace state={{ afterLogin: true }} />;

  return (
    <AppPickerDeck
      hcAvailable={hcEmail !== null}
      onOpen={(app) => {
        if (app === "hc") {
          if (hcEmail) window.location.assign(hcDevUrl(hcEmail));
          return;
        }
        navigate(next, { replace: true, state: { afterLogin: true } });
      }}
    />
  );
}
