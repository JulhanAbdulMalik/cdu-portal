// src/lib/auth.ts
// NextAuth.js v5 - full config dengan Credentials provider
// Gunakan ini di server components dan API routes (BUKAN middleware)

import NextAuth from "next-auth";
import Credentials from "next-auth/providers/credentials";
import { prisma } from "@/lib/prisma";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { authConfig } from "./auth.config";

import { getToken } from "next-auth/jwt";
import { headers } from "next/headers";
import {
  checkRateLimit,
  clearRateLimit,
  getClientIpFromHeaders,
} from "@/lib/security";

const secret = process.env.AUTH_SECRET || process.env.NEXTAUTH_SECRET;
if (!secret && process.env.NODE_ENV === "production") {
  console.error("[Security][Auth] AUTH_SECRET tidak dikonfigurasi pada environment production!");
}

// Hash bcrypt dummy (cost 10) untuk mencegah user enumeration via timing attack saat user tidak ditemukan
const DUMMY_BCRYPT_HASH =
  "$2b$10$CwTycUXWue0Thq9StjUM0uJ8uW8uJ8uW8uJ8uW8uJ8uW8uJ8uW8uK";

const loginSchema = z.object({
  email: z.string().min(1, "Email atau username harus diisi").max(160),
  password: z.string().min(1, "Password harus diisi").max(128),
});

export const { handlers, auth: rawAuth, signIn, signOut } = NextAuth({
  ...authConfig,
  providers: [
    Credentials({
      name: "credentials",
      credentials: {
        email: { label: "Email / Username", type: "text" },
        password: { label: "Password", type: "password" },
      },
      async authorize(credentials, request) {
        const parsed = loginSchema.safeParse(credentials);
        if (!parsed.success) return null;

        const { email: rawInput, password } = parsed.data;
        const normalized = rawInput.trim();
        const emailWithDomain = normalized.includes("@")
          ? normalized.toLowerCase()
          : `${normalized.toLowerCase()}@nusaputra.ac.id`;

        // Rate limit brute-force login per IP dan per kombinasi IP + akun
        const ip = request ? getClientIpFromHeaders(request.headers) : "unknown";
        const ipLimit = checkRateLimit(`login:ip:${ip}`, 30, 15 * 60 * 1000);
        const acctKey = `login:acct:${ip}:${emailWithDomain}`;
        const acctLimit = checkRateLimit(acctKey, 8, 15 * 60 * 1000);
        if (!ipLimit.allowed || !acctLimit.allowed) {
          return null;
        }

        const user = await prisma.user.findFirst({
          where: {
            OR: [
              { email: { equals: emailWithDomain, mode: "insensitive" } },
              { email: { equals: normalized, mode: "insensitive" } },
            ],
          },
          include: {
            prodis: {
              select: { id: true, nama: true, kode: true },
            },
          },
        });

        if (!user) {
          await bcrypt.compare(password, DUMMY_BCRYPT_HASH);
          return null;
        }

        const isValid = await bcrypt.compare(password, user.password);
        if (!isValid) return null;

        clearRateLimit(acctKey);

        return {
          id: user.id,
          name: user.name,
          email: user.email,
          role: user.role,
          prodiIds: user.prodis.map((p) => p.id),
          prodis: user.prodis.map((p) => ({ id: p.id, nama: p.nama, kode: p.kode })),
          prodiNames: user.prodis.map((p) => p.nama),
        };
      },
    }),
  ],
});

// Wrapper auth() dengan fallback decoding via getToken agar sesi tidak hilang di Server Components
export const auth = async () => {
  try {
    const session = await rawAuth();
    if (session?.user) return session;
  } catch {
    // Fallback jika rawAuth bermasalah
  }

  try {
    const headerList = await headers();
    const cookie = headerList.get("cookie");
    if (!cookie || !secret) return null;

    const protoHeader = headerList.get("x-forwarded-proto") || "";
    const isHttps = protoHeader.toLowerCase().includes("https");

    let token = await getToken({
      req: { headers: { cookie } } as any,
      secret,
      secureCookie: isHttps || process.env.NODE_ENV === "production",
    });

    // Hanya izinkan fallback non-secure cookie pada HTTP lokal / non-HTTPS
    if (!token && !isHttps) {
      token = await getToken({
        req: { headers: { cookie } } as any,
        secret,
        secureCookie: false,
      });
    }

    if (token) {
      return {
        user: {
          id: ((token.id as string) || (token.sub as string)) as string,
          name: token.name as string,
          email: token.email as string,
          role: token.role as string,
          prodiIds: (token.prodiIds as string[]) || [],
          prodis: (token.prodis as Array<{ id: string; nama: string; kode: string }>) || [],
          prodiNames: (token.prodiNames as string[]) || [],
        },
        expires: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
      };
    }
  } catch {
    // Abaikan jika tidak ada konteks headers
  }

  return null;
};

