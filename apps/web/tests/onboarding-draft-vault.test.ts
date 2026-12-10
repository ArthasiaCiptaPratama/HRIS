// ONB-D7 W2c: salinan draf wizard terenkripsi di perangkat (K2) — AES-GCM, kunci per akun tidak bisa
// diekspor, tanpa NIK/NPWP/nomor rekening, kedaluwarsa 7 hari, dihapus saat keluar.
import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  DRAFT_TTL_MS,
  deleteDraft,
  fingerprint,
  loadDraft,
  resumeDraftWrites,
  saveDraft,
  stripSensitive,
  wipeAllDrafts,
} from "@/features/onboarding/draft-vault";

const payload = {
  entries: [
    [
      "personal",
      {
        fullName: "Budi Santoso",
        ktpNumber: "3201010101010001",
        npwpNumber: "3201010101010001",
        phoneNumber: "081234567890",
      },
    ],
    ["bank", { bankName: "BRI", accountNumber: "1234567890", accountHolder: "Budi Santoso" }],
  ] as [string, unknown][],
  baselines: { personal: "abc" },
};

function rawRecords(): Promise<unknown[]> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open("hris-onboarding-draft");
    req.onerror = () => reject(req.error);
    req.onsuccess = () => {
      const db = req.result;
      const get = db.transaction("drafts").objectStore("drafts").getAll();
      get.onsuccess = () => {
        db.close();
        resolve(get.result);
      };
    };
  });
}
function storedKey(accountId: string): Promise<CryptoKey> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open("hris-onboarding-draft");
    req.onerror = () => reject(req.error);
    req.onsuccess = () => {
      const db = req.result;
      const get = db.transaction("keys").objectStore("keys").get(accountId);
      get.onsuccess = () => {
        db.close();
        resolve(get.result as CryptoKey);
      };
    };
  });
}
const text = (buffer: ArrayBuffer) => new TextDecoder("latin1").decode(buffer);

/** Tulis catatan mentah (mis. salinan versi lama / rusak) dengan kunci akun yang sudah ada. */
async function putRaw(accountId: string, plain: unknown, savedAt = Date.now()) {
  const key = await storedKey(accountId);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt(
    {
      name: "AES-GCM",
      iv,
      additionalData: new TextEncoder().encode(`onboarding-draft:${accountId}`),
    },
    key,
    new TextEncoder().encode(JSON.stringify(plain)),
  );
  await new Promise<void>((resolve, reject) => {
    const req = indexedDB.open("hris-onboarding-draft");
    req.onerror = () => reject(req.error);
    req.onsuccess = () => {
      const db = req.result;
      const tx = db.transaction("drafts", "readwrite");
      tx.objectStore("drafts").put({ iv, ciphertext, savedAt }, accountId);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
    };
  });
}

beforeEach(() => {
  resumeDraftWrites();
});
afterEach(async () => {
  await wipeAllDrafts();
});

describe("draft vault", () => {
  it("simpan → baca sama, tanpa NIK/NPWP/nomor rekening", async () => {
    await saveDraft("akun-1", payload, 1_000);
    const loaded = await loadDraft("akun-1", 2_000);
    expect(loaded?.savedAt).toBe(1_000);
    expect(loaded?.baselines).toEqual({ personal: "abc" });
    expect(Object.fromEntries(loaded?.entries ?? [])).toEqual({
      personal: { fullName: "Budi Santoso", phoneNumber: "081234567890" },
      bank: { bankName: "BRI", accountHolder: "Budi Santoso" },
    });
  });

  it("catatan tersimpan terenkripsi: tidak memuat isian dalam teks biasa", async () => {
    await saveDraft("akun-1", payload);
    const [record] = (await rawRecords()) as { ciphertext: ArrayBuffer; iv: Uint8Array }[];
    expect(record?.iv).toHaveLength(12);
    const raw = text(record?.ciphertext as ArrayBuffer);
    for (const secret of ["Budi", "3201010101010001", "1234567890", "081234567890"])
      expect(raw).not.toContain(secret);
    expect(JSON.stringify(record)).not.toContain("Budi");
  });

  it("kunci AES-GCM tidak bisa diekspor", async () => {
    await saveDraft("akun-1", payload);
    const key = await storedKey("akun-1");
    expect(key.extractable).toBe(false);
    expect(key.algorithm).toMatchObject({ name: "AES-GCM", length: 256 });
    await expect(crypto.subtle.exportKey("raw", key)).rejects.toThrow();
  });

  it("per akun: akun lain tidak membaca draf ini", async () => {
    await saveDraft("akun-1", payload);
    expect(await loadDraft("akun-2")).toBeNull();
    expect(await loadDraft("akun-1")).not.toBeNull();
  });

  it("lebih dari 7 hari → dihapus", async () => {
    await saveDraft("akun-1", payload, 0);
    expect(await loadDraft("akun-1", DRAFT_TTL_MS)).not.toBeNull();
    expect(await loadDraft("akun-1", DRAFT_TTL_MS + 1)).toBeNull();
    expect(await rawRecords()).toHaveLength(0);
  });

  it("hapus per akun & hapus semua saat keluar", async () => {
    await saveDraft("akun-1", payload);
    await saveDraft("akun-2", payload);
    await deleteDraft("akun-1");
    expect(await loadDraft("akun-1")).toBeNull();
    expect(await loadDraft("akun-2")).not.toBeNull();
    await wipeAllDrafts();
    expect(await loadDraft("akun-2")).toBeNull();
  });

  it("stripSensitive membuang kolom sensitif di baris bertingkat & berkas", () => {
    expect(
      stripSensitive({
        rows: [{ name: "A", ktpNumber: "1" }],
        file: new Blob(["x"]),
        accountNumber: "9",
      }),
    ).toEqual({ rows: [{ name: "A" }] });
  });

  it("fingerprint stabil untuk isi sama, beda untuk isi lain", async () => {
    expect(await fingerprint({ a: 1 })).toBe(await fingerprint({ a: 1 }));
    expect(await fingerprint({ a: 1 })).not.toBe(await fingerprint({ a: 2 }));
  });

  it("salinan lama yang masih memuat NIK/NPWP/nomor rekening: kolom itu dibuang saat dimuat", async () => {
    await saveDraft("akun-1", payload);
    await putRaw("akun-1", {
      entries: [
        ["personal", { fullName: "Budi", ktpNumber: "3201010101010001", npwpNumber: "1" }],
        ["bank", { accountNumber: "1234567890", bankName: "BRI" }],
      ],
      baselines: {},
    });
    const loaded = await loadDraft("akun-1");
    expect(Object.fromEntries(loaded?.entries ?? [])).toEqual({
      personal: { fullName: "Budi" },
      bank: { bankName: "BRI" },
    });
  });

  it("salinan rusak (bentuk tidak dikenal / ciphertext diubah) → dihapus diam-diam, hasil null", async () => {
    await saveDraft("akun-1", payload);
    await putRaw("akun-1", { entries: "bukan-daftar", baselines: {} });
    await expect(loadDraft("akun-1")).resolves.toBeNull();
    expect(await rawRecords()).toHaveLength(0);

    await saveDraft("akun-1", payload);
    const [record] = (await rawRecords()) as { ciphertext: ArrayBuffer }[];
    const bytes = new Uint8Array(record?.ciphertext as ArrayBuffer);
    bytes[0] = (bytes[0] ?? 0) ^ 0xff;
    await new Promise<void>((resolve) => {
      const req = indexedDB.open("hris-onboarding-draft");
      req.onsuccess = () => {
        const db = req.result;
        const tx = db.transaction("drafts", "readwrite");
        tx.objectStore("drafts").put(
          { iv: new Uint8Array(12), ciphertext: bytes.buffer, savedAt: Date.now() },
          "akun-1",
        );
        tx.oncomplete = () => {
          db.close();
          resolve();
        };
      };
    });
    await expect(loadDraft("akun-1")).resolves.toBeNull();
    expect(await rawRecords()).toHaveLength(0);
  });

  it("setelah keluar: penulisan yang masih tertunda tidak membuat ulang salinan", async () => {
    await saveDraft("akun-1", payload);
    await wipeAllDrafts();
    await saveDraft("akun-1", payload);
    expect(await loadDraft("akun-1")).toBeNull();
    resumeDraftWrites();
    await saveDraft("akun-1", payload);
    expect(await loadDraft("akun-1")).not.toBeNull();
  });

  it("keluar saat penulisan sedang berjalan: salinan tidak dibuat ulang", async () => {
    const pending = saveDraft("akun-1", payload);
    await wipeAllDrafts();
    await pending.catch(() => {});
    resumeDraftWrites();
    expect(await loadDraft("akun-1")).toBeNull();
  });

  it("dua penulisan berbarengan untuk akun baru: satu kunci, tulisan terakhir yang tersimpan", async () => {
    const first = saveDraft("akun-2", {
      entries: [["personal", { birthPlace: "A" }]],
      baselines: {},
    });
    const second = saveDraft("akun-2", {
      entries: [["personal", { birthPlace: "B" }]],
      baselines: {},
    });
    await Promise.all([first, second]);
    expect((await loadDraft("akun-2"))?.entries).toEqual([["personal", { birthPlace: "B" }]]);
  });
});
