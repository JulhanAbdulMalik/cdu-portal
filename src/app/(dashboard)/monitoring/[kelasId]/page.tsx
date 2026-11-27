// src/app/(dashboard)/monitoring/[kelasId]/page.tsx
// Focused 16-Session 3-Pillar Monitoring Grid Page for a Specific Class

import { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { getMonitoringKelasDetail, getFilteredSequentialKelasList } from "@/actions/monitoring";
import { getVerifiedSession } from "@/lib/action-auth";
import { prisma } from "@/lib/prisma";
import MonitoringGridClient from "../MonitoringGridClient";

interface MonitoringDetailPageProps {
  params: Promise<{ kelasId: string }>;
  searchParams?: Promise<{
    prodiId?: string;
    semesterId?: string;
    tab?: "ALL" | "BELUM" | "KONTEN" | "SELESAI" | "SUDAH";
    sesi?: string;
    mode?: string;
    hari?: string;
    status?: string;
    q?: string;
    sortBy?: string;
  }>;
}

export async function generateMetadata({
  params,
}: MonitoringDetailPageProps): Promise<Metadata> {
  const session = await getVerifiedSession();
  if (
    !session ||
    (session.user.role !== "ADMIN" && session.user.role !== "SUPER_ADMIN")
  ) {
    return { title: "Grid Monitoring 16 Sesi" };
  }

  const resolvedParams = await params;
  const kelas = await prisma.kelas.findUnique({
    where: { id: resolvedParams.kelasId },
    select: {
      kodeKelas: true,
      mataKuliah: { select: { nama: true } },
    },
  });

  return {
    title: kelas
      ? `Monitoring Sesi - ${kelas.mataKuliah.nama} (${kelas.kodeKelas})`
      : "Grid Monitoring 16 Sesi",
  };
}

export default async function MonitoringDetailPage({
  params,
  searchParams,
}: MonitoringDetailPageProps) {
  const session = await getVerifiedSession();
  if (!session) {
    redirect("/login");
  }
  if (session.user.role !== "ADMIN" && session.user.role !== "SUPER_ADMIN") {
    redirect("/");
  }

  const [resolvedParams, resolvedSearchParams] = await Promise.all([
    params,
    searchParams ? searchParams : Promise.resolve({} as any),
  ]);

  const effectiveProdiId = resolvedSearchParams?.prodiId;
  const sesiNum = resolvedSearchParams?.sesi ? parseInt(resolvedSearchParams.sesi, 10) : undefined;

  // Jalankan query detail kelas dan antrean sekuensial secara paralel (Promise.all)
  const [detailRes, listRes] = await Promise.all([
    getMonitoringKelasDetail(resolvedParams.kelasId),
    getFilteredSequentialKelasList({
      semesterId: resolvedSearchParams?.semesterId,
      prodiId: effectiveProdiId,
      filterMode: resolvedSearchParams?.mode,
      filterHari: resolvedSearchParams?.hari,
      filterStatus: resolvedSearchParams?.status,
      monitoringTab: resolvedSearchParams?.tab,
      selectedSesi: sesiNum,
      searchQuery: resolvedSearchParams?.q,
      sortBy: resolvedSearchParams?.sortBy as any,
      currentKelasId: resolvedParams.kelasId,
    }),
  ]);

  if (!detailRes.success || !detailRes.data) {
    notFound();
  }

  const simpleKelasList = listRes.success && listRes.data ? listRes.data : [];

  return (
    <MonitoringGridClient
      currentKelas={detailRes.data as any}
      kelasList={simpleKelasList}
      selectedKelasId={resolvedParams.kelasId}
      filterProdiId={effectiveProdiId}
    />
  );
}
