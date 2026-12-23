import type { Prisma } from "../generated/prisma/client.ts";

/**
 * EXT-D7: kunci per NIK sampai transaksi selesai, supaya satu orang tidak aktif sebagai karyawan DAN tenaga
 * eksternal sekaligus. Urutan di semua jalur: baris orang dulu, baru NIK (berurutan, tanpa duplikat). Setelah
 * terkunci, baca ulang kedua tabel dengan `tx` yang sama.
 */
export async function lockNationalIds(tx: Prisma.TransactionClient, ids: Iterable<string>) {
  for (const id of [...new Set(ids)].sort()) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`national-id:${id}`}, 0))`;
  }
}
