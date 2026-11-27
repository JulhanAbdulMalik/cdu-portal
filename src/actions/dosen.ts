"use server";
// src/actions/dosen.ts
// Server Actions untuk CRUD Data Dosen

import { prisma } from "@/lib/prisma";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { invalidateLaporanCache } from "@/actions/laporan";
import { requireSuperAdmin } from "@/lib/action-auth";

const dosenSchema = z.object({
  nama: z.string().min(1, "Nama dosen wajib diisi"),
  nidn: z.string().optional().nullable().or(z.literal("")),
  nip: z.string().optional().nullable().or(z.literal("")),
  nuptk: z.string().optional().nullable().or(z.literal("")),
  email: z.string().optional().nullable().or(z.literal("")),
  prodiId: z.string().min(1, "Program studi wajib dipilih"),
});

export async function getDosenList() {
  try {
    await requireSuperAdmin();
    const [dosen, prodiList] = await Promise.all([
      prisma.dosen.findMany({
        include: {
          prodi: {
            include: { fakultas: true },
          },
          _count: {
            select: { kelas: true, kelasTandem: true },
          },
        },
        orderBy: { nama: "asc" },
      }),
      prisma.prodi.findMany({
        orderBy: { nama: "asc" },
      }),
    ]);

    return { success: true, data: { dosen, prodiList } };
  } catch (error: any) {
    return { success: false, error: error.message || "Gagal memuat data dosen" };
  }
}

export async function createDosen(formData: {
  nama: string;
  nidn?: string;
  nip?: string;
  nuptk?: string;
  email?: string;
  prodiId: string;
}) {
  try {
    await requireSuperAdmin();
    const parsed = dosenSchema.parse(formData);

    if (parsed.nidn && parsed.nidn.trim() !== "") {
      const existingNidn = await prisma.dosen.findUnique({
        where: { nidn: parsed.nidn.trim() },
      });
      if (existingNidn) {
        return { success: false, error: `NIDN "${parsed.nidn}" sudah terdaftar pada dosen lain` };
      }
    }

    if (parsed.nip && parsed.nip.trim() !== "") {
      const existingNip = await prisma.dosen.findUnique({
        where: { nip: parsed.nip.trim() },
      });
      if (existingNip) {
        return { success: false, error: `NIP "${parsed.nip}" sudah terdaftar pada dosen lain` };
      }
    }

    const cleanNidn = parsed.nidn && parsed.nidn.trim() !== "" ? parsed.nidn.trim() : null;
    const cleanNip = parsed.nip && parsed.nip.trim() !== "" ? parsed.nip.trim() : null;
    const cleanNuptk = parsed.nuptk && parsed.nuptk.trim() !== "" ? parsed.nuptk.trim() : null;
    const cleanEmail = parsed.email && parsed.email.trim() !== "" ? parsed.email.trim() : null;

    const data = await prisma.dosen.create({
      data: {
        nama: parsed.nama.trim(),
        nidn: cleanNidn,
        nip: cleanNip,
        nuptk: cleanNuptk,
        email: cleanEmail,
        prodiId: parsed.prodiId,
      },
      include: {
        prodi: true,
      },
    });

    await invalidateLaporanCache();
    revalidatePath("/master/dosen");
    revalidatePath("/laporan/dosen");
    revalidatePath("/laporan/fakultas");
    revalidatePath("/laporan/prodi");
    revalidatePath("/laporan/rekap");
    revalidatePath("/");
    return { success: true, data };
  } catch (error: any) {
    if (error instanceof z.ZodError) {
      return { success: false, error: (error as any).issues?.[0]?.message || (error as any).errors?.[0]?.message || "Validasi gagal" };
    }
    return { success: false, error: error.message || "Gagal menambah data dosen" };
  }
}

export async function updateDosen(
  id: string,
  formData: {
    nama: string;
    nidn?: string;
    nip?: string;
    nuptk?: string;
    email?: string;
    prodiId: string;
  }
) {
  try {
    await requireSuperAdmin();
    const parsed = dosenSchema.parse(formData);

    if (parsed.nidn && parsed.nidn.trim() !== "") {
      const existingNidn = await prisma.dosen.findFirst({
        where: { nidn: parsed.nidn.trim(), NOT: { id } },
      });
      if (existingNidn) {
        return { success: false, error: `NIDN "${parsed.nidn}" sudah terdaftar pada dosen lain` };
      }
    }

    if (parsed.nip && parsed.nip.trim() !== "") {
      const existingNip = await prisma.dosen.findFirst({
        where: { nip: parsed.nip.trim(), NOT: { id } },
      });
      if (existingNip) {
        return { success: false, error: `NIP "${parsed.nip}" sudah terdaftar pada dosen lain` };
      }
    }

    const cleanNidn = parsed.nidn && parsed.nidn.trim() !== "" ? parsed.nidn.trim() : null;
    const cleanNip = parsed.nip && parsed.nip.trim() !== "" ? parsed.nip.trim() : null;
    const cleanNuptk = parsed.nuptk && parsed.nuptk.trim() !== "" ? parsed.nuptk.trim() : null;
    const cleanEmail = parsed.email && parsed.email.trim() !== "" ? parsed.email.trim() : null;

    const data = await prisma.dosen.update({
      where: { id },
      data: {
        nama: parsed.nama.trim(),
        nidn: cleanNidn,
        nip: cleanNip,
        nuptk: cleanNuptk,
        email: cleanEmail,
        prodiId: parsed.prodiId,
      },
      include: {
        prodi: true,
      },
    });

    await invalidateLaporanCache();
    revalidatePath("/master/dosen");
    revalidatePath("/laporan/dosen");
    revalidatePath("/laporan/fakultas");
    revalidatePath("/laporan/prodi");
    revalidatePath("/laporan/rekap");
    revalidatePath("/");
    return { success: true, data };
  } catch (error: any) {
    if (error instanceof z.ZodError) {
      return { success: false, error: (error as any).issues?.[0]?.message || (error as any).errors?.[0]?.message || "Validasi gagal" };
    }
    return { success: false, error: error.message || "Gagal memperbarui data dosen" };
  }
}

export async function deleteDosen(id: string) {
  try {
    await requireSuperAdmin();
    const dosen = await prisma.dosen.findUnique({
      where: { id },
      include: {
        _count: { select: { kelas: true, kelasTandem: true } },
      },
    });

    if (!dosen) return { success: false, error: "Dosen tidak ditemukan" };

    const totalActiveKelas = dosen._count.kelas + (dosen._count.kelasTandem || 0);
    if (totalActiveKelas > 0) {
      return {
        success: false,
        error: `Tidak dapat menghapus dosen karena terdaftar di ${totalActiveKelas} kelas aktif (Utama/Tandem). Hapus atau ubah penugasan kelas terlebih dahulu.`,
      };
    }

    await prisma.dosen.delete({ where: { id } });
    await invalidateLaporanCache();
    revalidatePath("/master/dosen");
    revalidatePath("/laporan/dosen");
    revalidatePath("/laporan/fakultas");
    revalidatePath("/laporan/prodi");
    revalidatePath("/laporan/rekap");
    revalidatePath("/");
    return { success: true };
  } catch (error: any) {
    return { success: false, error: error.message || "Gagal menghapus dosen" };
  }
}

export interface ResetDosenStats {
  totalCount: number;
  zeroClassCount: number;
  hasClassCount: number;
  prodiNama: string;
}

export async function getResetDosenStats(options: { prodiId?: string }) {
  try {
    await requireSuperAdmin();
    const whereBase: any = {};
    if (options.prodiId && options.prodiId !== "ALL") {
      whereBase.prodiId = options.prodiId;
    }

    const [totalCount, zeroClassCount, hasClassCount] = await Promise.all([
      prisma.dosen.count({ where: whereBase }),
      prisma.dosen.count({
        where: {
          ...whereBase,
          kelas: { none: {} },
          kelasTandem: { none: {} },
        },
      }),
      prisma.dosen.count({
        where: {
          ...whereBase,
          OR: [{ kelas: { some: {} } }, { kelasTandem: { some: {} } }],
        },
      }),
    ]);

    let prodiNama = "Semua Program Studi";
    if (options.prodiId && options.prodiId !== "ALL") {
      const p = await prisma.prodi.findUnique({ where: { id: options.prodiId } });
      if (p) prodiNama = p.nama;
    }

    return {
      success: true,
      data: {
        totalCount,
        zeroClassCount,
        hasClassCount,
        prodiNama,
      },
    };
  } catch (error: any) {
    return { success: false, error: error.message || "Gagal mengambil statistik dosen" };
  }
}

export async function resetDosenData(options: {
  prodiId?: string;
  onlyZeroClasses?: boolean;
}) {
  try {
    await requireSuperAdmin();
    const whereFilter: any = {};
    if (options.prodiId && options.prodiId !== "ALL") {
      whereFilter.prodiId = options.prodiId;
    }

    if (options.onlyZeroClasses) {
      whereFilter.kelas = { none: {} };
      whereFilter.kelasTandem = { none: {} };
    }

    // Ambil list dosen yang sesuai kriteria
    const targetDosen = await prisma.dosen.findMany({
      where: whereFilter,
      select: {
        id: true,
        nama: true,
        _count: { select: { kelas: true, kelasTandem: true } },
      },
    });

    if (targetDosen.length === 0) {
      return {
        success: true,
        countDosen: 0,
        message: "Tidak ada data dosen yang sesuai dengan kriteria yang dipilih.",
      };
    }

    // Periksa apakah ada dosen yang masih mengampu kelas (jika onlyZeroClasses = false)
    const dosenWithClasses = targetDosen.filter(
      (d) => d._count.kelas > 0 || (d._count.kelasTandem || 0) > 0
    );
    if (dosenWithClasses.length > 0 && !options.onlyZeroClasses) {
      return {
        success: false,
        error: `Terdapat ${dosenWithClasses.length} dosen yang masih terhubung ke kelas aktif (Utama/Tandem). Bersihkan data di menu Data Perkuliahan terlebih dahulu, atau pilih opsi 'Hanya hapus dosen tanpa kelas aktif'.`,
      };
    }

    const targetIds = targetDosen.map((d) => d.id);

    // Nullify monitoringSesi dosenPengajarId jika ada yang merujuk ke dosen-dosen ini
    await prisma.monitoringSesi.updateMany({
      where: { dosenPengajarId: { in: targetIds } },
      data: { dosenPengajarId: null },
    });

    // Hapus dosen secara batch
    const deleteResult = await prisma.dosen.deleteMany({
      where: { id: { in: targetIds } },
    });

    await invalidateLaporanCache();
    revalidatePath("/master/dosen");
    revalidatePath("/master/kelas");
    revalidatePath("/laporan/dosen");
    revalidatePath("/laporan/fakultas");
    revalidatePath("/laporan/prodi");
    revalidatePath("/laporan/rekap");
    revalidatePath("/");

    return {
      success: true,
      countDosen: deleteResult.count,
    };
  } catch (error: any) {
    return { success: false, error: error.message || "Gagal membersihkan data dosen" };
  }
}

