// src/lib/security.ts
// Utilitas keamanan terpusat: sanitasi URL, HTML escaping, proteksi Excel Formula Injection,
// validasi redirect internal, rate limiter sliding-window, serta sanitasi header & pesan error.

const SAFE_EXTERNAL_PROTOCOLS = new Set(["http:", "https:", "mailto:"]);
const SAFE_IMAGE_DATA_URL_REGEX =
  /^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/i;
const MAX_DATA_IMAGE_LENGTH = 2 * 1024 * 1024; // ~2MB base64

/**
 * Menghapus karakter kontrol ASCII (termasuk NULL, CR, LF, ESC) dari string.
 */
export function stripControlChars(value: string): string {
  return value.replace(/[\u0000-\u001F\u007F]/g, "");
}

/**
 * Meng-escape karakter HTML berbahaya untuk mencegah HTML Injection / XSS pada email maupun template HTML.
 */
export function escapeHtml(value: unknown): string {
  if (value === null || value === undefined) return "";
  const str = String(value);
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
    .replace(/`/g, "&#96;");
}

/**
 * Membersihkan nilai header email/HTTP agar aman dari CRLF / Header Injection.
 */
export function sanitizeHeaderValue(value: string, maxLength = 200): string {
  const cleaned = stripControlChars(value).trim();
  return cleaned.slice(0, maxLength);
}

/**
 * Membersihkan nama file untuk HTTP header Content-Disposition (mencegah CRLF, quotes, dan path traversal).
 */
export function sanitizeContentDispositionFilename(
  filename: string,
  fallback = "export.xlsx"
): string {
  const baseName = stripControlChars(filename)
    .replace(/^.*[\\/]/, "") // hapus direktori path
    .replace(/[^a-zA-Z0-9._ -]/g, "_") // hanya izinkan karakter aman
    .replace(/\s+/g, "_")
    .replace(/\.{2,}/g, ".")
    .replace(/^[._-]+/, "")
    .slice(0, 120);

  return baseName || fallback;
}

/**
 * Melindungi sel Excel/CSV dari Formula Injection (CSV/Excel Injection).
 * String yang diawali `=`, `+`, `-`, `@`, `\t`, `\r` (atau spasi diikuti karakter formula)
 * akan diawali apostrof `'`, kecuali placeholder tunggal `"-"` atau angka negatif murni.
 */
export function sanitizeSpreadsheetCell<T>(value: T): T | string {
  if (typeof value !== "string") return value;
  const cleaned = value.replace(/\u0000/g, "");
  if (cleaned === "" || cleaned === "-") return cleaned;
  // Izinkan angka negatif murni tanpa operator (contoh "-12.5")
  if (/^-\d+(\.\d+)?$/.test(cleaned)) return cleaned;

  if (/^[=+\-@\t\r\n]/.test(cleaned) || /^\s+[=+\-@]/.test(cleaned)) {
    return `'${cleaned}`;
  }
  return cleaned;
}

/**
 * Memvalidasi dan menormalkan URL eksternal (atau relatif internal opsional).
 * Secara ketat menolak `javascript:`, `data:`, `vbscript:`, `file:`, protocol-relative `//`,
 * backslash, karakter kontrol, maupun kredensial yang disematkan di URL.
 */
export function sanitizeSafeUrl(
  rawUrl?: string | null,
  options: { allowRelative?: boolean; allowDataImage?: boolean } = {}
): string {
  if (!rawUrl || typeof rawUrl !== "string") return "";

  const trimmed = rawUrl.trim();
  if (!trimmed) return "";

  // Tolak karakter kontrol / newline / tab (sering digunakan untuk bypass filter skema)
  if (/[\u0000-\u001F\u007F]/.test(trimmed)) return "";

  // Opsi khusus untuk data URI gambar raster aman (bukan SVG)
  if (options.allowDataImage && trimmed.toLowerCase().startsWith("data:")) {
    if (
      trimmed.length <= MAX_DATA_IMAGE_LENGTH &&
      SAFE_IMAGE_DATA_URL_REGEX.test(trimmed)
    ) {
      return trimmed;
    }
    return "";
  }

  // Tolak protocol-relative URL (`//evil.com`) atau backslash bypass (`/\evil.com`)
  if (trimmed.startsWith("//") || trimmed.startsWith("/\\") || trimmed.includes("\\")) {
    return "";
  }

  // Path relatif internal (misal `/monitoring/123`)
  if (trimmed.startsWith("/")) {
    if (!options.allowRelative) return "";
    try {
      const parsed = new URL(trimmed, "https://internal.local");
      if (parsed.origin !== "https://internal.local") return "";
      return `${parsed.pathname}${parsed.search}${parsed.hash}`;
    } catch {
      return "";
    }
  }

  // Jika input sudah mencantumkan skema eksplisit (`scheme:...`)
  const hasExplicitScheme = /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed);
  if (hasExplicitScheme) {
    try {
      const parsed = new URL(trimmed);
      if (!SAFE_EXTERNAL_PROTOCOLS.has(parsed.protocol)) {
        return "";
      }
      if (parsed.protocol !== "mailto:" && !parsed.hostname) {
        return "";
      }
      if (parsed.username || parsed.password) {
        return "";
      }
      return parsed.toString();
    } catch {
      return "";
    }
  }

  // Input berupa domain tanpa skema (misal `drive.google.com/file/...`)
  try {
    const candidate = `https://${trimmed}`;
    const parsed = new URL(candidate);
    if (!parsed.hostname || (!parsed.hostname.includes(".") && parsed.hostname !== "localhost")) {
      return "";
    }
    if (parsed.username || parsed.password) {
      return "";
    }
    return parsed.toString();
  } catch {
    return "";
  }
}

/**
 * Memvalidasi path redirect internal agar kebal terhadap Open Redirect & XSS (`javascript:`).
 */
export function sanitizeRedirectPath(
  rawPath?: string | null,
  fallback = "/"
): string {
  if (!rawPath || typeof rawPath !== "string") return fallback;

  const trimmed = rawPath.trim();
  if (!trimmed) return fallback;
  if (/[\u0000-\u001F\u007F\\]/.test(trimmed)) return fallback;
  if (!trimmed.startsWith("/") || trimmed.startsWith("//")) return fallback;

  try {
    const decoded = decodeURIComponent(trimmed);
    if (/[\u0000-\u001F\u007F\\]/.test(decoded) || decoded.startsWith("//")) {
      return fallback;
    }
  } catch {
    return fallback;
  }

  try {
    const parsed = new URL(trimmed, "https://internal.local");
    if (parsed.origin !== "https://internal.local") return fallback;
    if (parsed.pathname === "/login" || parsed.pathname.startsWith("/login/")) {
      return fallback;
    }
    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return fallback;
  }
}

/**
 * Memvalidasi apakah URL tanda tangan / gambar aman (path `/uploads/...`, URL https/http, atau base64 raster).
 */
export function sanitizeSignatureImageUrl(url?: string | null): string | null {
  if (!url || !url.trim()) return null;
  const safe = sanitizeSafeUrl(url, {
    allowRelative: true,
    allowDataImage: true,
  });
  return safe || null;
}

/**
 * Memvalidasi magic header `%PDF-` dan batas ukuran buffer/Uint8Array PDF sebelum dikirim via email.
 */
export function isValidPdfBuffer(
  data: Uint8Array,
  maxBytes = 10 * 1024 * 1024
): boolean {
  if (!(data instanceof Uint8Array) || data.byteLength < 8 || data.byteLength > maxBytes) {
    return false;
  }
  // %PDF- dalam ASCII bytes: 0x25, 0x50, 0x44, 0x46, 0x2D
  return (
    data[0] === 0x25 &&
    data[1] === 0x50 &&
    data[2] === 0x44 &&
    data[3] === 0x46 &&
    data[4] === 0x2d
  );
}

/**
 * Mengekstrak alamat IP klien dari HTTP headers secara aman.
 */
export function getClientIpFromHeaders(headers: {
  get(name: string): string | null;
}): string {
  const forwarded = headers.get("x-forwarded-for");
  if (forwarded) {
    const firstIp = forwarded.split(",")[0]?.trim();
    if (firstIp && /^[a-fA-F0-9:.]{3,45}$/.test(firstIp)) {
      return firstIp;
    }
  }
  const realIp = headers.get("x-real-ip")?.trim();
  if (realIp && /^[a-fA-F0-9:.]{3,45}$/.test(realIp)) {
    return realIp;
  }
  return "unknown";
}

// ── Sliding-Window In-Memory Rate Limiter ─────────────────────────────────────

interface RateLimitBucket {
  timestamps: number[];
  blockedUntil?: number;
}

const globalForRateLimit = globalThis as unknown as {
  __cduRateLimitStore?: Map<string, RateLimitBucket>;
};

const rateLimitStore =
  globalForRateLimit.__cduRateLimitStore ?? new Map<string, RateLimitBucket>();

if (!globalForRateLimit.__cduRateLimitStore) {
  globalForRateLimit.__cduRateLimitStore = rateLimitStore;
}

const MAX_RATE_LIMIT_KEYS = 5000;

/**
 * Pembatas laju permintaan (sliding window) untuk mitigasi brute-force login & penyalahgunaan AI/email endpoint.
 */
export function checkRateLimit(
  key: string,
  maxRequests: number,
  windowMs: number
): { allowed: boolean; remaining: number; retryAfterSeconds: number } {
  const now = Date.now();
  const windowStart = now - windowMs;

  // Pembersihan berkala agar memori tidak membengkak oleh attacker key-flooding
  if (rateLimitStore.size > MAX_RATE_LIMIT_KEYS) {
    for (const [k, b] of rateLimitStore.entries()) {
      const latest = b.timestamps[b.timestamps.length - 1] ?? 0;
      if (latest < windowStart && (!b.blockedUntil || b.blockedUntil < now)) {
        rateLimitStore.delete(k);
      }
    }
  }

  let bucket = rateLimitStore.get(key);
  if (!bucket) {
    bucket = { timestamps: [] };
    rateLimitStore.set(key, bucket);
  }

  if (bucket.blockedUntil && bucket.blockedUntil > now) {
    return {
      allowed: false,
      remaining: 0,
      retryAfterSeconds: Math.max(1, Math.ceil((bucket.blockedUntil - now) / 1000)),
    };
  }

  bucket.timestamps = bucket.timestamps.filter((ts) => ts > windowStart);

  if (bucket.timestamps.length >= maxRequests) {
    const oldest = bucket.timestamps[0] ?? now;
    const retryMs = Math.max(1000, oldest + windowMs - now);
    return {
      allowed: false,
      remaining: 0,
      retryAfterSeconds: Math.ceil(retryMs / 1000),
    };
  }

  bucket.timestamps.push(now);
  return {
    allowed: true,
    remaining: Math.max(0, maxRequests - bucket.timestamps.length),
    retryAfterSeconds: 0,
  };
}

export function clearRateLimit(key: string): void {
  rateLimitStore.delete(key);
}

/**
 * Mencatat detail error di server secara internal dan mengembalikan pesan aman untuk klien.
 */
export function sanitizeActionError(
  context: string,
  error: unknown,
  fallbackMessage: string
): string {
  console.error(`[Security][${context}]`, error);
  return fallbackMessage;
}
