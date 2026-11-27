"use server";
// src/actions/user.ts
// Server Actions untuk Kelola Akun Pengguna (Khusus Role SUPER_ADMIN)

import { prisma } from "@/lib/prisma";
import { requireSuperAdmin } from "@/lib/action-auth";
import { sanitizeActionError } from "@/lib/security";
import { revalidatePath } from "next/cache";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { Role } from "@prisma/client";

const BCRYPT_COST = 12;

const strongPasswordSchema = z
  .string()
  .min(8, "Password minimal 8 karakter")
  .max(72, "Password maksimal 72 karakter")
  .refine(
    (val) => /[A-Za-z]/.test(val) && /[0-9]/.test(val),
    "Password harus mengandung kombinasi huruf dan angka"
  );

// Skema validasi pengguna baru
const createUserSchema = z.object({
  name: z.string().trim().min(2, "Nama minimal 2 karakter").max(120),
  email: z.string().trim().email("Format email tidak valid").max(160),
  password: strongPasswordSchema,
  role: z.enum(["SUPER_ADMIN", "ADMIN", "DOSEN"]),
  prodiIds: z.array(z.string().min(1).max(64)).max(100).optional(),
});

// Skema validasi pembaruan pengguna
const updateUserSchema = z.object({
  name: z.string().trim().min(2, "Nama minimal 2 karakter").max(120),
  email: z.string().trim().email("Format email tidak valid").max(160),
  role: z.enum(["SUPER_ADMIN", "ADMIN", "DOSEN"]),
  password: z.string().max(72).optional(),
  prodiIds: z.array(z.string().min(1).max(64)).max(100).optional(),
});

export async function getUserList() {
  try {
    await requireSuperAdmin();

    const users = await prisma.user.findMany({
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        createdAt: true,
        updatedAt: true,
        prodis: {
          select: {
            id: true,
            nama: true,
            kode: true,
          },
          orderBy: { nama: "asc" },
        },
        _count: {
          select: {
            monitoringUpdates: true,
          },
        },
      },
      orderBy: [{ role: "asc" }, { name: "asc" }],
    });

    return { success: true, data: users };
  } catch (error: any) {
    return {
      success: false,
      error: sanitizeActionError("user.getUserList", error, "Gagal memuat daftar pengguna"),
    };
  }
}

export async function createUser(formData: {
  name: string;
  email: string;
  password: string;
  role: "SUPER_ADMIN" | "ADMIN" | "DOSEN";
  prodiIds?: string[];
}) {
  try {
    await requireSuperAdmin();

    const parsed = createUserSchema.parse(formData);
    const email = parsed.email.trim().toLowerCase();

    // Cek duplikasi email
    const existing = await prisma.user.findUnique({
      where: { email },
    });

    if (existing) {
      return { success: false, error: `Email "${email}" sudah terdaftar di sistem` };
    }

    // Hash password dengan bcrypt cost 12
    const hashedPassword = await bcrypt.hash(parsed.password, BCRYPT_COST);

    const newUser = await prisma.user.create({
      data: {
        name: parsed.name.trim(),
        email,
        password: hashedPassword,
        role: parsed.role as Role,
        prodis:
          parsed.prodiIds && parsed.prodiIds.length > 0
            ? { connect: parsed.prodiIds.map((id) => ({ id })) }
            : undefined,
      },
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        createdAt: true,
        prodis: {
          select: { id: true, nama: true, kode: true },
        },
      },
    });

    revalidatePath("/kelola-akun");
    return { success: true, data: newUser };
  } catch (error: any) {
    if (error instanceof z.ZodError) {
      return {
        success: false,
        error: error.issues[0]?.message || "Validasi data akun gagal",
      };
    }
    return {
      success: false,
      error: sanitizeActionError("user.createUser", error, "Gagal membuat akun baru"),
    };
  }
}

export async function updateUser(
  id: string,
  formData: {
    name: string;
    email: string;
    role: "SUPER_ADMIN" | "ADMIN" | "DOSEN";
    password?: string;
    prodiIds?: string[];
  }
) {
  try {
    const session = await requireSuperAdmin();

    const parsed = updateUserSchema.parse(formData);
    const email = parsed.email.trim().toLowerCase();

    // Cegah Super Admin menurunkan hak akses akunnya sendiri
    if (id === session.user.id && parsed.role !== "SUPER_ADMIN") {
      return {
        success: false,
        error: "Anda tidak dapat menurunkan role akun Super Admin Anda sendiri",
      };
    }

    const targetUser = await prisma.user.findUnique({ where: { id } });
    if (!targetUser) {
      return { success: false, error: "Akun pengguna tidak ditemukan" };
    }

    // Cek apakah email baru sudah dipakai user lain
    if (email !== targetUser.email) {
      const emailConflict = await prisma.user.findUnique({ where: { email } });
      if (emailConflict) {
        return { success: false, error: `Email "${email}" sudah digunakan akun lain` };
      }
    }

    const updateData: any = {
      name: parsed.name.trim(),
      email,
      role: parsed.role as Role,
      prodis: {
        set: (parsed.prodiIds || []).map((prodiId) => ({ id: prodiId })),
      },
    };

    // Jika password baru diberikan dan tidak kosong
    if (parsed.password && parsed.password.trim().length > 0) {
      const pwdParsed = strongPasswordSchema.safeParse(parsed.password.trim());
      if (!pwdParsed.success) {
        return {
          success: false,
          error: pwdParsed.error.issues[0]?.message || "Format password baru tidak valid",
        };
      }
      updateData.password = await bcrypt.hash(pwdParsed.data, BCRYPT_COST);
    }

    const updated = await prisma.user.update({
      where: { id },
      data: updateData,
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        updatedAt: true,
        prodis: {
          select: { id: true, nama: true, kode: true },
        },
      },
    });

    revalidatePath("/kelola-akun");
    return { success: true, data: updated };
  } catch (error: any) {
    if (error instanceof z.ZodError) {
      return {
        success: false,
        error: error.issues[0]?.message || "Validasi pembaruan akun gagal",
      };
    }
    return {
      success: false,
      error: sanitizeActionError("user.updateUser", error, "Gagal memperbarui akun pengguna"),
    };
  }
}

export async function deleteUser(id: string) {
  try {
    const session = await requireSuperAdmin();

    // Cegah Super Admin menghapus akunnya sendiri
    if (session.user.id === id) {
      return {
        success: false,
        error: "Anda tidak dapat menghapus akun Anda sendiri yang sedang aktif digunakan",
      };
    }

    const targetUser = await prisma.user.findUnique({ where: { id } });
    if (!targetUser) {
      return { success: false, error: "Akun pengguna tidak ditemukan" };
    }

    await prisma.user.delete({
      where: { id },
    });

    revalidatePath("/kelola-akun");
    return { success: true };
  } catch (error: any) {
    return {
      success: false,
      error: sanitizeActionError("user.deleteUser", error, "Gagal menghapus akun pengguna"),
    };
  }
}
