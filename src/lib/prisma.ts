// src/lib/prisma.ts
// Prisma Client singleton untuk Next.js dengan self-healing dynamic reload di development

import { PrismaClient, Prisma } from "@prisma/client";

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined;
};

function getPrismaInstance(): PrismaClient {
  const current = globalForPrisma.prisma;
  const hasIsSelesai = Boolean(current && (current as any).notification?.fields?.isSelesai);
  const hasNamaPejabat = Boolean(
    (Prisma as any)?.dmmf?.datamodel?.models
      ?.find((m: any) => m.name === "RaporDosenConfig")
      ?.fields?.some((f: any) => f.name === "namaPejabat")
  );

  if (current && (current as any).notification && hasIsSelesai && hasNamaPejabat) {
    return current;
  }

  const fallbackClient =
    (hasIsSelesai && hasNamaPejabat ? current : null) ??
    new PrismaClient({
      log:
        process.env.NODE_ENV === "development"
          ? ["query", "error", "warn"]
          : ["error"],
    });

  globalForPrisma.prisma = fallbackClient;
  return fallbackClient;
}

// Export sebagai Proxy agar selalu mengakses instance Prisma teranyar yang memiliki seluruh model
export const prisma: PrismaClient = new Proxy({} as PrismaClient, {
  get(_target, prop) {
    const instance = getPrismaInstance();
    const val = (instance as any)[prop];
    if (typeof val === "function") {
      return val.bind(instance);
    }
    return val;
  },
});
