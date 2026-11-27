"use server";
// src/actions/rapor.ts
// Server Actions untuk Rapor Dosen (Laporan Evaluasi Tridharma Dosen)
// Nusa Putra University - QAU (Quality Assurance Unit) & CDU

import { prisma } from "@/lib/prisma";
import { revalidatePath } from "next/cache";

function safeRevalidatePath(path: string) {
  try {
    revalidatePath(path);
  } catch {
    // Abaikan jika dipanggil di luar konteks request Next.js (misal test script atau worker)
  }
}
import {
  RaporConfigData,
  DEFAULT_RAPOR_CONFIG,
  calculateRaporFull,
  RaporCalculatedResult,
  determinePredikat,
  calculateScoreTridharma,
} from "@/lib/rapor-calculator";
import { parseSiakadAngket, SiakadAngketParsedData } from "@/lib/siakad-angket-parser";
import { calculateClassSummary } from "@/lib/score-calculator";
import {
  analyzeRaporWithGemini,
  GeminiRaporAnalysisResult,
} from "@/lib/gemini-rapor-analyzer";
import {
  requireAuth,
  requireAdminOrSuper,
  resolveScopedProdiFilter,
} from "@/lib/action-auth";
import {
  checkRateLimit,
  isValidPdfBuffer,
  sanitizeActionError,
  sanitizeContentDispositionFilename,
  sanitizeSignatureImageUrl,
} from "@/lib/security";
import { sendRaporDosenEmail } from "@/lib/mailer";
import {
  parseTridharmaExcelBuffer,
  TridharmaPreviewItem,
  parseRekapLampauExcelBuffer,
  normalizeRekapLampauRow,
  RekapLampauPreviewItem,
  NormalizedRekapLampauData,
} from "@/lib/rapor-excel-parser";

// ─────────────────────────────────────────────────────────────────────────────
// 1. CONFIGURATION (BOBOT & TARGET SESI)
// ─────────────────────────────────────────────────────────────────────────────

export async function getRaporConfig(semesterId: string): Promise<RaporConfigData> {
  try {
    await requireAuth();

    const config = await prisma.raporDosenConfig.findUnique({
      where: { semesterId },
    });

    if (!config) {
      return DEFAULT_RAPOR_CONFIG;
    }

    return {
      bobotKuesioner: config.bobotKuesioner,
      bobotKehadiran: config.bobotKehadiran,
      bobotKonten: config.bobotKonten,
      bobotPenelitian: config.bobotPenelitian,
      bobotPengabdian: config.bobotPengabdian,
      targetSesi: config.targetSesi,
      namaPejabat: config.namaPejabat ?? DEFAULT_RAPOR_CONFIG.namaPejabat,
      nidnPejabat: config.nidnPejabat ?? DEFAULT_RAPOR_CONFIG.nidnPejabat,
      jabatanPejabat: config.jabatanPejabat ?? DEFAULT_RAPOR_CONFIG.jabatanPejabat,
      kotaTerbit: config.kotaTerbit ?? DEFAULT_RAPOR_CONFIG.kotaTerbit,
      ttdImageUrl: sanitizeSignatureImageUrl(config.ttdImageUrl) ?? DEFAULT_RAPOR_CONFIG.ttdImageUrl,
      showTtdDigital: config.showTtdDigital ?? DEFAULT_RAPOR_CONFIG.showTtdDigital,
    };
  } catch (error) {
    console.error("Error getRaporConfig:", error);
    return DEFAULT_RAPOR_CONFIG;
  }
}

export async function saveRaporConfig(
  semesterId: string,
  payload: Partial<RaporConfigData>
): Promise<{ success: boolean; data?: RaporConfigData; error?: string }> {
  try {
    await requireAdminOrSuper();

    const safeTtdImageUrl =
      payload.ttdImageUrl !== undefined
        ? sanitizeSignatureImageUrl(payload.ttdImageUrl)
        : DEFAULT_RAPOR_CONFIG.ttdImageUrl;

    if (
      payload.ttdImageUrl &&
      payload.ttdImageUrl.trim().length > 0 &&
      !safeTtdImageUrl
    ) {
      return {
        success: false,
        error: "URL atau data gambar tanda tangan tidak valid (gunakan gambar PNG/JPG/WebP aman).",
      };
    }

    const configData = {
      bobotKuesioner: payload.bobotKuesioner ?? DEFAULT_RAPOR_CONFIG.bobotKuesioner,
      bobotKehadiran: payload.bobotKehadiran ?? DEFAULT_RAPOR_CONFIG.bobotKehadiran,
      bobotKonten: payload.bobotKonten ?? DEFAULT_RAPOR_CONFIG.bobotKonten,
      bobotPenelitian: payload.bobotPenelitian ?? DEFAULT_RAPOR_CONFIG.bobotPenelitian,
      bobotPengabdian: payload.bobotPengabdian ?? DEFAULT_RAPOR_CONFIG.bobotPengabdian,
      targetSesi: payload.targetSesi ?? DEFAULT_RAPOR_CONFIG.targetSesi,
      namaPejabat: payload.namaPejabat !== undefined ? payload.namaPejabat : DEFAULT_RAPOR_CONFIG.namaPejabat,
      nidnPejabat: payload.nidnPejabat !== undefined ? payload.nidnPejabat : DEFAULT_RAPOR_CONFIG.nidnPejabat,
      jabatanPejabat: payload.jabatanPejabat !== undefined ? payload.jabatanPejabat : DEFAULT_RAPOR_CONFIG.jabatanPejabat,
      kotaTerbit: payload.kotaTerbit !== undefined ? payload.kotaTerbit : DEFAULT_RAPOR_CONFIG.kotaTerbit,
      ttdImageUrl: safeTtdImageUrl,
      showTtdDigital: payload.showTtdDigital !== undefined ? payload.showTtdDigital : DEFAULT_RAPOR_CONFIG.showTtdDigital,
    };

    const currentConfig = await prisma.raporDosenConfig.findUnique({
      where: { semesterId },
    });

    const isWeightChanged =
      !currentConfig ||
      currentConfig.bobotKuesioner !== configData.bobotKuesioner ||
      currentConfig.bobotKehadiran !== configData.bobotKehadiran ||
      currentConfig.bobotKonten !== configData.bobotKonten ||
      currentConfig.bobotPenelitian !== configData.bobotPenelitian ||
      currentConfig.bobotPengabdian !== configData.bobotPengabdian ||
      currentConfig.targetSesi !== configData.targetSesi;

    const saved = await prisma.raporDosenConfig.upsert({
      where: { semesterId },
      create: {
        semesterId,
        ...configData,
      },
      update: configData,
    });

    // Otomatis kalkulasi ulang seluruh Rapor Dosen HANYA jika bobot atau target sesi berubah
    if (isWeightChanged) {
      const existingRapors = await prisma.raporDosen.findMany({
        where: { semesterId },
      });

      for (const r of existingRapors) {
        const calc = calculateRaporFull(
          {
            nilaiKuesioner: r.nilaiKuesioner,
            totalResponden: r.totalResponden,
            targetResponden: r.targetResponden,
            rerataSesiHadir: r.rerataSesiHadir,
            persenKehadiran: r.persenKehadiran,
            persenKonten: r.persenKonten,
            jumlahPenelitian: r.jumlahPenelitian,
            jumlahPengabdian: r.jumlahPengabdian,
          },
          configData
        );

        await prisma.raporDosen.update({
          where: { id: r.id },
          data: {
            skorKuesioner: calc.skorKuesioner,
            skorKehadiran: calc.skorKehadiran,
            skorKonten: calc.skorKonten,
            skorPenelitian: calc.skorPenelitian,
            skorPengabdian: calc.skorPengabdian,
            nilaiAkhir: calc.nilaiAkhir,
            predikat: calc.predikat.kode,
          },
        });
      }
    }

    safeRevalidatePath("/laporan/rapor-dosen");
    return { success: true, data: saved };
  } catch (error: any) {
    console.error("Error saveRaporConfig:", error);
    return { success: false, error: error.message || "Gagal menyimpan konfigurasi bobot" };
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// 2. AGREGATOR STATISTIK MONITORING PERKULIAHAN (CDU PORTAL)
// ─────────────────────────────────────────────────────────────────────────────

export interface LecturerClassMonitoringStat {
  kelasId: string;
  kodeKelas: string;
  mataKuliahNama: string;
  mataKuliahKode: string;
  sks: number;
  modePembelajaran: "DARING" | "LURING" | "HYBRID" | "BIMBINGAN";
  totalSesiHadir: number; // sesi hadir (HADIR + HADIR_TIDAK_LENGKAP)
  persenKehadiran: number;
  persenKonten: number;
  totalSkor3Pilar: number;
  maxSkor3Pilar: number;
}

export interface LecturerMonitoringStats {
  totalKelas: number;
  totalSesiHadirSemua: number;
  rerataSesiHadir: number; // e.g. 14.5
  persenKehadiran: number; // e.g. 90.6%
  persenKonten: number; // e.g. 85.0%
  kelasList: LecturerClassMonitoringStat[];
}

export async function getLecturerMonitoringStats(
  dosenId: string,
  semesterId: string
): Promise<LecturerMonitoringStats> {
  const session = await requireAuth();
  const scope = resolveScopedProdiFilter(session);

  const dosen = await prisma.dosen.findUnique({
    where: { id: dosenId },
    select: { id: true, nama: true, nidn: true, nip: true, prodiId: true },
  });

  if (
    !dosen ||
    (scope.isDosen && (scope.emptyScope || !scope.allowedProdiIds?.includes(dosen.prodiId)))
  ) {
    return {
      totalKelas: 0,
      totalSesiHadirSemua: 0,
      rerataSesiHadir: 0,
      persenKehadiran: 0,
      persenKonten: 0,
      kelasList: [],
    };
  }

  // Gabungkan ID dosen hanya jika ada duplikat data resmi berdasarkan NIDN/NIP yang identik.
  // JANGAN PERNAH mencocokkan berdasarkan substring nama (contains), karena akan salah menarik kelas
  // milik dosen lain yang namanya mirip (misal: "Ali" menarik kelas "Ali Ramdhani").
  const targetIds = [dosenId];
  const orConditions: Array<{ nidn: string } | { nip: string }> = [];

  const cleanNidn = dosen.nidn?.trim();
  const cleanNip = dosen.nip?.trim();

  if (cleanNidn && cleanNidn.length > 0) {
    orConditions.push({ nidn: cleanNidn });
  }
  if (cleanNip && cleanNip.length > 0) {
    orConditions.push({ nip: cleanNip });
  }

  if (orConditions.length > 0) {
    const duplicateRecords = await prisma.dosen.findMany({
      where: {
        id: { not: dosenId },
        OR: orConditions,
      },
      select: { id: true },
    });
    duplicateRecords.forEach((d) => targetIds.push(d.id));
  }

  const allDosenIds = Array.from(new Set(targetIds));

  // Cari kelas di mana dosen adalah dosen utama atau dosen tandem
  const rawClasses = await prisma.kelas.findMany({
    where: {
      semesterId,
      OR: [
        { dosenId: { in: allDosenIds } },
        { dosen2Id: { in: allDosenIds } },
      ],
    },
    include: {
      mataKuliah: true,
      monitoringSesi: {
        orderBy: { nomorSesi: "asc" },
      },
    },
  });

  const kelasList: LecturerClassMonitoringStat[] = [];
  let totalHadirSemua = 0;
  let totalPersenKonten = 0;
  let regularClassCount = 0;

  for (const k of rawClasses) {
    const summary = calculateClassSummary(
      k.monitoringSesi.map((s) => ({
        nomorSesi: s.nomorSesi,
        kehadiran: s.kehadiran,
        lectureNote: s.lectureNote,
        slide: s.slide,
        video: s.video,
        conference: s.conference,
        tugas: s.tugas,
        kuis: s.kuis,
      })),
      k.modePembelajaran as any
    );

    kelasList.push({
      kelasId: k.id,
      kodeKelas: k.kodeKelas,
      mataKuliahNama: k.mataKuliah.nama,
      mataKuliahKode: k.mataKuliah.kode,
      sks: k.mataKuliah.sks,
      modePembelajaran: k.modePembelajaran as any,
      totalSesiHadir: summary.totalHadir,
      persenKehadiran: summary.persenKehadiran,
      persenKonten: summary.persenKonten,
      totalSkor3Pilar: summary.totalSkor3Pilar,
      maxSkor3Pilar: k.modePembelajaran === "LURING" ? 28 : 42,
    });

    totalHadirSemua += summary.totalHadir;
    if (k.modePembelajaran !== "BIMBINGAN") {
      totalPersenKonten += summary.persenKonten;
      regularClassCount++;
    }
  }

  const totalKelas = kelasList.length;
  const rerataSesiHadir = totalKelas > 0 ? Math.round((totalHadirSemua / totalKelas) * 10) / 10 : 0;
  const persenKehadiran = totalKelas > 0 ? Math.round((rerataSesiHadir / 16) * 1000) / 10 : 0;
  const persenKonten =
    regularClassCount > 0
      ? Math.round((totalPersenKonten / regularClassCount) * 10) / 10
      : totalKelas > 0
      ? 100
      : 0;

  return {
    totalKelas,
    totalSesiHadirSemua: totalHadirSemua,
    rerataSesiHadir,
    persenKehadiran,
    persenKonten,
    kelasList,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// 3. RAPOR DOSEN CRUD & LISTING
// ─────────────────────────────────────────────────────────────────────────────

export interface RaporDosenListItem {
  id: string | null; // null jika belum pernah digenerate di DB
  dosenId: string;
  dosenNama: string;
  nip: string | null;
  nidn: string | null;
  email?: string | null;
  prodiNama: string;
  prodiKode: string;
  totalKelas: number;
  totalSks: number;
  mataKuliahList: string[];
  kelasList: string[];
  totalSesiHadir: number | null;
  totalSesiBeban: number | null;
  totalSkorKonten: number | null;
  maxSkorKonten: number | null;
  nilaiKuesioner: number | null;
  totalResponden: number | null;
  targetResponden: number | null;
  rerataSesiHadir: number | null;
  persenKehadiran: number | null;
  persenKonten: number | null;
  jumlahPenelitian: number;
  jumlahPengabdian: number;
  nilaiAkhir: number | null;
  predikat: string | null;
  predikatLabel: string;
  predikatColor: string;
  statusRapor: "DRAFT" | "FINAL" | "BELUM_DIBUAT";
  isLengkap: boolean;
  totalMatkulOverride?: number | null;
  totalKelasOverride?: number | null;
  totalSksOverride?: number | null;
  catatanQau?: string | null;
  updatedAt?: Date | null;
}

export type RaporConfigPayload = Partial<RaporConfigData>;

export interface RaporDosenSummary {
  totalDosen: number;
  totalFinal: number;
  totalDraft: number;
  totalBelumDibuat: number;
  avgNilaiAkhir: number | null;
}

export async function getRaporDosenList(filters?: {
  semesterId?: string;
  prodiId?: string;
  status?: string;
  search?: string;
}): Promise<{
  success: boolean;
  data?: {
    items: RaporDosenListItem[];
    summary: RaporDosenSummary;
    config: RaporConfigData;
    activeSemester: { id: string; tahunAkademik: string; periode: string; aktif: boolean };
    currentSemester: { id: string; tahunAkademik: string; periode: string; aktif: boolean };
    semesters: Array<{ id: string; tahunAkademik: string; periode: string; aktif: boolean }>;
    prodiList: Array<{ id: string; nama: string; kode: string }>;
    totalDosen: number;
    totalFinal: number;
    totalDraft: number;
    totalBelumDibuat: number;
    avgNilaiAkhir: number | null;
  };
  error?: string;
}> {
  try {
    const session = await requireAuth();
    const scope = resolveScopedProdiFilter(session, filters?.prodiId);

    // 1. Dapatkan semester aktif jika tidak difilter
    const allSemesters = await prisma.semester.findMany({
      orderBy: [{ tahunAkademik: "desc" }, { periode: "desc" }],
      select: { id: true, tahunAkademik: true, periode: true, aktif: true },
    });

    let targetSemesterId = filters?.semesterId;
    if (!targetSemesterId) {
      const activeSem = allSemesters.find((s) => s.aktif) || allSemesters[0];
      targetSemesterId = activeSem?.id;
    }

    if (!targetSemesterId) {
      return { success: false, error: "Tidak ada semester yang terdaftar di sistem" };
    }

    const currentSemester = allSemesters.find((s) => s.id === targetSemesterId)!;
    const config = await getRaporConfig(targetSemesterId);

    // 2. Ambil daftar prodi sesuai hak akses prodi
    const prodiList = await prisma.prodi.findMany({
      where: {
        isActive: true,
        ...(scope.isDosen ? { id: { in: scope.allowedProdiIds ?? [] } } : {}),
      },
      select: { id: true, nama: true, kode: true },
      orderBy: { nama: "asc" },
    });

    // 3. Query dosen yang mengajar di semester ini atau seluruh dosen prodi
    const dosenWhere: any = {};
    if (scope.isDosen) {
      dosenWhere.prodiId = scope.effectiveProdiId
        ? scope.effectiveProdiId
        : { in: scope.allowedProdiIds ?? [] };
    } else if (filters?.prodiId && filters.prodiId !== "ALL") {
      dosenWhere.prodiId = filters.prodiId;
    }
    if (filters?.search) {
      dosenWhere.OR = [
        { nama: { contains: filters.search, mode: "insensitive" } },
        { nip: { contains: filters.search, mode: "insensitive" } },
        { nidn: { contains: filters.search, mode: "insensitive" } },
      ];
    }

    const dosens = await prisma.dosen.findMany({
      where: dosenWhere,
      include: {
        prodi: true,
        kelas: {
          where: { semesterId: targetSemesterId },
          select: {
            id: true,
            kodeKelas: true,
            modePembelajaran: true,
            mataKuliah: { select: { id: true, kode: true, nama: true, sks: true } },
          },
        },
        kelasTandem: {
          where: { semesterId: targetSemesterId },
          select: {
            id: true,
            kodeKelas: true,
            modePembelajaran: true,
            mataKuliah: { select: { id: true, kode: true, nama: true, sks: true } },
          },
        },
        raporDosen: {
          where: { semesterId: targetSemesterId },
        },
      },
      orderBy: { nama: "asc" },
    });

    const items: RaporDosenListItem[] = [];
    let totalFinal = 0;
    let totalDraft = 0;
    let totalBelumDibuat = 0;

    for (const d of dosens) {
      const existingRapor = d.raporDosen[0] || null;

      let statusRapor: "DRAFT" | "FINAL" | "BELUM_DIBUAT" = "BELUM_DIBUAT";
      if (existingRapor) {
        statusRapor = existingRapor.statusRapor as any;
      }

      // Hitung akumulasi status sebelum filter
      if (statusRapor === "FINAL") totalFinal++;
      else if (statusRapor === "DRAFT") totalDraft++;
      else totalBelumDibuat++;

      // Filter status jika ada
      if (filters?.status && filters.status !== "ALL" && statusRapor !== filters.status) {
        continue;
      }

      const pred = determinePredikat(existingRapor?.nilaiAkhir);

      const isLengkap = Boolean(
        existingRapor?.nilaiKuesioner != null &&
        existingRapor?.rerataSesiHadir != null &&
        existingRapor?.persenKonten != null
      );

      const allClasses = [...(d.kelas || []), ...(d.kelasTandem || [])];
      let totalKelas = allClasses.length;

      // Kumpulkan Mata Kuliah unik, Kelas unik & Total SKS
      const mkMap = new Map<string, { nama: string; sks: number }>();
      const kelasSet = new Set<string>();
      let totalSks = 0;

      for (const cls of allClasses) {
        if (cls.kodeKelas) kelasSet.add(cls.kodeKelas);
        if (cls.mataKuliah) {
          if (!mkMap.has(cls.mataKuliah.id)) {
            mkMap.set(cls.mataKuliah.id, {
              nama: cls.mataKuliah.nama,
              sks: cls.mataKuliah.sks || 0,
            });
            totalSks += cls.mataKuliah.sks || 0;
          }
        }
      }

      let mataKuliahList = Array.from(mkMap.values()).map((m) => m.nama);
      let kelasList = Array.from(kelasSet);

      // ── Dukungan Semester Lampau: Override jika kelas riil kosong
      if (totalKelas === 0 && (existingRapor?.totalKelasOverride || existingRapor?.totalMatkulOverride)) {
        totalKelas = existingRapor?.totalKelasOverride ?? 0;
        totalSks = existingRapor?.totalSksOverride ?? (totalKelas * 2);
        if (existingRapor?.totalMatkulOverride && existingRapor.totalMatkulOverride > 0) {
          mataKuliahList = Array.from({ length: existingRapor.totalMatkulOverride }).map(
            (_, i) => `Mata Kuliah ${i + 1}`
          );
        }
        if (totalKelas > 0) {
          kelasList = Array.from({ length: totalKelas }).map((_, i) => `Kelas ${i + 1}`);
        }
      }

      // Hitung Sesi Hadir & Sesi Beban
      const targetSesiPerKelas = config?.targetSesi || 16;
      const totalSesiBeban = totalKelas * targetSesiPerKelas;
      const totalSesiHadir =
        existingRapor?.rerataSesiHadir != null
          ? Math.round(existingRapor.rerataSesiHadir * totalKelas)
          : null;

      // Hitung Poin Konten 3 Pilar
      const regularClasses = allClasses.filter((c) => c.modePembelajaran !== "BIMBINGAN");
      let maxSkorKonten = regularClasses.reduce(
        (sum, c) => sum + (c.modePembelajaran === "LURING" ? 28 : 42),
        0
      );
      // Fallback max skor konten untuk semester lampau
      if (maxSkorKonten === 0 && totalKelas > 0) {
        maxSkorKonten = totalKelas * 28;
      }

      const totalSkorKonten =
        existingRapor?.persenKonten != null && maxSkorKonten > 0
          ? Math.round((existingRapor.persenKonten / 100) * maxSkorKonten)
          : null;

      items.push({
        id: existingRapor?.id || null,
        dosenId: d.id,
        dosenNama: d.nama,
        nip: d.nip,
        nidn: d.nidn,
        email: d.email ?? null,
        prodiNama: d.prodi.nama,
        prodiKode: d.prodi.kode,
        totalKelas,
        totalSks,
        mataKuliahList,
        kelasList,
        totalSesiHadir,
        totalSesiBeban,
        totalSkorKonten,
        maxSkorKonten,
        totalMatkulOverride: existingRapor?.totalMatkulOverride ?? null,
        totalKelasOverride: existingRapor?.totalKelasOverride ?? null,
        totalSksOverride: existingRapor?.totalSksOverride ?? null,
        nilaiKuesioner: existingRapor?.nilaiKuesioner ?? null,
        totalResponden: existingRapor?.totalResponden ?? null,
        targetResponden: existingRapor?.targetResponden ?? null,
        rerataSesiHadir: existingRapor?.rerataSesiHadir ?? null,
        persenKehadiran: existingRapor?.persenKehadiran ?? null,
        persenKonten: existingRapor?.persenKonten ?? null,
        jumlahPenelitian: existingRapor?.jumlahPenelitian ?? 0,
        jumlahPengabdian: existingRapor?.jumlahPengabdian ?? 0,
        nilaiAkhir: existingRapor?.nilaiAkhir ?? null,
        predikat: existingRapor?.predikat ?? null,
        predikatLabel: pred.label,
        predikatColor: pred.color,
        statusRapor,
        isLengkap,
        catatanQau: existingRapor?.catatanQau ?? null,
        updatedAt: existingRapor?.updatedAt || null,
      });
    }

    const ratedItems = items.filter((i) => i.nilaiAkhir != null);
    const avgNilaiAkhir =
      ratedItems.length > 0
        ? Math.round(
            (ratedItems.reduce((acc, i) => acc + (i.nilaiAkhir || 0), 0) / ratedItems.length) * 100
          ) / 100
        : null;

    const summary: RaporDosenSummary = {
      totalDosen: items.length,
      totalFinal,
      totalDraft,
      totalBelumDibuat,
      avgNilaiAkhir,
    };

    return {
      success: true,
      data: {
        items,
        summary,
        config,
        activeSemester: currentSemester,
        currentSemester,
        semesters: allSemesters,
        prodiList,
        totalDosen: items.length,
        totalFinal,
        totalDraft,
        totalBelumDibuat,
        avgNilaiAkhir,
      },
    };
  } catch (error: any) {
    console.error("Error getRaporDosenList:", error);
    return { success: false, error: error.message || "Gagal memuat daftar rapor dosen" };
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// 4. DETAIL RAPOR DOSEN (UNTUK MODAL EDIT & PRINT VIEW)
// ─────────────────────────────────────────────────────────────────────────────

export interface RaporDosenDetailData {
  dosen: {
    id: string;
    nama: string;
    nip: string | null;
    nidn: string | null;
    email: string | null;
    prodi: { id: string; nama: string; kode: string };
  };
  semester: {
    id: string;
    tahunAkademik: string;
    periode: string;
  };
  config: RaporConfigData;
  rapor: {
    id?: string;
    nilaiKuesioner: number | null;
    totalResponden: number | null;
    targetResponden: number | null;
    rerataSesiHadir: number | null;
    persenKehadiran: number | null;
    persenKonten: number | null;
    jumlahPenelitian: number;
    jumlahPengabdian: number;
    rekomendasiPerbaikan: string[];
    komentarMahasiswa: string[];
    rawKomentarMahasiswa?: string[];
    responPositifCount: number | null;
    responNetralCount: number | null;
    responNegatifCount: number | null;
    responPositifPct: number | null;
    responNetralPct: number | null;
    responNegatifPct: number | null;
    narasiKesimpulan: string | null;
    statusRapor: "DRAFT" | "FINAL";
    sumberImport: string | null;
    catatanQau: string | null;
    totalMatkulOverride?: number | null;
    totalKelasOverride?: number | null;
    totalSksOverride?: number | null;
    updatedAt?: Date | null;
  };
  monitoringStats: LecturerMonitoringStats;
  calculation: RaporCalculatedResult;
}

export async function getRaporDosenDetail(
  dosenId: string,
  semesterId?: string
): Promise<{ success: boolean; data?: RaporDosenDetailData; error?: string }> {
  try {
    const session = await requireAuth();
    const scope = resolveScopedProdiFilter(session);

    const dosen = await prisma.dosen.findUnique({
      where: { id: dosenId },
      include: { prodi: true },
    });

    if (!dosen) {
      return { success: false, error: "Dosen tidak ditemukan" };
    }

    if (
      scope.isDosen &&
      (scope.emptyScope || !scope.allowedProdiIds?.includes(dosen.prodiId))
    ) {
      return {
        success: false,
        error: "Akses ditolak. Anda hanya dapat melihat rapor dosen di prodi Anda.",
      };
    }

    let targetSemesterId = semesterId;
    if (!targetSemesterId) {
      const activeSem =
        (await prisma.semester.findFirst({ where: { aktif: true } })) ||
        (await prisma.semester.findFirst({
          orderBy: [{ tahunAkademik: "desc" }, { periode: "desc" }],
        }));
      targetSemesterId = activeSem?.id;
    }

    if (!targetSemesterId) {
      return { success: false, error: "Semester tidak ditemukan" };
    }

    const semester = await prisma.semester.findUnique({
      where: { id: targetSemesterId },
    });

    if (!semester) {
      return { success: false, error: "Semester tidak ditemukan" };
    }

    const config = await getRaporConfig(targetSemesterId);
    const existingRapor = await prisma.raporDosen.findUnique({
      where: {
        dosenId_semesterId: {
          dosenId,
          semesterId: targetSemesterId,
        },
      },
    });

    const monitoringStats = await getLecturerMonitoringStats(dosenId, targetSemesterId);

    // ── Dukungan Semester Lampau: Override jika monitoring kelas riil kosong
    if (monitoringStats.totalKelas === 0 && existingRapor?.totalKelasOverride) {
      monitoringStats.totalKelas = existingRapor.totalKelasOverride;
      monitoringStats.totalSesiHadirSemua =
        existingRapor.rerataSesiHadir != null
          ? Math.round(existingRapor.rerataSesiHadir * monitoringStats.totalKelas)
          : 0;

      const totalSksEstimasi = existingRapor.totalSksOverride || (existingRapor.totalKelasOverride * 2);
      const defaultSksPerKelas = Math.max(1, Math.round(totalSksEstimasi / existingRapor.totalKelasOverride));

      monitoringStats.kelasList = Array.from({ length: existingRapor.totalKelasOverride }).map((_, i) => ({
        kelasId: `legacy-cls-${i + 1}`,
        kodeKelas: `Kelas ${i + 1}`,
        mataKuliahNama: `Mata Kuliah ${i + 1}`,
        mataKuliahKode: `MK${i + 1}`,
        sks: i === 0 ? totalSksEstimasi - (defaultSksPerKelas * (existingRapor.totalKelasOverride! - 1)) : defaultSksPerKelas,
        modePembelajaran: "LURING",
        totalSesiHadir: Math.round(existingRapor.rerataSesiHadir || 16),
        persenKehadiran: existingRapor.persenKehadiran || 100,
        persenKonten: existingRapor.persenKonten || 100,
        totalSkor3Pilar: Math.round(((existingRapor.persenKonten || 100) / 100) * 28),
        maxSkor3Pilar: 28,
      }));
    }

    // Prioritaskan nilai tersimpan, jika belum ada ambil dari monitoring real-time
    const rerataSesiHadir = existingRapor?.rerataSesiHadir ?? monitoringStats.rerataSesiHadir;
    const persenKehadiran = existingRapor?.persenKehadiran ?? monitoringStats.persenKehadiran;
    const persenKonten = existingRapor?.persenKonten ?? monitoringStats.persenKonten;

    const rawInput = {
      nilaiKuesioner: existingRapor?.nilaiKuesioner ?? null,
      totalResponden: existingRapor?.totalResponden ?? null,
      targetResponden: existingRapor?.targetResponden ?? null,
      rerataSesiHadir,
      persenKehadiran,
      persenKonten,
      jumlahPenelitian: existingRapor?.jumlahPenelitian ?? 0,
      jumlahPengabdian: existingRapor?.jumlahPengabdian ?? 0,
    };

    const calculation = calculateRaporFull(rawInput, config);

    // Parsing JSON arrays
    let rekomendasiPerbaikan: string[] = [];
    if (existingRapor?.rekomendasiPerbaikan) {
      rekomendasiPerbaikan = Array.isArray(existingRapor.rekomendasiPerbaikan)
        ? (existingRapor.rekomendasiPerbaikan as string[])
        : [];
    }

    let komentarMahasiswa: string[] = [];
    if (existingRapor?.komentarMahasiswa) {
      komentarMahasiswa = Array.isArray(existingRapor.komentarMahasiswa)
        ? (existingRapor.komentarMahasiswa as string[])
        : [];
    }

    let rawKomentarMahasiswa: string[] = [];
    if (existingRapor?.rawKomentarMahasiswa) {
      rawKomentarMahasiswa = Array.isArray(existingRapor.rawKomentarMahasiswa)
        ? (existingRapor.rawKomentarMahasiswa as string[])
        : [];
    }

    return {
      success: true,
      data: {
        dosen: {
          id: dosen.id,
          nama: dosen.nama,
          nip: dosen.nip,
          nidn: dosen.nidn,
          email: dosen.email,
          prodi: {
            id: dosen.prodi.id,
            nama: dosen.prodi.nama,
            kode: dosen.prodi.kode,
          },
        },
        semester: {
          id: semester.id,
          tahunAkademik: semester.tahunAkademik,
          periode: semester.periode,
        },
        config,
        rapor: {
          id: existingRapor?.id,
          nilaiKuesioner: existingRapor?.nilaiKuesioner ?? null,
          totalResponden: existingRapor?.totalResponden ?? null,
          targetResponden: existingRapor?.targetResponden ?? null,
          rerataSesiHadir,
          persenKehadiran,
          persenKonten,
          jumlahPenelitian: existingRapor?.jumlahPenelitian ?? 0,
          jumlahPengabdian: existingRapor?.jumlahPengabdian ?? 0,
          rekomendasiPerbaikan,
          komentarMahasiswa,
          rawKomentarMahasiswa,
          responPositifCount: existingRapor?.responPositifCount ?? null,
          responNetralCount: existingRapor?.responNetralCount ?? null,
          responNegatifCount: existingRapor?.responNegatifCount ?? null,
          responPositifPct: existingRapor?.responPositifPct ?? null,
          responNetralPct: existingRapor?.responNetralPct ?? null,
          responNegatifPct: existingRapor?.responNegatifPct ?? null,
          narasiKesimpulan: existingRapor?.narasiKesimpulan ?? null,
          statusRapor: (existingRapor?.statusRapor as any) || "DRAFT",
          sumberImport: existingRapor?.sumberImport ?? null,
          totalMatkulOverride: existingRapor?.totalMatkulOverride ?? null,
          totalKelasOverride: existingRapor?.totalKelasOverride ?? null,
          totalSksOverride: existingRapor?.totalSksOverride ?? null,
          catatanQau: existingRapor?.catatanQau ?? null,
          updatedAt: existingRapor?.updatedAt ?? null,
        },
        monitoringStats,
        calculation,
      },
    };
  } catch (error: any) {
    console.error("Error getRaporDosenDetail:", error);
    return { success: false, error: error.message || "Gagal memuat detail rapor dosen" };
  }
}

export async function getBatchRaporDosenDetails(
  dosenIds: string[],
  semesterId?: string
): Promise<{ success: boolean; data?: RaporDosenDetailData[]; error?: string }> {
  try {
    const session = await requireAuth();
    const scope = resolveScopedProdiFilter(session);

    if (!Array.isArray(dosenIds) || dosenIds.length === 0) {
      return { success: true, data: [] };
    }
    if (dosenIds.length > 500) {
      return { success: false, error: "Maksimal 500 dosen dalam satu batch cetak/unduh." };
    }
    if (scope.emptyScope) {
      return { success: true, data: [] };
    }

    // 1. Tentukan target semester dan ambil konfigurasi bobot (1x query untuk semua dosen)
    let targetSemesterId = semesterId;
    if (!targetSemesterId) {
      const activeSem =
        (await prisma.semester.findFirst({ where: { aktif: true } })) ||
        (await prisma.semester.findFirst({
          orderBy: [{ tahunAkademik: "desc" }, { periode: "desc" }],
        }));
      targetSemesterId = activeSem?.id;
    }

    if (!targetSemesterId) {
      return { success: false, error: "Semester tidak ditemukan" };
    }

    const [semester, config] = await Promise.all([
      prisma.semester.findUnique({ where: { id: targetSemesterId } }),
      getRaporConfig(targetSemesterId),
    ]);

    if (!semester) {
      return { success: false, error: "Semester tidak ditemukan" };
    }

    // 2. Ambil seluruh data Dosen beserta Prodi dalam 1 bulk query (terbatasi prodi untuk DOSEN)
    const dosens = await prisma.dosen.findMany({
      where: {
        id: { in: dosenIds },
        ...(scope.isDosen ? { prodiId: { in: scope.allowedProdiIds ?? [] } } : {}),
      },
      include: { prodi: true },
    });

    const dosenMap = new Map<string, (typeof dosens)[0]>();
    dosens.forEach((d) => dosenMap.set(d.id, d));

    // 3. Deteksi duplicate records (Twin Dosen) berdasarkan NIDN/NIP yang identik secara massal
    const cleanNidns = new Set<string>();
    const cleanNips = new Set<string>();
    const lecturerTwinIdsMap = new Map<string, Set<string>>();

    dosens.forEach((d) => {
      lecturerTwinIdsMap.set(d.id, new Set([d.id]));
      const nidn = d.nidn?.trim();
      const nip = d.nip?.trim();
      if (nidn) cleanNidns.add(nidn);
      if (nip) cleanNips.add(nip);
    });

    const orConditions: Array<{ nidn: string } | { nip: string }> = [];
    cleanNidns.forEach((nidn) => orConditions.push({ nidn }));
    cleanNips.forEach((nip) => orConditions.push({ nip }));

    const allTargetDosenIds = new Set<string>(dosens.map((d) => d.id));

    if (orConditions.length > 0) {
      const duplicateRecords = await prisma.dosen.findMany({
        where: { OR: orConditions },
        select: { id: true, nidn: true, nip: true },
      });

      for (const d of dosens) {
        const dNidn = d.nidn?.trim();
        const dNip = d.nip?.trim();
        const set = lecturerTwinIdsMap.get(d.id)!;
        for (const dup of duplicateRecords) {
          const dupNidn = dup.nidn?.trim();
          const dupNip = dup.nip?.trim();
          if ((dNidn && dupNidn && dNidn === dupNidn) || (dNip && dupNip && dNip === dupNip)) {
            set.add(dup.id);
            allTargetDosenIds.add(dup.id);
          }
        }
      }
    }

    // 4. Ambil seluruh record RaporDosen yang tersimpan dalam 1 bulk query
    const existingRapors = await prisma.raporDosen.findMany({
      where: {
        semesterId: targetSemesterId,
        dosenId: { in: Array.from(allTargetDosenIds) },
      },
    });

    const existingRaporMap = new Map<string, (typeof existingRapors)[0]>();
    existingRapors.forEach((r) => existingRaporMap.set(r.dosenId, r));

    // 5. Ambil seluruh Kelas & MonitoringSesi (dengan kolom ramping/proyeksi terpilih) dalam 1 bulk query
    const rawClasses = await prisma.kelas.findMany({
      where: {
        semesterId: targetSemesterId,
        OR: [
          { dosenId: { in: Array.from(allTargetDosenIds) } },
          { dosen2Id: { in: Array.from(allTargetDosenIds) } },
        ],
      },
      select: {
        id: true,
        kodeKelas: true,
        modePembelajaran: true,
        dosenId: true,
        dosen2Id: true,
        mataKuliah: {
          select: {
            id: true,
            nama: true,
            kode: true,
            sks: true,
          },
        },
        monitoringSesi: {
          select: {
            nomorSesi: true,
            kehadiran: true,
            lectureNote: true,
            slide: true,
            video: true,
            conference: true,
            tugas: true,
            kuis: true,
          },
          orderBy: { nomorSesi: "asc" },
        },
      },
    });

    // 6. Pre-calculate ringkasan kelas di memori (0 ms CPU)
    type RawClassItem = (typeof rawClasses)[0];
    const classSummaryMap = new Map<
      string,
      { summary: ReturnType<typeof calculateClassSummary>; cls: RawClassItem }
    >();

    for (const k of rawClasses) {
      const summary = calculateClassSummary(
        k.monitoringSesi.map((s) => ({
          nomorSesi: s.nomorSesi,
          kehadiran: s.kehadiran,
          lectureNote: s.lectureNote,
          slide: s.slide,
          video: s.video,
          conference: s.conference,
          tugas: s.tugas,
          kuis: s.kuis,
        })),
        k.modePembelajaran as any
      );
      classSummaryMap.set(k.id, { summary, cls: k });
    }

    // 7. Agregasi dan rakit RaporDosenDetailData untuk setiap dosen dalam urutan asli dosenIds
    const results: RaporDosenDetailData[] = [];

    for (const id of dosenIds) {
      const dosen = dosenMap.get(id);
      if (!dosen) continue;

      const twinIds = lecturerTwinIdsMap.get(id) || new Set([id]);

      // Ambil kelas yang diajar dosen ini (baik utama maupun tandem), deduplikasi ID kelas
      const dosenClasses: RawClassItem[] = [];
      const seenClassIds = new Set<string>();

      for (const k of rawClasses) {
        const isMain = k.dosenId && twinIds.has(k.dosenId);
        const isTandem = k.dosen2Id && twinIds.has(k.dosen2Id);
        if ((isMain || isTandem) && !seenClassIds.has(k.id)) {
          seenClassIds.add(k.id);
          dosenClasses.push(k);
        }
      }

      // Hitung metrik monitoring perkuliahan kelas
      const kelasList: LecturerClassMonitoringStat[] = [];
      let totalHadirSemua = 0;
      let totalPersenKonten = 0;
      let regularClassCount = 0;

      for (const k of dosenClasses) {
        const { summary } = classSummaryMap.get(k.id)!;
        kelasList.push({
          kelasId: k.id,
          kodeKelas: k.kodeKelas,
          mataKuliahNama: k.mataKuliah.nama,
          mataKuliahKode: k.mataKuliah.kode,
          sks: k.mataKuliah.sks,
          modePembelajaran: k.modePembelajaran as any,
          totalSesiHadir: summary.totalHadir,
          persenKehadiran: summary.persenKehadiran,
          persenKonten: summary.persenKonten,
          totalSkor3Pilar: summary.totalSkor3Pilar,
          maxSkor3Pilar: k.modePembelajaran === "LURING" ? 28 : 42,
        });

        totalHadirSemua += summary.totalHadir;
        if (k.modePembelajaran !== "BIMBINGAN") {
          totalPersenKonten += summary.persenKonten;
          regularClassCount++;
        }
      }

      const totalKelas = kelasList.length;
      const rerataSesiHadirCalc = totalKelas > 0 ? Math.round((totalHadirSemua / totalKelas) * 10) / 10 : 0;
      const persenKehadiranCalc = totalKelas > 0 ? Math.round((rerataSesiHadirCalc / 16) * 1000) / 10 : 0;
      const persenKontenCalc =
        regularClassCount > 0
          ? Math.round((totalPersenKonten / regularClassCount) * 10) / 10
          : totalKelas > 0
          ? 100
          : 0;

      const monitoringStats: LecturerMonitoringStats = {
        totalKelas,
        totalSesiHadirSemua: totalHadirSemua,
        rerataSesiHadir: rerataSesiHadirCalc,
        persenKehadiran: persenKehadiranCalc,
        persenKonten: persenKontenCalc,
        kelasList,
      };

      // Ambil existing rapor
      let existingRapor = existingRaporMap.get(id);
      if (!existingRapor) {
        for (const tid of twinIds) {
          if (existingRaporMap.has(tid)) {
            existingRapor = existingRaporMap.get(tid);
            break;
          }
        }
      }

      // Dukungan Semester Lampau: Override jika monitoring kelas riil kosong
      if (monitoringStats.totalKelas === 0 && existingRapor?.totalKelasOverride) {
        monitoringStats.totalKelas = existingRapor.totalKelasOverride;
        monitoringStats.totalSesiHadirSemua =
          existingRapor.rerataSesiHadir != null
            ? Math.round(existingRapor.rerataSesiHadir * monitoringStats.totalKelas)
            : 0;

        const totalSksEstimasi =
          existingRapor.totalSksOverride || existingRapor.totalKelasOverride * 2;
        const defaultSksPerKelas = Math.max(
          1,
          Math.round(totalSksEstimasi / existingRapor.totalKelasOverride)
        );

        monitoringStats.kelasList = Array.from({
          length: existingRapor.totalKelasOverride,
        }).map((_, i) => ({
          kelasId: `legacy-cls-${i + 1}`,
          kodeKelas: `Kelas ${i + 1}`,
          mataKuliahNama: `Mata Kuliah ${i + 1}`,
          mataKuliahKode: `MK${i + 1}`,
          sks:
            i === 0
              ? totalSksEstimasi - defaultSksPerKelas * (existingRapor.totalKelasOverride! - 1)
              : defaultSksPerKelas,
          modePembelajaran: "LURING",
          totalSesiHadir: Math.round(existingRapor.rerataSesiHadir || 16),
          persenKehadiran: existingRapor.persenKehadiran || 100,
          persenKonten: existingRapor.persenKonten || 100,
          totalSkor3Pilar: Math.round(((existingRapor.persenKonten || 100) / 100) * 28),
          maxSkor3Pilar: 28,
        }));
      }

      // Prioritaskan nilai tersimpan, jika belum ada ambil dari monitoring real-time
      const rerataSesiHadir = existingRapor?.rerataSesiHadir ?? monitoringStats.rerataSesiHadir;
      const persenKehadiran = existingRapor?.persenKehadiran ?? monitoringStats.persenKehadiran;
      const persenKonten = existingRapor?.persenKonten ?? monitoringStats.persenKonten;

      const rawInput = {
        nilaiKuesioner: existingRapor?.nilaiKuesioner ?? null,
        totalResponden: existingRapor?.totalResponden ?? null,
        targetResponden: existingRapor?.targetResponden ?? null,
        rerataSesiHadir,
        persenKehadiran,
        persenKonten,
        jumlahPenelitian: existingRapor?.jumlahPenelitian ?? 0,
        jumlahPengabdian: existingRapor?.jumlahPengabdian ?? 0,
      };

      const calculation = calculateRaporFull(rawInput, config);

      let rekomendasiPerbaikan: string[] = [];
      if (existingRapor?.rekomendasiPerbaikan) {
        rekomendasiPerbaikan = Array.isArray(existingRapor.rekomendasiPerbaikan)
          ? (existingRapor.rekomendasiPerbaikan as string[])
          : [];
      }

      let komentarMahasiswa: string[] = [];
      if (existingRapor?.komentarMahasiswa) {
        komentarMahasiswa = Array.isArray(existingRapor.komentarMahasiswa)
          ? (existingRapor.komentarMahasiswa as string[])
          : [];
      }

      let rawKomentarMahasiswa: string[] = [];
      if (existingRapor?.rawKomentarMahasiswa) {
        rawKomentarMahasiswa = Array.isArray(existingRapor.rawKomentarMahasiswa)
          ? (existingRapor.rawKomentarMahasiswa as string[])
          : [];
      }

      results.push({
        dosen: {
          id: dosen.id,
          nama: dosen.nama,
          nip: dosen.nip,
          nidn: dosen.nidn,
          email: dosen.email,
          prodi: {
            id: dosen.prodi.id,
            nama: dosen.prodi.nama,
            kode: dosen.prodi.kode,
          },
        },
        semester: {
          id: semester.id,
          tahunAkademik: semester.tahunAkademik,
          periode: semester.periode,
        },
        config,
        rapor: {
          id: existingRapor?.id,
          nilaiKuesioner: existingRapor?.nilaiKuesioner ?? null,
          totalResponden: existingRapor?.totalResponden ?? null,
          targetResponden: existingRapor?.targetResponden ?? null,
          rerataSesiHadir,
          persenKehadiran,
          persenKonten,
          jumlahPenelitian: existingRapor?.jumlahPenelitian ?? 0,
          jumlahPengabdian: existingRapor?.jumlahPengabdian ?? 0,
          rekomendasiPerbaikan,
          komentarMahasiswa,
          rawKomentarMahasiswa,
          responPositifCount: existingRapor?.responPositifCount ?? null,
          responNetralCount: existingRapor?.responNetralCount ?? null,
          responNegatifCount: existingRapor?.responNegatifCount ?? null,
          responPositifPct: existingRapor?.responPositifPct ?? null,
          responNetralPct: existingRapor?.responNetralPct ?? null,
          responNegatifPct: existingRapor?.responNegatifPct ?? null,
          narasiKesimpulan: existingRapor?.narasiKesimpulan ?? null,
          statusRapor: ((existingRapor?.statusRapor as any) || "DRAFT") as "DRAFT" | "FINAL",
          sumberImport: existingRapor?.sumberImport ?? null,
          totalMatkulOverride: existingRapor?.totalMatkulOverride ?? null,
          totalKelasOverride: existingRapor?.totalKelasOverride ?? null,
          totalSksOverride: existingRapor?.totalSksOverride ?? null,
          catatanQau: existingRapor?.catatanQau ?? null,
          updatedAt: existingRapor?.updatedAt ?? null,
        },
        monitoringStats,
        calculation,
      });
    }

    return { success: true, data: results };
  } catch (error: any) {
    console.error("Error getBatchRaporDosenDetails:", error);
    return { success: false, error: error.message || "Gagal memuat data rapor massal" };
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// 5. SAVE / UPDATE RAPOR DOSEN
// ─────────────────────────────────────────────────────────────────────────────

export interface SaveRaporDosenPayload {
  dosenId: string;
  semesterId: string;
  nilaiKuesioner?: number | null;
  totalResponden?: number | null;
  targetResponden?: number | null;
  rerataSesiHadir?: number | null;
  persenKehadiran?: number | null;
  persenKonten?: number | null;
  jumlahPenelitian?: number;
  jumlahPengabdian?: number;
  rekomendasiPerbaikan?: string[];
  komentarMahasiswa?: string[];
  rawKomentarMahasiswa?: string[];
  responPositifCount?: number | null;
  responNetralCount?: number | null;
  responNegatifCount?: number | null;
  responPositifPct?: number | null;
  responNetralPct?: number | null;
  responNegatifPct?: number | null;
  narasiKesimpulan?: string | null;
  statusRapor?: "DRAFT" | "FINAL";
  totalMatkulOverride?: number | null;
  totalKelasOverride?: number | null;
  totalSksOverride?: number | null;
  catatanQau?: string | null;
  sumberImport?: string | null;
}

export async function saveRaporDosen(
  payload: SaveRaporDosenPayload
): Promise<{ success: boolean; data?: any; error?: string }> {
  try {
    await requireAdminOrSuper();

    const config = await getRaporConfig(payload.semesterId);

    // Hitung persenKehadiran otomatis jika rerataSesiHadir diubah namun persenKehadiran tidak diisi eksplisit
    const targetSesi = config.targetSesi || 16;
    let resolvedPersenKehadiran = payload.persenKehadiran;
    if (resolvedPersenKehadiran === undefined && payload.rerataSesiHadir !== undefined) {
      resolvedPersenKehadiran = payload.rerataSesiHadir != null
        ? Math.round((payload.rerataSesiHadir / targetSesi) * 1000) / 10
        : null;
    }

    const calc = calculateRaporFull(
      {
        nilaiKuesioner: payload.nilaiKuesioner,
        totalResponden: payload.totalResponden,
        targetResponden: payload.targetResponden,
        rerataSesiHadir: payload.rerataSesiHadir,
        persenKehadiran: resolvedPersenKehadiran,
        persenKonten: payload.persenKonten,
        jumlahPenelitian: payload.jumlahPenelitian,
        jumlahPengabdian: payload.jumlahPengabdian,
      },
      config
    );

    const existing = await prisma.raporDosen.findUnique({
      where: {
        dosenId_semesterId: {
          dosenId: payload.dosenId,
          semesterId: payload.semesterId,
        },
      },
    });

    const dataToSave = {
      nilaiKuesioner: payload.nilaiKuesioner !== undefined ? payload.nilaiKuesioner : (existing?.nilaiKuesioner ?? null),
      totalResponden: payload.totalResponden !== undefined ? payload.totalResponden : (existing?.totalResponden ?? null),
      targetResponden: payload.targetResponden !== undefined ? payload.targetResponden : (existing?.targetResponden ?? null),
      skorKuesioner: calc.skorKuesioner,
      rerataSesiHadir: payload.rerataSesiHadir !== undefined ? payload.rerataSesiHadir : (existing?.rerataSesiHadir ?? null),
      persenKehadiran: resolvedPersenKehadiran !== undefined ? resolvedPersenKehadiran : (existing?.persenKehadiran ?? null),
      skorKehadiran: calc.skorKehadiran,
      persenKonten: payload.persenKonten !== undefined ? payload.persenKonten : (existing?.persenKonten ?? null),
      skorKonten: calc.skorKonten,
      jumlahPenelitian: payload.jumlahPenelitian !== undefined ? payload.jumlahPenelitian : (existing?.jumlahPenelitian ?? 0),
      skorPenelitian: calc.skorPenelitian,
      jumlahPengabdian: payload.jumlahPengabdian !== undefined ? payload.jumlahPengabdian : (existing?.jumlahPengabdian ?? 0),
      skorPengabdian: calc.skorPengabdian,
      nilaiAkhir: calc.nilaiAkhir,
      predikat: calc.predikat.kode,
      rekomendasiPerbaikan: payload.rekomendasiPerbaikan !== undefined
        ? payload.rekomendasiPerbaikan
        : ((existing?.rekomendasiPerbaikan as any) || []),
      komentarMahasiswa: payload.komentarMahasiswa !== undefined
        ? payload.komentarMahasiswa
        : ((existing?.komentarMahasiswa as any) || []),
      rawKomentarMahasiswa: payload.rawKomentarMahasiswa !== undefined
        ? payload.rawKomentarMahasiswa
        : ((existing?.rawKomentarMahasiswa as any) || undefined),
      responPositifCount: payload.responPositifCount !== undefined ? payload.responPositifCount : (existing?.responPositifCount ?? null),
      responNetralCount: payload.responNetralCount !== undefined ? payload.responNetralCount : (existing?.responNetralCount ?? null),
      responNegatifCount: payload.responNegatifCount !== undefined ? payload.responNegatifCount : (existing?.responNegatifCount ?? null),
      responPositifPct: payload.responPositifPct !== undefined ? payload.responPositifPct : (existing?.responPositifPct ?? null),
      responNetralPct: payload.responNetralPct !== undefined ? payload.responNetralPct : (existing?.responNetralPct ?? null),
      responNegatifPct: payload.responNegatifPct !== undefined ? payload.responNegatifPct : (existing?.responNegatifPct ?? null),
      narasiKesimpulan: payload.narasiKesimpulan !== undefined ? payload.narasiKesimpulan : (existing?.narasiKesimpulan ?? null),
      statusRapor: payload.statusRapor || existing?.statusRapor || "DRAFT",
      totalMatkulOverride: payload.totalMatkulOverride !== undefined ? payload.totalMatkulOverride : (existing?.totalMatkulOverride ?? null),
      totalKelasOverride: payload.totalKelasOverride !== undefined ? payload.totalKelasOverride : (existing?.totalKelasOverride ?? null),
      totalSksOverride: payload.totalSksOverride !== undefined ? payload.totalSksOverride : (existing?.totalSksOverride ?? null),
      catatanQau: payload.catatanQau !== undefined ? payload.catatanQau : (existing?.catatanQau ?? null),
      sumberImport: payload.sumberImport !== undefined ? payload.sumberImport : (existing?.sumberImport ?? null),
    };

    const saved = await prisma.raporDosen.upsert({
      where: {
        dosenId_semesterId: {
          dosenId: payload.dosenId,
          semesterId: payload.semesterId,
        },
      },
      create: {
        dosenId: payload.dosenId,
        semesterId: payload.semesterId,
        ...dataToSave,
      },
      update: dataToSave,
    });

    safeRevalidatePath("/laporan/rapor-dosen");
    safeRevalidatePath(`/laporan/rapor-dosen/${payload.dosenId}`);
    return { success: true, data: saved };
  } catch (error: any) {
    console.error("Error saveRaporDosen:", error);
    return { success: false, error: error.message || "Gagal menyimpan rapor dosen" };
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// 6. SINKRONISASI OTOMATIS DARI MONITORING CDU KE RAPOR DOSEN
// ─────────────────────────────────────────────────────────────────────────────

export async function syncLecturerFromMonitoring(
  dosenId: string,
  semesterId: string
): Promise<{ success: boolean; data?: any; error?: string }> {
  try {
    await requireAdminOrSuper();

    const stats = await getLecturerMonitoringStats(dosenId, semesterId);
    const existing = await prisma.raporDosen.findUnique({
      where: {
        dosenId_semesterId: { dosenId, semesterId },
      },
    });

    // Guard Semester Lampau: Jika dosen tidak memiliki kelas riil di semester ini
    // namun memiliki data override lampau (arsip), jangan timpa data kehadiran & konten dengan 0!
    if (stats.totalKelas === 0 && (existing?.totalKelasOverride || existing?.totalMatkulOverride)) {
      return {
        success: false,
        error: "Data semester lampau bersifat arsip tetap dari rekap Excel dan tidak dapat disinkronkan dari kelas monitoring aktif.",
      };
    }

    const savedRes = await saveRaporDosen({
      dosenId,
      semesterId,
      nilaiKuesioner: existing?.nilaiKuesioner ?? null,
      totalResponden: existing?.totalResponden ?? null,
      targetResponden: existing?.targetResponden ?? null,
      rerataSesiHadir: stats.rerataSesiHadir,
      persenKehadiran: stats.persenKehadiran,
      persenKonten: stats.persenKonten,
      jumlahPenelitian: existing?.jumlahPenelitian ?? 0,
      jumlahPengabdian: existing?.jumlahPengabdian ?? 0,
      rekomendasiPerbaikan: (existing?.rekomendasiPerbaikan as string[]) || [],
      komentarMahasiswa: (existing?.komentarMahasiswa as string[]) || [],
      responPositifCount: existing?.responPositifCount,
      responNetralCount: existing?.responNetralCount,
      responNegatifCount: existing?.responNegatifCount,
      responPositifPct: existing?.responPositifPct,
      responNetralPct: existing?.responNetralPct,
      responNegatifPct: existing?.responNegatifPct,
      narasiKesimpulan: existing?.narasiKesimpulan,
      statusRapor: existing?.statusRapor as any || "DRAFT",
      catatanQau: existing?.catatanQau,
      sumberImport: existing?.sumberImport,
    });

    if (!savedRes.success) return savedRes;

    return {
      success: true,
      data: {
        ...savedRes.data,
        stats,
      },
    };
  } catch (error: any) {
    console.error("Error syncLecturerFromMonitoring:", error);
    return { success: false, error: error.message || "Gagal sinkronisasi data monitoring" };
  }
}

export async function syncAllLecturersFromMonitoring(
  semesterId: string
): Promise<{ success: boolean; count?: number; error?: string }> {
  try {
    await requireAdminOrSuper();

    // 1. Ambil konfigurasi rapor (bobot, target sesi) 1x di awal
    const config = await getRaporConfig(semesterId);

    // 2. Ambil seluruh kelas di semester ini beserta sesi (proyeksi ramping) dalam 1 bulk query
    const allClasses = await prisma.kelas.findMany({
      where: { semesterId },
      select: {
        id: true,
        kodeKelas: true,
        modePembelajaran: true,
        dosenId: true,
        dosen2Id: true,
        monitoringSesi: {
          select: {
            nomorSesi: true,
            kehadiran: true,
            lectureNote: true,
            slide: true,
            video: true,
            conference: true,
            tugas: true,
            kuis: true,
          },
          orderBy: { nomorSesi: "asc" },
        },
      },
    });

    const distinctDosenIds = new Set<string>();
    allClasses.forEach((c) => {
      if (c.dosenId) distinctDosenIds.add(c.dosenId);
      if (c.dosen2Id) distinctDosenIds.add(c.dosen2Id);
    });

    if (distinctDosenIds.size === 0) {
      return { success: true, count: 0 };
    }

    // 3. Deteksi duplicate records (Twin Dosen) berdasarkan NIDN/NIP yang identik secara massal
    const dosens = await prisma.dosen.findMany({
      where: { id: { in: Array.from(distinctDosenIds) } },
      select: { id: true, nidn: true, nip: true },
    });

    const cleanNidns = new Set<string>();
    const cleanNips = new Set<string>();
    const lecturerTwinIdsMap = new Map<string, Set<string>>();

    dosens.forEach((d) => {
      lecturerTwinIdsMap.set(d.id, new Set([d.id]));
      const nidn = d.nidn?.trim();
      const nip = d.nip?.trim();
      if (nidn) cleanNidns.add(nidn);
      if (nip) cleanNips.add(nip);
    });

    const orConditions: Array<{ nidn: string } | { nip: string }> = [];
    cleanNidns.forEach((nidn) => orConditions.push({ nidn }));
    cleanNips.forEach((nip) => orConditions.push({ nip }));

    if (orConditions.length > 0) {
      const duplicateRecords = await prisma.dosen.findMany({
        where: { OR: orConditions },
        select: { id: true, nidn: true, nip: true },
      });

      for (const d of dosens) {
        const dNidn = d.nidn?.trim();
        const dNip = d.nip?.trim();
        const set = lecturerTwinIdsMap.get(d.id)!;
        for (const dup of duplicateRecords) {
          const dupNidn = dup.nidn?.trim();
          const dupNip = dup.nip?.trim();
          if ((dNidn && dupNidn && dNidn === dupNidn) || (dNip && dupNip && dNip === dupNip)) {
            set.add(dup.id);
          }
        }
      }
    }

    // 4. Ambil seluruh record RaporDosen yang ada untuk seluruh dosen ini dalam 1 bulk query
    const existingRapors = await prisma.raporDosen.findMany({
      where: {
        semesterId,
        dosenId: { in: Array.from(distinctDosenIds) },
      },
    });

    const existingRaporMap = new Map<string, (typeof existingRapors)[0]>();
    existingRapors.forEach((r) => existingRaporMap.set(r.dosenId, r));

    // 5. Pre-calculate ringkasan setiap kelas di memori (0 ms CPU)
    type SesiSummary = ReturnType<typeof calculateClassSummary>;
    const classSummaryMap = new Map<string, SesiSummary>();
    for (const k of allClasses) {
      const summary = calculateClassSummary(
        k.monitoringSesi.map((s) => ({
          nomorSesi: s.nomorSesi,
          kehadiran: s.kehadiran,
          lectureNote: s.lectureNote,
          slide: s.slide,
          video: s.video,
          conference: s.conference,
          tugas: s.tugas,
          kuis: s.kuis,
        })),
        k.modePembelajaran as any
      );
      classSummaryMap.set(k.id, summary);
    }

    // 6. Indeks kelas berdasarkan ID dosen untuk pencarian O(1)
    const classesByLecturer = new Map<string, typeof allClasses>();
    for (const k of allClasses) {
      if (k.dosenId) {
        if (!classesByLecturer.has(k.dosenId)) classesByLecturer.set(k.dosenId, []);
        classesByLecturer.get(k.dosenId)!.push(k);
      }
      if (k.dosen2Id && k.dosen2Id !== k.dosenId) {
        if (!classesByLecturer.has(k.dosen2Id)) classesByLecturer.set(k.dosen2Id, []);
        classesByLecturer.get(k.dosen2Id)!.push(k);
      }
    }

    // 7. Agregasi metrik di memori & susun payload upsert
    const upsertPayloads: Array<{
      dosenId: string;
      semesterId: string;
      dataToSave: any;
    }> = [];

    for (const dId of distinctDosenIds) {
      const twinIds = lecturerTwinIdsMap.get(dId) || new Set([dId]);

      // Kumpulkan seluruh kelas dosen ini (termasuk kelas tandem dan twin dosen)
      const lecturerClasses: typeof allClasses = [];
      const seenClsIds = new Set<string>();

      for (const tid of twinIds) {
        const clsList = classesByLecturer.get(tid);
        if (clsList) {
          for (const c of clsList) {
            if (!seenClsIds.has(c.id)) {
              seenClsIds.add(c.id);
              lecturerClasses.push(c);
            }
          }
        }
      }

      let totalHadirSemua = 0;
      let totalPersenKonten = 0;
      let regularClassCount = 0;

      for (const k of lecturerClasses) {
        const summary = classSummaryMap.get(k.id)!;
        totalHadirSemua += summary.totalHadir;
        if (k.modePembelajaran !== "BIMBINGAN") {
          totalPersenKonten += summary.persenKonten;
          regularClassCount++;
        }
      }

      const totalKelas = lecturerClasses.length;
      const rerataSesiHadir = totalKelas > 0 ? Math.round((totalHadirSemua / totalKelas) * 10) / 10 : 0;
      const persenKehadiran = totalKelas > 0 ? Math.round((rerataSesiHadir / 16) * 1000) / 10 : 0;
      const persenKonten =
        regularClassCount > 0
          ? Math.round((totalPersenKonten / regularClassCount) * 10) / 10
          : totalKelas > 0
          ? 100
          : 0;

      const existing = existingRaporMap.get(dId);

      // Guard Semester Lampau: Jangan timpa arsip tetap dengan 0
      if (totalKelas === 0 && (existing?.totalKelasOverride || existing?.totalMatkulOverride)) {
        continue;
      }

      const calc = calculateRaporFull(
        {
          nilaiKuesioner: existing?.nilaiKuesioner ?? null,
          totalResponden: existing?.totalResponden ?? null,
          targetResponden: existing?.targetResponden ?? null,
          rerataSesiHadir,
          persenKehadiran,
          persenKonten,
          jumlahPenelitian: existing?.jumlahPenelitian ?? 0,
          jumlahPengabdian: existing?.jumlahPengabdian ?? 0,
        },
        config
      );

      const dataToSave = {
        nilaiKuesioner: existing?.nilaiKuesioner ?? null,
        totalResponden: existing?.totalResponden ?? null,
        targetResponden: existing?.targetResponden ?? null,
        skorKuesioner: calc.skorKuesioner,
        rerataSesiHadir,
        persenKehadiran,
        skorKehadiran: calc.skorKehadiran,
        persenKonten,
        skorKonten: calc.skorKonten,
        jumlahPenelitian: existing?.jumlahPenelitian ?? 0,
        skorPenelitian: calc.skorPenelitian,
        jumlahPengabdian: existing?.jumlahPengabdian ?? 0,
        skorPengabdian: calc.skorPengabdian,
        nilaiAkhir: calc.nilaiAkhir,
        predikat: calc.predikat.kode,
        rekomendasiPerbaikan: (existing?.rekomendasiPerbaikan as any) || [],
        komentarMahasiswa: (existing?.komentarMahasiswa as any) || [],
        rawKomentarMahasiswa: (existing?.rawKomentarMahasiswa as any) || undefined,
        responPositifCount: existing?.responPositifCount ?? null,
        responNetralCount: existing?.responNetralCount ?? null,
        responNegatifCount: existing?.responNegatifCount ?? null,
        responPositifPct: existing?.responPositifPct ?? null,
        responNetralPct: existing?.responNetralPct ?? null,
        responNegatifPct: existing?.responNegatifPct ?? null,
        narasiKesimpulan: existing?.narasiKesimpulan ?? null,
        statusRapor: existing?.statusRapor || "DRAFT",
        totalMatkulOverride: existing?.totalMatkulOverride ?? null,
        totalKelasOverride: existing?.totalKelasOverride ?? null,
        totalSksOverride: existing?.totalSksOverride ?? null,
        catatanQau: existing?.catatanQau ?? null,
        sumberImport: existing?.sumberImport ?? null,
      };

      upsertPayloads.push({
        dosenId: dId,
        semesterId,
        dataToSave,
      });
    }

    // 8. Eksekusi batch write dengan bounded concurrency (chunks of 15 parallel upserts)
    const BATCH_SIZE = 15;
    for (let i = 0; i < upsertPayloads.length; i += BATCH_SIZE) {
      const chunk = upsertPayloads.slice(i, i + BATCH_SIZE);
      await Promise.all(
        chunk.map((item) =>
          prisma.raporDosen.upsert({
            where: {
              dosenId_semesterId: {
                dosenId: item.dosenId,
                semesterId: item.semesterId,
              },
            },
            create: {
              dosenId: item.dosenId,
              semesterId: item.semesterId,
              ...item.dataToSave,
            },
            update: item.dataToSave,
          })
        )
      );
    }

    // 9. Revalidasi cache Next.js 1x saja di akhir
    safeRevalidatePath("/laporan/rapor-dosen");
    return { success: true, count: upsertPayloads.length };
  } catch (error: any) {
    console.error("Error syncAllLecturersFromMonitoring:", error);
    return { success: false, error: error.message || "Gagal sinkronisasi seluruh dosen" };
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// 7. IMPORT FILE SIAKAD ANGKET (.XLS / HTML / XLSX)
// ─────────────────────────────────────────────────────────────────────────────

export interface SiakadPreviewData {
  dosen: {
    id: string;
    nama: string;
    nip: string | null;
    prodi: string;
  };
  semesterInfo: {
    id: string;
    label: string;
    tahunAkademik: string;
    periode: string;
  };
  filePeriode: string;
  isSemesterMismatch: boolean;
  semesterMismatchMessage?: string;
  parsedData: SiakadAngketParsedData;
  cduStats: {
    rerataSesiHadir: number;
    persenKehadiran: number;
    persenKonten: number;
    totalKelas: number;
  };
  nilaiKuesioner: number;
  totalResponden: number;
  rekomendasiPerbaikan: string[];
  komentarMahasiswa: string[];
  rawKomentarMahasiswa: string[];
  aiAnalysis?: GeminiRaporAnalysisResult;
  narasiKesimpulan: string;
  fileName: string;
}

export interface SaveSiakadImportPayload {
  dosenId: string;
  semesterId: string;
  nipFromSiakad?: string;
  nilaiKuesioner: number;
  totalResponden: number;
  komentarMahasiswa: string[];
  rawKomentarMahasiswa: string[];
  rekomendasiPerbaikan: string[];
  narasiKesimpulan?: string;
  aiAnalysis?: GeminiRaporAnalysisResult;
  sumberImport?: string;
}

/**
 * LANGKAH 1: PREVIEW (In-Memory Parsing & Analisis AI tanpa simpan ke database)
 */
export async function previewSiakadAngketAction(
  formData: FormData,
  semesterId: string,
  autoRunGemini: boolean = true
): Promise<{ success: boolean; data?: SiakadPreviewData; error?: string }> {
  try {
    const session = await requireAdminOrSuper();

    const file = formData.get("file") as File;
    if (!file) {
      return { success: false, error: "File SIAKAD tidak ditemukan pada form upload" };
    }
    if (file.size > 10 * 1024 * 1024) {
      return { success: false, error: "Ukuran file SIAKAD maksimal 10MB" };
    }
    if (autoRunGemini) {
      const rl = checkRateLimit(`gemini:${session.user.id}`, 30, 60 * 1000);
      if (!rl.allowed) {
        return {
          success: false,
          error: `Terlalu banyak permintaan analisis AI. Silakan coba lagi dalam ${rl.retryAfterSeconds} detik.`,
        };
      }
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    const parsed = parseSiakadAngket(buffer);

    if (!parsed.namaDosen && !parsed.nip) {
      return {
        success: false,
        error: "Format file tidak valid. Header Nama Dosen atau NIP tidak dapat ditemukan dalam file.",
      };
    }

    // 1. Cari Dosen di Database Master
    let matchedDosen: any = null;

    // Prioritas 1: Pencarian Berdasarkan NIP
    if (parsed.nip && parsed.nip.trim().length > 0) {
      const cleanNip = parsed.nip.trim();
      matchedDosen = await prisma.dosen.findFirst({
        where: { nip: cleanNip },
        include: { prodi: true },
      });
    }

    // Prioritas 2: Pencarian Berdasarkan Nama (Fuzzy Match / Case Insensitive)
    if (!matchedDosen && parsed.namaDosen) {
      const cleanParsedName = parsed.namaDosen.replace(/[^a-zA-Z\s]/g, "").trim().toLowerCase();

      matchedDosen = await prisma.dosen.findFirst({
        where: {
          nama: { contains: parsed.namaDosen.trim(), mode: "insensitive" },
        },
        include: { prodi: true },
      });

      if (!matchedDosen) {
        const allDosens = await prisma.dosen.findMany({ include: { prodi: true } });
        matchedDosen = allDosens.find((d) => {
          const dClean = d.nama.replace(/[^a-zA-Z\s]/g, "").trim().toLowerCase();
          return dClean.includes(cleanParsedName) || cleanParsedName.includes(dClean);
        });
      }
    }

    if (!matchedDosen) {
      return {
        success: false,
        error: `Dosen '${parsed.namaDosen}' (NIP: ${parsed.nip || "-"}) belum terdaftar di Master Dosen. Silakan daftarkan NIP dosen terlebih dahulu di menu Master Dosen.`,
      };
    }

    // 2. Dapatkan informasi Semester aktif/tujuan
    const semester = await prisma.semester.findUnique({
      where: { id: semesterId },
    });

    if (!semester) {
      return { success: false, error: "Semester tujuan tidak ditemukan di sistem." };
    }

    const portalSemesterLabel = `${semester.tahunAkademik} ${semester.periode}`;
    const filePeriode = parsed.periode?.trim() || "";

    // Deteksi Ketidakcocokan Semester
    const normFile = filePeriode.toLowerCase().replace(/[^a-z0-9]/g, "");
    const normPortal = portalSemesterLabel.toLowerCase().replace(/[^a-z0-9]/g, "");
    const isSemesterMismatch = Boolean(
      normFile && normPortal && !normFile.includes(normPortal) && !normPortal.includes(normFile)
    );
    const semesterMismatchMessage = isSemesterMismatch
      ? `Berkas SIAKAD terdata untuk periode "${filePeriode}", sedangkan semester pelaporan yang aktif di portal adalah "${portalSemesterLabel}".`
      : undefined;

    // 3. Ambil statistik CDU monitoring
    const stats = await getLecturerMonitoringStats(matchedDosen.id, semesterId);
    const existingRapor = await prisma.raporDosen.findUnique({
      where: {
        dosenId_semesterId: {
          dosenId: matchedDosen.id,
          semesterId,
        },
      },
    });

    // 4. Susun masukan kritik & saran mahasiswa (Tabel 12 diprioritaskan)
    const kritikSaranTexts = parsed.komentarList
      .filter((k) => k.tipe === "KRITIK_SARAN")
      .map((k) => k.teks);
    const otherComments = parsed.komentarList
      .filter((k) => k.tipe !== "KRITIK_SARAN")
      .map((k) => k.teks);

    const initialKomentar = [...kritikSaranTexts, ...otherComments].slice(0, 5);
    const meaningfulComments = [...kritikSaranTexts, ...otherComments];

    const rekomendasiPerbaikan = parsed.rekomendasiPerbaikanTexts && parsed.rekomendasiPerbaikanTexts.length > 0
      ? parsed.rekomendasiPerbaikanTexts.map((q, i) => `P${i + 1}: ${q}`)
      : ((existingRapor?.rekomendasiPerbaikan as string[]) || []);

    // 5. Jalankan AI Gemini jika diaktifkan (In-Memory Preview tanpa simpan ke DB)
    let aiResult: GeminiRaporAnalysisResult | undefined;
    let finalKomentar = initialKomentar;
    let narasiKesimpulan = existingRapor?.narasiKesimpulan || "Belum ada narasi evaluasi.";

    if (autoRunGemini && meaningfulComments.length > 0) {
      try {
        aiResult = await analyzeRaporWithGemini({
          namaDosen: matchedDosen.nama,
          nip: matchedDosen.nip || parsed.nip,
          prodiNama: matchedDosen.prodi.nama,
          semesterTahun: semester.tahunAkademik,
          semesterPeriode: semester.periode,
          nilaiKuesioner: parsed.nilaiRataRata,
          totalResponden: parsed.totalResponden,
          rerataSesiHadir: stats.totalKelas > 0 ? stats.rerataSesiHadir : (existingRapor?.rerataSesiHadir ?? null),
          persenKehadiran: stats.totalKelas > 0 ? stats.persenKehadiran : (existingRapor?.persenKehadiran ?? null),
          persenKonten: stats.totalKelas > 0 ? stats.persenKonten : (existingRapor?.persenKonten ?? null),
          jumlahPenelitian: existingRapor?.jumlahPenelitian || 0,
          jumlahPengabdian: existingRapor?.jumlahPengabdian || 0,
          lowestQuestions: parsed.lowestQuestions,
          rekomendasiPerbaikanTexts: parsed.rekomendasiPerbaikanTexts,
          rawComments: meaningfulComments,
        });

        if (aiResult?.komentarTerpilih && aiResult.komentarTerpilih.length > 0) {
          finalKomentar = aiResult.komentarTerpilih;
        }
        if (aiResult?.narasiKesimpulan) {
          narasiKesimpulan = aiResult.narasiKesimpulan;
        }
      } catch (aiErr) {
        console.warn("Gagal menjalankan preview Gemini:", aiErr);
      }
    }

    return {
      success: true,
      data: {
        dosen: {
          id: matchedDosen.id,
          nama: matchedDosen.nama,
          nip: matchedDosen.nip || parsed.nip || null,
          prodi: matchedDosen.prodi.nama,
        },
        semesterInfo: {
          id: semester.id,
          label: portalSemesterLabel,
          tahunAkademik: semester.tahunAkademik,
          periode: semester.periode,
        },
        filePeriode,
        isSemesterMismatch,
        semesterMismatchMessage,
        parsedData: parsed,
        cduStats: {
          rerataSesiHadir: stats.rerataSesiHadir,
          persenKehadiran: stats.persenKehadiran,
          persenKonten: stats.persenKonten,
          totalKelas: stats.totalKelas,
        },
        nilaiKuesioner: parsed.nilaiRataRata,
        totalResponden: parsed.totalResponden,
        rekomendasiPerbaikan,
        komentarMahasiswa: finalKomentar,
        rawKomentarMahasiswa: meaningfulComments,
        aiAnalysis: aiResult,
        narasiKesimpulan,
        fileName: file.name,
      },
    };
  } catch (error: any) {
    console.error("Error previewSiakadAngketAction:", error);
    return { success: false, error: error.message || "Gagal memproses file angket SIAKAD" };
  }
}

/**
 * LANGKAH 2: SIMPAN DATA KE DATABASE (Setelah User meninjau dan klik Simpan)
 */
export async function saveSiakadImportAction(
  payload: SaveSiakadImportPayload
): Promise<{ success: boolean; data?: any; error?: string }> {
  try {
    await requireAdminOrSuper();

    if (!payload.dosenId || !payload.semesterId) {
      return { success: false, error: "Dosen ID dan Semester ID wajib disertakan" };
    }

    // 1. Simpan NIP dosen ke master dosen jika di master masih kosong
    if (payload.nipFromSiakad && payload.nipFromSiakad.trim().length > 0) {
      try {
        const d = await prisma.dosen.findUnique({
          where: { id: payload.dosenId },
          select: { nip: true },
        });
        if (!d?.nip) {
          await prisma.dosen.update({
            where: { id: payload.dosenId },
            data: { nip: payload.nipFromSiakad.trim() },
          });
        }
      } catch (nipErr) {
        console.warn("Gagal update NIP dosen saat save:", nipErr);
      }
    }

    // 2. Ambil data monitoring & rapor yang sudah ada
    const stats = await getLecturerMonitoringStats(payload.dosenId, payload.semesterId);
    const existingRapor = await prisma.raporDosen.findUnique({
      where: {
        dosenId_semesterId: {
          dosenId: payload.dosenId,
          semesterId: payload.semesterId,
        },
      },
    });

    const sentimen = payload.aiAnalysis?.analisisSentimen;

    // 3. Simpan rapor via saveRaporDosen
    const saveRes = await saveRaporDosen({
      dosenId: payload.dosenId,
      semesterId: payload.semesterId,
      nilaiKuesioner: payload.nilaiKuesioner,
      totalResponden: payload.totalResponden,
      targetResponden: null,
      rerataSesiHadir: stats.totalKelas > 0 ? stats.rerataSesiHadir : (existingRapor?.rerataSesiHadir ?? null),
      persenKehadiran: stats.totalKelas > 0 ? stats.persenKehadiran : (existingRapor?.persenKehadiran ?? null),
      persenKonten: stats.totalKelas > 0 ? stats.persenKonten : (existingRapor?.persenKonten ?? null),
      jumlahPenelitian: existingRapor?.jumlahPenelitian || 0,
      jumlahPengabdian: existingRapor?.jumlahPengabdian || 0,
      rawKomentarMahasiswa: payload.rawKomentarMahasiswa,
      komentarMahasiswa: payload.komentarMahasiswa,
      rekomendasiPerbaikan: payload.rekomendasiPerbaikan,
      responPositifCount: sentimen?.positifCount ?? existingRapor?.responPositifCount ?? null,
      responNetralCount: sentimen?.netralCount ?? existingRapor?.responNetralCount ?? null,
      responNegatifCount: sentimen?.negatifCount ?? existingRapor?.responNegatifCount ?? null,
      responPositifPct: sentimen?.positifPct ?? existingRapor?.responPositifPct ?? null,
      responNetralPct: sentimen?.netralPct ?? existingRapor?.responNetralPct ?? null,
      responNegatifPct: sentimen?.negatifPct ?? existingRapor?.responNegatifPct ?? null,
      narasiKesimpulan: payload.narasiKesimpulan || existingRapor?.narasiKesimpulan || null,
      sumberImport: payload.sumberImport || "Import SIAKAD",
      statusRapor: (existingRapor?.statusRapor as any) || "DRAFT",
    });

    if (!saveRes.success) {
      return { success: false, error: saveRes.error || "Gagal menyimpan rapor ke database" };
    }

    safeRevalidatePath("/laporan/rapor-dosen");
    safeRevalidatePath(`/laporan/rapor-dosen/${payload.dosenId}`);

    return {
      success: true,
      data: saveRes.data,
    };
  } catch (error: any) {
    console.error("Error saveSiakadImportAction:", error);
    return { success: false, error: error.message || "Gagal menyimpan rapor kuesioner SIAKAD" };
  }
}

export interface ImportSiakadAngketResult {
  matched: boolean;
  dosen?: {
    id: string;
    nama: string;
    nip: string | null;
    prodi: string;
  };
  parsedData: SiakadAngketParsedData;
  rapor?: any;
  aiAnalysis?: GeminiRaporAnalysisResult;
  message: string;
}

export async function importSiakadAngketAction(
  formData: FormData,
  semesterId: string,
  autoRunGemini: boolean = false
): Promise<{ success: boolean; data?: ImportSiakadAngketResult; error?: string }> {
  try {
    await requireAdminOrSuper();
    const previewRes = await previewSiakadAngketAction(formData, semesterId, autoRunGemini);
    if (!previewRes.success || !previewRes.data) {
      return { success: false, error: previewRes.error || "Gagal memproses file angket SIAKAD" };
    }

    const prev = previewRes.data;
    const saveRes = await saveSiakadImportAction({
      dosenId: prev.dosen.id,
      semesterId,
      nipFromSiakad: prev.parsedData.nip,
      nilaiKuesioner: prev.nilaiKuesioner,
      totalResponden: prev.totalResponden,
      komentarMahasiswa: prev.komentarMahasiswa,
      rawKomentarMahasiswa: prev.rawKomentarMahasiswa,
      rekomendasiPerbaikan: prev.rekomendasiPerbaikan,
      narasiKesimpulan: prev.narasiKesimpulan,
      aiAnalysis: prev.aiAnalysis,
      sumberImport: prev.fileName,
    });

    if (!saveRes.success) {
      return { success: false, error: saveRes.error || "Gagal menyimpan data rapor ke database" };
    }

    return {
      success: true,
      data: {
        matched: true,
        dosen: prev.dosen,
        parsedData: prev.parsedData,
        rapor: saveRes.data,
        aiAnalysis: prev.aiAnalysis,
        message: `Kuesioner SIAKAD berhasil diimpor untuk ${prev.dosen.nama}. Nilai Rata-rata: ${prev.nilaiKuesioner}, Total Responden: ${prev.totalResponden}, Komentar Mahasiswa: ${prev.rawKomentarMahasiswa.length}.${prev.aiAnalysis ? " Analisis AI Gemini selesai." : ""}`,
      },
    };
  } catch (error: any) {
    console.error("Error importSiakadAngketAction:", error);
    return { success: false, error: error.message || "Gagal mengimpor file angket SIAKAD" };
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// 8. ANALISIS AI GEMINI (K1-K5, P1-P5, SENTIMEN & KESIMPULAN)
// ─────────────────────────────────────────────────────────────────────────────

export async function analyzeRaporWithGeminiAction(
  dosenId: string,
  semesterId: string,
  lowestQuestions?: Array<{ no: number; pertanyaan: string; rataRata: number }>,
  rekomendasiPerbaikanTexts?: string[]
): Promise<{ success: boolean; data?: GeminiRaporAnalysisResult; error?: string }> {
  try {
    const session = await requireAdminOrSuper();
    const rl = checkRateLimit(`gemini:${session.user.id}`, 30, 60 * 1000);
    if (!rl.allowed) {
      return {
        success: false,
        error: `Terlalu banyak permintaan analisis AI. Coba lagi dalam ${rl.retryAfterSeconds} detik.`,
      };
    }

    const dosen = await prisma.dosen.findUnique({
      where: { id: dosenId },
      include: { prodi: true },
    });

    if (!dosen) {
      return { success: false, error: "Dosen tidak ditemukan" };
    }

    const semester = await prisma.semester.findUnique({
      where: { id: semesterId },
    });

    if (!semester) {
      return { success: false, error: "Semester tidak ditemukan" };
    }

    const rapor = await prisma.raporDosen.findUnique({
      where: {
        dosenId_semesterId: { dosenId, semesterId },
      },
    });

    if (!rapor) {
      return {
        success: false,
        error: "Data rapor dosen belum dibuat. Silakan impor kuesioner SIAKAD terlebih dahulu.",
      };
    }

    // Prioritaskan arsip komentar mentah lengkap jika ada, fallback ke komentar tersimpan
    const rawComments: string[] = (
      Array.isArray(rapor.rawKomentarMahasiswa) && (rapor.rawKomentarMahasiswa as string[]).length > 0
        ? (rapor.rawKomentarMahasiswa as string[])
        : Array.isArray(rapor.komentarMahasiswa)
        ? (rapor.komentarMahasiswa as string[])
        : []
    );

    if (rawComments.length === 0) {
      return {
        success: false,
        error: "Tidak ada komentar mahasiswa yang dapat dianalisis pada rapor ini.",
      };
    }

    const existingRecs: string[] = Array.isArray(rapor.rekomendasiPerbaikan)
      ? (rapor.rekomendasiPerbaikan as string[])
      : [];
    const resolvedRecs = (rekomendasiPerbaikanTexts && rekomendasiPerbaikanTexts.length > 0)
      ? rekomendasiPerbaikanTexts
      : existingRecs.map((r) => r.replace(/^P\d+:\s*/i, "").trim());

    const analysis = await analyzeRaporWithGemini({
      namaDosen: dosen.nama,
      nip: dosen.nip,
      prodiNama: dosen.prodi.nama,
      semesterTahun: semester.tahunAkademik,
      semesterPeriode: semester.periode,
      nilaiKuesioner: rapor.nilaiKuesioner,
      totalResponden: rapor.totalResponden,
      rerataSesiHadir: rapor.rerataSesiHadir,
      persenKehadiran: rapor.persenKehadiran,
      persenKonten: rapor.persenKonten,
      jumlahPenelitian: rapor.jumlahPenelitian,
      jumlahPengabdian: rapor.jumlahPengabdian,
      nilaiAkhir: rapor.nilaiAkhir,
      predikat: rapor.predikat,
      lowestQuestions,
      rekomendasiPerbaikanTexts: resolvedRecs,
      rawComments,
    });

    // Simpan hasil analisis Gemini ke database
    await prisma.raporDosen.update({
      where: { id: rapor.id },
      data: {
        komentarMahasiswa: analysis.komentarTerpilih,
        rekomendasiPerbaikan: analysis.rekomendasiPerbaikan,
        responPositifCount: analysis.analisisSentimen.positifCount,
        responNetralCount: analysis.analisisSentimen.netralCount,
        responNegatifCount: analysis.analisisSentimen.negatifCount,
        responPositifPct: analysis.analisisSentimen.positifPct,
        responNetralPct: analysis.analisisSentimen.netralPct,
        responNegatifPct: analysis.analisisSentimen.negatifPct,
        narasiKesimpulan: analysis.narasiKesimpulan,
      },
    });

    safeRevalidatePath("/laporan/rapor-dosen");
    return { success: true, data: analysis };
  } catch (error: any) {
    console.error("Error analyzeRaporWithGeminiAction:", error);
    return { success: false, error: error.message || "Gagal menganalisis rapor dengan Gemini" };
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// 8. DELETE RAPOR DOSEN
// ─────────────────────────────────────────────────────────────────────────────

export async function deleteRaporDosen(
  dosenId: string,
  semesterId: string
): Promise<{ success: boolean; error?: string }> {
  try {
    await requireAdminOrSuper();

    await prisma.raporDosen.delete({
      where: {
        dosenId_semesterId: { dosenId, semesterId },
      },
    });
    safeRevalidatePath("/laporan/rapor-dosen");
    return { success: true };
  } catch (error: any) {
    console.error("Error deleteRaporDosen:", error);
    return { success: false, error: error.message || "Gagal menghapus rapor dosen" };
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// 9. BATCH UPDATE STATUS RAPOR
// ─────────────────────────────────────────────────────────────────────────────

export async function batchUpdateStatusRapor(
  dosenIds: string[],
  semesterId: string,
  status: "DRAFT" | "FINAL"
): Promise<{ success: boolean; count?: number; error?: string }> {
  try {
    await requireAdminOrSuper();

    if (!Array.isArray(dosenIds) || dosenIds.length === 0 || dosenIds.length > 500) {
      return { success: false, error: "Daftar dosen tidak valid (maksimal 500 per batch)." };
    }

    const updated = await prisma.raporDosen.updateMany({
      where: {
        semesterId,
        dosenId: { in: dosenIds },
      },
      data: {
        statusRapor: status,
      },
    });

    safeRevalidatePath("/laporan/rapor-dosen");
    return { success: true, count: updated.count };
  } catch (error: any) {
    console.error("Error batchUpdateStatusRapor:", error);
    return { success: false, error: error.message || "Gagal mengubah status batch" };
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// 10. SEND RAPOR DOSEN VIA EMAIL
// ─────────────────────────────────────────────────────────────────────────────

export async function sendRaporDosenEmailAction(payload: {
  dosenId: string;
  semesterId: string;
  pdfBase64: string;
  pdfFilename: string;
}): Promise<{ success: boolean; message?: string; error?: string }> {
  try {
    const session = await requireAdminOrSuper();

    const rl = checkRateLimit(`email:${session.user.id}`, 150, 5 * 60 * 1000);
    if (!rl.allowed) {
      return {
        success: false,
        error: `Batas pengiriman email sementara tercapai. Silakan tunggu ${rl.retryAfterSeconds} detik.`,
      };
    }

    if (
      !payload?.pdfBase64 ||
      typeof payload.pdfBase64 !== "string" ||
      payload.pdfBase64.length > 15 * 1024 * 1024
    ) {
      return { success: false, error: "Lampiran PDF rapor tidak valid atau terlalu besar (maksimal 10MB)." };
    }

    const dosen = await prisma.dosen.findUnique({
      where: { id: payload.dosenId },
      include: { prodi: true },
    });

    if (!dosen) {
      return { success: false, error: "Data dosen tidak ditemukan." };
    }

    if (!dosen.email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(dosen.email.trim())) {
      return {
        success: false,
        error: "Email belum diisi atau formatnya tidak valid pada Data Dosen.",
      };
    }

    const semester = await prisma.semester.findUnique({
      where: { id: payload.semesterId },
    });

    if (!semester) {
      return { success: false, error: "Data semester tidak ditemukan." };
    }

    const rapor = await prisma.raporDosen.findUnique({
      where: {
        dosenId_semesterId: {
          dosenId: payload.dosenId,
          semesterId: payload.semesterId,
        },
      },
    });

    // Ambil statistik kelas monitoring & konfigurasi target sesi
    const [stats, config] = await Promise.all([
      getLecturerMonitoringStats(payload.dosenId, payload.semesterId),
      getRaporConfig(payload.semesterId),
    ]);

    const kelasCount = stats.totalKelas > 0 ? stats.totalKelas : (rapor?.totalKelasOverride || 0);
    const targetPerKelas = config?.targetSesi && config.targetSesi > 0 ? config.targetSesi : 16;
    const totalTargetSesi = kelasCount > 0 ? kelasCount * targetPerKelas : 0;
    const totalHadirSesi =
      rapor?.rerataSesiHadir != null && kelasCount > 0
        ? Math.round(rapor.rerataSesiHadir * kelasCount)
        : rapor?.persenKehadiran != null && totalTargetSesi > 0
        ? Math.round((rapor.persenKehadiran / 100) * totalTargetSesi)
        : stats.totalSesiHadirSemua;

    let totalSkorPilar = 0;
    let totalMaxPilar = 0;
    (stats.kelasList || []).forEach((k) => {
      if (k.modePembelajaran !== "BIMBINGAN") {
        totalSkorPilar += k.totalSkor3Pilar || 0;
        totalMaxPilar += k.maxSkor3Pilar || 28;
      }
    });
    if (totalMaxPilar === 0 && (stats.kelasList || []).length > 0) {
      (stats.kelasList || []).forEach((k) => {
        totalSkorPilar += k.totalSkor3Pilar || 0;
        totalMaxPilar += k.maxSkor3Pilar || 28;
      });
    }
    // Fallback semester lampau
    if (totalMaxPilar === 0 && kelasCount > 0) {
      totalMaxPilar = kelasCount * 28;
    }

    if (rapor?.persenKonten != null && totalMaxPilar > 0) {
      totalSkorPilar = Math.round((rapor.persenKonten / 100) * totalMaxPilar);
    }

    const persenKehadiranVal = rapor?.persenKehadiran ?? stats.persenKehadiran;
    const persenKontenVal = rapor?.persenKonten ?? stats.persenKonten;

    const kehadiranStr =
      totalTargetSesi > 0
        ? `${totalHadirSesi} / ${totalTargetSesi} Sesi (${persenKehadiranVal != null ? persenKehadiranVal.toFixed(1) : "0.0"}%)`
        : persenKehadiranVal != null
        ? `${persenKehadiranVal.toFixed(1)}%`
        : "-";

    const kontenStr =
      totalMaxPilar > 0
        ? `${totalSkorPilar} / ${totalMaxPilar} Poin (${persenKontenVal != null ? persenKontenVal.toFixed(1) : "0.0"}%)`
        : persenKontenVal != null
        ? `${persenKontenVal.toFixed(1)}%`
        : "-";

    const predikatObj = determinePredikat(rapor?.nilaiAkhir);
    const predikatStr = rapor?.predikat ? predikatObj.label : "Belum Lengkap";
    const nilaiAkhirStr = rapor?.nilaiAkhir != null ? rapor.nilaiAkhir.toFixed(2) : "-";
    const kuesionerStr =
      rapor?.nilaiKuesioner != null
        ? `${rapor.nilaiKuesioner.toFixed(2)}${
            rapor.totalResponden != null ? ` (${rapor.totalResponden} Responden)` : ""
          }`
        : "-";

    const pdfBuffer = Buffer.from(payload.pdfBase64, "base64");
    if (!isValidPdfBuffer(pdfBuffer)) {
      return {
        success: false,
        error: "Berkas lampiran tidak valid (bukan format dokumen PDF yang sah).",
      };
    }

    const safeFilename = sanitizeContentDispositionFilename(
      payload.pdfFilename || "Rapor_Dosen.pdf",
      "Rapor_Dosen.pdf"
    );

    await sendRaporDosenEmail({
      toEmail: dosen.email.trim(),
      dosenNama: dosen.nama,
      prodiNama: dosen.prodi?.nama || "-",
      tahunAkademik: semester.tahunAkademik,
      periode: semester.periode,
      kehadiranStr,
      kontenStr,
      kuesionerStr,
      nilaiAkhirStr,
      predikatStr,
      pdfBuffer,
      pdfFilename: safeFilename,
    });

    return {
      success: true,
      message: `Email berhasil dikirim ke ${dosen.email.trim()}!`,
    };
  } catch (error: any) {
    return {
      success: false,
      error: sanitizeActionError("rapor.sendRaporDosenEmailAction", error, "Gagal mengirim email rapor dosen."),
    };
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// 8. IMPORT TRIDHARMA (PENELITIAN & PKM)
// ─────────────────────────────────────────────────────────────────────────────

function matchDosenInList(
  allDosens: any[],
  nipNidn?: string | null,
  namaDosen?: string,
  prodi?: string | null
): any | null {
  if (nipNidn && nipNidn.trim().length > 0) {
    const cleanId = nipNidn.trim();
    const found = allDosens.find((d) => d.nip === cleanId || d.nidn === cleanId);
    if (found) return found;
  }

  if (namaDosen && namaDosen.trim().length > 0) {
    const cleanSearchName = namaDosen.replace(/[^a-zA-Z\s]/g, "").trim().toLowerCase();

    let candidates = allDosens.filter((d) => {
      const dClean = d.nama.replace(/[^a-zA-Z\s]/g, "").trim().toLowerCase();
      return dClean === cleanSearchName;
    });

    if (candidates.length === 1) return candidates[0];

    if (candidates.length === 0) {
      candidates = allDosens.filter((d) => {
        const dClean = d.nama.replace(/[^a-zA-Z\s]/g, "").trim().toLowerCase();
        return dClean.includes(cleanSearchName) || cleanSearchName.includes(dClean);
      });
    }

    if (candidates.length === 1) return candidates[0];

    if (candidates.length > 1 && prodi) {
      const cleanProdi = prodi.replace(/[^a-zA-Z0-9]/g, "").toLowerCase();
      const byProdi = candidates.find((c) => {
        const cProdi = (c.prodi?.nama || "").replace(/[^a-zA-Z0-9]/g, "").toLowerCase();
        const cKode = (c.prodi?.kode || "").replace(/[^a-zA-Z0-9]/g, "").toLowerCase();
        return cProdi.includes(cleanProdi) || cleanProdi.includes(cProdi) || cKode === cleanProdi;
      });
      if (byProdi) return byProdi;
      return candidates[0];
    }

    if (candidates.length > 0) return candidates[0];
  }

  return null;
}

export interface PreviewTridharmaResult {
  totalRows: number;
  matchedCount: number;
  unmatchedCount: number;
  items: TridharmaPreviewItem[];
  fileName: string;
}

export async function previewTridharmaImportAction(
  formData: FormData,
  semesterId: string
): Promise<{ success: boolean; data?: PreviewTridharmaResult; error?: string }> {
  try {
    await requireAdminOrSuper();

    const file = formData.get("file") as File;
    if (!file) {
      return { success: false, error: "Berkas Excel tidak ditemukan." };
    }
    if (file.size > 10 * 1024 * 1024) {
      return { success: false, error: "Ukuran file Excel maksimal 10MB." };
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    const parsedRows = parseTridharmaExcelBuffer(buffer);

    const allDosens = await prisma.dosen.findMany({
      include: {
        prodi: true,
        raporDosen: {
          where: { semesterId },
        },
      },
    });

    const items: TridharmaPreviewItem[] = [];
    let matchedCount = 0;
    let unmatchedCount = 0;

    for (const row of parsedRows) {
      const matched = matchDosenInList(allDosens, row.nipNidn, row.namaDosen, row.prodi);
      const isMatched = Boolean(matched);

      if (isMatched) {
        matchedCount++;
        const existingRapor = matched.raporDosen?.[0] || null;
        const penelitianLama = existingRapor?.jumlahPenelitian || 0;
        const pengabdianLama = existingRapor?.jumlahPengabdian || 0;
        const skorPenelitianBaru = calculateScoreTridharma(row.jumlahPenelitian);
        const skorPengabdianBaru = calculateScoreTridharma(row.jumlahPengabdian);

        items.push({
          rowNumber: row.rowNumber,
          dosenId: matched.id,
          dosenNama: matched.nama,
          nipNidn: matched.nip || matched.nidn || row.nipNidn || null,
          prodiNama: matched.prodi?.nama || row.prodi || "-",
          isMatched: true,
          penelitianLama,
          penelitianBaru: row.jumlahPenelitian,
          pengabdianLama,
          pengabdianBaru: row.jumlahPengabdian,
          skorPenelitianBaru,
          skorPengabdianBaru,
        });
      } else {
        unmatchedCount++;
        items.push({
          rowNumber: row.rowNumber,
          dosenId: null,
          dosenNama: row.namaDosen,
          nipNidn: row.nipNidn || null,
          prodiNama: row.prodi || "-",
          isMatched: false,
          penelitianLama: 0,
          penelitianBaru: row.jumlahPenelitian,
          pengabdianLama: 0,
          pengabdianBaru: row.jumlahPengabdian,
          skorPenelitianBaru: calculateScoreTridharma(row.jumlahPenelitian),
          skorPengabdianBaru: calculateScoreTridharma(row.jumlahPengabdian),
        });
      }
    }

    return {
      success: true,
      data: {
        totalRows: parsedRows.length,
        matchedCount,
        unmatchedCount,
        items,
        fileName: file.name,
      },
    };
  } catch (error: any) {
    console.error("Error previewTridharmaImportAction:", error);
    return {
      success: false,
      error: error?.message || "Gagal memproses file Excel Tridharma.",
    };
  }
}

export async function saveTridharmaImportAction(payload: {
  semesterId: string;
  items: Array<{
    dosenId: string;
    jumlahPenelitian: number;
    jumlahPengabdian: number;
  }>;
  fileName?: string;
}): Promise<{ success: boolean; count: number; error?: string }> {
  try {
    await requireAdminOrSuper();

    const config = await getRaporConfig(payload.semesterId);
    let updatedCount = 0;

    for (const item of payload.items) {
      if (!item.dosenId) continue;

      const existing = await prisma.raporDosen.findUnique({
        where: {
          dosenId_semesterId: {
            dosenId: item.dosenId,
            semesterId: payload.semesterId,
          },
        },
      });

      const stats = await getLecturerMonitoringStats(item.dosenId, payload.semesterId);

      const rerataHadir = existing?.rerataSesiHadir ?? (stats.totalKelas > 0 ? stats.rerataSesiHadir : null);
      const persenHadir = existing?.persenKehadiran ?? (stats.totalKelas > 0 ? stats.persenKehadiran : null);
      const persenKont = existing?.persenKonten ?? (stats.totalKelas > 0 ? stats.persenKonten : null);

      const calc = calculateRaporFull(
        {
          nilaiKuesioner: existing?.nilaiKuesioner ?? null,
          totalResponden: existing?.totalResponden ?? null,
          targetResponden: existing?.targetResponden ?? null,
          rerataSesiHadir: rerataHadir,
          persenKehadiran: persenHadir,
          persenKonten: persenKont,
          jumlahPenelitian: item.jumlahPenelitian,
          jumlahPengabdian: item.jumlahPengabdian,
        },
        config
      );

      await prisma.raporDosen.upsert({
        where: {
          dosenId_semesterId: {
            dosenId: item.dosenId,
            semesterId: payload.semesterId,
          },
        },
        create: {
          dosenId: item.dosenId,
          semesterId: payload.semesterId,
          jumlahPenelitian: item.jumlahPenelitian,
          skorPenelitian: calc.skorPenelitian,
          jumlahPengabdian: item.jumlahPengabdian,
          skorPengabdian: calc.skorPengabdian,
          nilaiAkhir: calc.nilaiAkhir,
          predikat: calc.predikat.kode,
          statusRapor: "DRAFT",
          sumberImport: payload.fileName || "rekap_tridharma.xlsx",
        },
        update: {
          jumlahPenelitian: item.jumlahPenelitian,
          skorPenelitian: calc.skorPenelitian,
          jumlahPengabdian: item.jumlahPengabdian,
          skorPengabdian: calc.skorPengabdian,
          nilaiAkhir: calc.nilaiAkhir,
          predikat: calc.predikat.kode,
        },
      });

      updatedCount++;
    }

    safeRevalidatePath("/laporan/rapor-dosen");
    return { success: true, count: updatedCount };
  } catch (error: any) {
    console.error("Error saveTridharmaImportAction:", error);
    return {
      success: false,
      count: 0,
      error: error?.message || "Gagal menyimpan data Tridharma.",
    };
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// 9. IMPORT REKAP SEMESTER LAMPAU (2025/2026)
// ─────────────────────────────────────────────────────────────────────────────

export interface PreviewRekapLampauResult {
  totalRows: number;
  matchedCount: number;
  unmatchedCount: number;
  items: RekapLampauPreviewItem[];
  fileName: string;
}

export async function previewRekapLampauImportAction(
  formData: FormData,
  semesterId: string
): Promise<{ success: boolean; data?: PreviewRekapLampauResult; error?: string }> {
  try {
    await requireAdminOrSuper();

    const file = formData.get("file") as File;
    if (!file) {
      return { success: false, error: "Berkas Excel tidak ditemukan." };
    }
    if (file.size > 10 * 1024 * 1024) {
      return { success: false, error: "Ukuran file Excel maksimal 10MB." };
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    const parsedRows = parseRekapLampauExcelBuffer(buffer);
    const config = await getRaporConfig(semesterId);

    const allDosens = await prisma.dosen.findMany({
      include: {
        prodi: true,
        raporDosen: {
          where: { semesterId },
        },
      },
    });

    const items: RekapLampauPreviewItem[] = [];
    let matchedCount = 0;
    let unmatchedCount = 0;

    for (const row of parsedRows) {
      const matched = matchDosenInList(allDosens, row.nipNidn, row.namaDosen, row.prodi);
      const isMatched = Boolean(matched);
      const existingRapor = matched?.raporDosen?.[0] || null;

      // Gabungkan kuesioner dari database jika di berkas rekap kosong
      const effectiveRow = {
        ...row,
        nilaiKuesioner: row.nilaiKuesioner ?? (existingRapor?.nilaiKuesioner ?? null),
        totalResponden: row.totalResponden ?? (existingRapor?.totalResponden ?? null),
      };

      const norm = normalizeRekapLampauRow(effectiveRow, config.targetSesi || 16);

      if (isMatched) {
        matchedCount++;
        items.push({
          rowNumber: row.rowNumber,
          dosenId: matched.id,
          dosenNama: matched.nama,
          nipNidn: matched.nip || matched.nidn || row.nipNidn || null,
          prodiNama: matched.prodi?.nama || row.prodi || "-",
          isMatched: true,
          jumlahMatkul: norm.jumlahMatkul,
          jumlahKelas: norm.jumlahKelas,
          totalResponden: norm.totalResponden,
          nilaiKuesioner: norm.nilaiKuesioner,
          totalSesiHadir: norm.totalSesiHadir,
          totalSesiBeban: norm.totalSesiBeban,
          persenKehadiran: norm.persenKehadiran,
          skorKehadiran: norm.skorKehadiran,
          totalSkorKonten: norm.totalSkorKonten,
          maxSkorKonten: norm.maxSkorKonten,
          persenKonten: norm.persenKonten,
          skorKonten: norm.skorKonten,
          jumlahPenelitian: norm.jumlahPenelitian,
          jumlahPengabdian: norm.jumlahPengabdian,
          estimasiNilaiAkhir: norm.nilaiAkhir,
          predikatKode: norm.predikatKode,
          predikatLabel: norm.predikatLabel,
        });
      } else {
        unmatchedCount++;
        items.push({
          rowNumber: row.rowNumber,
          dosenId: null,
          dosenNama: row.namaDosen,
          nipNidn: row.nipNidn || null,
          prodiNama: row.prodi || "-",
          isMatched: false,
          jumlahMatkul: norm.jumlahMatkul,
          jumlahKelas: norm.jumlahKelas,
          totalResponden: norm.totalResponden,
          nilaiKuesioner: norm.nilaiKuesioner,
          totalSesiHadir: norm.totalSesiHadir,
          totalSesiBeban: norm.totalSesiBeban,
          persenKehadiran: norm.persenKehadiran,
          skorKehadiran: norm.skorKehadiran,
          totalSkorKonten: norm.totalSkorKonten,
          maxSkorKonten: norm.maxSkorKonten,
          persenKonten: norm.persenKonten,
          skorKonten: norm.skorKonten,
          jumlahPenelitian: norm.jumlahPenelitian,
          jumlahPengabdian: norm.jumlahPengabdian,
          estimasiNilaiAkhir: norm.nilaiAkhir,
          predikatKode: norm.predikatKode,
          predikatLabel: norm.predikatLabel,
        });
      }
    }

    return {
      success: true,
      data: {
        totalRows: parsedRows.length,
        matchedCount,
        unmatchedCount,
        items,
        fileName: file.name,
      },
    };
  } catch (error: any) {
    console.error("Error previewRekapLampauImportAction:", error);
    return {
      success: false,
      error: error?.message || "Gagal memproses file Excel Rekap Semester Lampau.",
    };
  }
}

export async function saveRekapLampauImportAction(payload: {
  semesterId: string;
  items: Array<RekapLampauPreviewItem>;
  fileName?: string;
}): Promise<{ success: boolean; count: number; error?: string }> {
  try {
    await requireAdminOrSuper();

    const config = await getRaporConfig(payload.semesterId);
    let savedCount = 0;

    for (const item of payload.items) {
      if (!item.dosenId || !item.isMatched) continue;

      const existing = await prisma.raporDosen.findUnique({
        where: {
          dosenId_semesterId: {
            dosenId: item.dosenId,
            semesterId: payload.semesterId,
          },
        },
      });

      const totalSksOverride = item.jumlahKelas * 2;
      const finalNilaiKuesioner = item.nilaiKuesioner ?? (existing?.nilaiKuesioner ?? null);
      const finalTotalResponden = item.totalResponden ?? (existing?.totalResponden ?? null);
      const finalRerataHadir =
        item.totalSesiHadir != null && item.jumlahKelas > 0
          ? item.totalSesiHadir / item.jumlahKelas
          : (existing?.rerataSesiHadir ?? null);
      const finalPersenHadir = item.persenKehadiran ?? (existing?.persenKehadiran ?? null);
      const finalPersenKonten = item.persenKonten ?? (existing?.persenKonten ?? null);

      // Hitung ulang nilai akhir & predikat terbobot utuh jika ada nilai kuesioner gabungan
      const fullCalc = calculateRaporFull(
        {
          nilaiKuesioner: finalNilaiKuesioner,
          totalResponden: finalTotalResponden,
          targetResponden: null,
          rerataSesiHadir: finalRerataHadir,
          persenKehadiran: finalPersenHadir,
          persenKonten: finalPersenKonten,
          jumlahPenelitian: item.jumlahPenelitian,
          jumlahPengabdian: item.jumlahPengabdian,
        },
        config
      );

      await prisma.raporDosen.upsert({
        where: {
          dosenId_semesterId: {
            dosenId: item.dosenId,
            semesterId: payload.semesterId,
          },
        },
        create: {
          dosenId: item.dosenId,
          semesterId: payload.semesterId,
          totalMatkulOverride: item.jumlahMatkul,
          totalKelasOverride: item.jumlahKelas,
          totalSksOverride,
          totalResponden: finalTotalResponden,
          nilaiKuesioner: finalNilaiKuesioner,
          skorKuesioner: fullCalc.skorKuesioner,
          rerataSesiHadir: finalRerataHadir,
          persenKehadiran: finalPersenHadir,
          skorKehadiran: fullCalc.skorKehadiran,
          persenKonten: finalPersenKonten,
          skorKonten: fullCalc.skorKonten,
          jumlahPenelitian: item.jumlahPenelitian,
          skorPenelitian: fullCalc.skorPenelitian,
          jumlahPengabdian: item.jumlahPengabdian,
          skorPengabdian: fullCalc.skorPengabdian,
          nilaiAkhir: fullCalc.nilaiAkhir,
          predikat: fullCalc.predikat.kode,
          statusRapor: "DRAFT",
          sumberImport: payload.fileName || "rekap_semester_lampau.xlsx",
        },
        update: {
          totalMatkulOverride: item.jumlahMatkul,
          totalKelasOverride: item.jumlahKelas,
          totalSksOverride,
          totalResponden: finalTotalResponden,
          nilaiKuesioner: finalNilaiKuesioner,
          skorKuesioner: fullCalc.skorKuesioner,
          rerataSesiHadir: finalRerataHadir,
          persenKehadiran: finalPersenHadir,
          skorKehadiran: fullCalc.skorKehadiran,
          persenKonten: finalPersenKonten,
          skorKonten: fullCalc.skorKonten,
          jumlahPenelitian: item.jumlahPenelitian,
          skorPenelitian: fullCalc.skorPenelitian,
          jumlahPengabdian: item.jumlahPengabdian,
          skorPengabdian: fullCalc.skorPengabdian,
          nilaiAkhir: fullCalc.nilaiAkhir,
          predikat: fullCalc.predikat.kode,
          sumberImport: payload.fileName || "rekap_semester_lampau.xlsx",
        },
      });

      savedCount++;
    }

    safeRevalidatePath("/laporan/rapor-dosen");
    return { success: true, count: savedCount };
  } catch (error: any) {
    console.error("Error saveRekapLampauImportAction:", error);
    return {
      success: false,
      count: 0,
      error: error?.message || "Gagal menyimpan data Rekap Semester Lampau.",
    };
  }
}
