"use server";
// src/actions/edlink-cek.ts
// Tombol "Cek dari Edlink" di halaman monitoring kelas.
//
// Alur:
//   1. Staf klik tombol "Cek 1–8" / "Cek 9–16" → mintaCekEdlink(kelasId, paruh) membuat
//      EdlinkCekRequest (PENDING) beserta rentang sesinya (sesiMulai/sesiSampai).
//   2. Worker edlink-sync mengambil antrian via POST /api/integrasi/cek/ambil,
//      menarik data 16 sesi dari Edlink, mengirim ke /api/integrasi/sesi (mode merge),
//      lalu melapor ke /api/integrasi/cek/{id}/selesai.
//   3. Halaman memanggil getStatusCekEdlink(id) berkala sampai SELESAI/GAGAL,
//      lalu memperbarui grid dengan data sesi terbaru.
//
// Rentang sesi: CDU (bukan worker) yang membatasi. Endpoint /api/integrasi/sesi(/eksternal)
// hanya menyimpan sesi di dalam rentang permintaan yang sedang PROSES (lihat lib/cek-rentang).
// Satu kelas hanya boleh punya satu cek berjalan agar rentang tidak tertukar.

import { prisma } from "@/lib/prisma";
import { requireAdminOrSuper } from "@/lib/action-auth";
import { sanitizeActionError } from "@/lib/security";
import { RENTANG_PARUH, isParuhCek, labelRentang, rentangDariKolom, type ParuhCek } from "@/lib/cek-rentang";

// Permintaan yang masih PENDING/PROSES untuk kelas yang sama selalu dianggap aktif:
// tombol yang sama dipakai ulang, rentang lain ditolak sampai selesai. Permintaan macet
// tidak menggantung selamanya: /api/integrasi/cek/ambil menandai PENDING > 30 menit GAGAL.

export type StatusCekEdlink = "PENDING" | "PROSES" | "SELESAI" | "GAGAL";

export interface HasilCekEdlink {
  sesiDiperbarui?: number;
  perubahan?: Array<{ nomorSesi: number; field: string; dari: unknown; ke: unknown }>;
  selisihJadwal?: Array<{ nomorSesi: number; cdu: string; edlink: string }>;
  dosenBaru?: Array<{ nama: string; nidn: string | null }>;
  lewati?: Array<{ nomorSesi: number; alasan: string }>;
}

export async function mintaCekEdlink(kelasId: string, paruh: ParuhCek) {
  try {
    const session = await requireAdminOrSuper();

    if (!kelasId || typeof kelasId !== "string" || kelasId.trim().length > 64) {
      return { success: false, error: "ID kelas tidak valid" };
    }
    if (!isParuhCek(paruh)) {
      return { success: false, error: "Rentang sesi cek tidak valid (pilih Cek 1–8 atau Cek 9–16)" };
    }
    const rentang = RENTANG_PARUH[paruh];

    const kelas = await prisma.kelas.findUnique({
      where: { id: kelasId.trim() },
      select: { id: true, edlinkGroupId: true, sumberLms: true, externalId: true },
    });
    if (!kelas) return { success: false, error: "Kelas tidak ditemukan" };
    const terpetakan = kelas.sumberLms === "NUSAPUTRA_APP" ? !!kelas.externalId : !!kelas.edlinkGroupId;
    if (!terpetakan) {
      return {
        success: false,
        error: kelas.sumberLms === "NUSAPUTRA_APP"
          ? "Kelas ini belum terhubung ke nusaputra.app"
          : "Kelas ini belum dipetakan ke kelas Edlink",
      };
    }

    const berjalan = await prisma.edlinkCekRequest.findFirst({
      where: {
        kelasId: kelas.id,
        status: { in: ["PENDING", "PROSES"] },
      },
      orderBy: { createdAt: "desc" },
      select: { id: true, sesiMulai: true, sesiSampai: true },
    });
    if (berjalan) {
      const r = rentangDariKolom(berjalan.sesiMulai, berjalan.sesiSampai);
      // Dobel klik tombol yang sama → pakai ulang permintaan yang sedang berjalan
      if (r.mulai === rentang.mulai && r.sampai === rentang.sampai) {
        return { success: true, requestId: berjalan.id };
      }
      return {
        success: false,
        error: `Cek sesi ${labelRentang(r)} untuk kelas ini masih berjalan. Tunggu selesai, lalu coba lagi.`,
      };
    }

    const req = await prisma.edlinkCekRequest.create({
      data: {
        kelasId: kelas.id,
        dimintaOlehId: session.user.id,
        sesiMulai: rentang.mulai,
        sesiSampai: rentang.sampai,
      },
      select: { id: true },
    });
    return { success: true, requestId: req.id };
  } catch (error: unknown) {
    return {
      success: false,
      error: sanitizeActionError("edlinkCek.mintaCekEdlink", error, "Gagal membuat permintaan cek"),
    };
  }
}

export async function getStatusCekEdlink(requestId: string) {
  try {
    await requireAdminOrSuper();

    if (!requestId || typeof requestId !== "string" || requestId.trim().length > 64) {
      return { success: false, error: "ID permintaan cek tidak valid" };
    }

    const req = await prisma.edlinkCekRequest.findUnique({
      where: { id: requestId.trim() },
      select: {
        id: true,
        kelasId: true,
        status: true,
        hasil: true,
        error: true,
        createdAt: true,
        selesaiAt: true,
        sesiMulai: true,
        sesiSampai: true,
      },
    });
    if (!req) return { success: false, error: "Permintaan tidak ditemukan" };

    const selesai = req.status === "SELESAI" || req.status === "GAGAL";
    const kelas = selesai
      ? await prisma.kelas.findUnique({
          where: { id: req.kelasId },
          select: {
            edlinkSyncedAt: true,
            externalSyncedAt: true,
            sumberLms: true,
            monitoringSesi: {
              select: {
                id: true,
                nomorSesi: true,
                tanggal: true,
                kehadiran: true,
                lectureNote: true,
                slide: true,
                video: true,
                conference: true,
                tugas: true,
                kuis: true,
                dosenPengajarId: true,
                statusPengajar: true,
                dosenPengajar: { select: { id: true, nama: true, nidn: true } },
              },
              orderBy: { nomorSesi: "asc" },
            },
          },
        })
      : null;

    return {
      success: true,
      data: {
        id: req.id,
        status: req.status as StatusCekEdlink,
        hasil: (req.hasil ?? null) as HasilCekEdlink | null,
        error: req.error,
        rentang: rentangDariKolom(req.sesiMulai, req.sesiSampai),
        edlinkSyncedAt:
          (kelas?.sumberLms === "NUSAPUTRA_APP" ? kelas?.externalSyncedAt : kelas?.edlinkSyncedAt) ?? null,
        sesi: kelas?.monitoringSesi ?? null,
      },
    };
  } catch (error: unknown) {
    return {
      success: false,
      error: sanitizeActionError("edlinkCek.getStatusCekEdlink", error, "Gagal memuat status cek"),
    };
  }
}
