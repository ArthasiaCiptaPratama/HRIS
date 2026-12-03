import { useState } from "react";

/** Pilihan baris per halaman tabel payroll (kutipan pengguna 2026-12-02: tabel dibatasi per halaman). */
export const PAYROLL_PAGE_SIZES = [10, 25, 50];

/** Ukuran halaman yang diingat per peramban; localStorage bisa kosong/terblokir, jadi selalu ada bawaan. */
export function usePageSize(key: string, fallback = 10): [number, (size: number) => void] {
  const storageKey = `hris.pageSize.${key}`;
  const [size, setSize] = useState(() => {
    try {
      const saved = Number(localStorage.getItem(storageKey));
      return PAYROLL_PAGE_SIZES.includes(saved) ? saved : fallback;
    } catch {
      return fallback;
    }
  });
  const update = (next: number) => {
    setSize(next);
    try {
      localStorage.setItem(storageKey, String(next));
    } catch {
      // Penyimpanan tidak tersedia (mode privat/diblokir): pilihan tetap berlaku sampai halaman ditutup.
    }
  };
  return [size, update];
}
