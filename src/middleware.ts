// src/middleware.ts
// Proteksi route & RBAC terpusat (fail-closed) - Edge-safe menggunakan getToken dari next-auth/jwt
import { NextResponse, type NextRequest } from "next/server";
import { getToken } from "next-auth/jwt";

const secret = process.env.AUTH_SECRET || process.env.NEXTAUTH_SECRET;

export default async function middleware(req: NextRequest) {
  const { nextUrl } = req;
  const isLoginPage = nextUrl.pathname === "/login";
  const isApiAuth = nextUrl.pathname.startsWith("/api/auth");
  const isApiRoute = nextUrl.pathname.startsWith("/api/");

  // API integrasi memakai Bearer API key sendiri (lihat src/lib/integrasi-auth.ts)
  if (nextUrl.pathname.startsWith("/api/integrasi")) return NextResponse.next();

  // Biarkan API auth route lewat
  if (isApiAuth) return NextResponse.next();

  // Fail-closed jika AUTH_SECRET tidak tersedia
  if (!secret) {
    if (isApiRoute) {
      return NextResponse.json(
        { error: "Konfigurasi autentikasi server belum siap." },
        { status: 503 }
      );
    }
    if (!isLoginPage) {
      return NextResponse.redirect(new URL("/login", nextUrl));
    }
    return NextResponse.next();
  }

  const forwardedProto = req.headers.get("x-forwarded-proto") || "";
  const isHttps =
    nextUrl.protocol === "https:" ||
    forwardedProto.toLowerCase().includes("https");

  let token = await getToken({
    req,
    secret,
    secureCookie: isHttps || process.env.NODE_ENV === "production",
  });

  // Fallback cookie non-secure hanya diizinkan pada koneksi HTTP non-HTTPS (dev lokal)
  if (!token && !isHttps) {
    token = await getToken({ req, secret, secureCookie: false });
  }

  const isLoggedIn = !!token;

  // Tolak akses tanpa sesi: JSON 401 untuk API route, redirect /login untuk halaman
  if (!isLoggedIn && !isLoginPage) {
    if (isApiRoute) {
      return NextResponse.json(
        { error: "Unauthorized. Silakan login terlebih dahulu." },
        { status: 401 }
      );
    }
    const loginUrl = new URL("/login", nextUrl);
    if (nextUrl.pathname.startsWith("/") && !nextUrl.pathname.startsWith("//")) {
      loginUrl.searchParams.set("callbackUrl", nextUrl.pathname);
    }
    return NextResponse.redirect(loginUrl);
  }

  // Redirect ke / jika sudah login tapi coba akses /login
  if (isLoggedIn && isLoginPage) {
    return NextResponse.redirect(new URL("/", nextUrl));
  }

  // ── Route Protections Berdasarkan Role (Fail-Closed) ───────────────────
  if (isLoggedIn && token) {
    const userRole = token.role as string | undefined;
    const isSuperAdmin = userRole === "SUPER_ADMIN";
    const isAdminOrSuper = userRole === "ADMIN" || userRole === "SUPER_ADMIN";

    // Data Master, Kelola Akun & Export Master Dosen: Khusus SUPER_ADMIN
    if (
      (nextUrl.pathname.startsWith("/master") ||
        nextUrl.pathname.startsWith("/kelola-akun") ||
        nextUrl.pathname.startsWith("/api/export/master-dosen-excel")) &&
      !isSuperAdmin
    ) {
      if (isApiRoute) {
        return NextResponse.json(
          { error: "Forbidden. Hanya Super Admin yang diizinkan." },
          { status: 403 }
        );
      }
      return NextResponse.redirect(new URL("/", nextUrl));
    }

    // Monitoring, Kelola Notifikasi, Laporan Fakultas & Export Fakultas: Khusus SUPER_ADMIN & ADMIN
    if (
      (nextUrl.pathname.startsWith("/monitoring") ||
        nextUrl.pathname.startsWith("/kelola-notifikasi") ||
        nextUrl.pathname.startsWith("/laporan/fakultas") ||
        nextUrl.pathname.startsWith("/api/export/fakultas-excel")) &&
      !isAdminOrSuper
    ) {
      if (isApiRoute) {
        return NextResponse.json(
          { error: "Forbidden. Akses khusus Administrator." },
          { status: 403 }
        );
      }
      return NextResponse.redirect(new URL("/", nextUrl));
    }
  }

  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!api/auth|api/integrasi|_next/static|_next/image|favicon.ico|public/).*)"],
};
