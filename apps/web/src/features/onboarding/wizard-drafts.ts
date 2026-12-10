// ONB-D7 W2c (K2): draf wizard di memori, salinan terenkripsi di perangkat (draft-vault), dan simpan otomatis
// ke server. Mode lengkapi tidak disimpan otomatis ke server (nilai tersimpan langsung terkunci, D-046);
// salinannya tetap dijaga di perangkat.
import type { WizardSaveSection } from "@hris/shared";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { toast } from "sonner";
import {
  deleteDraft,
  loadDraft,
  resumeDraftWrites,
  saveDraft,
  vaultSupported,
} from "./draft-vault";

/** K2: simpan otomatis 30 dtk sejak perubahan terakhir. */
export const AUTOSAVE_DELAY_MS = 30_000;
/** Jeda menulis salinan di perangkat setelah isian berubah. */
export const VAULT_DELAY_MS = 1_000;
/** Pemulihan salinan lebih lama dari ini (IndexedDB macet) → wizard tampil tanpa salinan. */
export const VAULT_LOAD_TIMEOUT_MS = 3_000;

/** Kunci draf `family.members` → langkah `family`. */
export const stepOfDraft = (key: string) => key.split(".")[0] ?? key;

export interface DraftStore {
  read: (key: string) => unknown;
  write: (key: string, value: unknown) => void;
  /** Ganti nilai draf yang sudah ada tanpa menandainya berubah (mis. id baris dari server). */
  patch: (key: string, value: unknown) => void;
  /** Perbarui sidik data server langkah yang masih berdraf (setelah langkah itu tersimpan). */
  rebase: (step: string, baseline: Promise<string>) => void;
  /** Hapus draf langkah; dengan `version`, hanya bila belum ada isian baru sejak versi itu. */
  clearStep: (step: string, version?: number) => boolean;
  /** Bertambah setiap isian langkah berubah. */
  version: (step: string) => number;
  isDirty: (step: string) => boolean;
  /** Pasang draf hasil pemulihan (sebelum langkah dirender) beserta sidik data server-nya. */
  hydrate: (entries: [string, unknown][], baselines: Record<string, string>) => void;
  entries: () => [string, unknown][];
  /** Sidik data server per langkah saat langkah itu mulai berubah (anti-timpa). */
  baselines: () => Promise<Record<string, string>>;
  /** Dipanggil setiap isian berubah atau draf langkah dihapus. */
  subscribe: (listener: (step: string) => void) => () => void;
}

/**
 * Draf per langkah (di induk wizard, supaya tidak hilang saat pindah langkah). `baselineOf` = sidik data
 * server langkah saat ini; diambil saat langkah pertama kali berubah.
 */
export function useDraftStore(baselineOf: (step: string) => Promise<string> | null) {
  const drafts = useRef(new Map<string, unknown>());
  const versions = useRef(new Map<string, number>());
  const baselines = useRef(new Map<string, Promise<string>>());
  const listeners = useRef(new Set<(step: string) => void>());
  const baselineRef = useRef(baselineOf);
  baselineRef.current = baselineOf;
  const [dirty, setDirty] = useState<ReadonlySet<string>>(new Set());
  const store = useMemo<DraftStore>(() => {
    const markDirty = (step: string) => setDirty((d) => (d.has(step) ? d : new Set([...d, step])));
    const notify = (step: string) => {
      for (const listener of listeners.current) listener(step);
    };
    const hasStep = (step: string) =>
      [...drafts.current.keys()].some((key) => stepOfDraft(key) === step);
    return {
      read: (key) => drafts.current.get(key),
      write: (key, value) => {
        drafts.current.set(key, value);
        const step = stepOfDraft(key);
        versions.current.set(step, (versions.current.get(step) ?? 0) + 1);
        if (!baselines.current.has(step)) {
          const baseline = baselineRef.current(step);
          if (baseline)
            baselines.current.set(
              step,
              baseline.catch(() => ""),
            );
        }
        markDirty(step);
        notify(step);
      },
      patch: (key, value) => {
        if (drafts.current.has(key)) drafts.current.set(key, value);
      },
      rebase: (step, baseline) => {
        if (hasStep(step))
          baselines.current.set(
            step,
            baseline.catch(() => ""),
          );
      },
      clearStep: (step, version) => {
        if (version !== undefined && (versions.current.get(step) ?? 0) !== version) return false;
        for (const key of [...drafts.current.keys()])
          if (stepOfDraft(key) === step) drafts.current.delete(key);
        baselines.current.delete(step);
        setDirty((d) => {
          if (!d.has(step)) return d;
          const next = new Set(d);
          next.delete(step);
          return next;
        });
        notify(step);
        return true;
      },
      version: (step) => versions.current.get(step) ?? 0,
      isDirty: hasStep,
      hydrate: (entries, stored) => {
        for (const [key, value] of entries) drafts.current.set(key, value);
        const steps = new Set(entries.map(([key]) => stepOfDraft(key)));
        for (const step of steps) {
          baselines.current.set(step, Promise.resolve(stored[step] ?? ""));
          markDirty(step);
        }
        // Draf pulihan ikut jeda simpan otomatis seperti isian baru.
        for (const step of steps) notify(step);
      },
      entries: () => [...drafts.current.entries()],
      baselines: async () =>
        Object.fromEntries(
          await Promise.all(
            [...baselines.current].map(async ([step, hash]) => [step, await hash] as const),
          ),
        ),
      subscribe: (listener) => {
        listeners.current.add(listener);
        return () => {
          listeners.current.delete(listener);
        };
      },
    };
  }, []);
  return { store, dirty };
}

/**
 * Salinan draf di perangkat. `active`: wizard bisa diisi → pulihkan sekali (langkah yang data server-nya sama
 * dengan saat draf ditulis), lalu tulis ulang setiap isian berubah. `discard`: wizard tidak bisa diisi lagi
 * (terkirim/disetujui/dll.) → salinan dihapus. `ready` = langkah boleh dirender (pemulihan selesai).
 */
export function useDraftVault({
  accountId,
  active,
  discard,
  store,
  baselineOf,
}: {
  accountId: string | undefined;
  active: boolean;
  discard: boolean;
  store: DraftStore;
  baselineOf: (step: string) => Promise<string> | null;
}) {
  const enabled = active && Boolean(accountId) && vaultSupported();
  const [loadedFor, setLoadedFor] = useState<string | null>(null);
  const toastShown = useRef(false);
  const baselineRef = useRef(baselineOf);
  baselineRef.current = baselineOf;

  // Pemulihan: sekali per akun per muat halaman.
  useEffect(() => {
    if (!enabled || !accountId || loadedFor === accountId) return;
    let cancelled = false;
    resumeDraftWrites();
    // Jangan menahan wizard bila penyimpanan perangkat lambat: lanjut tanpa salinan (pemulihan dibatalkan).
    const timeout = setTimeout(() => {
      cancelled = true;
      setLoadedFor(accountId);
    }, VAULT_LOAD_TIMEOUT_MS);
    (async () => {
      try {
        const stored = await loadDraft(accountId);
        if (!stored || cancelled) return;
        const steps = new Set(stored.entries.map(([key]) => stepOfDraft(key)));
        const kept = new Set<string>();
        for (const step of steps) {
          const current = await baselineRef.current(step)?.catch(() => null);
          if (current && stored.baselines[step] === current) kept.add(step);
        }
        if (cancelled) return;
        store.hydrate(
          stored.entries.filter(([key]) => kept.has(stepOfDraft(key))),
          stored.baselines,
        );
        if (kept.size > 0 && !toastShown.current) {
          toastShown.current = true;
          toast.info("Isian yang belum tersimpan dipulihkan dari perangkat ini.", {
            description:
              "NIK, NPWP, dan nomor rekening tidak disalin; periksa dan isi lagi bila perlu.",
          });
        }
      } catch {
        // Penyimpanan perangkat tidak tersedia/rusak: wizard tetap jalan tanpa salinan.
      } finally {
        clearTimeout(timeout);
        if (!cancelled) setLoadedFor(accountId);
      }
    })();
    return () => {
      cancelled = true;
      clearTimeout(timeout);
    };
  }, [enabled, accountId, loadedFor, store]);

  const ready = !enabled || loadedFor === accountId;

  // Tulis ulang salinan setelah isian berubah (jeda singkat) dan saat tab disembunyikan.
  useEffect(() => {
    if (!enabled || !ready || !accountId) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // Berurutan: tulisan lama tidak menimpa yang lebih baru (isi diambil saat giliran tiba).
    let chain: Promise<void> = Promise.resolve();
    const persist = () => {
      timer = undefined;
      chain = chain.then(async () => {
        try {
          const entries = store.entries();
          if (entries.length === 0) await deleteDraft(accountId);
          else await saveDraft(accountId, { entries, baselines: await store.baselines() });
        } catch {
          // Diam: salinan perangkat hanya cadangan.
        }
      });
    };
    const unsubscribe = store.subscribe(() => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(persist, VAULT_DELAY_MS);
    });
    const onHidden = () => {
      if (document.visibilityState === "hidden" && timer) {
        clearTimeout(timer);
        persist();
      }
    };
    document.addEventListener("visibilitychange", onHidden);
    return () => {
      unsubscribe();
      document.removeEventListener("visibilitychange", onHidden);
      // Isian terakhir sebelum wizard ditutup tetap disalin.
      if (timer) {
        clearTimeout(timer);
        persist();
      }
    };
  }, [enabled, ready, accountId, store]);

  useEffect(() => {
    if (discard && accountId && vaultSupported()) void deleteDraft(accountId).catch(() => {});
  }, [discard, accountId]);

  return { ready };
}

/**
 * W2c: baris baru yang baru tersimpan (otomatis, tanpa pasang ulang langkah) memakai id dari server, supaya
 * simpan berikutnya tidak menghapus lalu membuat ulang baris itu. Putaran 1: semua kolom yang dikirim sama
 * (dua sertifikat bernama sama beda tahun tidak tertukar). Putaran 2 (isian berubah lagi selama simpan):
 * kolom kunci sama dan pasangannya tunggal di kedua sisi. Baris server yang sudah dipakai tidak dipakai lagi.
 */
export function adoptIds<
  R extends { id?: string | undefined },
  S extends { id?: string | null | undefined },
>(
  rows: R[],
  saved: S[],
  exact: (row: R, server: S) => boolean,
  loose: (row: R, server: S) => boolean,
): R[] {
  const taken = new Set(rows.flatMap((r) => (r.id ? [r.id] : [])));
  const ids = new Map<number, string>();
  const free = (s: S) => Boolean(s.id) && !taken.has(s.id as string);
  rows.forEach((row, i) => {
    if (row.id) return;
    const match = saved.find((s) => free(s) && exact(row, s));
    if (!match?.id) return;
    taken.add(match.id);
    ids.set(i, match.id);
  });
  rows.forEach((row, i) => {
    if (row.id || ids.has(i)) return;
    const candidates = saved.filter((s) => free(s) && loose(row, s));
    const [only] = candidates;
    if (candidates.length !== 1 || !only?.id) return;
    const rivals = rows.filter((r, j) => !r.id && !ids.has(j) && loose(r, only));
    if (rivals.length !== 1) return;
    taken.add(only.id);
    ids.set(i, only.id);
  });
  if (ids.size === 0) return rows;
  return rows.map((row, i) => {
    const id = ids.get(i);
    return id ? { ...row, id } : row;
  });
}
export interface AutosaveTarget {
  section: WizardSaveSection;
  /** Isi kiriman, atau null bila isian belum lolos pemeriksaan di browser (tidak disimpan otomatis). */
  build: () => unknown;
  /**
   * true = kiriman sengaja tidak memuat sebagian isian (mis. status kawin dari "Kawin", ditahan sampai Simpan
   * manual): setelah tersimpan, langkah tetap "belum disimpan".
   */
  held?: () => boolean;
}

interface AutosaveRegistry {
  register: (step: string, target: AutosaveTarget) => () => void;
  /** Simpan manual (Simpan/Lanjut) diantrikan di belakang simpan otomatis langkah yang sama, dan sebaliknya. */
  exclusive: <T>(step: string, run: () => Promise<T>) => Promise<T>;
}
export const AutosaveContext = createContext<AutosaveRegistry | null>(null);

/** Langkah yang sedang tampil mendaftarkan cara membentuk kirimannya untuk simpan otomatis. */
export function useAutosaveTarget(
  step: string,
  section: WizardSaveSection,
  build: () => unknown,
  held?: () => boolean,
) {
  const registry = useContext(AutosaveContext);
  const ref = useRef({ build, held });
  ref.current = { build, held };
  useEffect(
    () =>
      registry?.register(step, {
        section,
        build: () => ref.current.build(),
        held: () => ref.current.held?.() ?? false,
      }),
    [registry, step, section],
  );
}

/**
 * Simpan otomatis ke server: 30 dtk sejak perubahan terakhir, saat pindah langkah (`flush` sebelum pindah),
 * dan saat tab disembunyikan. Gagal (pemeriksaan browser, server, jaringan) = diam; draf tetap ada.
 * `onSaved(step, response, cleared)` setelah tersimpan; `cleared` = tanpa isian baru di tengah jalan.
 */
export function useAutosave({
  store,
  enabled,
  save,
  onSaved,
}: {
  store: DraftStore;
  enabled: boolean;
  save: (section: WizardSaveSection, body: unknown) => Promise<unknown>;
  onSaved: (step: string, response: unknown, cleared: boolean) => void;
}) {
  const targets = useRef(new Map<string, AutosaveTarget>());
  const inflight = useRef(new Map<string, Promise<unknown>>());
  const again = useRef(new Set<string>());
  /** Simpan manual yang sedang menunggu giliran per langkah: simpan otomatis mengalah (manual = terbaru). */
  const waiting = useRef(new Map<string, number>());
  const latest = useRef({ enabled, save, onSaved });
  latest.current = { enabled, save, onSaved };

  const flush = useCallback(
    (step: string) => {
      const run = async (key: string): Promise<void> => {
        const { enabled: on, save: send } = latest.current;
        const target = targets.current.get(key);
        if (!on || !target || !store.isDirty(key) || (waiting.current.get(key) ?? 0) > 0) return;
        if (inflight.current.has(key)) {
          again.current.add(key);
          return;
        }
        let body: unknown;
        let held = false;
        try {
          body = target.build();
          held = target.held?.() ?? false;
        } catch {
          return;
        }
        if (body == null) return;
        const version = store.version(key);
        const request = send(target.section, body);
        inflight.current.set(key, request);
        try {
          const response = await request;
          latest.current.onSaved(key, response, !held && store.clearStep(key, version));
        } catch {
          // Diam: draf tetap di memori & salinan perangkat; Simpan/Lanjut menampilkan error-nya.
        } finally {
          if (inflight.current.get(key) === request) inflight.current.delete(key);
          // Ulang dengan isian terbaru — kecuali simpan manual sedang menunggu (ia yang mengirim isian terbaru).
          if (again.current.delete(key) && !(waiting.current.get(key) ?? 0)) void run(key);
        }
      };
      void run(step);
    },
    [store],
  );

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    // Hanya langkah yang sedang tampil yang terdaftar (langkah lain sudah dicoba saat ditinggalkan).
    const flushShown = () => {
      timer = undefined;
      for (const step of targets.current.keys()) flush(step);
    };
    const unsubscribe = store.subscribe((step) => {
      // Draf yang dihapus (tersimpan) tidak menggeser jeda isian yang masih berjalan.
      if (!latest.current.enabled || !store.isDirty(step)) return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(flushShown, AUTOSAVE_DELAY_MS);
    });
    const onHidden = () => {
      if (document.visibilityState === "hidden") flushShown();
    };
    document.addEventListener("visibilitychange", onHidden);
    return () => {
      unsubscribe();
      document.removeEventListener("visibilitychange", onHidden);
      if (timer) clearTimeout(timer);
    };
  }, [store, flush]);

  const registry = useMemo<AutosaveRegistry>(
    () => ({
      register: (step, target) => {
        targets.current.set(step, target);
        return () => {
          if (targets.current.get(step) === target) targets.current.delete(step);
        };
      },
      exclusive: async (step, run) => {
        waiting.current.set(step, (waiting.current.get(step) ?? 0) + 1);
        try {
          // Ulangi: simpan lain bisa mulai tepat saat yang ditunggu selesai.
          for (let p = inflight.current.get(step); p; p = inflight.current.get(step))
            await p.catch(() => {});
        } finally {
          const left = (waiting.current.get(step) ?? 1) - 1;
          if (left > 0) waiting.current.set(step, left);
          else waiting.current.delete(step);
        }
        const job = run();
        inflight.current.set(step, job);
        try {
          return await job;
        } finally {
          if (inflight.current.get(step) === job) inflight.current.delete(step);
          if (again.current.delete(step)) flush(step);
        }
      },
    }),
    [flush],
  );
  /** Tunggu semua simpan yang sedang berjalan (sebelum Kirim). */
  const settle = useCallback(async () => {
    while (inflight.current.size > 0) await Promise.allSettled([...inflight.current.values()]);
  }, []);
  return { flush, registry, settle };
}
