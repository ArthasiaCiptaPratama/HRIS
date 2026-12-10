import {
  LEAVE_LOCATION_PHOTO_REQUIRED,
  LEAVE_LOCATION_STATUS_LABELS,
  LEAVE_NOT_COLLECTIVE_DAY,
} from "@hris/shared";
import { Camera, ExternalLink, MapPin, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { ApiError } from "@/lib/api-client";
import { errorMessage } from "@/lib/errors";
import { formatDateTime } from "@/lib/format";
import { useTimeSettings, useTimezone } from "../api";
import {
  CaptureError,
  cameraErrorMessage,
  compressSelfie,
  type GpsFix,
  gpsErrorMessage,
} from "../capture";
import {
  type CapturedLocationPhoto,
  type LocationPhotoState,
  type LocationPhotoTarget,
  useLocationPhoto,
  useSetLocationPhoto,
} from "../leave-api";
import { todayIn, workDateLabel } from "./display";

// TM-D66–D73: foto lokasi cuti. Kamera langsung + GPS (tanpa galeri, seperti selfie absen D-067); waktu
// foto = waktu server. Kamera belakang lebih dulu (yang difoto sekitar, bukan wajah).

/** Pesan jelas untuk 422 `LOCATION_PHOTO_REQUIRED` dan kegagalan unggah foto. */
export function locationErrorMessage(error: unknown): string {
  // TM-D94: Cuti bersama hanya untuk hari cuti bersama di kalender.
  const details = error instanceof ApiError && Array.isArray(error.details) ? error.details : [];
  const notCollective = (details as { reason?: string; dates?: string[] }[]).find(
    (d) => d?.reason === LEAVE_NOT_COLLECTIVE_DAY,
  );
  if (notCollective) {
    const dates = (notCollective.dates ?? []).map(workDateLabel).join(", ");
    return `Cuti bersama hanya untuk hari cuti bersama${dates ? `; bukan cuti bersama: ${dates}` : ""}. Pilih jenis lain.`;
  }
  if (
    error instanceof ApiError &&
    (error.details as { reason?: string }[] | undefined)?.some(
      (d) => d?.reason === LEAVE_LOCATION_PHOTO_REQUIRED,
    )
  ) {
    return "Foto lokasi wajib diambil selama masa cuti. Ambil foto lokasi lalu kirim lagi.";
  }
  return errorMessage(error);
}

const STATUS_VARIANT = {
  PENDING: "warning",
  PRESENT: "success",
  MISSING: "destructive",
} as const;

/** TM-D69: Belum / Ada / Tidak ada (tidak tampil bila jenis tidak memakai foto lokasi). */
export function LocationPhotoStatusBadge({ state }: { state: LocationPhotoState }) {
  if (state.status === "NOT_APPLICABLE") return null;
  return (
    <Badge variant={STATUS_VARIANT[state.status]}>
      Bukti lokasi: {LEAVE_LOCATION_STATUS_LABELS[state.status]}
    </Badge>
  );
}

/** Tanggal hari ini ada di dalam [start, end] (YYYY-MM-DD) — pagar tampilan, API yang memutuskan. */
export const inLeavePeriod = (today: string, start: string, end: string) =>
  today >= start && today <= end;

/**
 * Aturan tampilan foto lokasi untuk formulir (TM-D66/D68/D73). API tetap penentu: di luar masa cuti foto
 * ditolak, di dalam masa cuti + saklar server menyala tanpa foto → 422 `LOCATION_PHOTO_REQUIRED`.
 */
export function useLocationRule(
  typeRequiresPhoto: boolean,
  start: string,
  end: string,
  hasPhoto = false,
) {
  const today = todayIn(useTimezone());
  const switchOn = useTimeSettings().data?.leaveLocationPhotoRequired ?? false;
  const phase = today < start ? "BEFORE" : today > end ? "AFTER" : "DURING";
  return {
    applicable: typeRequiresPhoto,
    phase,
    switchOn,
    required: typeRequiresPhoto && switchOn && phase === "DURING" && !hasPhoto,
  } as const;
}

/** Bagian formulir: pengambil foto saat masa cuti berlangsung, atau catatan kapan boleh mengambil. */
export function LocationPhotoField({
  rule,
  value,
  onChange,
  carried,
}: {
  rule: ReturnType<typeof useLocationRule>;
  value: CapturedLocationPhoto | null;
  onChange: (next: CapturedLocationPhoto | null) => void;
  /** Foto dari lapor cepat sudah ada dan ikut terbawa. */
  carried?: boolean;
}) {
  if (!rule.applicable) return null;
  if (rule.phase === "DURING") {
    return (
      <div className="space-y-1.5">
        <LocationPhotoCapture value={value} onChange={onChange} required={rule.required} />
        {carried ? (
          <p className="text-muted-foreground text-xs">
            Foto dari laporan sudah terbawa. Ambil baru hanya untuk mengganti.
          </p>
        ) : null}
      </div>
    );
  }
  return (
    <div className="space-y-1.5">
      <p className="text-sm leading-none font-medium">Foto lokasi</p>
      <p className="text-muted-foreground text-xs">
        {rule.phase === "BEFORE"
          ? "Ambil fotonya pada hari cuti lewat “Kirim bukti lokasi” di kartu pengajuan."
          : rule.switchOn
            ? "Masa cuti sudah lewat, bukti lokasi tercatat “Tidak ada” (tanpa dampak upah)."
            : "Masa cuti sudah lewat, foto tidak bisa diambil lagi."}
      </p>
    </div>
  );
}

type Facing = "environment" | "user";

/**
 * Pengambil foto lokasi. `value` = hasil tangkapan (belum diunggah); pengunggahan terjadi saat formulir
 * dikirim. Kamera hanya menyala saat panel "Ambil foto" dibuka.
 */
export function LocationPhotoCapture({
  value,
  onChange,
  required,
  disabled,
}: {
  value: CapturedLocationPhoto | null;
  onChange: (next: CapturedLocationPhoto | null) => void;
  required: boolean;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [facing, setFacing] = useState<Facing>("environment");
  const [cameras, setCameras] = useState(1);
  const [ready, setReady] = useState(false);
  const [cameraError, setCameraError] = useState("");
  const [gps, setGps] = useState<GpsFix | null>(null);
  const [gpsError, setGpsError] = useState("");
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const stopCamera = useCallback(() => {
    for (const track of streamRef.current?.getTracks() ?? []) track.stop();
    streamRef.current = null;
    setReady(false);
  }, []);

  // Kamera menyala selama panel terbuka; ganti kamera = mulai ulang.
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setCameraError("");
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraError("Kamera langsung tidak didukung browser ini.");
      return;
    }
    navigator.mediaDevices
      .getUserMedia({
        video: { facingMode: { ideal: facing }, width: { ideal: 960 }, height: { ideal: 960 } },
        audio: false,
      })
      .then(async (stream) => {
        if (cancelled) {
          for (const track of stream.getTracks()) track.stop();
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => undefined);
        }
        setReady(true);
        const devices = await navigator.mediaDevices.enumerateDevices?.().catch(() => []);
        if (!cancelled) setCameras((devices ?? []).filter((d) => d.kind === "videoinput").length);
      })
      .catch((error) => !cancelled && setCameraError(cameraErrorMessage(error)));
    return () => {
      cancelled = true;
      stopCamera();
    };
  }, [open, facing, stopCamera]);

  // GPS dipantau selama panel terbuka supaya akurasi membaik; titik lebih akurat dipakai.
  useEffect(() => {
    if (!open) return;
    if (!navigator.geolocation) {
      setGpsError("Perangkat tidak mendukung lokasi.");
      return;
    }
    const id = navigator.geolocation.watchPosition(
      (position) => {
        setGpsError("");
        setGps((prev) => {
          const next: GpsFix = {
            latitude: position.coords.latitude,
            longitude: position.coords.longitude,
            accuracyM: Math.round(position.coords.accuracy),
            altitudeM: position.coords.altitude,
            at: position.timestamp,
          };
          return !prev || next.accuracyM <= prev.accuracyM || next.at - prev.at > 30_000
            ? next
            : prev;
        });
      },
      (error) => setGpsError(gpsErrorMessage(error)),
      { enableHighAccuracy: true, maximumAge: 0, timeout: 30_000 },
    );
    return () => navigator.geolocation?.clearWatch(id);
  }, [open]);

  // Pratinjau hasil tangkapan; URL objek dilepas saat berganti/dilepas.
  useEffect(() => {
    if (!value || typeof URL.createObjectURL !== "function") {
      setPreview(null);
      return;
    }
    const url = URL.createObjectURL(value.blob);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [value]);

  const capture = async () => {
    const video = videoRef.current;
    if (!video || !gps) return;
    setBusy(true);
    try {
      const blob = await compressSelfie(video, video.videoWidth, video.videoHeight);
      onChange({
        blob,
        fix: {
          latitude: gps.latitude,
          longitude: gps.longitude,
          accuracyM: gps.accuracyM,
          altitudeM: gps.altitudeM === null ? null : Math.round(gps.altitudeM),
        },
      });
      setOpen(false);
    } catch (error) {
      setCameraError(error instanceof CaptureError ? error.message : "Gagal mengambil foto.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-1.5">
      <p className="text-sm leading-none font-medium">
        Foto lokasi{" "}
        {required ? (
          <span className="text-destructive">* wajib</span>
        ) : (
          <span className="text-muted-foreground font-normal">(opsional)</span>
        )}
      </p>
      {open ? (
        <div className="space-y-2 rounded-lg border p-2">
          <video
            ref={videoRef}
            playsInline
            muted
            aria-label="Pratinjau kamera"
            className="bg-muted aspect-square w-full rounded-md object-cover"
          />
          {cameraError ? (
            <p role="alert" className="text-destructive text-xs">
              {cameraError}
            </p>
          ) : null}
          {gpsError ? (
            <p role="alert" className="text-destructive text-xs">
              {gpsError}
            </p>
          ) : (
            <p className="text-muted-foreground flex items-center gap-1 text-xs" aria-live="polite">
              <MapPin className="size-3" />
              {gps ? `Lokasi didapat, akurasi ±${gps.accuracyM} m` : "Mencari lokasi…"}
            </p>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              variant="brand"
              className="min-h-12 md:min-h-8"
              disabled={!ready || !gps || busy}
              onClick={() => void capture()}
            >
              <Camera /> Ambil foto
            </Button>
            {cameras > 1 ? (
              <Button
                size="sm"
                variant="outline"
                className="min-h-12 md:min-h-8"
                onClick={() => setFacing(facing === "environment" ? "user" : "environment")}
              >
                <RefreshCw /> Ganti kamera
              </Button>
            ) : null}
            <Button
              size="sm"
              variant="ghost"
              className="min-h-12 md:min-h-8"
              onClick={() => setOpen(false)}
            >
              Batal
            </Button>
          </div>
        </div>
      ) : value ? (
        <div className="flex items-start gap-3 rounded-lg border p-2">
          {preview ? (
            <img
              src={preview}
              alt="Foto lokasi yang diambil"
              className="size-20 rounded-md object-cover"
            />
          ) : null}
          <div className="space-y-1.5 text-xs">
            <p className="text-muted-foreground">
              Foto siap dikirim · akurasi ±{value.fix.accuracyM} m
            </p>
            <div className="flex gap-2">
              <Button
                size="sm"
                variant="outline"
                className="min-h-12 md:min-h-8"
                disabled={disabled}
                onClick={() => {
                  setGps(null);
                  setOpen(true);
                }}
              >
                Ambil ulang
              </Button>
              <Button
                size="sm"
                variant="ghost"
                className="min-h-12 md:min-h-8"
                disabled={disabled}
                onClick={() => onChange(null)}
              >
                Hapus
              </Button>
            </div>
          </div>
        </div>
      ) : (
        <Button
          size="sm"
          variant="outline"
          className="min-h-12 md:min-h-8"
          disabled={disabled}
          onClick={() => {
            setGps(null);
            setOpen(true);
          }}
        >
          <Camera /> Ambil foto lokasi
        </Button>
      )}
    </div>
  );
}

/** TM-D68: kirim/ganti bukti lokasi pada pengajuan atau laporan yang sudah ada (selama masa cuti). */
export function SendLocationPhotoDialog({
  target,
  title,
  retake,
  onClose,
}: {
  target: LocationPhotoTarget;
  title: string;
  /** Sudah ada foto → ini mengganti (yang terbaru dipakai). */
  retake: boolean;
  onClose: () => void;
}) {
  const [photo, setPhoto] = useState<CapturedLocationPhoto | null>(null);
  const save = useSetLocationPhoto();
  const submit = async () => {
    if (!photo) return;
    try {
      await save.mutateAsync({ target, photo });
      toast.success("Bukti lokasi terkirim.");
      onClose();
    } catch (e) {
      toast.error(locationErrorMessage(e));
    }
  };
  return (
    <Dialog open onOpenChange={(value) => !value && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{retake ? "Ambil ulang bukti lokasi" : "Kirim bukti lokasi"}</DialogTitle>
          <DialogDescription>
            {title}. Bisa diambil ulang sampai hari terakhir cuti.
          </DialogDescription>
        </DialogHeader>
        <LocationPhotoCapture value={photo} onChange={setPhoto} required={false} />
        <DialogFooter className="max-md:[&_button]:min-h-12 [&_button:disabled]:bg-muted [&_button:disabled]:text-muted-foreground [&_button:disabled]:opacity-100">
          <Button variant="outline" onClick={onClose}>
            Batal
          </Button>
          <Button variant="brand" disabled={!photo || save.isPending} onClick={() => void submit()}>
            {save.isPending ? "Mengirim…" : "Kirim"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** TM-D70/D71: foto + waktu server + akurasi + tautan OpenStreetMap; dimuat hanya setelah diklik. */
export function LocationPhotoView({ target }: { target: LocationPhotoTarget }) {
  const [shown, setShown] = useState(false);
  const photo = useLocationPhoto(target, shown);
  if (!shown) {
    return (
      <Button size="xs" variant="outline" onClick={() => setShown(true)}>
        <MapPin /> Lihat foto lokasi
      </Button>
    );
  }
  if (photo.isPending) return <Skeleton className="h-24" />;
  if (photo.isError) {
    return <p className="text-destructive text-xs">{errorMessage(photo.error)}</p>;
  }
  const p = photo.data;
  return (
    <div className="space-y-1.5 text-xs">
      {p.url ? (
        <img
          src={p.url}
          alt="Foto lokasi"
          className="max-h-60 w-full rounded-md border object-cover"
        />
      ) : (
        <p className="text-muted-foreground">Foto sudah dihapus sesuai masa simpan.</p>
      )}
      <p>
        Diambil {formatDateTime(p.capturedAt)}{" "}
        <span className="text-muted-foreground">(waktu server)</span> · akurasi ±{p.accuracyM} m
      </p>
      {p.isMock ? (
        <p className="text-destructive">Perangkat melaporkan lokasi palsu (mock)</p>
      ) : null}
      <a
        href={p.mapUrl}
        target="_blank"
        rel="noreferrer"
        className="text-brand inline-flex items-center gap-1 hover:underline"
      >
        <ExternalLink className="size-3" /> Buka di OpenStreetMap
      </a>
    </div>
  );
}
