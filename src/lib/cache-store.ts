// src/lib/cache-store.ts
// Shared in-memory cache stores (non-"use server" module).
// Memungkinkan API integrasi (Bearer key) dan Server Actions terautentikasi berbagi
// serta mengosongkan cache secara aman tanpa mengekspor endpoint "use server" publik.

export interface CacheEntry<T> {
  data: T;
  timestamp: number;
}

interface GlobalCacheStores {
  __cduLaporanCacheStore?: Map<string, CacheEntry<unknown>>;
  __cduLaporanInFlight?: Map<string, Promise<unknown>>;
  __cduDashboardCacheStore?: Map<string, CacheEntry<unknown>>;
  __cduDashboardInFlight?: Map<string, Promise<unknown>>;
  __cduSequentialCacheStore?: Map<string, CacheEntry<unknown>>;
  __cduMonitoringFilterCacheStore?: Map<string, CacheEntry<unknown>>;
}

const g = globalThis as unknown as GlobalCacheStores;

export const laporanCacheStore =
  g.__cduLaporanCacheStore ??
  (g.__cduLaporanCacheStore = new Map<string, CacheEntry<unknown>>());

export const inFlightLaporanRequests =
  g.__cduLaporanInFlight ??
  (g.__cduLaporanInFlight = new Map<string, Promise<unknown>>());

export const dashboardCacheStore =
  g.__cduDashboardCacheStore ??
  (g.__cduDashboardCacheStore = new Map<string, CacheEntry<unknown>>());

export const inFlightDashboardRequests =
  g.__cduDashboardInFlight ??
  (g.__cduDashboardInFlight = new Map<string, Promise<unknown>>());

export const sequentialCacheStore =
  g.__cduSequentialCacheStore ??
  (g.__cduSequentialCacheStore = new Map<string, CacheEntry<unknown>>());

export const monitoringFilterCacheStore =
  g.__cduMonitoringFilterCacheStore ??
  (g.__cduMonitoringFilterCacheStore = new Map<string, CacheEntry<unknown>>());

export function clearLaporanMemoryCache(): void {
  laporanCacheStore.clear();
  dashboardCacheStore.clear();
}

export function clearDashboardMemoryCache(): void {
  dashboardCacheStore.clear();
}

export function clearMonitoringMemoryCache(): void {
  sequentialCacheStore.clear();
  monitoringFilterCacheStore.clear();
}
