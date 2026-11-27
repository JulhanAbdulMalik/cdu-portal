// src/app/(dashboard)/kelola-akun/page.tsx
// Halaman Kelola Akun Pengguna - Khusus Role SUPER_ADMIN

import { Metadata } from "next";
import { redirect } from "next/navigation";
import { getVerifiedSession } from "@/lib/action-auth";
import { getUserList } from "@/actions/user";
import { prisma } from "@/lib/prisma";
import UserManagementClient from "./UserManagementClient";

export const metadata: Metadata = {
  title: "Kelola Akun Pengguna",
};

export default async function KelolaAkunPage() {
  const session = await getVerifiedSession();

  // Proteksi: Jika belum login arahkan ke login
  if (!session) {
    redirect("/login");
  }

  // Proteksi Khusus: Hanya SUPER_ADMIN yang diizinkan mengakses halaman ini
  if (session.user.role !== "SUPER_ADMIN") {
    redirect("/");
  }

  const [res, allProdis] = await Promise.all([
    getUserList(),
    prisma.prodi.findMany({
      select: { id: true, nama: true, kode: true },
      orderBy: { nama: "asc" },
    }),
  ]);
  const users = res.success && res.data ? res.data : [];

  return (
    <UserManagementClient
      initialUsers={users as any}
      currentUserId={session.user.id || ""}
      currentUserEmail={session.user.email || ""}
      allProdis={allProdis}
    />
  );
}
