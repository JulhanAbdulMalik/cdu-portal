// src/app/(dashboard)/layout.tsx
// Dashboard layout - Layout responsif sempurna dengan Collapsible Mini Sidebar + Header

import Sidebar from "@/components/layout/Sidebar";
import Header from "@/components/layout/Header";
import { SidebarProvider } from "@/components/layout/SidebarContext";
import LoginAnnouncementModal from "@/components/notification/LoginAnnouncementModal";
import { redirect } from "next/navigation";
import { getVerifiedSession } from "@/lib/action-auth";
import { prisma } from "@/lib/prisma";

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const session = await getVerifiedSession();
  if (!session) {
    redirect("/login");
  }
  const userProdis: { id: string; nama: string; kode: string }[] =
    session.user.role === "DOSEN" ? session.user.prodis : [];
  let activeSemester: {
    id: string;
    tahunAkademik: string;
    periode: string;
  } | null = null;

  try {
    const sem = await prisma.semester.findFirst({
      where: { aktif: true },
      select: { id: true, tahunAkademik: true, periode: true },
    });

    if (sem) {
      activeSemester = sem;
    } else {
      activeSemester = await prisma.semester.findFirst({
        orderBy: [{ tahunAkademik: "desc" }, { periode: "asc" }],
        select: { id: true, tahunAkademik: true, periode: true },
      });
    }
  } catch (err) {
    console.error("Error fetching layout data (active semester):", err);
  }

  return (
    <SidebarProvider>
      <div className="flex min-h-screen bg-[#f8fafc]">
        <Sidebar activeSemester={activeSemester} />
        <div className="flex-1 flex flex-col min-w-0 w-full transition-all duration-300">
          <Header initialProdis={userProdis} activeSemester={activeSemester} />
          <main className="flex-1 p-3 sm:p-4 md:p-5 w-full">
            {children}
          </main>
        </div>
      </div>
      <LoginAnnouncementModal />
    </SidebarProvider>
  );
}
