// src/lib/cek-rentang-server.ts
// Bagian server dari lib/cek-rentang (butuh Prisma). Jangan di-import dari komponen client.
import { prisma } from "@/lib/prisma";
import { SEMUA_SESI, rentangDariKolom, type RentangSesi } from "@/lib/cek-rentang";

/**
 * Rentang sesi untuk data yang sedang dikirim worker ke kelas ini.
 * Diambil dari permintaan cek berstatus PROSES terbaru milik kelas tersebut.
 * Tidak ada permintaan aktif (mis. sinkron terjadwal / uji manual) → semua sesi.
 */
export async function rentangCekAktif(kelasId: string): Promise<{ rentang: RentangSesi; requestId: string | null }> {
  const req = await prisma.edlinkCekRequest.findFirst({
    where: { kelasId, status: "PROSES" },
    orderBy: [{ diambilAt: "desc" }, { createdAt: "desc" }],
    select: { id: true, sesiMulai: true, sesiSampai: true },
  });
  if (!req) return { rentang: SEMUA_SESI, requestId: null };
  return { rentang: rentangDariKolom(req.sesiMulai, req.sesiSampai), requestId: req.id };
}
