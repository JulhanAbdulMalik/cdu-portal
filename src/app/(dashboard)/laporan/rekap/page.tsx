// src/app/(dashboard)/laporan/rekap/page.tsx
// Master Rekapitulasi Sesi Page

import { Metadata } from "next";
import { redirect } from "next/navigation";
import { getVerifiedSession } from "@/lib/action-auth";
import { getRekapLaporan } from "@/actions/laporan";
import RekapClient from "./RekapClient";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export const metadata: Metadata = {
  title: "Rekapitulasi Monitoring Sesi",
};

interface RekapPageProps {
  searchParams: Promise<{ semesterId?: string; prodiId?: string }>;
}

export default async function RekapPage({ searchParams }: RekapPageProps) {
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

  const res = await getRekapLaporan(
    resolvedSearchParams.semesterId,
    targetProdiId
  );

  const data = res.success
    ? res.data!
    : {
        rekapList: [],
        semesters: [],
        prodiList: [],
        activeSemesterId: "",
      };

  const filteredProdiList = isDosen
    ? data.prodiList.filter((p: any) => userProdiIds.includes(p.id))
    : data.prodiList;

  const filteredRekapList = isDosen
    ? data.rekapList.filter((r: any) => userProdiIds.includes(r.mataKuliah?.prodi?.id))
    : data.rekapList;

  return (
    <RekapClient
      initialRekap={filteredRekapList as any}
      semesters={data.semesters as any}
      prodiList={filteredProdiList as any}
      defaultSemesterId={resolvedSearchParams.semesterId || data.activeSemesterId || ""}
      initialFilterProdi={targetProdiId || (isDosen && userProdiIds.length > 0 ? userProdiIds[0] : "ALL")}
      isDosen={isDosen}
    />
  );
}
