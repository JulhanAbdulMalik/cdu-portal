// src/lib/cek-rentang-server.ts
// Bagian server dari lib/cek-rentang (butuh Prisma). Jangan di-import dari komponen client.
import { prisma } from "@/lib/prisma";
import { SEMUA_SESI, rentangDariKolom, type RentangSesi } from "@/lib/cek-rentang";

/**
 * Rentang sesi untuk data yang sedang dikirim worker ke kelas ini.
 * Bila worker mengirim `requestId` (id antrian cek), rentang diambil dari permintaan itu
 * (harus milik kelas ini & berstatus PROSES) — presisi saat beberapa cek berjalan bersamaan.
 * Tanpa `requestId` (worker lama): permintaan cek PROSES terbaru milik kelas tersebut.
 * Tidak ada permintaan aktif (mis. sinkron terjadwal / uji manual) → semua sesi.
 */
export async function rentangCekAktif(
  kelasId: string,
  requestId?: string | null,
): Promise<{ rentang: RentangSesi; requestId: string | null }> {
  const select = { id: true, sesiMulai: true, sesiSampai: true } as const;
  if (requestId) {
    const byId = await prisma.edlinkCekRequest.findFirst({
      where: { id: requestId, kelasId, status: "PROSES" },
      select,
    });
    if (byId) return { rentang: rentangDariKolom(byId.sesiMulai, byId.sesiSampai), requestId: byId.id };
  }
  const req = await prisma.edlinkCekRequest.findFirst({
    where: { kelasId, status: "PROSES" },
    orderBy: [{ diambilAt: "desc" }, { createdAt: "desc" }],
    select,
  });
  if (!req) return { rentang: SEMUA_SESI, requestId: null };
  return { rentang: rentangDariKolom(req.sesiMulai, req.sesiSampai), requestId: req.id };
}
