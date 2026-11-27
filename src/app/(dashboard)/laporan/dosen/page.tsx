// src/app/(dashboard)/laporan/dosen/page.tsx
// Laporan Evaluasi Dosen Page

import { Metadata } from "next";
import { redirect } from "next/navigation";
import { getVerifiedSession } from "@/lib/action-auth";
import { getLaporanDosen } from "@/actions/laporan";
import LaporanDosenClient from "./LaporanDosenClient";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export const metadata: Metadata = {
  title: "Laporan Kinerja Dosen",
};

interface LaporanDosenPageProps {
  searchParams: Promise<{ semesterId?: string; prodiId?: string }>;
}

export default async function LaporanDosenPage({
  searchParams,
}: LaporanDosenPageProps) {
  const session = await getVerifiedSession();
  if (!session) {
    redirect("/login");
  }
  const userRole = session.user.role;
  const userProdiIds = session.user.prodiIds;
  const isDosen = userRole !== "ADMIN" && userRole !== "SUPER_ADMIN";

  const resolvedSearchParams = await searchParams;
  const targetProdiId = isDosen
    ? (resolvedSearchParams.prodiId && userProdiIds.includes(resolvedSearchParams.prodiId)
        ? resolvedSearchParams.prodiId
        : userProdiIds[0] ?? "__EMPTY__")
    : resolvedSearchParams.prodiId;

  const res = await getLaporanDosen(
    resolvedSearchParams.semesterId,
    targetProdiId
  );

  const data = res.success
    ? res.data!
    : {
        dosenReportList: [],
        semesters: [],
        prodiList: [],
        activeSemesterId: "",
      };

  const filteredProdiList = isDosen
    ? data.prodiList.filter((p: any) => userProdiIds.includes(p.id))
    : data.prodiList;

  const filteredDosenReports = isDosen
    ? data.dosenReportList.filter((d: any) => userProdiIds.includes(d.prodi?.id))
    : data.dosenReportList;

  return (
    <LaporanDosenClient
      dosenReports={filteredDosenReports as any}
      semesters={data.semesters as any}
      prodiList={filteredProdiList as any}
      defaultSemesterId={resolvedSearchParams.semesterId || data.activeSemesterId || ""}
      initialFilterProdi={targetProdiId || (isDosen && userProdiIds.length > 0 ? userProdiIds[0] : "ALL")}
      isDosen={isDosen}
    />
  );
}
