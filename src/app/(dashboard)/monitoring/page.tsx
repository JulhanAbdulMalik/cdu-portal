// src/app/(dashboard)/monitoring/page.tsx
// Main List View for All Monitored Classes (Daftar Kelas Monitoring) with URL Search Params Persistence

import { Metadata } from "next";
import { Suspense } from "react";
import { redirect } from "next/navigation";
import { getMonitoringFilterOptions, getMonitoringKelasPaginated, MonitoringSortKey } from "@/actions/monitoring";
import MonitoringListClient from "./MonitoringListClient";
import { getVerifiedSession } from "@/lib/action-auth";

export const metadata: Metadata = {
  title: "Daftar Kelas Monitoring Perkuliahan",
};

interface MonitoringPageProps {
  searchParams: Promise<{
    prodiId?: string;
    semesterId?: string;
    tab?: "ALL" | "BELUM" | "KONTEN" | "SELESAI" | "SUDAH";
    sesi?: string;
    mode?: string;
    hari?: string;
    status?: string;
    q?: string;
    page?: string;
    pageSize?: string;
    sortBy?: string;
  }>;
}

export default async function MonitoringPage({ searchParams }: MonitoringPageProps) {
  const session = await getVerifiedSession();
  if (!session) {
    redirect("/login");
  }
  if (session.user.role !== "ADMIN" && session.user.role !== "SUPER_ADMIN") {
    redirect("/");
  }

  const resolvedSearchParams = await searchParams;

  const isDosen = false;
  const allowedProdiIds: string[] | undefined = undefined;
  const effectiveProdiId = resolvedSearchParams.prodiId;

  const pageNum = parseInt(resolvedSearchParams.page || "1", 10) || 1;
  const pageSizeNum = parseInt(resolvedSearchParams.pageSize || "20", 10) || 20;
  const sesiNum = resolvedSearchParams.sesi ? parseInt(resolvedSearchParams.sesi, 10) : undefined;
  const monitoringTab = resolvedSearchParams.tab || "ALL";
  const filterMode = resolvedSearchParams.mode || "ALL";
  const filterHari = resolvedSearchParams.hari || "ALL";
  const filterStatus = resolvedSearchParams.status || "ALL";
  const searchQuery = resolvedSearchParams.q || "";
  const sortBy = (resolvedSearchParams.sortBy as MonitoringSortKey) || "TERBARU";

  // Fetch filter options dan data halaman sesuai filter URL secara paralel
  const [filterRes, initialDataRes] = await Promise.all([
    getMonitoringFilterOptions(allowedProdiIds),
    getMonitoringKelasPaginated({
      semesterId: resolvedSearchParams.semesterId,
      prodiId: effectiveProdiId,
      filterMode,
      filterHari,
      filterStatus,
      monitoringTab,
      selectedSesi: sesiNum,
      searchQuery,
      sortBy,
      page: pageNum,
      pageSize: pageSizeNum,
      allowedProdiIds,
    }),
  ]);

  const semesters = filterRes.success ? filterRes.data?.semesters || [] : [];
  const prodiList = filterRes.success ? filterRes.data?.prodiList || [] : [];
  const activeSemesterId = filterRes.success ? filterRes.data?.activeSemesterId || "" : "";

  const initialData = initialDataRes.success && initialDataRes.data
    ? initialDataRes.data
    : {
        items: [],
        totalCount: 0,
        tabCounts: { total: 0, belum: 0, konten: 0, selesai: 0, sudah: 0 },
        page: pageNum,
        pageSize: pageSizeNum,
        totalPages: 1,
        defaultActiveSesi: sesiNum || 1,
      };

  return (
    <Suspense fallback={null}>
      <MonitoringListClient
        initialData={initialData}
        semesters={semesters}
        prodiList={prodiList}
        defaultSemesterId={resolvedSearchParams.semesterId || activeSemesterId}
        initialProdiId={effectiveProdiId}
        initialUrlParams={{
          prodiId: effectiveProdiId,
          semesterId: resolvedSearchParams.semesterId,
          tab: monitoringTab,
          sesi: sesiNum,
          mode: filterMode,
          hari: filterHari,
          status: filterStatus,
          q: searchQuery,
          page: pageNum,
          pageSize: pageSizeNum,
          sortBy,
        }}
      />
    </Suspense>
  );
}
