"use client";
// src/app/(dashboard)/monitoring/MonitoringGridClient.tsx
// Compact & High-Speed 3-Pillar Monitoring Grid with Live Conference Tracker & Quick Actions

import { useState, useEffect, useTransition, useRef, useMemo } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  Calendar,
  CheckCircle2,
  Clock,
  FileSpreadsheet,
  HelpCircle,
  Laptop,
  Building,
  Save,
  User,
  Users,
  AlertTriangle,
  Sparkles,
  ArrowRight,
  ArrowLeft,
  FileText,
  Presentation,
  Video,
  CheckSquare,
  CheckCheck,
  HelpCircle as QuizIcon,
  Video as VideoIcon,
  Zap,
  Layers,
  ChevronDown,
  MessageSquare,
  UserCog,
  UserCheck,
  ArrowRightLeft,
  GraduationCap,
  DoorClosed,
  Copy,
  Check,
} from "lucide-react";
import {
  updateSingleMonitoringSesi,
  updateBatchMonitoringSesi,
  quickSetAllAttendance,
  quickSetAllPillars,
  gantiDosenSesiAction,
} from "@/actions/monitoring";
import { calculateClassSummary } from "@/lib/score-calculator";
import ImportEdlinkModal from "@/components/monitoring/ImportEdlinkModal";
import GantiDosenModal, { DosenItemOption } from "@/components/monitoring/GantiDosenModal";
import CekEdlinkButton, { SesiEdlinkTerbaru } from "@/components/monitoring/CekEdlinkButton";
import BukaEdlinkButton from "@/components/monitoring/BukaEdlinkButton";
import BukaNusaputraAppButton from "@/components/monitoring/BukaNusaputraAppButton";
import { ParsedSesiData } from "@/lib/excel-parser";
import {
  getEstimatedSessionDate,
  DEFAULT_SEMESTER_START_DATE,
  formatDateShort,
  HariLiburItem,
  formatPct,
} from "@/lib/utils";

const CATATAN_PRESETS = [
  "Ganti hari",
  "Tanggal merah",
  "Dinas luar",
  "Cuti",
  "Sakit",
  "Online",
  "Praktikum"
] as const;

interface MonitoringSesiData {
  id: string;
  nomorSesi: number;
  jenisSesi: "REGULER" | "UTS" | "UAS";
  tanggal?: string | Date | null;
  sumberData?: string;
  kehadiran: "HADIR" | "TIDAK_HADIR" | "HADIR_TIDAK_LENGKAP" | "BELUM_DIISI" | "ALPHA" | "HADIR_TDK_LENGKAP";
  lectureNote: boolean | null;
  slide: boolean | null;
  video: boolean | null;
  conference: boolean | null;
  tugas: boolean | null;
  kuis: boolean | null;
  catatanCdu?: string | null;
  catatan?: string | null;
  isKhadiranOnly?: boolean;
  dosenPengajarId?: string | null;
  dosenPengajar?: {
    id: string;
    nama: string;
    nidn?: string | null;
  } | null;
  statusPengajar?: "UTAMA" | "TANDEM" | "PENGGANTI_INSIDENTAL" | "PERGANTIAN_TETAP";
  catatanGantiDosen?: string | null;
}

interface KelasDetailData {
  id: string;
  kodeKelas: string;
  jadwalHari: string;
  jadwalJam: string;
  ruangan?: string | null;
  modePembelajaran: "DARING" | "LURING" | "BIMBINGAN";
  edlinkGroupId?: number | null;
  edlinkSyncedAt?: Date | string | null;
  sumberLms?: "EDLINK" | "NUSAPUTRA_APP";
  externalUrl?: string | null;
  externalSyncedAt?: Date | string | null;
  semester: {
    id: string;
    tahunAkademik: string;
    periode: string;
    tanggalMulai?: Date | string | null;
    hariLibur?: HariLiburItem[];
  };
  mataKuliah: {
    id: string;
    kode: string;
    nama: string;
    sks: number;
    prodi: {
      nama: string;
      kode: string;
    };
  };
  dosen: {
    id: string;
    nama: string;
    nidn: string | null;
    email: string | null;
  };
  dosen2?: {
    id: string;
    nama: string;
    nidn: string | null;
    email?: string | null;
  } | null;
  monitoringSesi: MonitoringSesiData[];
  dosenList?: DosenItemOption[];
}

interface SimpleKelasItem {
  id: string;
  kodeKelas: string;
  mataKuliah: { nama: string; kode: string; prodi?: { id: string; nama: string } };
  dosen: { nama: string };
  dosen2?: { nama: string } | null;
}

interface MonitoringGridClientProps {
  kelasList: SimpleKelasItem[];
  currentKelas: KelasDetailData | null;
  selectedKelasId: string;
  filterProdiId?: string;
}

export default function MonitoringGridClient({
  kelasList,
  currentKelas,
  selectedKelasId,
  filterProdiId,
}: MonitoringGridClientProps) {
  const router = useRouter();

  const [sesiList, setSesiList] = useState<MonitoringSesiData[]>(
    currentKelas?.monitoringSesi || []
  );
  const [customCatatanIds, setCustomCatatanIds] = useState<Record<string, boolean>>({});
  const [navigatingNext, setNavigatingNext] = useState(false);

  // Navigation list state initialized with server-provided kelasList
  // and synchronized with client queue to keep sequence steady across saves
  const [activeQueueList, setActiveQueueList] = useState<SimpleKelasItem[]>(kelasList);

  useEffect(() => {
    setActiveQueueList(kelasList);
  }, [kelasList]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      const currentSearch = window.location.search;
      const stored = localStorage.getItem("cdu_monitoring_nav_queue");
      if (stored) {
        const parsed = JSON.parse(stored);
        if (
          parsed &&
          parsed.search === currentSearch &&
          Array.isArray(parsed.items) &&
          parsed.items.length > 0 &&
          parsed.items.some((item: any) => item.id === (currentKelas?.id || selectedKelasId))
        ) {
          setActiveQueueList(parsed.items);
          return;
        }
      }

      if (kelasList && kelasList.length > 0) {
        localStorage.setItem(
          "cdu_monitoring_nav_queue",
          JSON.stringify({
            search: currentSearch,
            items: kelasList,
            timestamp: Date.now(),
          })
        );
      }
    } catch {
      // ignore
    }
  }, [currentKelas?.id, selectedKelasId, kelasList]);

  // Sequential Class Navigation Logic
  const currentIndex = useMemo(() => {
    return activeQueueList.findIndex((k) => k.id === (currentKelas?.id || selectedKelasId));
  }, [activeQueueList, currentKelas?.id, selectedKelasId]);

  const prevKelas = currentIndex > 0 ? activeQueueList[currentIndex - 1] : null;
  const nextKelas = currentIndex >= 0 && currentIndex < activeQueueList.length - 1 ? activeQueueList[currentIndex + 1] : null;

  // Helper untuk membentuk URL kelas tujuan dengan mempertahankan searchParams yang ada
  function getKelasUrl(targetId: string) {
    if (typeof window === "undefined") return `/monitoring/${targetId}`;
    const search = window.location.search;
    return `/monitoring/${targetId}${search}`;
  }

  // Prefetch halaman kelas berikutnya & sebelumnya di latar belakang agar transisi navigasi instan
  useEffect(() => {
    if (nextKelas?.id) {
      router.prefetch(getKelasUrl(nextKelas.id));
    }
    if (prevKelas?.id) {
      router.prefetch(getKelasUrl(prevKelas.id));
    }
  }, [nextKelas?.id, prevKelas?.id]);

  // Baseline data yang tersimpan di server untuk deteksi perubahan presisi (Dirty Checking)
  const savedBaselineRef = useRef<Record<string, MonitoringSesiData>>({});

  // Sync sesiList ONLY when switching to a different class ID
  useEffect(() => {
    if (currentKelas?.monitoringSesi) {
      setSesiList(currentKelas.monitoringSesi);
      const initialMap: Record<string, MonitoringSesiData> = {};
      currentKelas.monitoringSesi.forEach((s) => {
        initialMap[s.id] = { ...s };
      });
      savedBaselineRef.current = initialMap;
      setHasUnsavedChanges(false);
    }
  }, [currentKelas?.id]);

  const [saving, setSaving] = useState(false);
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
  const [isImportModalOpen, setIsImportModalOpen] = useState(false);
  const [isPending, startTransition] = useTransition();
  const [copiedDosen, setCopiedDosen] = useState(false);

  const handleCopyDosenName = async (e?: React.MouseEvent) => {
    e?.stopPropagation();
    if (!currentKelas?.dosen?.nama) return;
    try {
      if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(currentKelas.dosen.nama);
      } else {
        const textArea = document.createElement("textarea");
        textArea.value = currentKelas.dosen.nama;
        textArea.style.position = "fixed";
        textArea.style.left = "-999999px";
        document.body.appendChild(textArea);
        textArea.focus();
        textArea.select();
        document.execCommand("copy");
        document.body.removeChild(textArea);
      }
      setCopiedDosen(true);
      toast.success(`Nama dosen berhasil disalin: "${currentKelas.dosen.nama}"`, {
        duration: 2000,
      });
      setTimeout(() => setCopiedDosen(false), 2000);
    } catch {
      toast.error("Gagal menyalin nama dosen");
    }
  };

  // State Dialog Konfirmasi Aksi Cepat
  const [confirmDialog, setConfirmDialog] = useState<{
    isOpen: boolean;
    type: "ALL_HADIR" | "ALL_PILLARS" | null;
    title: string;
    description: string;
    confirmLabel: string;
    confirmColor: "emerald" | "brand";
    action: () => void;
  }>({
    isOpen: false,
    type: null,
    title: "",
    description: "",
    confirmLabel: "",
    confirmColor: "emerald",
    action: () => {},
  });

  // Handler update grid state setelah sukses import Excel Edlink
  function handleSuccessApply(parsedSesi: ParsedSesiData[]) {
    setSesiList((prev) =>
      prev.map((s) => {
        const p = parsedSesi.find((x) => x.nomorSesi === s.nomorSesi);
        if (!p) return s;
        const isExam = s.nomorSesi === 8 || s.nomorSesi === 16;
        return {
          ...s,
          lectureNote: isExam ? null : p.lectureNote,
          slide: isExam ? null : p.slide,
          video: isExam ? null : p.video,
          conference: isExam ? null : p.conference,
          tugas: isExam ? null : p.tugas,
          kuis: isExam ? null : p.kuis,
        };
      })
    );
    setHasUnsavedChanges(true);
  }

  // Handler setelah tombol "Cek Edlink" / "Cek nusaputra.app" selesai: data sudah tersimpan
  // di server oleh worker, jadi grid cukup menyelaraskan nilai terbaru (tanpa menandai ada
  // perubahan). Konten selalu; tanggal & dosen pengajar sesi (diisi oleh Cek
  // nusaputra.app) juga ikut diselaraskan. Kehadiran tetap milik operator.
  // Tanggal sesi 8 (UTS) kelas ini: tanggal di CDU, atau estimasi kalender bila belum diisi.
  // Dipakai tombol "Cek 1–8" untuk konfirmasi bila UTS sudah lewat.
  const tanggalUtsKelas = useMemo(() => {
    const uts = sesiList.find((s) => s.nomorSesi === 8);
    if (uts?.tanggal) {
      return typeof uts.tanggal === "string"
        ? uts.tanggal.split("T")[0]
        : new Date(uts.tanggal).toISOString().split("T")[0];
    }
    if (!currentKelas) return null;
    const semStartStr = currentKelas.semester?.tanggalMulai
      ? new Date(currentKelas.semester.tanggalMulai).toISOString().split("T")[0]
      : DEFAULT_SEMESTER_START_DATE;
    const est = getEstimatedSessionDate(8, currentKelas.jadwalHari, semStartStr, currentKelas.semester?.hariLibur);
    return est ? est.toISOString().split("T")[0] : null;
  }, [sesiList, currentKelas]);

  function handleCekEdlinkSelesai(
    sesiTerbaru: SesiEdlinkTerbaru[],
    _syncedAt: Date | string | null,
    rentang: { mulai: number; sampai: number }
  ) {
    void _syncedAt;
    setSesiList((prev) =>
      prev.map((s) => {
        // Hanya sesi dalam rentang tombol (Cek 1–8 / Cek 9–16) yang mungkin berubah di server.
        if (s.nomorSesi < rentang.mulai || s.nomorSesi > rentang.sampai) return s;
        const t = sesiTerbaru.find((x) => x.id === s.id);
        if (!t) return s;
        const updated: MonitoringSesiData = {
          ...s,
          tanggal: t.tanggal,
          ...(t.statusPengajar !== undefined
            ? {
                dosenPengajarId: t.dosenPengajarId ?? null,
                dosenPengajar: t.dosenPengajar ?? null,
                statusPengajar: t.statusPengajar,
              }
            : {}),
          lectureNote: t.lectureNote,
          slide: t.slide,
          video: t.video,
          conference: t.conference,
          tugas: t.tugas,
          kuis: t.kuis,
        };
        if (savedBaselineRef.current[s.id]) {
          savedBaselineRef.current[s.id] = { ...updated };
        }
        return updated;
      })
    );
    try {
      if (typeof window !== "undefined") {
        localStorage.setItem("cdu_monitoring_last_sync", Date.now().toString());
        if (typeof BroadcastChannel !== "undefined") {
          const channel = new BroadcastChannel("cdu_monitoring_sync");
          channel.postMessage({ type: "MONITORING_UPDATED", kelasId: currentKelas?.id });
          channel.close();
        }
      }
    } catch {}
  }

  // Prompt warning if user tries to close/navigate away with unsaved changes
  useEffect(() => {
    function handleBeforeUnload(e: BeforeUnloadEvent) {
      if (hasUnsavedChanges) {
        e.preventDefault();
        e.returnValue = "";
      }
    }
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [hasUnsavedChanges]);

  // ── State Modal Ganti Dosen ────────────────────────────────────────────────
  const [gantiDosenModal, setGantiDosenModal] = useState<{
    isOpen: boolean;
    targetMode: "SINGLE" | "RANGE_S1_8" | "RANGE_S9_16" | "CUSTOM";
    sesiNomor: number;
    initialDosenId?: string | null;
    initialStatus?: "UTAMA" | "TANDEM" | "PENGGANTI_INSIDENTAL" | "PERGANTIAN_TETAP";
    initialCatatan?: string | null;
  }>({
    isOpen: false,
    targetMode: "SINGLE",
    sesiNomor: 1,
    initialDosenId: null,
    initialStatus: "UTAMA",
    initialCatatan: "",
  });

  function openGantiDosenForSession(sesi: MonitoringSesiData) {
    const isTandem = Boolean(
      currentKelas?.dosen2 &&
      (sesi.dosenPengajarId === currentKelas.dosen2.id || sesi.statusPengajar === "TANDEM")
    );
    setGantiDosenModal({
      isOpen: true,
      targetMode: "SINGLE",
      sesiNomor: sesi.nomorSesi,
      initialDosenId: sesi.dosenPengajarId || (sesi.dosenPengajar?.id ?? null),
      initialStatus:
        sesi.statusPengajar ||
        (isTandem ? "TANDEM" : sesi.dosenPengajarId ? "PENGGANTI_INSIDENTAL" : "UTAMA"),
      initialCatatan: sesi.catatanGantiDosen || "",
    });
  }

  function openGantiDosenRange(mode: "RANGE_S1_8" | "RANGE_S9_16" | "CUSTOM") {
    const defaultDosenId =
      mode === "RANGE_S9_16" && currentKelas?.dosen2 ? currentKelas.dosen2.id : null;
    const defaultStatus = defaultDosenId ? "TANDEM" : "PERGANTIAN_TETAP";
    const defaultCatatan = defaultDosenId
      ? "Pembagian Sesi Tandem"
      : mode === "RANGE_S9_16"
      ? "Evaluasi CDU: Pergantian Dosen Pasca-UTS"
      : "";

    setGantiDosenModal({
      isOpen: true,
      targetMode: mode,
      sesiNomor: mode === "RANGE_S1_8" ? 1 : mode === "RANGE_S9_16" ? 9 : 1,
      initialDosenId: defaultDosenId,
      initialStatus: defaultStatus,
      initialCatatan: defaultCatatan,
    });
  }

  function handleGantiDosenSuccess(result: {
    nomorSesiMulai: number;
    nomorSesiSampai: number;
    dosenPengajarId: string | null;
    statusPengajar: "UTAMA" | "TANDEM" | "PENGGANTI_INSIDENTAL" | "PERGANTIAN_TETAP";
    catatanGantiDosen: string | null;
    dosenPengajarObj: DosenItemOption | null;
  }) {
    setSesiList((prev) =>
      prev.map((s) => {
        if (s.nomorSesi >= result.nomorSesiMulai && s.nomorSesi <= result.nomorSesiSampai) {
          const updated = {
            ...s,
            dosenPengajarId: result.dosenPengajarId,
            dosenPengajar: result.dosenPengajarObj
              ? {
                  id: result.dosenPengajarObj.id,
                  nama: result.dosenPengajarObj.nama,
                  nidn: result.dosenPengajarObj.nidn,
                }
              : null,
            statusPengajar: result.statusPengajar,
            catatanGantiDosen: result.catatanGantiDosen,
          };
          if (savedBaselineRef.current[s.id]) {
            savedBaselineRef.current[s.id] = { ...updated };
          }
          return updated;
        }
        return s;
      })
    );

    // Notifikasi cross-tab real-time ke halaman /monitoring
    try {
      if (typeof window !== "undefined") {
        localStorage.setItem("cdu_monitoring_last_sync", Date.now().toString());
        if (typeof BroadcastChannel !== "undefined") {
          const channel = new BroadcastChannel("cdu_monitoring_sync");
          channel.postMessage({ type: "MONITORING_UPDATED", kelasId: currentKelas?.id });
          channel.close();
        }
      }
    } catch {}
  }

  // Deteksi dosen pengajar unik di sesi perkuliahan untuk visual overview
  const pengajarSesiMap = useMemo(() => {
    const map = new Map<string, { nama: string; status: string; sesiList: number[] }>();
    sesiList.forEach((s) => {
      const isSub = s.dosenPengajar && s.statusPengajar && s.statusPengajar !== "UTAMA";
      const key = isSub ? s.dosenPengajar!.id : "UTAMA";
      const nama = isSub ? s.dosenPengajar!.nama : (currentKelas?.dosen.nama || "Dosen Utama");
      const status = isSub ? s.statusPengajar! : "UTAMA";

      if (!map.has(key)) {
        map.set(key, { nama, status, sesiList: [s.nomorSesi] });
      } else {
        map.get(key)!.sesiList.push(s.nomorSesi);
      }
    });
    return map;
  }, [sesiList, currentKelas]);

  // Hitung Metrik & Kuota 3 Pilar
  const summary = calculateClassSummary(
    sesiList,
    currentKelas?.modePembelajaran || "DARING"
  );

  // ── Handler Toggle Kehadiran (Local State Only) ───────────────────────────
  function handleKehadiranChange(
    sesiId: string,
    kehadiran: "HADIR" | "TIDAK_HADIR" | "HADIR_TIDAK_LENGKAP" | "BELUM_DIISI"
  ) {
    setSesiList((prev) =>
      prev.map((s) => (s.id === sesiId ? { ...s, kehadiran } : s))
    );
    setHasUnsavedChanges(true);
  }

  // ── Handler Toggle Komponen Materi (Local State Only) ─────────────────────
  function handleContentToggle(
    sesiId: string,
    field: "lectureNote" | "slide" | "video" | "conference" | "tugas" | "kuis"
  ) {
    setSesiList((prev) =>
      prev.map((s) => {
        if (
          s.id === sesiId &&
          (!s.isKhadiranOnly ||
            (currentKelas?.modePembelajaran === "BIMBINGAN" &&
              (field === "conference" || field === "video")))
        ) {
          return { ...s, [field]: !s[field] };
        }
        return s;
      })
    );
    setHasUnsavedChanges(true);
  }

  // ── Handler Klaim 1 Pilar Sekaligus (Dua-duanya Terceklis) ──────────────────
  function handleTogglePilar(sesiId: string, pilarNumber: 1 | 2 | 3) {
    setSesiList((prev) =>
      prev.map((s) => {
        if (
          s.id !== sesiId ||
          (s.isKhadiranOnly && currentKelas?.modePembelajaran !== "BIMBINGAN")
        )
          return s;

        if (pilarNumber === 1) {
          const bothActive = Boolean(s.lectureNote && s.slide);
          return {
            ...s,
            lectureNote: !bothActive,
            slide: !bothActive,
          };
        } else if (pilarNumber === 2) {
          const bothActive = Boolean(s.tugas && s.kuis);
          return {
            ...s,
            tugas: !bothActive,
            kuis: !bothActive,
          };
        } else if (pilarNumber === 3) {
          const bothActive = Boolean(s.video && s.conference);
          return {
            ...s,
            video: !bothActive,
            conference: !bothActive,
          };
        }

        return s;
      })
    );
    setHasUnsavedChanges(true);
  }

  // ── Handler Ubah Tanggal Sesi (Ganti Hari / Custom) ────────────────────────
  function handleTanggalChange(sesiId: string, newDateStr: string) {
    setSesiList((prev) =>
      prev.map((s) => {
        if (s.id === sesiId) {
          const semStartStr = currentKelas?.semester?.tanggalMulai
            ? new Date(currentKelas.semester.tanggalMulai).toISOString().split("T")[0]
            : DEFAULT_SEMESTER_START_DATE;
          const defDate = getEstimatedSessionDate(
            s.nomorSesi,
            currentKelas?.jadwalHari,
            semStartStr,
            currentKelas?.semester?.hariLibur
          ).toISOString().split("T")[0];

          const isDifferent = newDateStr && newDateStr !== defDate;
          let updatedCatatan = s.catatanCdu ?? s.catatan;
          if (isDifferent) {
            if (!updatedCatatan || updatedCatatan.trim() === "") {
              updatedCatatan = "Ganti hari";
            }
          } else if (updatedCatatan === "Ganti hari") {
            updatedCatatan = null;
          }

          return {
            ...s,
            tanggal: newDateStr ? new Date(`${newDateStr}T00:00:00.000Z`) : null,
            catatan: updatedCatatan,
            catatanCdu: updatedCatatan,
          };
        }
        return s;
      })
    );
    setHasUnsavedChanges(true);
  }

  // ── Handler Catatan ────────────────────────────────────────────────────────
  function handleCatatanChange(sesiId: string, catatan: string) {
    const updated = sesiList.map((s) => (s.id === sesiId ? { ...s, catatan, catatanCdu: catatan } : s));
    setSesiList(updated);
    setHasUnsavedChanges(true);
  }

  // ── Quick Action: Set Semua Hadir (Dengan Konfirmasi) ──────────────────────
  function requestQuickSetAllHadir() {
    if (!currentKelas) return;
    setConfirmDialog({
      isOpen: true,
      type: "ALL_HADIR",
      title: "Konfirmasi Set Semua Hadir",
      description: `Apakah Anda yakin ingin mengubah status kehadiran seluruh sesi (Sesi 1 s/d 16) menjadi HADIR untuk kelas [${currentKelas.kodeKelas}]?`,
      confirmLabel: "Ya, Set Semua Hadir",
      confirmColor: "emerald",
      action: () => {
        setSesiList((prev) => prev.map((s) => ({ ...s, kehadiran: "HADIR" })));
        setHasUnsavedChanges(true);
        setConfirmDialog((prev) => ({ ...prev, isOpen: false }));
        toast.success("Semua sesi diatur ke HADIR. Klik 'Simpan Perubahan' di atas untuk menyimpan ke server.");
      },
    });
  }

  // ── Quick Action: Set Semua 3 Pilar Lengkap (Dengan Konfirmasi) ────────────
  function requestQuickSetAllPillarsComplete() {
    if (!currentKelas) return;
    setConfirmDialog({
      isOpen: true,
      type: "ALL_PILLARS",
      title: "Konfirmasi Set 3 Pilar Lengkap",
      description: `Apakah Anda yakin ingin mengatur seluruh sesi reguler (Sesi 1–7 & 9–15) menjadi 3 Pilar Lengkap (Slide, Tugas, Video) dengan skor 3/3 untuk kelas [${currentKelas.kodeKelas}]?`,
      confirmLabel: "Ya, Set 3 Pilar Lengkap",
      confirmColor: "brand",
      action: () => {
        setSesiList((prev) =>
          prev.map((s) => {
            if (s.nomorSesi === 8 || s.nomorSesi === 16) return s;
            return {
              ...s,
              slide: true,
              tugas: true,
              video: true,
            };
          })
        );
        setHasUnsavedChanges(true);
        setConfirmDialog((prev) => ({ ...prev, isOpen: false }));
        toast.success("Semua sesi reguler diatur ke 3 Pilar Lengkap. Klik 'Simpan Perubahan' di atas untuk menyimpan ke server.");
      },
    });
  }

  // ── Core Simpan Data ke Server (dengan timeout guard & retry 1x otomatis) ──
  async function saveDataInternal(): Promise<boolean> {
    if (!currentKelas) return false;

    // Dirty Checking: Cari hanya sesi yang nilainya berbeda dari baseline tersimpan
    const dirtySesi = sesiList.filter((s) => {
      const base = savedBaselineRef.current[s.id];
      if (!base) return true;
      const baseCatatan = (base.catatanCdu ?? base.catatan ?? "").trim();
      const currentCatatan = (s.catatanCdu ?? s.catatan ?? "").trim();
      const baseDate = base.tanggal ? new Date(base.tanggal).toISOString().split("T")[0] : "";
      const currentDate = s.tanggal ? new Date(s.tanggal).toISOString().split("T")[0] : "";

      return (
        base.kehadiran !== s.kehadiran ||
        base.lectureNote !== s.lectureNote ||
        base.slide !== s.slide ||
        base.video !== s.video ||
        base.conference !== s.conference ||
        base.tugas !== s.tugas ||
        base.kuis !== s.kuis ||
        baseCatatan !== currentCatatan ||
        base.dosenPengajarId !== s.dosenPengajarId ||
        base.statusPengajar !== s.statusPengajar ||
        (base.catatanGantiDosen ?? "") !== (s.catatanGantiDosen ?? "") ||
        baseDate !== currentDate
      );
    });

    // Jika tidak ada perubahan sama sekali, tandai bersih dan return true seketika (0 ms)
    if (dirtySesi.length === 0) {
      setHasUnsavedChanges(false);
      return true;
    }

    setSaving(true);

    // Bungkus request dengan timeout 12 detik agar tidak menunggu selamanya
    function callWithTimeout<T>(fn: () => Promise<T>, ms: number): Promise<T> {
      return Promise.race([
        fn(),
        new Promise<T>((_, reject) =>
          setTimeout(() => reject(new Error("TIMEOUT")), ms)
        ),
      ]);
    }

    try {
      const semStartStr = currentKelas.semester?.tanggalMulai
        ? new Date(currentKelas.semester.tanggalMulai).toISOString().split("T")[0]
        : DEFAULT_SEMESTER_START_DATE;

      const payload = dirtySesi.map((s) => {
        const defDate = getEstimatedSessionDate(
          s.nomorSesi,
          currentKelas.jadwalHari,
          semStartStr,
          currentKelas.semester?.hariLibur
        ).toISOString().split("T")[0];

        const rawDateStr = s.tanggal
          ? (typeof s.tanggal === "string" ? s.tanggal.split("T")[0] : s.tanggal.toISOString().split("T")[0])
          : defDate;
        const finalTanggal = `${rawDateStr}T00:00:00.000Z`;
        return {
          id: s.id,
          kehadiran: s.kehadiran,
          lectureNote: s.lectureNote,
          slide: s.slide,
          video: s.video,
          conference: s.conference,
          tugas: s.tugas,
          kuis: s.kuis,
          catatanCdu: s.catatanCdu ?? s.catatan ?? null,
          tanggal: finalTanggal,
          dosenPengajarId: s.dosenPengajarId ?? null,
          statusPengajar: s.statusPengajar ?? "UTAMA",
          catatanGantiDosen: s.catatanGantiDosen ?? null,
        };
      });

      // Eksekusi dengan retry 1x otomatis jika timeout / error jaringan
      let res: { success: boolean; error?: string } | null = null;
      let attempts = 0;
      while (attempts < 2) {
        attempts++;
        try {
          res = await callWithTimeout(
            () => updateBatchMonitoringSesi(currentKelas.id, payload),
            12_000
          );
          if (res.success) break; // berhasil, hentikan loop
          break; // error dari server (bukan timeout), langsung tampilkan pesan
        } catch (err: any) {
          if (attempts < 2) {
            // Percobaan pertama gagal/timeout → coba sekali lagi otomatis
            toast.loading("Koneksi lambat, mencoba ulang...", { id: "save-retry" });
            await new Promise((r) => setTimeout(r, 800));
            toast.dismiss("save-retry");
          } else {
            // Percobaan kedua juga gagal — data isian tetap aman
            const isTimeout = err?.message === "TIMEOUT";
            toast.error(
              isTimeout
                ? "Koneksi timeout. Data belum tersimpan — silakan coba lagi."
                : "Gagal menyimpan. Periksa koneksi lalu klik Simpan kembali.",
              { duration: 6000 }
            );
            return false;
          }
        }
      }

      if (res?.success) {
        // Sinkronkan baseline dengan data terbaru yang sudah berhasil disimpan
        const newBaselineMap: Record<string, MonitoringSesiData> = {};
        sesiList.forEach((s) => {
          newBaselineMap[s.id] = { ...s };
        });
        savedBaselineRef.current = newBaselineMap;
        setHasUnsavedChanges(false);

        // Notifikasi cross-tab real-time ke halaman /monitoring
        try {
          if (typeof window !== "undefined") {
            localStorage.setItem("cdu_monitoring_last_sync", Date.now().toString());
            if (typeof BroadcastChannel !== "undefined") {
              const channel = new BroadcastChannel("cdu_monitoring_sync");
              channel.postMessage({ type: "MONITORING_UPDATED", kelasId: currentKelas.id });
              channel.close();
            }
          }
        } catch {}
        return true;
      } else {
        // Server menolak — data isian tetap aman di form, user bisa coba lagi
        toast.error(res?.error || "Gagal menyimpan — data Anda aman, silakan coba lagi.", {
          duration: 6000,
        });
        return false;
      }
    } catch {
      toast.error("Kesalahan tidak terduga. Data Anda aman — silakan klik Simpan kembali.", {
        duration: 6000,
      });
      return false;
    } finally {
      setSaving(false);
    }
  }

  // ── Simpan In-Place ───────────────────────────────────────────────────────
  async function handleSaveAll() {
    const success = await saveDataInternal();
    if (success) {
      toast.success("Semua data monitoring berhasil disimpan!");
    }
  }

  // ── Simpan & Lanjut ke Kelas Berikutnya (Next Class Flow) ──────────────────
  async function handleSaveAndNext() {
    if (navigatingNext) return;

    // Jika ada perubahan, simpan dulu
    if (hasUnsavedChanges) {
      const saved = await saveDataInternal();
      if (!saved) return;
    }

    if (nextKelas) {
      setNavigatingNext(true);
      toast.success(
        hasUnsavedChanges
          ? `Tersimpan! Lanjut ke kelas [${nextKelas.kodeKelas}] ${nextKelas.mataKuliah.nama}`
          : `Beralih ke kelas [${nextKelas.kodeKelas}] ${nextKelas.mataKuliah.nama}`
      );
      router.push(getKelasUrl(nextKelas.id));
    } else {
      toast.success("Semua kelas dalam daftar telah selesai dimonitor!");
      const search = typeof window !== "undefined" ? window.location.search : "";
      try {
        localStorage.removeItem("cdu_monitoring_nav_queue");
      } catch {}
      router.push(`/monitoring${search}`);
    }
  }

  // ── Navigasi Cepat Antar Kelas ─────────────────────────────────────────────
  function handleNavigateKelas(targetKelasItem: SimpleKelasItem | null) {
    if (!targetKelasItem) return;
    if (hasUnsavedChanges) {
      const confirmLeave = window.confirm(
        "Ada perubahan data yang belum disimpan. Yakin ingin berpindah kelas tanpa menyimpan?"
      );
      if (!confirmLeave) return;
    }
    router.push(getKelasUrl(targetKelasItem.id));
  }

  return (
    <div className="space-y-4">
      {/* ── Class Switcher & Action Top Bar ─────────────────────────────────── */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 bg-white p-4 sm:p-5 rounded-2xl border border-slate-200/70 shadow-[0_1px_3px_rgba(0,0,0,0.02)]">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => {
              if (typeof window !== "undefined" && window.history.length > 1) {
                router.back();
              } else {
                const search = typeof window !== "undefined" ? window.location.search : "";
                router.push(`/monitoring${search}`);
              }
            }}
            className="w-8 h-8 rounded-xl bg-slate-50 hover:bg-[#fdf2f8] text-slate-500 hover:text-[#a80063] border border-slate-200/80 flex items-center justify-center transition-all shrink-0 cursor-pointer shadow-xs"
            title="Kembali ke Daftar Kelas Monitoring"
          >
            <ArrowLeft size={16} />
          </button>

          <div>
            <h1 className="text-sm sm:text-base font-bold text-slate-900 tracking-tight leading-none flex items-center gap-2">
              <Layers size={18} className="text-[#a80063]" />
              <span>Grid Monitoring Perkuliahan (3 Pilar)</span>
            </h1>
            <p className="text-xs text-slate-500 font-normal mt-1">
              Evaluasi kepatuhan mengajar, keterpenuhan 3 pilar materi, dan Live Conference
            </p>
          </div>
        </div>

        {/* Controls: Class Selector & Actions */}
        <div className="flex flex-wrap items-center gap-2.5 self-start lg:self-auto">
          {/* Sequential Class Navigation Controls (Kelas X dari Y) */}
          {activeQueueList.length > 0 && currentIndex >= 0 && (
            <div className="inline-flex items-center gap-0.5 bg-slate-50 p-1 rounded-lg border border-slate-200 shadow-2xs">
              <button
                type="button"
                onClick={() => handleNavigateKelas(prevKelas)}
                disabled={!prevKelas}
                className="w-6 h-6 flex items-center justify-center rounded text-slate-500 hover:text-[#a80063] hover:bg-white disabled:opacity-30 disabled:hover:bg-transparent disabled:hover:text-slate-400 transition-all cursor-pointer disabled:cursor-not-allowed"
                title={
                  prevKelas
                    ? `Kelas sebelumnya: [${prevKelas.kodeKelas}] ${prevKelas.mataKuliah.nama}`
                    : "Ini adalah kelas pertama dalam daftar"
                }
              >
                <ArrowLeft size={12} />
              </button>

              <span
                className="text-[11px] font-bold text-slate-700 px-1.5 whitespace-nowrap select-none"
                title={`Kelas ke-${currentIndex + 1} dari total ${activeQueueList.length} kelas`}
              >
                <span className="text-[#a80063]">{currentIndex + 1}</span>
                <span className="text-slate-400 font-normal">/{activeQueueList.length}</span>
              </span>

              <button
                type="button"
                onClick={() => handleNavigateKelas(nextKelas)}
                disabled={!nextKelas}
                className="w-6 h-6 flex items-center justify-center rounded text-slate-500 hover:text-[#a80063] hover:bg-white disabled:opacity-30 disabled:hover:bg-transparent disabled:hover:text-slate-400 transition-all cursor-pointer disabled:cursor-not-allowed"
                title={
                  nextKelas
                    ? `Kelas berikutnya: [${nextKelas.kodeKelas}] ${nextKelas.mataKuliah.nama}`
                    : "Ini adalah kelas terakhir dalam daftar"
                }
              >
                <ArrowRight size={12} />
              </button>
            </div>
          )}

          {/* Import Excel Edlink Button (Direct Popup Modal) */}
          <button
            type="button"
            onClick={() => setIsImportModalOpen(true)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-50 text-emerald-700 hover:bg-emerald-100 border border-emerald-200 text-xs font-semibold transition-all shadow-xs cursor-pointer active:scale-95"
            title={`Import Laporan Aktivitas Edlink langsung ke kelas [${currentKelas?.kodeKelas}]`}
          >
            <FileSpreadsheet size={13} />
            <span>Import Edlink</span>
          </button>

          {/* Cek langsung dari Edlink / nusaputra.app (via worker edlink-sync): dua tombol "Cek 1–8" & "Cek 9–16" */}
          {currentKelas && (
            <CekEdlinkButton
              kelasId={currentKelas.id}
              kodeKelas={currentKelas.kodeKelas}
              terpetakan={
                currentKelas.sumberLms === "NUSAPUTRA_APP" ? !!currentKelas.externalUrl : !!currentKelas.edlinkGroupId
              }
              edlinkSyncedAt={
                currentKelas.sumberLms === "NUSAPUTRA_APP" ? currentKelas.externalSyncedAt : currentKelas.edlinkSyncedAt
              }
              sumberLms={currentKelas.sumberLms}
              tanggalUts={tanggalUtsKelas}
              disabled={hasUnsavedChanges || saving}
              onSelesai={handleCekEdlinkSelesai}
            />
          )}

          {/* Buka halaman kelas di Edlink (tab baru) untuk pengecekan langsung */}
          {currentKelas &&
            (currentKelas.sumberLms === "NUSAPUTRA_APP" ? (
              <BukaNusaputraAppButton kodeKelas={currentKelas.kodeKelas} externalUrl={currentKelas.externalUrl} />
            ) : (
              <BukaEdlinkButton kodeKelas={currentKelas.kodeKelas} edlinkGroupId={currentKelas.edlinkGroupId} />
            ))}

          {/* Manual Save Button & Status Indicator */}
          <button
            type="button"
            onClick={handleSaveAll}
            disabled={saving || !hasUnsavedChanges}
            className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-bold rounded-lg transition-all shadow-xs cursor-pointer ${
              saving
                ? "bg-slate-100 text-slate-400 border border-slate-200 cursor-wait"
                : hasUnsavedChanges
                ? "bg-emerald-600 hover:bg-emerald-700 text-white shadow-xs active:scale-95 cursor-pointer"
                : "bg-emerald-50 text-emerald-700 border border-emerald-200 cursor-default opacity-85"
            }`}
            title={
              hasUnsavedChanges
                ? "Ada perubahan data yang belum disimpan. Klik untuk menyimpan ke database."
                : "Semua data monitoring telah tersimpan di server."
            }
          >
            {saving ? (
              <>
                <div className="w-3.5 h-3.5 border-2 border-slate-400 border-t-transparent rounded-full animate-spin" />
                <span>Menyimpan...</span>
              </>
            ) : hasUnsavedChanges ? (
              <>
                <Save size={13} />
                <span>Simpan</span>
              </>
            ) : (
              <>
                <CheckCircle2 size={13} className="text-emerald-600" />
                <span>Tersimpan</span>
              </>
            )}
          </button>

          {/* Tombol Simpan & Lanjut ke Kelas Berikutnya */}
          {nextKelas ? (
            <button
              type="button"
              onClick={handleSaveAndNext}
              disabled={saving || navigatingNext}
              className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-bold rounded-lg transition-all shadow-xs cursor-pointer ${
                hasUnsavedChanges
                  ? "bg-[#a80063] hover:bg-[#8e0054] text-white shadow-md shadow-[#a80063]/25 ring-2 ring-[#a80063]/20 animate-pulse active:scale-95"
                  : "bg-slate-800 hover:bg-slate-900 text-white active:scale-95"
              }`}
              title={`Simpan perubahan dan langsung lanjut ke kelas berikutnya: [${nextKelas.kodeKelas}] ${nextKelas.mataKuliah.nama}`}
            >
              {saving || navigatingNext ? (
                <>
                  <div className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                  <span>{saving ? "Menyimpan..." : "Membuka..."}</span>
                </>
              ) : (
                <>
                  <span>Simpan & Lanjut</span>
                  <ArrowRight size={13} />
                </>
              )}
            </button>
          ) : (
            <button
              type="button"
              onClick={handleSaveAndNext}
              disabled={saving || navigatingNext}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-bold rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white shadow-xs shadow-emerald-600/25 transition-all active:scale-95 cursor-pointer"
              title="Simpan perubahan dan kembali ke daftar monitoring (kelas terakhir dalam daftar)"
            >
              {saving || navigatingNext ? (
                <>
                  <div className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                  <span>Menyimpan...</span>
                </>
              ) : (
                <>
                  <CheckCircle2 size={13} />
                  <span>Simpan & Selesai</span>
                </>
              )}
            </button>
          )}
        </div>
      </div>

      {!currentKelas ? (
        <div className="duralux-card bg-white p-12 text-center text-slate-400">
          <p className="text-sm font-semibold text-slate-600">
            Belum ada kelas yang dipilih atau terdaftar di semester aktif.
          </p>
          <p className="text-xs text-slate-400 mt-1">
            Silakan tambahkan data kelas di menu Data Master Kelas terlebih dahulu.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {/* ── TOP CARDS ROW: Info Kelas, Statistik, Konten, & Aksi Cepat ────── */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 items-stretch">
            {/* Card 1: Detail Kelas & Mode (Compact & Clear) */}
            <div className="duralux-card p-3 bg-white flex flex-col justify-between">
              <div>
                {/* Baris 1: Mata Kuliah (Rata Kiri) & Kode Kelas + Jenis Kelas (Rata Kanan) */}
                <div className="flex items-start justify-between gap-2">
                  <h3
                    className="text-sm font-bold text-slate-900 leading-snug line-clamp-1 min-w-0"
                    title={currentKelas.mataKuliah.nama}
                  >
                    {currentKelas.mataKuliah.nama}
                  </h3>

                  {/* Kode Kelas & Jenis Kelas bersanding di Rata Kanan */}
                  <div className="flex items-center gap-1.5 shrink-0">
                    <span className="inline-flex px-1.5 py-0.5 rounded bg-[#fdf2f8] text-[#a80063] border border-[#fbcfe8] text-[10px] font-extrabold shadow-2xs">
                      {currentKelas.kodeKelas}
                    </span>

                    {/* Mode Badge (Offline / Online / Bimbingan) */}
                    <span
                      className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[9.5px] font-bold border shrink-0 ${
                        currentKelas.modePembelajaran === "BIMBINGAN"
                          ? "bg-purple-50 text-purple-700 border-purple-200"
                          : currentKelas.modePembelajaran === "LURING"
                          ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                          : "bg-blue-50 text-blue-700 border-blue-200"
                      }`}
                    >
                      {currentKelas.modePembelajaran === "BIMBINGAN" ? (
                        <>
                          <GraduationCap size={10} />
                          <span>Bimbingan</span>
                        </>
                      ) : currentKelas.modePembelajaran === "LURING" ? (
                        <>
                          <Building size={10} />
                          <span>Offline</span>
                        </>
                      ) : (
                        <>
                          <Laptop size={10} />
                          <span>Online</span>
                        </>
                      )}
                    </span>
                  </div>
                </div>

                {/* Info SKS & Prodi di bawah Nama Mata Kuliah */}
                <p className="text-[10px] text-slate-400 font-medium mt-0.5 truncate">
                  {currentKelas.mataKuliah.sks} SKS • {currentKelas.mataKuliah.prodi.nama}
                </p>
              </div>

              {/* Dosen & Jadwal/Ruang (Sejajar & Compact) */}
              <div className="pt-2 border-t border-slate-100 space-y-1 text-[10.5px] text-slate-600 font-medium mt-2">
                <div className="flex items-center gap-1.5 truncate min-w-0">
                  <User size={12} className="text-[#a80063] shrink-0" />
                  <button
                    type="button"
                    onClick={handleCopyDosenName}
                    className="group inline-flex items-center gap-1 text-left truncate font-semibold text-slate-800 hover:text-[#a80063] text-xs transition-colors cursor-pointer select-none rounded px-1 -mx-1 py-0.5 hover:bg-[#fdf2f8]"
                    title={`Klik untuk salin nama: ${currentKelas.dosen.nama}`}
                  >
                    <span className="truncate">
                      {currentKelas.dosen.nama}
                    </span>
                    {copiedDosen ? (
                      <span className="inline-flex items-center gap-0.5 text-[9px] font-bold text-emerald-600 bg-emerald-50 px-1 py-0.2 rounded border border-emerald-200 shrink-0">
                        <Check size={9} />
                        <span>Tersalin</span>
                      </span>
                    ) : (
                      <Copy
                        size={10}
                        className="text-slate-400 group-hover:text-[#a80063] opacity-0 group-hover:opacity-100 transition-opacity shrink-0"
                      />
                    )}
                  </button>
                  <span className="text-[8.5px] px-1 py-0.2 rounded bg-slate-100 text-slate-600 font-bold border border-slate-200 shrink-0">
                    Utama
                  </span>
                </div>

                {/* Info Dosen Tandem jika terdaftar di kelas */}
                {currentKelas.dosen2 && (
                  <div className="flex items-center gap-1.5 truncate min-w-0 pt-0.5">
                    <Users size={10.5} className="text-[#a80063] shrink-0" />
                    <span className="truncate font-medium max-w-[250px] text-[10px] text-slate-800 text-xs" title={currentKelas.dosen2.nama}>
                      {currentKelas.dosen2.nama}
                    </span>
                    <span className="text-[8.5px] px-1 py-0.2 rounded bg-slate-100 text-slate-700 font-bold border border-slate-200 shrink-0">
                      Tandem
                    </span>
                  </div>
                )}

                {/* Jadwal & Ruang sejajar */}
                <div className="flex items-center gap-1.5 text-[10px] text-slate-500 pt-0.5 flex-wrap">
                  <div className="flex items-center gap-1 shrink-0">
                    <Clock size={11} className="text-slate-400 shrink-0" />
                    <span>
                      <span className="font-semibold text-slate-800">{currentKelas.jadwalHari}</span>, {currentKelas.jadwalJam}
                    </span>
                  </div>
                  <span className="text-slate-300">•</span>
                  <div className="flex items-center gap-1 truncate">
                    <DoorClosed size={11} className="text-slate-400 shrink-0" />
                    <span className="truncate">
                      Ruang:{" "}
                      {currentKelas.ruangan ? (
                        <span className="font-semibold text-slate-800 text-[10px]">
                          {currentKelas.ruangan}
                        </span>
                      ) : (
                        <span className="text-slate-400">
                          {currentKelas.modePembelajaran === "DARING" ? "Online (LMS)" : "-"}
                        </span>
                      )}
                    </span>
                  </div>
                </div>
              </div>
            </div>

            {/* Card 2: Statistik Kehadiran Dosen */}
            <div className="duralux-card p-3 bg-white flex flex-col justify-between">
              <div>
                <p className="text-[9.5px] font-bold uppercase tracking-wider text-slate-400">
                  Statistik Kehadiran Dosen
                </p>
                <div className="flex items-baseline justify-between mt-1">
                  <h3 className="text-2xl font-bold text-emerald-600 leading-none">
                    {formatPct(summary.persenKehadiran)}
                  </h3>
                  <span className="text-[10px] font-medium text-slate-500">
                    {summary.totalHadir}/16 Sesi Terisi
                  </span>
                </div>
              </div>

              <div className="space-y-1 mt-2">
                <div className="w-full h-1.5 rounded-full bg-slate-100 overflow-hidden">
                  <div
                    className="h-full bg-emerald-500 rounded-full transition-all duration-300"
                    style={{ width: `${summary.persenKehadiran}%` }}
                  />
                </div>
                <div className="flex justify-between text-[9.5px] font-semibold pt-0.5">
                  <span className="text-emerald-600">{summary.totalHadirLengkap} Hadir</span>
                  <span className="text-amber-600">{summary.totalHadirTdkLengkap} HTL</span>
                  <span className="text-rose-600">{summary.totalAlpha} Alpha</span>
                </div>
              </div>
            </div>

            {/* Card 3: Skor 3 Pilar & Live Conference Quota */}
            <div className="duralux-card p-3 bg-white flex flex-col justify-between">
              <div>
                <div className="flex items-center justify-between">
                  <p className="text-[9.5px] font-bold uppercase tracking-wider text-slate-400">
                    {currentKelas.modePembelajaran === "BIMBINGAN" ? "Live Conference" : "Konten Perkuliahan 3 Pilar"}
                  </p>
                  <span className={`text-[11px] font-extrabold ${currentKelas.modePembelajaran === "BIMBINGAN" ? "text-purple-700" : "text-[#a80063]"}`}>
                    {currentKelas.modePembelajaran === "BIMBINGAN" ? `${summary.confTotal} / 16 Sesi` : `${summary.totalSkor3Pilar} / ${currentKelas.modePembelajaran === "LURING" ? 28 : 42} Poin`}
                  </span>
                </div>

                <div className="flex items-baseline justify-between mt-1">
                  <h3 className={`text-2xl font-bold leading-none ${currentKelas.modePembelajaran === "BIMBINGAN" ? "text-purple-700" : "text-[#a80063]"}`}>
                    {currentKelas.modePembelajaran === "BIMBINGAN" ? `${summary.confTotal} Kali` : formatPct(summary.persenKonten)}
                  </h3>
                  <span className="text-[10px] font-medium text-slate-500">
                    {currentKelas.modePembelajaran === "BIMBINGAN" ? "Temu Virtual" : "Kelengkapan Sesi"}
                  </span>
                </div>
              </div>

              <div className="space-y-1 mt-2">
                {currentKelas.modePembelajaran === "BIMBINGAN" ? (
                  <>
                    <div className="w-full h-1.5 rounded-full bg-slate-100 overflow-hidden">
                      <div
                        className="h-full bg-purple-600 rounded-full transition-all duration-300"
                        style={{ width: `${Math.min(100, Math.round((summary.confTotal / 16) * 100))}%` }}
                      />
                    </div>
                    <div className="flex items-center justify-between text-[9.5px] font-semibold pt-0.5">
                      <span className="text-purple-700 flex items-center gap-1 font-medium">
                        <GraduationCap size={11} className="text-purple-600 shrink-0" />
                        <span>Bebas 3 Pilar</span>
                      </span>
                      <span className="text-slate-700 font-semibold text-[9.5px]">
                        UTS: {summary.confPraUTS}/8 • UAS: {summary.confPraUAS}/8
                      </span>
                    </div>
                  </>
                ) : currentKelas.modePembelajaran === "LURING" ? (
                  <>
                    <div className="w-full h-1.5 rounded-full bg-slate-100 overflow-hidden">
                      <div
                        className="h-full bg-[#a80063] rounded-full transition-all duration-300"
                        style={{ width: `${summary.persenKonten}%` }}
                      />
                    </div>
                    <div className="flex items-center justify-between text-[9.5px] font-semibold pt-0.5">
                      <span className="text-emerald-700 flex items-center gap-1">
                        <Building size={10} className="text-emerald-600 shrink-0" />
                        <span>Tatap Muka Fisik</span>
                      </span>
                      <span className="text-slate-600 text-[9px] bg-slate-100 px-1.5 py-0.2 rounded border border-slate-200/60 font-medium">
                        Bebas Kuota Live Conf
                      </span>
                    </div>
                  </>
                ) : (
                  <>
                    <div className="w-full h-1.5 rounded-full bg-slate-100 overflow-hidden">
                      <div
                        className="h-full bg-[#a80063] rounded-full transition-all duration-300"
                        style={{ width: `${summary.persenKonten}%` }}
                      />
                    </div>
                    <div className="flex items-center justify-between text-[9.5px] font-semibold pt-0.5">
                      <span
                        className={`${
                          summary.confPraUTS >= 3 ? "text-emerald-600" : "text-amber-600"
                        }`}
                      >
                        UTS: {summary.confPraUTS}/3 Conf {summary.confPraUTS >= 3 ? "✓" : "⚠️"}
                      </span>
                      <span
                        className={`${
                          summary.confPraUAS >= 3 ? "text-emerald-600" : "text-amber-600"
                        }`}
                      >
                        UAS: {summary.confPraUAS}/3 Conf {summary.confPraUAS >= 3 ? "✓" : "⚠️"}
                      </span>
                    </div>
                  </>
                )}
              </div>
            </div>

            {/* Card 4: Aksi Cepat CDU */}
            <div className="duralux-card p-3 bg-white border border-slate-200/80 flex flex-col justify-between">
              <div className="flex items-center gap-1.5 text-slate-700 font-bold text-[10.5px] mb-1">
                <Zap size={13} className="text-amber-500" />
                <span>Aksi Cepat CDU</span>
              </div>
              <div className="grid grid-cols-1 gap-1.5 mt-auto">
                <button
                  type="button"
                  onClick={requestQuickSetAllHadir}
                  className="inline-flex items-center justify-center gap-1 w-full py-1 px-2 rounded-lg bg-white hover:bg-emerald-50 text-emerald-700 border border-slate-200 hover:border-emerald-300 font-semibold text-[10.5px] transition-all cursor-pointer shadow-xs active:scale-95"
                >
                  <span>Set Semua Hadir (S1–S16)</span>
                </button>
                <button
                  type="button"
                  onClick={requestQuickSetAllPillarsComplete}
                  className="inline-flex items-center justify-center gap-1 w-full py-1 px-2 rounded-lg bg-white hover:bg-[#fdf2f8] text-[#a80063] border border-slate-200 hover:border-[#fbcfe8] font-semibold text-[10.5px] transition-all cursor-pointer shadow-xs active:scale-95"
                >
                  <span>Set 3 Pilar Lengkap (Skor 3)</span>
                </button>

                {/* Pergantian Dosen Quick Actions (CDU) */}
                {/* <div className="pt-2 mt-1 border-t border-slate-200/70">
                  <div className="flex items-center justify-between text-slate-600 font-bold text-[10.5px] mb-1.5">
                    <span className="flex items-center gap-1">
                      <ArrowRightLeft size={11} className="text-[#a80063]" />
                      <span>Ganti Dosen:</span>
                    </span>
                    <button
                      type="button"
                      onClick={() => openGantiDosenRange("CUSTOM")}
                      className="text-[9.5px] text-[#a80063] hover:underline font-bold cursor-pointer"
                    >
                      Kustom...
                    </button>
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      onClick={() => openGantiDosenRange("RANGE_S1_8")}
                      className="inline-flex items-center justify-center gap-1 py-1 px-2 rounded-lg bg-white hover:bg-purple-50 text-purple-700 border border-slate-200 hover:border-purple-300 font-bold text-[10.5px] transition-all shadow-xs active:scale-95 cursor-pointer"
                      title="Atur / Ganti Dosen Pengajar Sesi 1 s.d. 8 (Pra-UTS)"
                    >
                      <UserCog size={11} className="text-purple-600 shrink-0" />
                      <span>Ganti S1–8</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => openGantiDosenRange("RANGE_S9_16")}
                      className="inline-flex items-center justify-center gap-1 py-1 px-2 rounded-lg bg-white hover:bg-[#fdf2f8] text-[#a80063] border border-slate-200 hover:border-[#fbcfe8] font-bold text-[10.5px] transition-all shadow-xs active:scale-95 cursor-pointer"
                      title="Atur / Ganti Dosen Pengajar Sesi 9 s.d. 16 (Pasca Evaluasi UTS)"
                    >
                      <UserCog size={11} className="text-[#a80063] shrink-0" />
                      <span>Ganti S9–16</span>
                    </button>
                  </div>
                </div> */}

              </div>
            </div>
          </div>

          {/* ── Matriks 16 Sesi Perkuliahan (FULL WIDTH) ────── */}
          <div className="duralux-card bg-white p-4 sm:p-5">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 mb-3 pb-2.5 border-b border-slate-100">
                <div>
                  <h3 className="text-sm font-bold text-slate-900 tracking-tight">
                    Matriks 16 Sesi Perkuliahan (3 Pilar Pembelajaran)
                  </h3>
                  <p className="text-[11px] text-slate-400 font-normal mt-0.5">
                    Klik tombol kehadiran atau aktifkan chip pilar (cukup 1 dari tiap pilar untuk memenuhi pilar tersebut)
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => openGantiDosenRange(currentKelas.dosen2 ? "RANGE_S9_16" : "CUSTOM")}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 hover:border-slate-300 bg-white hover:bg-slate-50 text-slate-700 font-bold text-xs transition-all shadow-xs cursor-pointer active:scale-95"
                    title="Atur pembagian sesi dosen pengajar (Dosen Utama / Dosen Tandem / Pengganti Luar)"
                  >
                    <UserCog size={13} className="text-slate-600" />
                    <span>Kelola Pengajar Sesi {currentKelas.dosen2 ? "(Tandem)" : ""}</span>
                  </button>
                </div>
              </div>

              <div className="overflow-x-auto w-full">
                <table style={{ width: "100%" }} className="w-full min-w-[1000px] table-fixed text-left border-collapse">
                  <colgroup>
                    <col style={{ width: "5%" }} />
                    <col style={{ width: "13%" }} />
                    <col style={{ width: "13%" }} />
                    <col style={{ width: "10%" }} />
                    <col style={{ width: "10%" }} />
                    <col style={{ width: "10%" }} />
                    <col style={{ width: "9%" }} />
                    <col style={{ width: "9%" }} />
                  </colgroup>
                  <thead>
                    <tr className="border-b border-slate-200 text-[10px] font-bold uppercase tracking-wider text-slate-500 bg-slate-50/70">
                      <th className="py-2.5 px-3 font-bold whitespace-nowrap">Sesi</th>

                      {/* Pengajar Sesi */}
                      <th className="py-2.5 px-3 font-bold min-w-[160px]">
                        <div className="flex items-center gap-1">
                          <User size={12} className="text-[#a80063]" />
                          <span>Pengajar Sesi</span>
                        </div>
                      </th>

                      <th className="py-2.5 px-3 font-bold">Kehadiran Dosen</th>
                      
                      {/* Pilar 1: L/S */}
                      <th className="py-2.5 px-3 font-bold text-left" title="Lecture Note ATAU Slide">
                        <div className="flex items-center gap-1">
                          <FileText size={12} className="text-[#a80063]" />
                          <span>Pilar 1: L/S</span>
                        </div>
                      </th>

                      {/* Pilar 2: Q/T */}
                      <th className="py-2.5 px-3 font-bold text-left" title="Quiz ATAU Tugas">
                        <div className="flex items-center gap-1">
                          <CheckSquare size={12} className="text-[#a80063]" />
                          <span>Pilar 2: T/Q</span>
                        </div>
                      </th>

                      {/* Pilar 3: T/V */}
                      <th className="py-2.5 px-3 font-bold text-left" title="Temu Virtual ATAU Video">
                        <div className="flex items-center gap-1">
                          <VideoIcon size={12} className="text-[#a80063]" />
                          <span>Pilar 3: V/C</span>
                        </div>
                      </th>

                      {/* Tanggal */}
                      <th className="py-2.5 px-3 font-bold">
                        <div className="flex items-center gap-1">
                          <Calendar size={12} className="text-[#a80063]" />
                          <span>Tanggal</span>
                        </div>
                      </th>

                      {/* Catatan CDU */}
                      <th className="py-2.5 px-3 font-bold">
                        <div className="flex items-center gap-1">
                          <MessageSquare size={12} className="text-[#a80063]" />
                          <span>Catatan</span>
                        </div>
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-xs">
                    {sesiList.map((sesi) => {
                      const isExam = sesi.nomorSesi === 8 || sesi.nomorSesi === 16;
                      const semStartStr = currentKelas?.semester?.tanggalMulai
                        ? new Date(currentKelas.semester.tanggalMulai).toISOString().split("T")[0]
                        : DEFAULT_SEMESTER_START_DATE;
                      const defaultEstimatedDate = getEstimatedSessionDate(
                        sesi.nomorSesi,
                        currentKelas?.jadwalHari,
                        semStartStr,
                        currentKelas?.semester?.hariLibur
                      );
                      const defaultDateStr = defaultEstimatedDate.toISOString().split("T")[0];
                      const rawCatatan = sesi.catatanCdu ?? sesi.catatan ?? "";

                      const currentDateStr = sesi.tanggal
                        ? (typeof sesi.tanggal === "string" ? sesi.tanggal.split("T")[0] : sesi.tanggal.toISOString().split("T")[0])
                        : defaultDateStr;

                      const isRescheduled = currentDateStr !== defaultDateStr || rawCatatan.trim().toLowerCase() === "ganti hari";

                      return (
                        <tr
                          key={sesi.id}
                          className={`hover:bg-slate-50/70 transition-colors ${
                            isExam ? "bg-[#fdf2f8]/40 font-semibold" : ""
                          }`}
                        >
                          {/* 1. Sesi Badge */}
                          <td className="py-2.5 px-3 whitespace-nowrap">
                            <div className="flex items-center gap-1.5 whitespace-nowrap">
                              <span className="font-bold text-xs text-slate-900">
                                Sesi {sesi.nomorSesi}
                              </span>
                              {sesi.nomorSesi === 8 && (
                                <span className="px-1.5 py-0.2 rounded bg-purple-100 text-purple-800 text-[9px] font-bold border border-purple-200">
                                  UTS
                                </span>
                              )}
                              {sesi.nomorSesi === 16 && (
                                <span className="px-1.5 py-0.2 rounded bg-indigo-100 text-indigo-800 text-[9px] font-bold border border-indigo-200">
                                  UAS
                                </span>
                              )}
                            </div>
                          </td>

                          {/* 2. Pengajar Sesi / Ganti Dosen */}
                          <td className="py-2.5 px-3 whitespace-nowrap">
                            {(() => {
                              const isSub = sesi.dosenPengajar && sesi.statusPengajar && sesi.statusPengajar !== "UTAMA";
                              const namaPengajar = isSub ? sesi.dosenPengajar!.nama : currentKelas?.dosen.nama;

                              if (sesi.statusPengajar === "TANDEM" && isSub) {
                                return (
                                  <div className="flex items-center justify-between gap-1 p-1 px-1.5 rounded-md bg-slate-100/90 border border-slate-300">
                                    <div className="min-w-0 flex-1">
                                      <div className="flex items-center gap-1">
                                        <span className="w-1.5 h-1.5 rounded-full bg-slate-600 shrink-0" />
                                        <span className="text-[10px] font-bold text-slate-900 truncate block" title={namaPengajar}>
                                          {namaPengajar}
                                        </span>
                                      </div>
                                      <span className="block text-[8.5px] font-bold text-slate-600 truncate" title={sesi.catatanGantiDosen || "Dosen Tandem"}>
                                        Dosen Tandem {sesi.catatanGantiDosen ? `• ${sesi.catatanGantiDosen}` : ""}
                                      </span>
                                    </div>

                                    <button
                                      type="button"
                                      onClick={() => openGantiDosenForSession(sesi)}
                                      className="p-1 rounded text-slate-600 hover:bg-slate-200 transition-colors shrink-0 cursor-pointer"
                                      title="Ubah / Atur Pengajar Sesi Ini"
                                    >
                                      <UserCog size={13} />
                                    </button>
                                  </div>
                                );
                              }

                              if (sesi.statusPengajar === "PERGANTIAN_TETAP" && isSub) {
                                return (
                                  <div className="flex items-center justify-between gap-1 p-1 px-1.5 rounded-md bg-[#fdf2f8] border border-[#fbcfe8]">
                                    <div className="min-w-0 flex-1">
                                      <div className="flex items-center gap-1">
                                        <span className="w-1.5 h-1.5 rounded-full bg-[#a80063] shrink-0" />
                                        <span className="text-[10px] font-bold text-[#a80063] truncate block" title={namaPengajar}>
                                          {namaPengajar}
                                        </span>
                                      </div>
                                      <span className="block text-[8.5px] font-bold text-purple-700 truncate" title={sesi.catatanGantiDosen || "Dosen Baru"}>
                                        Dosen Baru {sesi.catatanGantiDosen ? `• ${sesi.catatanGantiDosen}` : ""}
                                      </span>
                                    </div>

                                    <button
                                      type="button"
                                      onClick={() => openGantiDosenForSession(sesi)}
                                      className="p-1 rounded text-[#a80063] hover:bg-[#fce7f3] transition-colors shrink-0 cursor-pointer"
                                      title="Ubah / Reset Pengajar Sesi Ini"
                                    >
                                      <UserCog size={13} />
                                    </button>
                                  </div>
                                );
                              }

                              if (sesi.statusPengajar === "PENGGANTI_INSIDENTAL" && isSub) {
                                return (
                                  <div className="flex items-center justify-between gap-1 p-1 px-1.5 rounded-md bg-amber-50 border border-amber-200">
                                    <div className="min-w-0 flex-1">
                                      <div className="flex items-center gap-1">
                                        <span className="w-1.5 h-1.5 rounded-full bg-amber-500 shrink-0" />
                                        <span className="text-[10px] font-bold text-amber-900 truncate block" title={namaPengajar}>
                                          {namaPengajar}
                                        </span>
                                      </div>
                                      <span className="block text-[8.5px] font-bold text-amber-700 truncate" title={sesi.catatanGantiDosen || "Pengganti Sementara"}>
                                        Pengganti {sesi.catatanGantiDosen ? `• ${sesi.catatanGantiDosen}` : ""}
                                      </span>
                                    </div>
                                    <button
                                      type="button"
                                      onClick={() => openGantiDosenForSession(sesi)}
                                      className="p-1 rounded text-amber-700 hover:bg-amber-100 transition-colors shrink-0 cursor-pointer"
                                      title="Ubah / Reset Dosen Pengganti"
                                    >
                                      <UserCog size={13} />
                                    </button>
                                  </div>
                                );
                              }

                              // Status UTAMA (Default)
                              return (
                                <div className="group flex items-center justify-between gap-1 p-0.5 rounded hover:bg-slate-100/80 transition-colors">
                                  <div className="flex items-center gap-1 min-w-0 flex-1">
                                    <User size={11} className="text-slate-400 shrink-0" />
                                    <span className="text-[11px] font-medium text-slate-700 truncate" title={namaPengajar}>
                                      {namaPengajar}
                                    </span>
                                  </div>
                                  <button
                                    type="button"
                                    onClick={() => openGantiDosenForSession(sesi)}
                                    className="p-1 rounded text-slate-400 hover:text-[#a80063] hover:bg-[#fdf2f8] transition-all shrink-0 cursor-pointer"
                                    title="Ubah / Ganti Dosen Sesi Ini"
                                  >
                                    <UserCog size={13} />
                                  </button>
                                </div>
                              );
                            })()}
                          </td>

                          {/* 3. Kehadiran Dosen */}
                          <td className="py-2.5 px-3">
                            <div className="flex items-center gap-1">
                              {/* HADIR */}
                              <button
                                type="button"
                                onClick={() => handleKehadiranChange(sesi.id, "HADIR")}
                                className={`px-2 py-0.5 rounded text-[10px] font-bold transition-all cursor-pointer ${
                                  sesi.kehadiran === "HADIR"
                                    ? "bg-emerald-600 text-white shadow-xs"
                                    : "bg-slate-100 hover:bg-slate-200 text-slate-600"
                                }`}
                              >
                                Hadir
                              </button>

                              {/* HADIR TIDAK LENGKAP */}
                              <button
                                type="button"
                                onClick={() => handleKehadiranChange(sesi.id, "HADIR_TIDAK_LENGKAP")}
                                className={`px-2 py-0.5 rounded text-[10px] font-bold transition-all cursor-pointer ${
                                  sesi.kehadiran === "HADIR_TIDAK_LENGKAP" || sesi.kehadiran === "HADIR_TDK_LENGKAP"
                                    ? "bg-amber-500 text-white shadow-xs"
                                    : "bg-slate-100 hover:bg-slate-200 text-slate-600"
                                }`}
                              >
                                HTL
                              </button>

                              {/* TIDAK HADIR / ALPHA */}
                              <button
                                type="button"
                                onClick={() => handleKehadiranChange(sesi.id, "TIDAK_HADIR")}
                                className={`px-2 py-0.5 rounded text-[10px] font-bold transition-all cursor-pointer ${
                                  sesi.kehadiran === "TIDAK_HADIR" || sesi.kehadiran === "ALPHA"
                                    ? "bg-rose-600 text-white shadow-xs"
                                    : "bg-slate-100 hover:bg-slate-200 text-slate-600"
                                }`}
                              >
                                Alpha
                              </button>

                              {/* BELUM DIISI RESET */}
                              <button
                                type="button"
                                onClick={() => handleKehadiranChange(sesi.id, "BELUM_DIISI")}
                                className={`px-1.5 py-0.5 rounded text-[10px] font-semibold transition-all cursor-pointer ${
                                  sesi.kehadiran === "BELUM_DIISI"
                                    ? "bg-slate-300 text-slate-800"
                                    : "text-slate-400 hover:text-slate-600"
                                }`}
                                title="Reset / Belum Diisi"
                              >
                                -
                              </button>
                            </div>
                          </td>

                          {/* 3. Pilar 1: L/S (Lecture Note / Slide) */}
                          <td className="py-2.5 px-3 text-left">
                            {isExam ? (
                              <span className="text-slate-300 text-xs">-</span>
                            ) : (
                              <div className="flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => handleContentToggle(sesi.id, "lectureNote")}
                                  className={`px-1.5 py-0.5 rounded text-[10px] font-bold transition-all cursor-pointer ${
                                    sesi.lectureNote
                                      ? "bg-[#a80063] text-white shadow-xs"
                                      : "bg-white text-slate-500 hover:bg-slate-100 border border-slate-200"
                                  }`}
                                  title="Lecture Note (Modul / Handout)"
                                >
                                  LN
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleContentToggle(sesi.id, "slide")}
                                  className={`px-2 py-0.5 rounded text-[10px] font-bold transition-all cursor-pointer ${
                                    sesi.slide
                                      ? "bg-[#a80063] text-white shadow-xs"
                                      : "bg-white text-slate-500 hover:bg-slate-100 border border-slate-200"
                                  }`}
                                  title="Slide Presentasi (Materi)"
                                >
                                  Slide
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleTogglePilar(sesi.id, 1)}
                                  className={`w-5 h-5 flex items-center justify-center rounded transition-all cursor-pointer ${
                                    sesi.lectureNote && sesi.slide
                                      ? "bg-emerald-600 text-white shadow-2xs"
                                      : "bg-slate-100 text-slate-400 hover:text-emerald-700 hover:bg-emerald-50 border border-slate-200/80"
                                  }`}
                                  title={
                                    sesi.lectureNote && sesi.slide
                                      ? "Batalkan klaim Pilar 1 (Reset LN & Slide)"
                                      : "Klaim Pilar 1 Lengkap (Ceklis LN & Slide sekaligus)"
                                  }
                                >
                                  <CheckCheck size={11} />
                                </button>
                              </div>
                            )}
                          </td>

                          {/* 4. Pilar 2: Q/T (Quiz / Tugas) */}
                          <td className="py-2.5 px-3 text-left">
                            {isExam ? (
                              <span className="text-slate-300 text-xs">-</span>
                            ) : (
                              <div className="flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => handleContentToggle(sesi.id, "tugas")}
                                  className={`px-2 py-0.5 rounded text-[10px] font-bold transition-all cursor-pointer ${
                                    sesi.tugas
                                      ? "bg-[#a80063] text-white shadow-xs"
                                      : "bg-white text-slate-500 hover:bg-slate-100 border border-slate-200"
                                  }`}
                                  title="Tugas Mahasiswa"
                                >
                                  Tugas
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleContentToggle(sesi.id, "kuis")}
                                  className={`px-1.5 py-0.5 rounded text-[10px] font-bold transition-all cursor-pointer ${
                                    sesi.kuis
                                      ? "bg-[#a80063] text-white shadow-xs"
                                      : "bg-white text-slate-500 hover:bg-slate-100 border border-slate-200"
                                  }`}
                                  title="Kuis / Evaluasi"
                                >
                                  Kuis
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleTogglePilar(sesi.id, 2)}
                                  className={`w-5 h-5 flex items-center justify-center rounded transition-all cursor-pointer ${
                                    sesi.tugas && sesi.kuis
                                      ? "bg-emerald-600 text-white shadow-2xs"
                                      : "bg-slate-100 text-slate-400 hover:text-emerald-700 hover:bg-emerald-50 border border-slate-200/80"
                                  }`}
                                  title={
                                    sesi.tugas && sesi.kuis
                                      ? "Batalkan klaim Pilar 2 (Reset Tugas & Kuis)"
                                      : "Klaim Pilar 2 Lengkap (Ceklis Tugas & Kuis sekaligus)"
                                  }
                                >
                                  <CheckCheck size={11} />
                                </button>
                              </div>
                            )}
                          </td>

                          {/* 5. Pilar 3: T/V (Temu Virtual / Video) */}
                          <td className="py-2.5 px-3 text-left">
                            {isExam && currentKelas.modePembelajaran !== "BIMBINGAN" ? (
                              <span className="text-slate-300 text-xs">-</span>
                            ) : (
                              <div className="flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => handleContentToggle(sesi.id, "video")}
                                  className={`px-2 py-0.5 rounded text-[10px] font-bold transition-all cursor-pointer ${
                                    sesi.video
                                      ? "bg-[#a80063] text-white shadow-xs"
                                      : "bg-white text-slate-500 hover:bg-slate-100 border border-slate-200"
                                  }`}
                                  title="Video Pembelajaran (YouTube / Edlink)"
                                >
                                  Video
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleContentToggle(sesi.id, "conference")}
                                  className={`px-2 py-0.5 rounded text-[10px] font-bold transition-all cursor-pointer ${
                                    sesi.conference
                                      ? "bg-purple-600 text-white shadow-xs"
                                      : "bg-white text-slate-500 hover:bg-slate-100 border border-slate-200"
                                  }`}
                                  title="Live Conference (Zoom / Temu Virtual)"
                                >
                                  Conf 📡
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleTogglePilar(sesi.id, 3)}
                                  className={`w-5 h-5 flex items-center justify-center rounded transition-all cursor-pointer ${
                                    sesi.video && sesi.conference
                                      ? "bg-emerald-600 text-white shadow-2xs"
                                      : "bg-slate-100 text-slate-400 hover:text-emerald-700 hover:bg-emerald-50 border border-slate-200/80"
                                  }`}
                                  title={
                                    sesi.video && sesi.conference
                                      ? "Batalkan klaim Pilar 3 (Reset Video & Conf)"
                                      : "Klaim Pilar 3 Lengkap (Ceklis Video & Conf sekaligus)"
                                  }
                                >
                                  <CheckCheck size={11} />
                                </button>
                              </div>
                            )}
                          </td>

                          {/* 6. Tanggal Pelaksanaan & Ganti Hari */}
                          <td className="py-2.5 px-3">
                            <div className="flex flex-col gap-1">
                              <input
                                type="date"
                                value={currentDateStr}
                                onChange={(e) => handleTanggalChange(sesi.id, e.target.value)}
                                className={`w-full text-[11px] px-2 py-1 rounded-md border transition-all outline-none font-medium cursor-pointer ${
                                  isRescheduled
                                    ? "border-amber-400 bg-amber-50 text-amber-900 font-bold focus:border-amber-500 focus:ring-1 focus:ring-amber-400/20"
                                    : "border-slate-200 bg-white text-slate-700 hover:border-slate-300 focus:border-[#a80063] focus:ring-1 focus:ring-[#a80063]/20"
                                }`}
                                title={
                                  isRescheduled
                                    ? `Jadwal diubah (Ganti Hari). Jadwal default: ${formatDateShort(defaultEstimatedDate)}`
                                    : `Sesuai jadwal: ${currentKelas?.jadwalHari || "Senin"}, ${formatDateShort(defaultEstimatedDate)}`
                                }
                              />
                              {isRescheduled && (
                                <div className="flex items-center justify-between text-[9px] font-bold text-amber-700 px-0.5">
                                  <span className="flex items-center gap-1">
                                    <span className="w-1.5 h-1.5 rounded-full bg-amber-500" />
                                    Ganti Hari
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => handleTanggalChange(sesi.id, defaultDateStr)}
                                    className="text-slate-400 hover:text-rose-600 underline font-normal cursor-pointer"
                                    title="Kembalikan ke jadwal asli"
                                  >
                                    Reset
                                  </button>
                                </div>
                              )}
                            </div>
                          </td>

                          {/* 8. Catatan CDU Dropdown */}
                          <td className="py-2 px-2.5">
                            {(() => {
                              const rawVal = sesi.catatanCdu ?? sesi.catatan ?? "";
                              const isPreset = (CATATAN_PRESETS as readonly string[]).includes(rawVal);
                              const isCustom = customCatatanIds[sesi.id] || (rawVal !== "" && !isPreset);

                              return (
                                <div className="relative w-full">
                                  {isCustom ? (
                                    <div className="relative flex items-center w-full animate-in fade-in duration-150">
                                      <input
                                        type="text"
                                        value={rawVal}
                                        onChange={(e) => handleCatatanChange(sesi.id, e.target.value)}
                                        placeholder="Ketik catatan..."
                                        autoFocus
                                        className="w-full text-xs pl-2.5 pr-7 py-1.5 rounded-lg border border-[#fbcfe8] bg-white text-[#a80063] font-semibold placeholder:text-slate-400 placeholder:font-normal outline-none focus:ring-2 focus:ring-[#a80063]/15 shadow-2xs"
                                      />
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setCustomCatatanIds((prev) => ({ ...prev, [sesi.id]: false }));
                                          handleCatatanChange(sesi.id, "");
                                        }}
                                        className="absolute right-1.5 p-1 text-slate-400 hover:text-[#a80063] hover:bg-slate-50 rounded cursor-pointer transition-colors"
                                        title="Kembali ke pilihan dropdown"
                                      >
                                        <ChevronDown size={14} />
                                      </button>
                                    </div>
                                  ) : (
                                    <select
                                      value={rawVal}
                                      onChange={(e) => {
                                        const selected = e.target.value;
                                        if (selected === "__CUSTOM__") {
                                          setCustomCatatanIds((prev) => ({ ...prev, [sesi.id]: true }));
                                          handleCatatanChange(sesi.id, "");
                                        } else {
                                          setCustomCatatanIds((prev) => ({ ...prev, [sesi.id]: false }));
                                          handleCatatanChange(sesi.id, selected);
                                        }
                                      }}
                                      className={`w-full text-xs px-2.5 py-1.5 rounded-lg border outline-none transition-all cursor-pointer font-medium ${
                                        rawVal
                                          ? "border-[#fbcfe8] bg-[#fdf2f8] text-[#a80063] font-bold shadow-2xs"
                                          : "border-slate-200 bg-slate-50/70 text-slate-500 hover:text-slate-700 hover:bg-slate-100/80"
                                      }`}
                                    >
                                      <option value="" className="text-slate-400 font-normal">
                                        - Pilih Catatan -
                                      </option>
                                      {CATATAN_PRESETS.map((preset) => (
                                        <option key={preset} value={preset} className="text-slate-800">
                                          {preset}
                                        </option>
                                      ))}
                                      <option value="__CUSTOM__" className="text-[#a80063] font-medium">
                                        Lainnya (ketik)...
                                      </option>
                                    </select>
                                  )}
                                </div>
                              );
                            })()}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
        </div>
      )}

      {/* ── Confirmation Modal for Quick Actions ─────────────────────────── */}
      {confirmDialog.isOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-xs animate-in fade-in duration-150">
          <div
            className="relative w-full max-w-md bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden animate-in zoom-in-95 duration-150"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="p-5">
              <div className="flex items-start gap-3.5">
                <div
                  className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 shadow-xs ${
                    confirmDialog.confirmColor === "emerald"
                      ? "bg-emerald-50 text-emerald-600 border border-emerald-200"
                      : "bg-[#fdf2f8] text-[#a80063] border border-[#fbcfe8]"
                  }`}
                >
                  <AlertTriangle size={20} />
                </div>
                <div className="space-y-1">
                  <h3 className="text-sm font-bold text-slate-900 leading-tight">
                    {confirmDialog.title}
                  </h3>
                  <p className="text-xs text-slate-600 leading-relaxed">
                    {confirmDialog.description}
                  </p>
                </div>
              </div>

              {/* <div className="mt-3.5 p-2.5 rounded-xl bg-amber-50/80 border border-amber-200/80 text-[11px] text-amber-800 flex items-start gap-2">
                <span className="font-bold shrink-0">🛡️ Info:</span>
                <span className="leading-tight">
                  Perubahan akan diterapkan ke matriks layar. Jangan lupa klik <strong>&quot;Simpan Perubahan&quot;</strong> di header untuk menyimpan ke database.
                </span>
              </div> */}
            </div>

            <div className="flex items-center justify-end gap-2 px-5 py-3.5 bg-slate-50 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setConfirmDialog((prev) => ({ ...prev, isOpen: false }))}
                className="px-3.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-xs font-semibold text-slate-700 transition-all cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={confirmDialog.action}
                className={`px-4 py-1.5 rounded-lg text-xs font-bold text-white transition-all shadow-xs cursor-pointer active:scale-95 ${
                  confirmDialog.confirmColor === "emerald"
                    ? "bg-emerald-600 hover:bg-emerald-700 shadow-emerald-600/20"
                    : "bg-[#a80063] hover:bg-[#8e0054] shadow-[#a80063]/25"
                }`}
              >
                {confirmDialog.confirmLabel}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Direct In-Place Edlink Import Modal ────────────────────────────── */}
      {currentKelas && (
        <ImportEdlinkModal
          isOpen={isImportModalOpen}
          onClose={() => setIsImportModalOpen(false)}
          targetKelas={currentKelas as any}
          onSuccessApply={handleSuccessApply}
        />
      )}

      {/* ── Direct In-Place Ganti Dosen Modal ──────────────────────────────── */}
      {currentKelas && gantiDosenModal.isOpen && (
        <GantiDosenModal
          key={`ganti-dosen-${currentKelas.id}-${gantiDosenModal.sesiNomor}-${gantiDosenModal.targetMode}-${gantiDosenModal.initialDosenId || "utama"}`}
          isOpen={gantiDosenModal.isOpen}
          onClose={() => setGantiDosenModal((prev) => ({ ...prev, isOpen: false }))}
          kelasId={currentKelas.id}
          kodeKelas={currentKelas.kodeKelas}
          mataKuliahNama={currentKelas.mataKuliah.nama}
          dosenUtama={currentKelas.dosen}
          dosenTandem={currentKelas.dosen2}
          initialTargetMode={gantiDosenModal.targetMode}
          initialSesiNomor={gantiDosenModal.sesiNomor}
          initialDosenPengajarId={gantiDosenModal.initialDosenId}
          initialStatusPengajar={gantiDosenModal.initialStatus}
          initialCatatan={gantiDosenModal.initialCatatan}
          onSuccess={handleGantiDosenSuccess}
        />
      )}
    </div>
  );
}
