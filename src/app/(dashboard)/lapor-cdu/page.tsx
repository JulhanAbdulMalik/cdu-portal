// src/app/(dashboard)/lapor-cdu/page.tsx
// Halaman Pusat Lapor CDU - Sanggahan & Pelaporan Ketidaksesuaian Monitoring

import { Metadata } from "next";
import { redirect } from "next/navigation";
import { getVerifiedSession } from "@/lib/action-auth";
import { prisma } from "@/lib/prisma";
import { getLaporCduList } from "@/actions/lapor-cdu";
import LaporCduClient from "./LaporCduClient";

export const metadata: Metadata = {
  title: "Lapor CDU",
};

interface LaporCduPageProps {
  searchParams: Promise<{
    semesterId?: string;
    prodiId?: string;
    status?: string;
    search?: string;
  }>;
}

export default async function LaporCduPage({ searchParams }: LaporCduPageProps) {
  const session = await getVerifiedSession();

  if (!session) {
    redirect("/login");
  }

  const userRole = session.user.role as "SUPER_ADMIN" | "ADMIN" | "DOSEN";
  const userProdiIds = session.user.prodiIds;
  const isDosen = userRole !== "ADMIN" && userRole !== "SUPER_ADMIN";

  const resolvedSearchParams = await searchParams;

  // Optimasi Waterfall: Ambil allSemesters dan accessibleProdis secara paralel
  const [allSemesters, accessibleProdis] = await Promise.all([
    prisma.semester.findMany({
      orderBy: [{ tahunAkademik: "desc" }, { periode: "asc" }],
    }),
    prisma.prodi.findMany({
      where: {
        isActive: true,
        ...(isDosen ? { id: { in: userProdiIds } } : {}),
      },
      select: { id: true, nama: true, kode: true },
      orderBy: { nama: "asc" },
    }),
  ]);

  const activeSemester = allSemesters.find((s) => s.aktif) || allSemesters[0];

  const defaultSemesterId = resolvedSearchParams.semesterId || activeSemester?.id || "";

  const defaultStatus = resolvedSearchParams.status || "PENDING";

  // Ambil data laporan awal
  const res = await getLaporCduList({
    semesterId: defaultSemesterId,
    prodiId: resolvedSearchParams.prodiId,
    status: defaultStatus === "ALL" ? undefined : defaultStatus,
    search: resolvedSearchParams.search,
  });

  const initialItems = res.success && res.data ? res.data.items : [];
  const initialStats = res.success && res.data ? res.data.stats : {
    totalAll: 0,
    totalPending: 0,
    totalDisetujui: 0,
    totalDitolak: 0,
  };

  return (
    <LaporCduClient
      initialItems={initialItems}
      initialStats={initialStats}
      semesters={allSemesters.map((s) => ({
        id: s.id,
        label: `${s.tahunAkademik} (${s.periode})`,
        isAktif: s.aktif,
      }))}
      accessibleProdis={accessibleProdis}
      currentUser={{
        id: session.user.id || "",
        name: session.user.name || "",
        email: session.user.email || "",
        role: userRole,
        prodiIds: userProdiIds,
      }}
      defaultSemesterId={defaultSemesterId}
      defaultStatus={defaultStatus}
    />
  );
}
