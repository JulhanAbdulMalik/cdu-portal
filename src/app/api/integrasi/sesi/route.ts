// src/app/api/integrasi/sesi/route.ts
// POST /api/integrasi/sesi
// Worker mengirim data MENTAH sesi Edlink untuk satu kelas; CDU yang menerjemahkan
// (src/lib/edlink-mapper.ts) dan menyimpan dengan aturan aman:
//
//   mode "merge" (default):
//     - Komponen konten hanya dinaikkan false/null → true (tidak pernah menghapus
//       centang yang sudah diisi staf CDU).
//     - RENTANG: hanya sesi di dalam rentang tombol "Cek 1–8" / "Cek 9–16" (permintaan cek
//       PROSES kelas ini) yang diubah; sesi lain dilewati. Tanpa permintaan aktif → sesi 1–16.
//     - HANYA KONTEN: tanggal, dosen pengajar, dan kehadiran TIDAK PERNAH diubah
//       (keputusan CDU Nov 2026). Parameter isiKehadiran diabaikan; `selisihJadwal`
//       selalu kosong. Bila nanti sinkron tanggal/dosen dibutuhkan, buat fitur
//       terpisah dengan konfirmasi Admin.
//   mode "overwrite": komponen konten ditimpa persis sesuai Edlink
//     (hanya untuk sesi yang sumberData-nya bukan MANUAL berisi).
//   dryRun=true: hitung perubahan tanpa menulis.
//
// Body:
// {
//   "kelasId": "cuid..."            // atau
//   "edlinkGroupId": 2126659,
//   "sections": [ ...respons Edlink POST /api/v1.4/sections/all/{groupId} → data[] ],
//   "mode": "merge" | "overwrite",
//   "isiKehadiran": false,
//   "dryRun": false
// }

import { NextRequest, NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { checkIntegrasiAuth, jsonError } from "@/lib/integrasi-auth";
import { EdlinkSection, KOMPONEN_KONTEN, mapEdlinkSection } from "@/lib/edlink-mapper";
import { clearLaporanMemoryCache } from "@/lib/cache-store";
import { dalamRentang, labelRentang } from "@/lib/cek-rentang";
import { rentangCekAktif } from "@/lib/cek-rentang-server";
import type { Prisma } from "@prisma/client";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const denied = checkIntegrasiAuth(req);
  if (denied) return denied;

  type BodySesi = {
    kelasId?: string;
    edlinkGroupId?: number;
    sections?: unknown;
    mode?: string;
    isiKehadiran?: boolean;
    dryRun?: boolean;
    cekRequestId?: unknown;
  };
  let body: BodySesi;
  try {
    body = (await req.json()) as BodySesi;
  } catch {
    return jsonError("Body harus JSON");
  }

  const sections: EdlinkSection[] = Array.isArray(body?.sections) ? (body.sections as EdlinkSection[]) : [];
  const mode: "merge" | "overwrite" = body?.mode === "overwrite" ? "overwrite" : "merge";
  const dryRun = body?.dryRun === true;

  if (sections.length === 0 || sections.length > 40) return jsonError("sections wajib diisi (1–40)");

  const parsedGroupId =
    body?.edlinkGroupId !== undefined && body?.edlinkGroupId !== null
      ? Number(body.edlinkGroupId)
      : undefined;
  if (
    parsedGroupId !== undefined &&
    (!Number.isInteger(parsedGroupId) || parsedGroupId <= 0)
  ) {
    return jsonError("edlinkGroupId harus berupa bilangan bulat positif");
  }

  const kelas = body?.kelasId
    ? await prisma.kelas.findUnique({ where: { id: String(body.kelasId) }, include: { monitoringSesi: true } })
    : parsedGroupId !== undefined
      ? await prisma.kelas.findUnique({
          where: { edlinkGroupId: parsedGroupId },
          include: { monitoringSesi: true },
        })
      : null;
  if (!kelas) return jsonError("Kelas tidak ditemukan (kirim kelasId atau edlinkGroupId yang sudah dipetakan)", 404);

  if (parsedGroupId !== undefined && kelas.edlinkGroupId && parsedGroupId !== kelas.edlinkGroupId) {
    return jsonError("edlinkGroupId tidak cocok dengan kelas", 409);
  }
  // Rentang sesi dari tombol "Cek 1–8" / "Cek 9–16" (permintaan cek PROSES kelas ini).
  // Tanpa permintaan aktif (sinkron terjadwal / uji manual) → semua sesi 1–16.
  const { rentang } = await rentangCekAktif(
    kelas.id,
    typeof body?.cekRequestId === "string" ? body.cekRequestId : null,
  );

  const salahGrup = sections.find((s) => s.groupId && kelas.edlinkGroupId && Number(s.groupId) !== kelas.edlinkGroupId);
  if (salahGrup) return jsonError(`Section ${salahGrup.id} bukan milik grup Edlink kelas ini`, 409);

  const perubahan: Array<{ nomorSesi: number; field: string; dari: unknown; ke: unknown }> = [];
  const lewati: Array<{ nomorSesi: number; alasan: string }> = [];
  const selisihJadwal: Array<{ nomorSesi: number; cdu: string; edlink: string }> = [];
  const ringkas: Array<{
    nomorSesi: number;
    tanggal: string | null;
    dimulai: boolean;
    konten: Record<string, boolean | null>;
    bukti: string[];
  }> = [];
  const updates: Array<{ id: string; data: Prisma.MonitoringSesiUpdateInput }> = [];

  for (const sec of sections) {
    const m = mapEdlinkSection(sec);
    if (!Number.isInteger(m.nomorSesi) || m.nomorSesi < 1 || m.nomorSesi > 16) {
      lewati.push({ nomorSesi: m.nomorSesi, alasan: "nomor sesi di luar 1–16" });
      continue;
    }
    ringkas.push({
      nomorSesi: m.nomorSesi,
      tanggal: m.tanggal ? m.tanggal.toISOString() : null,
      dimulai: m.dimulai,
      konten: Object.fromEntries(KOMPONEN_KONTEN.map((k) => [k, m[k]])),
      bukti: m.bukti,
    });

    if (!dalamRentang(m.nomorSesi, rentang)) {
      lewati.push({ nomorSesi: m.nomorSesi, alasan: `di luar rentang cek sesi ${labelRentang(rentang)}` });
      continue;
    }

    const sesi = kelas.monitoringSesi.find((s) => s.nomorSesi === m.nomorSesi);
    if (!sesi) {
      lewati.push({ nomorSesi: m.nomorSesi, alasan: "baris sesi belum ada di CDU" });
      continue;
    }

    const data: Prisma.MonitoringSesiUpdateInput & Record<string, unknown> = {};

    if (!m.isExam) {
      const manualBerisi =
        sesi.sumberData === "MANUAL" && KOMPONEN_KONTEN.some((k) => sesi[k] === true);
      for (const k of KOMPONEN_KONTEN) {
        const lama = sesi[k];
        const baru = m[k];
        if (mode === "overwrite" && !manualBerisi) {
          if (lama !== baru) data[k] = baru;
        } else if (baru === true && lama !== true) {
          data[k] = true;
        }
      }
      if (mode === "overwrite" && manualBerisi) {
        lewati.push({ nomorSesi: m.nomorSesi, alasan: "overwrite dilewati: data manual staf CDU (pakai merge)" });
      }
    }

    // Cek Sinkron HANYA KONTEN: tanggal, dosen pengajar, dan kehadiran tidak disentuh.

    if (Object.keys(data).length > 0) {
      for (const [field, ke] of Object.entries(data)) {
        perubahan.push({ nomorSesi: m.nomorSesi, field, dari: (sesi as Record<string, unknown>)[field] ?? null, ke });
      }
      const kontenBerubah = KOMPONEN_KONTEN.some((k) => k in data);
      if (kontenBerubah) data.sumberData = "EDLINK_API";
      updates.push({ id: sesi.id, data });
    }
  }

  if (!dryRun) {
    await prisma.$transaction([
      ...updates.map((u) => prisma.monitoringSesi.update({ where: { id: u.id }, data: u.data })),
      prisma.kelas.update({ where: { id: kelas.id }, data: { edlinkSyncedAt: new Date() } }),
    ]);
    if (updates.length > 0) {
      try {
        revalidatePath(`/monitoring/${kelas.id}`);
        revalidatePath("/monitoring");
        revalidatePath("/laporan/fakultas");
        revalidatePath("/laporan/prodi");
        revalidatePath("/laporan/rekap");
        revalidatePath("/");
      } catch {
        /* revalidate opsional */
      }
      await clearLaporanMemoryCache();
    }
  }

  return NextResponse.json({
    kelasId: kelas.id,
    kodeKelas: kelas.kodeKelas,
    edlinkGroupId: kelas.edlinkGroupId,
    mode,
    dryRun,
    rentang,
    sesiDiperbarui: updates.length,
    perubahan,
    lewati,
    selisihJadwal,
    hasilPemetaan: ringkas,
  });
}
