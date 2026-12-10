// ONB-D7 W2c: salinan draf wizard di perangkat, terenkripsi (K2). Isian yang belum tersimpan ke server
// disalin ke IndexedDB dengan AES-GCM 256; kuncinya dibuat per akun dan tidak bisa diekspor
// (`extractable: false`, CryptoKey disimpan apa adanya di IndexedDB). Tanpa file, NIK, NPWP, dan nomor
// rekening. Kedaluwarsa 7 hari; dihapus saat keluar, saat dikirim, dan bila wizard sudah tidak bisa diisi.
// Catatan: melindungi data yang tersimpan di disk & memisahkan akun di browser yang sama, BUKAN dari skrip
// berbahaya (XSS) di origin aplikasi — skrip semacam itu bisa memakai kunci yang sama.

const DB_NAME = "hris-onboarding-draft";
const KEYS = "keys";
const DRAFTS = "drafts";
export const DRAFT_TTL_MS = 7 * 24 * 60 * 60 * 1000;
/** Kolom yang tidak pernah ditulis ke perangkat (diisi ulang setelah dipulihkan). */
export const SENSITIVE_FIELDS: ReadonlySet<string> = new Set([
  "ktpNumber",
  "npwpNumber",
  "accountNumber",
]);

export interface DraftPayload {
  /** Pasangan kunci draf wizard → nilai isian (lihat `useDraft`). */
  entries: [string, unknown][];
  /** Sidik data server per langkah saat draf ditulis; langkah yang server-nya berubah tidak dipulihkan. */
  baselines: Record<string, string>;
}
export interface StoredDraft extends DraftPayload {
  savedAt: number;
}
interface DraftRecord {
  iv: Uint8Array<ArrayBuffer>;
  ciphertext: ArrayBuffer;
  savedAt: number;
}

export const vaultSupported = () =>
  typeof indexedDB !== "undefined" && typeof crypto !== "undefined" && Boolean(crypto.subtle);

/** Buang kolom sensitif & berkas secara rekursif. */
export function stripSensitive(value: unknown): unknown {
  if (typeof Blob !== "undefined" && value instanceof Blob) return undefined;
  if (Array.isArray(value)) return value.map(stripSensitive);
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) {
      if (SENSITIVE_FIELDS.has(key)) continue;
      const clean = stripSensitive(item);
      if (clean !== undefined) out[key] = clean;
    }
    return out;
  }
  return value;
}

/** Sidik SHA-256 (hex) dari nilai JSON — untuk membandingkan data server tanpa menyimpan isinya. */
export async function fingerprint(value: unknown): Promise<string> {
  const bytes = new TextEncoder().encode(JSON.stringify(value) ?? "null");
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, "0")).join("");
}

function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore(KEYS);
      req.result.createObjectStore(DRAFTS);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

/** Penulisan dibatalkan karena salinan dihapus (keluar akun) di tengah jalan. */
class WriteCancelled extends Error {}

async function withStore<T>(
  name: string,
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore) => Promise<T>,
  alive: () => boolean = () => true,
): Promise<T> {
  const db = await open();
  try {
    // `open` yang antre di belakang `deleteDatabase` baru selesai setelah penghapusan → cek ulang di sini.
    if (!alive()) throw new WriteCancelled();
    const tx = db.transaction(name, mode);
    const done = new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
    const result = await run(tx.objectStore(name));
    await done;
    return result;
  } finally {
    db.close();
  }
}

async function keyOf(
  accountId: string,
  create: boolean,
  alive: () => boolean = () => true,
): Promise<CryptoKey | null> {
  const existing = await withStore(KEYS, "readonly", (s) =>
    request(s.get(accountId) as IDBRequest<CryptoKey | undefined>),
  );
  if (existing || !create) return existing ?? null;
  const key = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, [
    "encrypt",
    "decrypt",
  ]);
  await withStore(KEYS, "readwrite", (s) => request(s.put(key, accountId)), alive);
  return key;
}

const aad = (accountId: string) => new TextEncoder().encode(`onboarding-draft:${accountId}`);

/**
 * Setelah keluar akun, penulisan ditahan sampai wizard dibuka lagi (`resumeDraftWrites`), supaya jeda simpan
 * yang masih berjalan tidak membuat ulang salinan yang baru dihapus.
 */
let writesBlocked = false;
/** Bertambah setiap salinan dihapus; penulisan yang dimulai sebelumnya dibatalkan. */
let generation = 0;
export const resumeDraftWrites = () => {
  writesBlocked = false;
};

/**
 * Tulis/hapus salinan berurutan (satu antrean untuk semua akun): kunci akun tidak dibuat dua kali oleh dua
 * penulisan yang berbarengan, dan tulisan lama tidak menimpa yang lebih baru.
 */
let queue: Promise<unknown> = Promise.resolve();
function serial<T>(job: () => Promise<T>): Promise<T> {
  const next = queue.then(job);
  queue = next.catch(() => {});
  return next;
}

/** Penulisan dianggap masih berlaku bila salinan belum dihapus sejak penulisan itu diminta. */
function aliveSince() {
  const started = generation;
  return () => !writesBlocked && generation === started;
}

export function saveDraft(accountId: string, payload: DraftPayload, now = Date.now()) {
  const alive = aliveSince();
  return serial(() => writeDraft(accountId, payload, now, alive));
}

async function writeDraft(
  accountId: string,
  payload: DraftPayload,
  now: number,
  alive: () => boolean,
) {
  if (!alive()) return;
  const key = await keyOf(accountId, true, alive);
  if (!key) return;
  const clean = {
    entries: payload.entries.map(([k, v]) => [k, stripSensitive(v)]),
    baselines: payload.baselines,
  };
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: aad(accountId) },
    key,
    new TextEncoder().encode(JSON.stringify(clean)),
  );
  const record: DraftRecord = { iv, ciphertext, savedAt: now };
  await withStore(DRAFTS, "readwrite", (s) => request(s.put(record, accountId)), alive);
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === "object" && !Array.isArray(value);

/** Isi hasil dekripsi yang bentuknya benar; kolom sensitif dibuang lagi (salinan versi lama). */
function parsePayload(value: unknown): DraftPayload | null {
  if (!isRecord(value) || !Array.isArray(value.entries) || !isRecord(value.baselines)) return null;
  const entries: [string, unknown][] = [];
  for (const entry of value.entries) {
    if (!Array.isArray(entry) || entry.length !== 2 || typeof entry[0] !== "string") return null;
    entries.push([entry[0], stripSensitive(entry[1])]);
  }
  const baselines: Record<string, string> = {};
  for (const [step, hash] of Object.entries(value.baselines)) {
    if (typeof hash !== "string") return null;
    baselines[step] = hash;
  }
  return { entries, baselines };
}

/** Draf akun ini; kedaluwarsa (> 7 hari), rusak, atau gagal didekripsi → dihapus, hasil null. */
export async function loadDraft(accountId: string, now = Date.now()): Promise<StoredDraft | null> {
  if (writesBlocked) return null;
  const record = await withStore(DRAFTS, "readonly", (s) =>
    request(s.get(accountId) as IDBRequest<DraftRecord | undefined>),
  );
  if (!record) return null;
  if (
    typeof record.savedAt !== "number" ||
    now - record.savedAt > DRAFT_TTL_MS ||
    record.savedAt > now + 60_000
  ) {
    await deleteDraft(accountId);
    return null;
  }
  const key = await keyOf(accountId, false);
  try {
    if (!key) throw new Error("kunci hilang");
    const plain = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: record.iv, additionalData: aad(accountId) },
      key,
      record.ciphertext,
    );
    const payload = parsePayload(JSON.parse(new TextDecoder().decode(plain)));
    if (!payload) throw new Error("bentuk salinan tidak dikenal");
    return { ...payload, savedAt: record.savedAt };
  } catch {
    await deleteDraft(accountId);
    return null;
  }
}

export function deleteDraft(accountId: string) {
  const alive = aliveSince();
  return serial(async () => {
    // Setelah keluar akun database sudah dihapus: jangan membuatnya ulang hanya untuk menghapus.
    if (!alive()) return;
    try {
      await withStore(DRAFTS, "readwrite", (s) => request(s.delete(accountId)), alive);
    } catch (error) {
      if (!(error instanceof WriteCancelled)) throw error;
    }
  });
}

/** Hapus seluruh salinan & kunci di perangkat ini (keluar akun). */
export function wipeAllDrafts(): Promise<void> {
  writesBlocked = true;
  generation += 1;
  // Tulisan lama sudah tidak berlaku; antrean baru tidak menunggu tulisan yang mungkin macet.
  queue = Promise.resolve();
  if (!vaultSupported()) return Promise.resolve();
  return new Promise((resolve) => {
    const req = indexedDB.deleteDatabase(DB_NAME);
    req.onsuccess = () => resolve();
    req.onerror = () => resolve();
    req.onblocked = () => resolve();
  });
}
