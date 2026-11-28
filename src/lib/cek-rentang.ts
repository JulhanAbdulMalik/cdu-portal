// src/lib/cek-rentang.ts
// Rentang sesi untuk tombol "Cek 1–8" (s.d. UTS) dan "Cek 9–16" (s.d. UAS).
//
// Aturan: pembaruan dari Cek Edlink / Cek nusaputra.app (konten, tanggal, dosen) dipisah
// per paruh semester. Cek hanya menyentuh sesi di dalam rentang yang diminta; sesi di luar
// rentang tidak diubah sama sekali. Kehadiran tidak pernah disentuh oleh Cek.
//
// Rentang disimpan di EdlinkCekRequest (sesiMulai/sesiSampai). Worker edlink-sync tidak perlu
// tahu rentang: ia tetap mengirim 16 sesi, lalu endpoint /api/integrasi/sesi(/eksternal)
// memfilter berdasarkan permintaan cek yang sedang diproses (status PROSES) untuk kelas itu.
//
// File ini murni (tanpa Prisma) agar aman di-import komponen client; query DB ada di
// lib/cek-rentang-server.ts.

export type ParuhCek = "PARUH_1" | "PARUH_2";

export interface RentangSesi {
  mulai: number;
  sampai: number;
}

export const RENTANG_PARUH: Record<ParuhCek, RentangSesi> = {
  PARUH_1: { mulai: 1, sampai: 8 },
  PARUH_2: { mulai: 9, sampai: 16 },
};

export const SEMUA_SESI: RentangSesi = { mulai: 1, sampai: 16 };

export function isParuhCek(v: unknown): v is ParuhCek {
  return v === "PARUH_1" || v === "PARUH_2";
}

export function labelRentang(r: RentangSesi): string {
  return `${r.mulai}–${r.sampai}`;
}

export function dalamRentang(nomorSesi: number, r: RentangSesi): boolean {
  return nomorSesi >= r.mulai && nomorSesi <= r.sampai;
}

/** Normalisasi nilai kolom DB; null/tidak valid → semua sesi (perilaku lama). */
export function rentangDariKolom(mulai: number | null | undefined, sampai: number | null | undefined): RentangSesi {
  if (
    Number.isInteger(mulai) &&
    Number.isInteger(sampai) &&
    (mulai as number) >= 1 &&
    (sampai as number) <= 16 &&
    (mulai as number) <= (sampai as number)
  ) {
    return { mulai: mulai as number, sampai: sampai as number };
  }
  return SEMUA_SESI;
}
