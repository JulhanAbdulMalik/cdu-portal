// src/app/(dashboard)/master/layout.tsx
// Server-side layout: Data Master selalu mengambil data realtime dari database (Dynamic SSR)
// Proteksi RBAC ketat: Hanya SUPER_ADMIN yang diizinkan mengakses sub-rute Data Master

import { redirect } from "next/navigation";
import { getVerifiedSession } from "@/lib/action-auth";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export default async function MasterLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const session = await getVerifiedSession();
  if (!session) {
    redirect("/login");
  }
  if (session.user.role !== "SUPER_ADMIN") {
    redirect("/");
  }

  return <>{children}</>;
}
