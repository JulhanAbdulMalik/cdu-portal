"use client";
// src/components/monitoring/CekEdlinkButton.tsx
// Dua tombol berdampingan "Cek 1–8" (s.d. UTS) dan "Cek 9–16" (s.d. UAS): minta worker menarik
// data sesi kelas ini dari sumber LMS-nya (Edlink atau LMS nusaputra.app), tunggu hasilnya,
// lalu kirim data sesi terbaru ke parent untuk memperbarui grid.
// nusaputra.app: konten + tanggal + dosen per sesi; Edlink: konten saja.
// Hanya sesi di dalam rentang tombol yang diperbarui (dibatasi di server, lib/cek-rentang).
// Kehadiran tidak pernah disentuh.

import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { RefreshCw, Loader2 } from "lucide-react";
import { mintaCekEdlink, getStatusCekEdlink, HasilCekEdlink } from "@/actions/edlink-cek";
import { RENTANG_PARUH, labelRentang, type ParuhCek, type RentangSesi } from "@/lib/cek-rentang";

export interface SesiEdlinkTerbaru {
  id: string;
  nomorSesi: number;
  tanggal: Date | string | null;
  kehadiran: string;
  lectureNote: boolean | null;
  slide: boolean | null;
  video: boolean | null;
  conference: boolean | null;
  tugas: boolean | null;
  kuis: boolean | null;
  dosenPengajarId?: string | null;
  statusPengajar?: "UTAMA" | "TANDEM" | "PENGGANTI_INSIDENTAL" | "PERGANTIAN_TETAP";
  dosenPengajar?: { id: string; nama: string; nidn: string | null } | null;
}

interface CekEdlinkButtonProps {
  kelasId: string;
  kodeKelas: string;
  terpetakan: boolean;
  edlinkSyncedAt?: Date | string | null;
  /** Sumber LMS kelas; menentukan pesan & tooltip. Default Edlink. */
  sumberLms?: "EDLINK" | "NUSAPUTRA_APP";
  /** Tanggal sesi 8 (UTS) kelas ini, "YYYY-MM-DD". Untuk konfirmasi Cek 1–8 setelah UTS lewat. */
  tanggalUts?: string | null;
  /** Dikunci bila ada perubahan belum disimpan (hindari menimpa input staf di layar). */
  disabled?: boolean;
  /** Dipanggil setelah cek selesai; `rentang` = sesi yang boleh berubah (sesi lain tidak disentuh). */
  onSelesai: (sesi: SesiEdlinkTerbaru[], syncedAt: Date | string | null, rentang: RentangSesi) => void;
}

const INTERVAL_MS = 2500;
const BATAS_TUNGGU_MS = 3 * 60 * 1000;
const PARUH_LIST: ParuhCek[] = ["PARUH_1", "PARUH_2"];

const LABEL_KONTEN: Record<string, string> = {
  lectureNote: "LN",
  slide: "Slide",
  video: "Video",
  conference: "Conference",
  tugas: "Tugas",
  kuis: "Kuis",
  tanggal: "Tanggal",
  statusPengajar: "Dosen",
  dosenPengajarId: "Dosen",
  dosenPengajar: "Dosen",
};

function formatWaktu(v?: Date | string | null) {
  if (!v) return null;
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleString("id-ID", {
    timeZone: "Asia/Jakarta",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatTanggal(ymd: string) {
  const d = new Date(`${ymd}T00:00:00.000Z`);
  if (Number.isNaN(d.getTime())) return ymd;
  return d.toLocaleDateString("id-ID", {
    timeZone: "UTC",
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  });
}

/** Tanggal hari ini di WIB, "YYYY-MM-DD". */
function hariIniWib(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(new Date());
}

function ringkasHasil(hasil: HasilCekEdlink | null, namaSumber: string, labelSesi: string): string {
  const n = hasil?.sesiDiperbarui ?? 0;
  if (n === 0) return `Sesi ${labelSesi}: data sudah sesuai ${namaSumber}, tidak ada perubahan.`;
  const perSesi = new Map<number, string[]>();
  for (const p of hasil?.perubahan ?? []) {
    // Konten hanya dilaporkan bila naik ke true; tanggal/dosen setiap kali berubah.
    // Kehadiran tidak pernah disinkronkan.
    if (!(p.field in LABEL_KONTEN)) continue;
    const isKonten = !["tanggal", "statusPengajar", "dosenPengajarId", "dosenPengajar"].includes(p.field);
    if (isKonten && p.ke !== true) continue;
    const arr = perSesi.get(p.nomorSesi) ?? [];
    if (!arr.includes(LABEL_KONTEN[p.field])) arr.push(LABEL_KONTEN[p.field]);
    perSesi.set(p.nomorSesi, arr);
  }
  const detail = [...perSesi.entries()]
    .sort((a, b) => a[0] - b[0])
    .slice(0, 6)
    .map(([no, f]) => `S${no}: ${f.join(", ")}`)
    .join(" • ");
  const baru = hasil?.dosenBaru?.length ?? 0;
  return `Sesi ${labelSesi}: ${n} sesi diperbarui${detail ? ` - ${detail}` : ""}${
    baru ? ` • ${baru} dosen baru ditambahkan` : ""
  }`;
}

export default function CekEdlinkButton({
  kelasId,
  kodeKelas,
  terpetakan,
  edlinkSyncedAt,
  sumberLms = "EDLINK",
  tanggalUts,
  disabled,
  onSelesai,
}: CekEdlinkButtonProps) {
  const namaSumber = sumberLms === "NUSAPUTRA_APP" ? "nusaputra.app" : "Edlink";
  // Paruh yang sedang dicek (null = tidak ada). Satu kelas hanya satu cek berjalan.
  const [berjalan, setBerjalan] = useState<ParuhCek | null>(null);
  // Waktu sinkron hasil cek lokal (per kelas); fallback ke nilai dari server.
  const [syncLokal, setSyncLokal] = useState<{ kelasId: string; at: Date | string | null } | null>(null);
  const syncedAt = syncLokal?.kelasId === kelasId ? syncLokal.at : edlinkSyncedAt;
  const aktif = useRef(true);

  useEffect(() => {
    aktif.current = true;
    return () => {
      aktif.current = false;
    };
  }, [kelasId]);

  async function handleCek(paruh: ParuhCek) {
    if (berjalan) return;
    const rentang = RENTANG_PARUH[paruh];
    const labelSesi = labelRentang(rentang);

    // Konfirmasi (tidak memblokir) bila paruh 1 dicek setelah UTS kelas ini lewat.
    if (paruh === "PARUH_1" && tanggalUts && tanggalUts < hariIniWib()) {
      const lanjut = window.confirm(
        `UTS kelas [${kodeKelas}] sudah lewat (${formatTanggal(tanggalUts)}).\n\n` +
          `Yakin tetap memperbarui data sesi 1–8 dari ${namaSumber}?`
      );
      if (!lanjut) return;
    }

    setBerjalan(paruh);
    const toastId = toast.loading(`Mengecek [${kodeKelas}] sesi ${labelSesi} dari ${namaSumber}…`);
    try {
      const res = await mintaCekEdlink(kelasId, paruh);
      if (!res.success || !res.requestId) {
        toast.error(res.error || `Gagal memulai cek ${namaSumber}`, { id: toastId });
        return;
      }
      const mulai = Date.now();
      while (aktif.current && Date.now() - mulai < BATAS_TUNGGU_MS) {
        await new Promise((r) => setTimeout(r, INTERVAL_MS));
        const st = await getStatusCekEdlink(res.requestId);
        if (!st.success || !st.data) {
          toast.error(st.error || "Gagal memuat status cek", { id: toastId });
          return;
        }
        if (st.data.status === "SELESAI") {
          if (st.data.sesi) onSelesai(st.data.sesi, st.data.edlinkSyncedAt, st.data.rentang ?? rentang);
          setSyncLokal({ kelasId, at: st.data.edlinkSyncedAt });
          toast.success(ringkasHasil(st.data.hasil, namaSumber, labelSesi), {
            id: toastId,
            duration: 8000,
          });
          return;
        }
        if (st.data.status === "GAGAL") {
          toast.error(`Cek ${namaSumber} sesi ${labelSesi} gagal: ${st.data.error || "tidak diketahui"}`, {
            id: toastId,
          });
          return;
        }
      }
      if (aktif.current) {
        toast.warning(`Worker ${namaSumber} belum merespons. Coba lagi beberapa saat lagi.`, { id: toastId });
      } else {
        toast.dismiss(toastId);
      }
    } catch {
      toast.error(`Terjadi kesalahan saat cek ${namaSumber}`, { id: toastId });
    } finally {
      if (aktif.current) setBerjalan(null);
    }
  }

  const waktu = formatWaktu(syncedAt);

  function titleFor(paruh: ParuhCek) {
    const labelSesi = labelRentang(RENTANG_PARUH[paruh]);
    const ujian = paruh === "PARUH_1" ? "s.d. UTS" : "s.d. UAS";
    if (!terpetakan) return `Kelas ini belum terhubung ke ${namaSumber}`;
    if (disabled) return `Simpan perubahan terlebih dahulu sebelum cek dari ${namaSumber}`;
    if (berjalan && berjalan !== paruh) return "Tunggu cek yang sedang berjalan selesai";
    const isi = sumberLms === "NUSAPUTRA_APP" ? "konten, tanggal & dosen" : "konten";
    return `Cek ${namaSumber}: ambil ${isi} sesi ${labelSesi} (${ujian}) [${kodeKelas}]. Sesi lain tidak diubah.${
      waktu ? ` Terakhir cek: ${waktu}` : ""
    }`;
  }

  return (
    <div className="inline-flex items-center gap-1" role="group" aria-label={`Cek ${namaSumber}`}>
      {PARUH_LIST.map((paruh) => {
        const sedang = berjalan === paruh;
        return (
          <button
            key={paruh}
            type="button"
            onClick={() => handleCek(paruh)}
            disabled={!!berjalan || !terpetakan || disabled}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-sky-50 text-sky-700 hover:bg-sky-100 border border-sky-200 text-xs font-semibold whitespace-nowrap transition-all shadow-xs cursor-pointer active:scale-95 disabled:opacity-50 disabled:cursor-not-allowed disabled:active:scale-100"
            title={titleFor(paruh)}
          >
            {sedang ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />}
            <span>{sedang ? "Mengecek…" : `Cek ${labelRentang(RENTANG_PARUH[paruh])}`}</span>
          </button>
        );
      })}
      {waktu && !berjalan && (
        <span className="hidden xl:inline text-[10px] font-medium text-sky-600/80" title={`Terakhir cek ${namaSumber}`}>
          · {waktu}
        </span>
      )}
    </div>
  );
}
