"use server";
// src/actions/edlink-cek.ts
// Tombol "Cek dari Edlink" di halaman monitoring kelas.
//
// Alur:
//   1. Staf klik tombol → mintaCekEdlink(kelasId) membuat EdlinkCekRequest (PENDING).
//   2. Worker edlink-sync mengambil antrian via POST /api/integrasi/cek/ambil,
//      menarik data 16 sesi dari Edlink, mengirim ke /api/integrasi/sesi (mode merge),
//      lalu melapor ke /api/integrasi/cek/{id}/selesai.
//   3. Halaman memanggil getStatusCekEdlink(id) berkala sampai SELESAI/GAGAL,
//      lalu memperbarui grid dengan data sesi terbaru.

import { prisma } from "@/lib/prisma";
import { requireAdminOrSuper } from "@/lib/action-auth";
import { sanitizeActionError } from "@/lib/security";

/** Permintaan yang masih berjalan lebih muda dari ini dipakai ulang (hindari dobel klik). */
const REUSE_MS = 3 * 60 * 1000;

export type StatusCekEdlink = "PENDING" | "PROSES" | "SELESAI" | "GAGAL";

export interface HasilCekEdlink {
  sesiDiperbarui?: number;
  perubahan?: Array<{ nomorSesi: number; field: string; dari: unknown; ke: unknown }>;
  selisihJadwal?: Array<{ nomorSesi: number; cdu: string; edlink: string }>;
  dosenBaru?: Array<{ nama: string; nidn: string | null }>;
}

export async function mintaCekEdlink(kelasId: string) {
  try {
    const session = await requireAdminOrSuper();

    if (!kelasId || typeof kelasId !== "string" || kelasId.trim().length > 64) {
      return { success: false, error: "ID kelas tidak valid" };
    }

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
        createdAt: { gte: new Date(Date.now() - REUSE_MS) },
      },
      orderBy: { createdAt: "desc" },
      select: { id: true },
    });
    if (berjalan) return { success: true, requestId: berjalan.id };

    const req = await prisma.edlinkCekRequest.create({
      data: { kelasId: kelas.id, dimintaOlehId: session.user.id },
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
