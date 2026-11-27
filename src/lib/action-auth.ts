// src/lib/action-auth.ts
// Helper otentikasi & otorisasi terpusat untuk Server Actions & API Routes.
// Memverifikasi ulang keberadaan user, role terkini, serta cakupan prodi langsung dari database
// agar pencabutan akun atau perubahan role/prodi langsung berlaku (tidak menunggu kedaluwarsa JWT).

import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

export interface VerifiedProdiInfo {
  id: string;
  nama: string;
  kode: string;
}

export interface VerifiedSession {
  user: {
    id: string;
    name: string;
    email: string;
    role: string;
    prodiIds: string[];
    prodis: VerifiedProdiInfo[];
    prodiNames: string[];
  };
  expires: string;
}

/**
 * Mengambil sesi terautentikasi dan memverifikasi ulang user/role/prodi dari PostgreSQL.
 * Mengembalikan `null` jika tidak ada sesi valid atau akun sudah dihapus dari database.
 */
export async function getVerifiedSession(): Promise<VerifiedSession | null> {
  const session = await auth();
  const rawUser = session?.user as
    | { id?: string; email?: string }
    | undefined;

  if (!rawUser?.id && !rawUser?.email) {
    return null;
  }

  const dbUser = await prisma.user.findUnique({
    where: rawUser.id ? { id: rawUser.id } : { email: rawUser.email! },
    select: {
      id: true,
      name: true,
      email: true,
      role: true,
      prodis: {
        select: { id: true, nama: true, kode: true },
      },
    },
  });

  if (!dbUser) {
    return null;
  }

  return {
    user: {
      id: dbUser.id,
      name: dbUser.name,
      email: dbUser.email,
      role: dbUser.role,
      prodiIds: dbUser.prodis.map((p) => p.id),
      prodis: dbUser.prodis,
      prodiNames: dbUser.prodis.map((p) => p.nama),
    },
    expires:
      session?.expires ??
      new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
  };
}

export async function requireAuth(): Promise<VerifiedSession> {
  const session = await getVerifiedSession();
  if (!session) {
    throw new Error("Sesi login tidak valid. Silakan masuk terlebih dahulu.");
  }
  return session;
}

export async function requireAdminOrSuper(): Promise<VerifiedSession> {
  const session = await requireAuth();
  if (session.user.role !== "ADMIN" && session.user.role !== "SUPER_ADMIN") {
    throw new Error(
      "Akses ditolak. Fitur ini hanya dapat diakses oleh Administrator atau Super Admin."
    );
  }
  return session;
}

export async function requireSuperAdmin(): Promise<VerifiedSession> {
  const session = await requireAuth();
  if (session.user.role !== "SUPER_ADMIN") {
    throw new Error(
      "Akses ditolak. Fitur ini hanya dapat diakses oleh Super Admin."
    );
  }
  return session;
}

/**
 * Menghitung filter prodi berbasis role dari sesi database (fail-closed untuk DOSEN tanpa prodi).
 * Mengabaikan klaim prodi yang dikirim dari client jika pengguna bukan ADMIN/SUPER_ADMIN.
 */
export function resolveScopedProdiFilter(
  session: VerifiedSession,
  requestedProdiId?: string | null
): {
  isPrivileged: boolean;
  isDosen: boolean;
  emptyScope: boolean;
  allowedProdiIds?: string[];
  effectiveProdiId?: string;
} {
  const isPrivileged =
    session.user.role === "ADMIN" || session.user.role === "SUPER_ADMIN";

  const normalizedRequest =
    requestedProdiId && requestedProdiId !== "ALL" && requestedProdiId !== "all"
      ? requestedProdiId.trim()
      : undefined;

  if (isPrivileged) {
    return {
      isPrivileged: true,
      isDosen: false,
      emptyScope: false,
      allowedProdiIds: normalizedRequest ? [normalizedRequest] : undefined,
      effectiveProdiId: normalizedRequest,
    };
  }

  // DOSEN (atau role non-privileged lainnya): wajib fail-closed jika tidak punya prodi binaan
  const userProdiIds = session.user.prodiIds;
  if (userProdiIds.length === 0) {
    return {
      isPrivileged: false,
      isDosen: true,
      emptyScope: true,
      allowedProdiIds: [],
    };
  }

  if (normalizedRequest) {
    if (!userProdiIds.includes(normalizedRequest)) {
      return {
        isPrivileged: false,
        isDosen: true,
        emptyScope: true,
        allowedProdiIds: [],
      };
    }
    return {
      isPrivileged: false,
      isDosen: true,
      emptyScope: false,
      allowedProdiIds: [normalizedRequest],
      effectiveProdiId: normalizedRequest,
    };
  }

  return {
    isPrivileged: false,
    isDosen: true,
    emptyScope: false,
    allowedProdiIds: userProdiIds,
  };
}
