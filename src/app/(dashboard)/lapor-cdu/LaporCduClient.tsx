"use client";
// src/app/(dashboard)/lapor-cdu/LaporCduClient.tsx
// Antarmuka Pusat "Lapor CDU" - Sanggahan & Pengaduan Kendala Perkuliahan
// Format Terstandarisasi CDU: Plus Jakarta Sans, #a80063 Brand, Full-Bleed Card, Zebra Rows, Modal Terintegrasi

import { useState, useMemo, useEffect } from "react";
import { createPortal } from "react-dom";
import { toast } from "sonner";
import { formatExternalUrl } from "@/lib/utils";
import {
  AlertCircle,
  CheckCircle2,
  XCircle,
  Clock,
  Plus,
  Search,
  Filter,
  ExternalLink,
  MessageSquare,
  ArrowUpDown,
  ArrowUp,
  ArrowDown,
  X,
  RotateCcw,
  Loader2,
  Trash2,
  ShieldCheck,
  GraduationCap,
  Calendar,
  Building2,
  BookOpen,
  User,
  Radio,
  FileText,
  Video,
  Send,
  Check,
  Sparkles,
} from "lucide-react";
import {
  LaporCduItem,
  getLaporCduList,
  getClassesForLaporForm,
  getSesiStatusPreview,
  createLaporCdu,
  approveLaporCdu,
  rejectLaporCdu,
  deleteLaporCdu,
} from "@/actions/lapor-cdu";
import TablePagination from "@/components/common/TablePagination";
import SearchableSelect from "@/components/common/SearchableSelect";
import { KategoriLapor, StatusLapor } from "@prisma/client";

interface LaporCduClientProps {
  initialItems: LaporCduItem[];
  initialStats: {
    totalAll: number;
    totalPending: number;
    totalDisetujui: number;
    totalDitolak: number;
  };
  semesters: { id: string; label: string; isAktif: boolean }[];
  accessibleProdis: { id: string; nama: string; kode: string }[];
  currentUser: {
    id: string;
    name: string;
    email: string;
    role: "SUPER_ADMIN" | "ADMIN" | "DOSEN";
    prodiIds: string[];
  };
  defaultSemesterId: string;
  defaultStatus?: string;
}

type SortField = "tanggal" | "pelapor" | "prodi" | "matakuliah" | "kelas" | "dosen" | "sesi" | "status";
type SortOrder = "asc" | "desc";

export default function LaporCduClient({
  initialItems,
  initialStats,
  semesters,
  accessibleProdis,
  currentUser,
  defaultSemesterId,
  defaultStatus = "PENDING",
}: LaporCduClientProps) {
  const [mounted, setMounted] = useState(false);
  const [items, setItems] = useState<LaporCduItem[]>(initialItems);
  const [stats, setStats] = useState(initialStats);
  const [loading, setLoading] = useState(false);

  // Filter States (Default: PENDING / Menunggu Review)
  const [selectedSemester, setSelectedSemester] = useState<string>(defaultSemesterId);
  const [selectedProdi, setSelectedProdi] = useState<string>("ALL");
  const [selectedStatus, setSelectedStatus] = useState<string>(defaultStatus || "PENDING");
  const [searchQuery, setSearchQuery] = useState("");

  // Sort State
  const [sortField, setSortField] = useState<SortField>("tanggal");
  const [sortOrder, setSortOrder] = useState<SortOrder>("desc");

  // Pagination states (Default 20 per halaman)
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);

  // Reset page ke 1 saat filter atau pencarian berubah
  useEffect(() => {
    setCurrentPage(1);
  }, [searchQuery, selectedSemester, selectedProdi, selectedStatus]);

  // Modal States
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [isDetailOpen, setIsDetailOpen] = useState(false);
  const [isDeleteOpen, setIsDeleteOpen] = useState(false);
  const [selectedItem, setSelectedItem] = useState<LaporCduItem | null>(null);

  // Form Create States
  const [formProdiId, setFormProdiId] = useState<string>(
    accessibleProdis.length === 1 ? accessibleProdis[0].id : ""
  );
  const [formKelasId, setFormKelasId] = useState<string>("");
  const [formNomorSesi, setFormNomorSesi] = useState<number>(1);
  const [formKategori, setFormKategori] = useState<KategoriLapor>("KEHADIRAN_ALPHA");
  const [formKeterangan, setFormKeterangan] = useState("");
  const [formTautanBukti, setFormTautanBukti] = useState("");
  const [classesLoading, setClassesLoading] = useState(false);
  const [availableClasses, setAvailableClasses] = useState<any[]>([]);
  const [sesiPreview, setSesiPreview] = useState<any>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  // Form Admin Response States
  const [responCatatan, setResponCatatan] = useState("");
  const [processingAction, setProcessingAction] = useState(false);

  const isDosen = currentUser.role === "DOSEN";
  const isAdminOrSuper = currentUser.role === "ADMIN" || currentUser.role === "SUPER_ADMIN";

  useEffect(() => {
    setMounted(true);
  }, []);

  // Reload data saat filter berubah
  async function reloadData(semester = selectedSemester, prodi = selectedProdi, status = selectedStatus, search = searchQuery) {
    setLoading(true);
    try {
      const res = await getLaporCduList({
        semesterId: semester === "ALL" ? undefined : semester,
        prodiId: prodi === "ALL" ? undefined : prodi,
        status: status === "ALL" ? undefined : status,
        search: search.trim() || undefined,
      });

      if (res.success && res.data) {
        setItems(res.data.items);
        setStats(res.data.stats);
      }
    } catch {
      toast.error("Gagal memperbarui data laporan");
    } finally {
      setLoading(false);
    }
  }

  // Load kelas saat prodi dipilih di form tambah
  useEffect(() => {
    if (!isCreateOpen || !formProdiId) return;

    let isMounted = true;
    setClassesLoading(true);
    setFormKelasId("");
    setSesiPreview(null);

    getClassesForLaporForm(formProdiId, selectedSemester !== "ALL" ? selectedSemester : defaultSemesterId)
      .then((res) => {
        if (isMounted && res.success && res.data) {
          setAvailableClasses(res.data);
          if (res.data.length > 0) {
            setFormKelasId(res.data[0].id);
          }
        }
      })
      .finally(() => {
        if (isMounted) setClassesLoading(false);
      });

    return () => {
      isMounted = false;
    };
  }, [formProdiId, isCreateOpen, selectedSemester, defaultSemesterId]);

  // Load status sesi preview saat kelas atau nomor sesi berubah
  useEffect(() => {
    if (!isCreateOpen || !formKelasId || !formNomorSesi) return;

    let isMounted = true;
    setPreviewLoading(true);

    getSesiStatusPreview(formKelasId, formNomorSesi)
      .then((res) => {
        if (isMounted && res.success) {
          setSesiPreview(res.data);
        }
      })
      .finally(() => {
        if (isMounted) setPreviewLoading(false);
      });

    return () => {
      isMounted = false;
    };
  }, [formKelasId, formNomorSesi, isCreateOpen]);

  const selectedFormClass = useMemo(() => {
    return availableClasses.find((c) => c.id === formKelasId);
  }, [availableClasses, formKelasId]);

  function handleSort(field: SortField) {
    if (sortField === field) {
      setSortOrder(sortOrder === "asc" ? "desc" : "asc");
    } else {
      setSortField(field);
      setSortOrder("asc");
    }
  }

  function renderSortHeader(
    label: string,
    columnKey: SortField,
    align: "left" | "center" = "left",
    extraClass: string = ""
  ) {
    const isCurrent = sortField === columnKey;
    const isAsc = sortOrder === "asc";

    return (
      <th
        onClick={() => handleSort(columnKey)}
        className={`py-2.5 px-3 cursor-pointer select-none transition-colors group hover:bg-slate-200/60 ${
          align === "center" ? "text-center" : "text-left"
        } ${extraClass}`}
        title={`Klik untuk mengurutkan berdasarkan ${label}`}
      >
        <div
          className={`inline-flex items-center gap-1 font-bold text-[11px] whitespace-nowrap ${
            isCurrent ? "text-[#a80063]" : "text-slate-700 group-hover:text-slate-900"
          } ${align === "center" ? "justify-center" : ""}`}
        >
          <span>{label}</span>
          {isCurrent ? (
            isAsc ? (
              <ArrowUp size={11} className="text-[#a80063] stroke-[2.5]" />
            ) : (
              <ArrowDown size={11} className="text-[#a80063] stroke-[2.5]" />
            )
          ) : (
            <ArrowUpDown size={10} className="text-slate-400 opacity-0 group-hover:opacity-100 transition-opacity" />
          )}
        </div>
      </th>
    );
  }

  // Filtered & Sorted Items
  const sortedItems = useMemo(() => {
    const list = [...items];

    return list.sort((a, b) => {
      let valA: any = "";
      let valB: any = "";

      switch (sortField) {
        case "tanggal":
          valA = new Date(a.createdAt).getTime();
          valB = new Date(b.createdAt).getTime();
          break;
        case "pelapor":
          valA = a.pelapor.name.toLowerCase();
          valB = b.pelapor.name.toLowerCase();
          break;
        case "prodi":
          valA = a.prodi.nama.toLowerCase();
          valB = b.prodi.nama.toLowerCase();
          break;
        case "matakuliah":
          valA = a.kelas.mataKuliah.nama.toLowerCase();
          valB = b.kelas.mataKuliah.nama.toLowerCase();
          break;
        case "kelas":
          valA = a.kelas.kodeKelas.toLowerCase();
          valB = b.kelas.kodeKelas.toLowerCase();
          break;
        case "dosen":
          valA = a.kelas.dosen.nama.toLowerCase();
          valB = b.kelas.dosen.nama.toLowerCase();
          break;
        case "sesi":
          valA = a.nomorSesi;
          valB = b.nomorSesi;
          break;
        case "status":
          valA = a.status;
          valB = b.status;
          break;
      }

      if (valA < valB) return sortOrder === "asc" ? -1 : 1;
      if (valA > valB) return sortOrder === "asc" ? 1 : -1;
      return 0;
    });
  }, [items, sortField, sortOrder]);

  // Paginated Sliced Data
  const paginatedItems = sortedItems.slice(
    (currentPage - 1) * pageSize,
    currentPage * pageSize
  );

  function openCreateModal() {
    setFormProdiId(accessibleProdis.length === 1 ? accessibleProdis[0].id : accessibleProdis[0]?.id || "");
    setFormKelasId("");
    setFormNomorSesi(1);
    setFormKategori("KEHADIRAN_ALPHA");
    setFormKeterangan("");
    setFormTautanBukti("");
    setSesiPreview(null);
    setIsCreateOpen(true);
  }

  function openDetailModal(item: LaporCduItem) {
    setSelectedItem(item);
    setResponCatatan(item.catatanCdu || "");
    setIsDetailOpen(true);
  }

  function openDeleteModal(item: LaporCduItem) {
    setSelectedItem(item);
    setIsDeleteOpen(true);
  }

  // Handler Submit Laporan Baru
  async function handleSubmitCreate(e: React.FormEvent) {
    e.preventDefault();

    if (!formKelasId) {
      toast.error("Silakan pilih kelas perkuliahan terlebih dahulu");
      return;
    }

    if (formKeterangan.trim().length < 10) {
      toast.error("Penjelasan kendala minimal 10 karakter agar tim CDU dapat memahami duduk perkara");
      return;
    }

    setSubmitting(true);
    try {
      const res = await createLaporCdu({
        kelasId: formKelasId,
        nomorSesi: Number(formNomorSesi),
        kategori: formKategori,
        keterangan: formKeterangan,
        tautanBukti: formTautanBukti.trim() || undefined,
      });

      if (!res.success) {
        toast.error(res.error || "Gagal membuat laporan");
      } else {
        toast.success("Laporan kendala berhasil dikirim ke tim CDU!");
        setIsCreateOpen(false);
        await reloadData();
      }
    } catch {
      toast.error("Terjadi kesalahan sistem saat mengirim laporan");
    } finally {
      setSubmitting(false);
    }
  }

  // Handler Setujui Laporan
  async function handleApprove() {
    if (!selectedItem) return;

    setProcessingAction(true);
    try {
      const res = await approveLaporCdu({
        id: selectedItem.id,
        catatanCdu: responCatatan.trim() || null,
        updateMonitoring: false,
      });

      if (!res.success) {
        toast.error(res.error || "Gagal menyetujui laporan");
      } else {
        toast.success("Laporan berhasil disetujui!");
        setIsDetailOpen(false);
        await reloadData();
      }
    } catch {
      toast.error("Terjadi kesalahan saat memproses persetujuan");
    } finally {
      setProcessingAction(false);
    }
  }

  // Handler Tolak Laporan
  async function handleReject() {
    if (!selectedItem) return;

    if (!responCatatan.trim()) {
      toast.error("Wajib mengisi catatan alasan penolakan sebagai feedback untuk pelapor!");
      return;
    }

    setProcessingAction(true);
    try {
      const res = await rejectLaporCdu({
        id: selectedItem.id,
        catatanCdu: responCatatan.trim(),
      });

      if (!res.success) {
        toast.error(res.error || "Gagal menolak laporan");
      } else {
        toast.success("Laporan telah ditolak dengan catatan feedback.");
        setIsDetailOpen(false);
        await reloadData();
      }
    } catch {
      toast.error("Terjadi kesalahan saat memproses penolakan");
    } finally {
      setProcessingAction(false);
    }
  }

  // Handler Hapus Laporan
  async function handleDelete() {
    if (!selectedItem) return;

    setProcessingAction(true);
    try {
      const res = await deleteLaporCdu(selectedItem.id);
      if (!res.success) {
        toast.error(res.error || "Gagal menghapus laporan");
      } else {
        toast.success("Laporan berhasil dihapus.");
        setIsDeleteOpen(false);
        await reloadData();
      }
    } catch {
      toast.error("Terjadi kesalahan saat menghapus laporan");
    } finally {
      setProcessingAction(false);
    }
  }

  function getStatusBadge(status: StatusLapor, size: "sm" | "md" = "sm") {
    const isMd = size === "md";
    const baseClass = isMd
      ? "inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-semibold"
      : "inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-bold";
    const iconSize = isMd ? 12 : 11;

    switch (status) {
      case "PENDING":
        return (
          <span className={`${baseClass} bg-amber-50 text-amber-700 border border-amber-200`}>
            <Clock size={iconSize} className="text-amber-500 animate-pulse" />
            <span>Menunggu Review</span>
          </span>
        );
      case "DISETUJUI":
        return (
          <span className={`${baseClass} bg-emerald-50 text-emerald-700 border border-emerald-200`}>
            <CheckCircle2 size={iconSize} className="text-emerald-600" />
            <span>Disetujui CDU</span>
          </span>
        );
      case "DITOLAK":
        return (
          <span className={`${baseClass} bg-rose-50 text-rose-700 border border-rose-200`}>
            <XCircle size={iconSize} className="text-rose-600" />
            <span>Ditolak</span>
          </span>
        );
    }
  }

  function getKategoriLabel(kat: KategoriLapor) {
    switch (kat) {
      case "KEHADIRAN_ALPHA":
        return { label: "Kehadiran (Salah Alpha)", color: "text-rose-600 bg-rose-50 border-rose-200" };
      case "LIVE_CONFERENCE":
        return { label: "Live Conference", color: "text-blue-600 bg-blue-50 border-blue-200" };
      case "KONTEN_MATERI":
        return { label: "Konten Materi / Modul", color: "text-purple-600 bg-purple-50 border-purple-200" };
      case "DOSEN_PENGGANTI":
        return { label: "Dosen Pengganti", color: "text-amber-600 bg-amber-50 border-amber-200" };
      case "LAINNYA":
      default:
        return { label: "Lainnya / Teknis", color: "text-slate-600 bg-slate-100 border-slate-200" };
    }
  }

  function formatKehadiranLabel(k?: string | null) {
    if (k === "HADIR") return "Hadir";
    if (k === "TIDAK_HADIR") return "Tidak Hadir";
    if (k === "HADIR_TIDAK_LENGKAP") return "Hadir Tdk Lengkap";
    if (k === "BELUM_DIISI" || !k) return "Belum diisi";
    return k;
  }

  return (
    <div className="space-y-4">
      {/* ── Page Header ─────────────────────────────────────────────────────── */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 bg-white p-4 sm:p-5 rounded-2xl border border-slate-200/70 shadow-[0_1px_3px_rgba(0,0,0,0.02)]">
        <div>
          <h1 className="text-sm sm:text-base font-bold text-slate-900 tracking-tight leading-none flex items-center gap-2">
            <AlertCircle size={18} className="text-[#a80063]" />
            <span>Lapor CDU</span>
          </h1>
          <p className="text-xs text-slate-500 font-normal mt-1">
            {isDosen
              ? "Menu Lapor CDU untuk menyampaikan kendala atau sanggahan perkuliahan kepada tim CDU"
              : "Menu Lapor CDU untuk meninjau dan menindaklanjuti laporan kendala perkuliahan yang masuk"}
          </p>
        </div>

        <button
          onClick={openCreateModal}
          className="btn-brand inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold shadow-xs cursor-pointer self-start sm:self-auto"
        >
          <Plus size={14} />
          <span>Buat Laporan Baru</span>
        </button>
      </div>

      {/* ── Summary Stats Cards (Urutan: Menunggu Review, Disetujui CDU, Ditolak, Total Laporan) ─────────────────────────────────────────────── */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        {/* 1. Menunggu Review (Default Focus) */}
        <div
          onClick={() => {
            setSelectedStatus("PENDING");
            reloadData(selectedSemester, selectedProdi, "PENDING", searchQuery);
          }}
          className={`bg-white p-3.5 sm:p-4 rounded-xl border transition-all cursor-pointer flex items-center justify-between ${
            selectedStatus === "PENDING"
              ? "border-slate-300 bg-slate-50/50 shadow-xs"
              : "border-slate-200/70 hover:border-slate-300 hover:bg-slate-50/20"
          }`}
        >
          <div>
            <p className="text-[11px] font-bold text-amber-600 uppercase tracking-wider">
              Menunggu Review
            </p>
            <p className="text-xl sm:text-2xl font-extrabold text-slate-900 mt-1">
              {stats.totalPending}
            </p>
          </div>
          <div className="w-10 h-10 rounded-xl bg-amber-50 text-amber-600 border border-amber-200/70 flex items-center justify-center shrink-0">
            <Clock size={18} />
          </div>
        </div>

        {/* 2. Disetujui CDU */}
        <div
          onClick={() => {
            setSelectedStatus("DISETUJUI");
            reloadData(selectedSemester, selectedProdi, "DISETUJUI", searchQuery);
          }}
          className={`bg-white p-3.5 sm:p-4 rounded-xl border transition-all cursor-pointer flex items-center justify-between ${
            selectedStatus === "DISETUJUI"
              ? "border-slate-300 bg-slate-50/50 shadow-xs"
              : "border-slate-200/70 hover:border-slate-300 hover:bg-slate-50/20"
          }`}
        >
          <div>
            <p className="text-[11px] font-bold text-emerald-600 uppercase tracking-wider">
              Disetujui CDU
            </p>
            <p className="text-xl sm:text-2xl font-extrabold text-slate-900 mt-1">
              {stats.totalDisetujui}
            </p>
          </div>
          <div className="w-10 h-10 rounded-xl bg-emerald-50 text-emerald-600 border border-emerald-200/70 flex items-center justify-center shrink-0">
            <CheckCircle2 size={18} />
          </div>
        </div>

        {/* 3. Ditolak */}
        <div
          onClick={() => {
            setSelectedStatus("DITOLAK");
            reloadData(selectedSemester, selectedProdi, "DITOLAK", searchQuery);
          }}
          className={`bg-white p-3.5 sm:p-4 rounded-xl border transition-all cursor-pointer flex items-center justify-between ${
            selectedStatus === "DITOLAK"
              ? "border-slate-300 bg-slate-50/50 shadow-xs"
              : "border-slate-200/70 hover:border-slate-300 hover:bg-slate-50/20"
          }`}
        >
          <div>
            <p className="text-[11px] font-bold text-rose-600 uppercase tracking-wider">
              Ditolak
            </p>
            <p className="text-xl sm:text-2xl font-extrabold text-slate-900 mt-1">
              {stats.totalDitolak}
            </p>
          </div>
          <div className="w-10 h-10 rounded-xl bg-rose-50 text-rose-600 border border-rose-200/70 flex items-center justify-center shrink-0">
            <XCircle size={18} />
          </div>
        </div>

        {/* 4. Total Laporan */}
        <div
          onClick={() => {
            setSelectedStatus("ALL");
            reloadData(selectedSemester, selectedProdi, "ALL", searchQuery);
          }}
          className={`bg-white p-3.5 sm:p-4 rounded-xl border transition-all cursor-pointer flex items-center justify-between ${
            selectedStatus === "ALL"
              ? "border-slate-300 bg-slate-50/50 shadow-xs"
              : "border-slate-200/70 hover:border-slate-300 hover:bg-slate-50/20"
          }`}
        >
          <div>
            <p className="text-[11px] font-bold text-slate-600 uppercase tracking-wider">
              Total Laporan
            </p>
            <p className="text-xl sm:text-2xl font-extrabold text-slate-900 mt-1">
              {stats.totalAll}
            </p>
          </div>
          <div className="w-10 h-10 rounded-xl bg-slate-50 text-slate-600 border border-slate-200/70 flex items-center justify-center shrink-0">
            <FileText size={18} />
          </div>
        </div>
      </div>

      {/* ── Standardized Single-Row Filter Toolbar ─────────────────────────── */}
      <div className="bg-white p-2.5 sm:px-3.5 sm:py-2.5 rounded-xl border border-slate-200/70 print:hidden shadow-[0_1px_2px_rgba(0,0,0,0.02)]">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          {/* Left Controls: Search */}
          <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[280px]">
            <div className="relative w-full sm:w-48 lg:w-64">
              <Search
                size={13}
                className={`absolute left-2.5 top-1/2 -translate-y-1/2 ${
                  searchQuery ? "text-[#a80063]" : "text-slate-400"
                }`}
              />
              <input
                type="text"
                placeholder="Cari kelas, mata kuliah, pelapor..."
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  reloadData(selectedSemester, selectedProdi, selectedStatus, e.target.value);
                }}
                className={`w-full pl-7 pr-7 py-1 text-xs rounded-lg border outline-none transition-all ${
                  searchQuery
                    ? "bg-[#fdf2f8] border-[#fbcfe8] text-[#a80063] font-medium"
                    : "bg-slate-50 border-slate-200 text-slate-800 focus:border-[#fbcfe8]"
                }`}
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery("");
                    reloadData(selectedSemester, selectedProdi, selectedStatus, "");
                  }}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-rose-600 p-0.5 cursor-pointer"
                  title="Hapus pencarian"
                >
                  <X size={12} />
                </button>
              )}
            </div>
          </div>

          {/* Right Controls: Filters & Reset */}
          <div className="flex flex-wrap items-center gap-2">
            {/* Filter Prodi */}
            <select
              value={selectedProdi}
              onChange={(e) => {
                setSelectedProdi(e.target.value);
                reloadData(selectedSemester, e.target.value, selectedStatus, searchQuery);
              }}
              className={`px-2 py-1 text-[11px] rounded-lg border outline-none cursor-pointer font-medium transition-all max-w-[170px] truncate ${
                selectedProdi !== "ALL"
                  ? "bg-[#fdf2f8] border-[#fbcfe8] text-[#a80063] font-semibold"
                  : "bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100"
              }`}
              title="Filter Program Studi"
            >
              <option value="ALL">Semua Prodi ({accessibleProdis.length})</option>
              {accessibleProdis.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.nama} ({p.kode})
                </option>
              ))}
            </select>

            {/* Filter Status */}
            <select
              value={selectedStatus}
              onChange={(e) => {
                setSelectedStatus(e.target.value);
                reloadData(selectedSemester, selectedProdi, e.target.value, searchQuery);
              }}
              className={`px-2 py-1 text-[11px] rounded-lg border outline-none cursor-pointer font-medium transition-all ${
                selectedStatus !== "ALL"
                  ? "bg-[#fdf2f8] border-[#fbcfe8] text-[#a80063] font-semibold"
                  : "bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100"
              }`}
              title="Filter Status"
            >
              <option value="PENDING">Menunggu Review</option>
              <option value="DISETUJUI">Disetujui CDU</option>
              <option value="DITOLAK">Ditolak</option>
              <option value="ALL">Semua Status</option>
            </select>

            {/* Reset All Filters Button */}
            {(searchQuery || selectedProdi !== "ALL" || selectedStatus !== "PENDING") && (
              <button
                type="button"
                onClick={() => {
                  setSearchQuery("");
                  setSelectedProdi("ALL");
                  setSelectedStatus("PENDING");
                  reloadData(selectedSemester, "ALL", "PENDING", "");
                }}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-semibold text-[#a80063] bg-[#fdf2f8] border border-[#fbcfe8] hover:bg-[#fce7f3] transition-all cursor-pointer shadow-2xs whitespace-nowrap"
                title="Reset semua filter ke default"
              >
                <RotateCcw size={10} />
                <span>Reset Filter</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* ── Table Card ──────────────────────────────────────────────────────── */}
      <div className="duralux-card p-0 bg-white overflow-hidden shadow-xs print:shadow-none print:border-none">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs min-w-[1020px]">
            <thead>
              <tr className="border-b-2 border-slate-100 text-[11px] font-bold uppercase tracking-wider text-slate-700 bg-slate-50">
                <th className="py-2.5 px-2.5 w-10 text-center text-slate-700 font-bold">No</th>
                {renderSortHeader("Tanggal Lapor", "tanggal", "center", "w-32")}
                {renderSortHeader("Pelapor", "pelapor", "left", "w-44 min-w-[170px]")}
                {renderSortHeader("Program Studi", "prodi", "left", "w-28")}
                {renderSortHeader("Mata Kuliah & Dosen", "matakuliah", "left", "min-w-[190px]")}
                {renderSortHeader("Kelas", "kelas", "center", "w-20")}
                {renderSortHeader("Sesi", "sesi", "center", "w-14")}
                <th className="py-2.5 px-2.5 text-center text-slate-700 font-bold w-28">Kategori</th>
                {renderSortHeader("Status", "status", "center", "w-32")}
                <th className="py-2.5 px-3 text-center text-slate-700 font-bold w-24">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {loading ? (
                <tr>
                  <td colSpan={10} className="py-12 text-center text-slate-400">
                    <Loader2 size={20} className="animate-spin mx-auto text-[#a80063] mb-2" />
                    <p>Memuat data laporan...</p>
                  </td>
                </tr>
              ) : sortedItems.length === 0 ? (
                <tr>
                  <td colSpan={10} className="py-12 text-center text-slate-400">
                    Tidak ada laporan kendala yang ditemukan untuk filter ini.
                  </td>
                </tr>
              ) : (
                paginatedItems.map((item, idx) => {
                  const d = new Date(item.createdAt);
                  const dateStr = d.toLocaleDateString("id-ID", {
                    day: "numeric",
                    month: "short",
                    year: "numeric",
                  });
                  const timeStr = d
                    .toLocaleTimeString("id-ID", {
                      hour: "2-digit",
                      minute: "2-digit",
                    })
                    .replace(".", ":");
                  const katBadge = getKategoriLabel(item.kategori);

                  return (
                    <tr
                      key={item.id}
                      className={`transition-colors duration-150 ${
                        idx % 2 === 1 ? "bg-slate-50" : "bg-white"
                      } hover:bg-[#fdf2f8]/80`}
                    >
                      {/* No */}
                      <td className="py-2.5 px-2.5 text-center font-bold text-slate-400">
                        {(currentPage - 1) * pageSize + idx + 1}
                      </td>

                      {/* Tanggal Lapor (2 Baris: Tanggal + Jam WIB, Center) */}
                      <td className="py-2.5 px-3 text-center whitespace-nowrap">
                        <div className="font-semibold text-slate-900 leading-tight">
                          {dateStr}
                        </div>
                        <div className="text-[11px] text-slate-400 font-medium flex items-center justify-center gap-1 mt-0.5">
                          <Clock size={11} className="text-slate-400 shrink-0" />
                          <span>{timeStr} WIB</span>
                        </div>
                      </td>

                      {/* Pelapor */}
                      <td className="py-2.5 px-3 font-semibold text-slate-900 w-44 max-w-[190px]">
                        <div
                          className="flex items-center gap-1.5 min-w-0"
                          title={`${item.pelapor.name} (${item.pelapor.email})`}
                        >
                          <User size={13} className="text-slate-400 shrink-0" />
                          <span className="truncate">{item.pelapor.name}</span>
                        </div>
                      </td>

                      {/* Prodi */}
                      <td className="py-2.5 px-3 text-slate-700 font-medium">
                        <div className="flex items-center gap-1 whitespace-nowrap">
                          <span>{item.prodi.nama}</span>
                          <span className="text-[10px] px-1 py-0.2 rounded bg-slate-100 text-slate-500 font-bold">
                            {item.prodi.kode}
                          </span>
                        </div>
                      </td>

                      {/* Mata Kuliah & Dosen (Digabung) */}
                      <td className="py-2.5 px-3">
                        <span className="font-semibold text-slate-900 text-xs block leading-tight">
                          {item.kelas.mataKuliah.nama}
                        </span>
                        <p
                          className="text-[11px] text-slate-500 font-normal mt-0.5 truncate"
                          title={item.kelas.dosen.nama}
                        >
                          Dosen: <strong className="text-slate-700 font-medium">{item.kelas.dosen.nama}</strong>
                        </p>
                      </td>

                      {/* Kelas */}
                      <td className="py-2.5 px-2 text-center whitespace-nowrap">
                        <span className="inline-block px-2 py-0.5 rounded text-[10.5px] font-extrabold bg-[#fdf2f8] text-[#a80063] border border-[#fbcfe8]">
                          {item.kelas.kodeKelas}
                        </span>
                      </td>

                      {/* Sesi */}
                      <td className="py-2.5 px-2.5 text-center">
                        <span className="inline-block w-6 h-6 rounded-full bg-slate-100 text-slate-800 font-extrabold text-[11px] leading-6">
                          {item.nomorSesi}
                        </span>
                      </td>

                      {/* Kategori (Tanpa Warna) */}
                      <td className="py-2.5 px-2.5 text-center whitespace-nowrap">
                        <span className="text-xs text-slate-600 font-medium">
                          {katBadge.label}
                        </span>
                      </td>

                      {/* Status */}
                      <td className="py-2.5 px-3 text-center whitespace-nowrap">
                        {getStatusBadge(item.status)}
                      </td>

                      {/* Aksi */}
                      <td className="py-2.5 px-3 text-center">
                        <div className="inline-flex items-center justify-center gap-1">
                          <button
                            onClick={() => openDetailModal(item)}
                            className={`px-2.5 py-1 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                              isAdminOrSuper && item.status === "PENDING"
                                ? "bg-[#a80063] text-white hover:bg-[#8e0054] shadow-xs"
                                : "bg-slate-100 hover:bg-[#fdf2f8] hover:text-[#a80063] text-slate-700 border border-slate-200"
                            }`}
                          >
                            {isAdminOrSuper && item.status === "PENDING" ? "Tinjau" : "Detail"}
                          </button>

                          {(currentUser.role === "SUPER_ADMIN" ||
                            (item.pelaporId === currentUser.id && item.status === "PENDING")) && (
                            <button
                              onClick={() => openDeleteModal(item)}
                              className="w-7 h-7 rounded-lg bg-slate-50 hover:bg-rose-50 hover:text-rose-600 text-slate-400 border border-slate-200 flex items-center justify-center transition-all cursor-pointer"
                              title="Hapus Laporan"
                            >
                              <Trash2 size={12} />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* ── Table Pagination Bar ────────────────────────────────────────── */}
        <TablePagination
          currentPage={currentPage}
          totalItems={sortedItems.length}
          pageSize={pageSize}
          onPageChange={setCurrentPage}
          onPageSizeChange={setPageSize}
        />
      </div>

      {/* ── Modal 1: Buat Laporan Baru (Dosen / Kaprodi / Pelapor) ───────────── */}
      {mounted && isCreateOpen && createPortal(
        <div
          onClick={(e) => {
            if (e.target === e.currentTarget) setIsCreateOpen(false);
          }}
          className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-900/50 backdrop-blur-sm p-4 animate-fade-in"
        >
          <div className="w-full max-w-5xl bg-white rounded-2xl p-6 shadow-2xl border border-slate-200 relative max-h-[92vh] overflow-y-auto space-y-4">
            {/* Header Modal & Navigasi */}
            <div className="pb-4 border-b border-slate-100 flex items-start justify-between gap-3">
              <div className="space-y-1">
                <h3 className="text-base sm:text-lg font-bold text-slate-900 tracking-tight">
                  Buat Laporan Kendala Perkuliahan
                </h3>
                {/* <p className="text-xs text-slate-500 font-medium">
                  Ajukan sanggahan atau pengaduan ketidaksesuaian data perkuliahan untuk ditinjau oleh tim CDU.
                </p> */}
              </div>

              {/* Tombol Tutup Modal */}
              <button
                type="button"
                onClick={() => setIsCreateOpen(false)}
                className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer shrink-0"
                title="Tutup (Esc)"
              >
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleSubmitCreate} className="space-y-4">
              {/* Baris 1: Prodi, Kelas, Sesi */}
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                {/* Pilihan Prodi */}
                <div className="sm:col-span-3">
                  <label className="block text-[11px] font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
                    Program Studi <span className="text-rose-500">*</span>
                  </label>
                  <SearchableSelect
                    value={formProdiId}
                    onChange={(val) => setFormProdiId(val)}
                    disabled={accessibleProdis.length === 1}
                    options={accessibleProdis.map((p) => ({
                      value: p.id,
                      label: `${p.nama} (${p.kode})`,
                    }))}
                    placeholder="-- Pilih Program Studi --"
                  />
                </div>

                {/* Pilihan Kelas (Lebar) */}
                <div className="sm:col-span-7">
                  <label className="block text-[11px] font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
                    Mata Kuliah & Kelas <span className="text-rose-500">*</span>
                  </label>
                  {classesLoading ? (
                    <div className="py-2 text-xs text-slate-400 flex items-center gap-1.5">
                      <Loader2 size={13} className="animate-spin text-[#a80063]" />
                      <span>Memuat daftar kelas prodi...</span>
                    </div>
                  ) : availableClasses.length === 0 ? (
                    <p className="text-xs text-amber-600 bg-amber-50 p-2.5 rounded-lg border border-amber-200">
                      Tidak ada kelas aktif di prodi ini pada semester terpilih.
                    </p>
                  ) : (
                    <SearchableSelect
                      value={formKelasId}
                      onChange={(val) => setFormKelasId(val)}
                      options={availableClasses.map((c) => ({
                        value: c.id,
                        label: `[${c.kodeKelas}] ${c.mataKuliah.nama} - ${c.dosen.nama}`,
                      }))}
                      placeholder="-- Pilih Mata Kuliah & Kelas --"
                    />
                  )}
                </div>

                {/* Sesi Ke- (Sempit / Compact) */}
                <div className="sm:col-span-2">
                  <label className="block text-[11px] font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
                    Sesi Ke- <span className="text-rose-500">*</span>
                  </label>
                  <SearchableSelect
                    value={String(formNomorSesi)}
                    onChange={(val) => setFormNomorSesi(Number(val))}
                    options={Array.from({ length: 16 }, (_, i) => i + 1).map((s) => ({
                      value: String(s),
                      label: `Sesi ${s}${s === 8 ? " (UTS)" : s === 16 ? " (UAS)" : ""}`,
                    }))}
                    placeholder="Pilih Sesi..."
                  />
                </div>
              </div>

              {/* Ringkasan Kelas Terpilih (Sama formatnya dengan Modal Laporan) */}
              {selectedFormClass && (
                <div className="flex flex-wrap items-center gap-2 text-xs pt-0.5">
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[#fdf2f8] text-[#a80063] font-bold border border-[#fbcfe8]">
                    <Calendar size={13} className="text-[#a80063]" />
                    <span>Sesi {formNomorSesi}</span>
                  </span>
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-slate-50 text-slate-700 font-medium border border-slate-200">
                    <GraduationCap size={13} className="text-slate-500" />
                    <span>{selectedFormClass.mataKuliah.nama}</span>
                    <span className="text-slate-400 font-mono text-[11px]">[{selectedFormClass.kodeKelas}]</span>
                  </span>
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-slate-50 text-slate-700 font-medium border border-slate-200">
                    <User size={13} className="text-slate-500" />
                    <span>Dosen:</span>
                    <strong className="text-slate-900 font-semibold">{selectedFormClass.dosen.nama}</strong>
                  </span>
                </div>
              )}

              {/* Status Sesi di Sistem Saat Ini (Format persis sama dengan Detail Modal) */}
              <div className="p-3 rounded-xl bg-white border border-slate-200 text-xs flex flex-wrap items-center justify-between gap-2 shadow-2xs">
                <span className="text-[11px] font-bold text-slate-600 flex items-center gap-1.5">
                  <Clock size={13} className="text-[#a80063]" />
                  <span>Status Sesi {formNomorSesi} saat ini:</span>
                </span>

                {previewLoading ? (
                  <div className="flex items-center gap-1.5 text-xs text-slate-400 py-0.5">
                    <Loader2 size={13} className="animate-spin text-[#a80063]" />
                    <span>Memuat data monitoring sesi...</span>
                  </div>
                ) : sesiPreview ? (
                  <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                    <span
                      className={`px-2 py-0.5 rounded-md font-bold text-[10.5px] border ${
                        sesiPreview.kehadiran === "HADIR"
                          ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                          : sesiPreview.kehadiran === "TIDAK_HADIR"
                          ? "bg-rose-50 text-rose-700 border-rose-200"
                          : sesiPreview.kehadiran === "HADIR_TIDAK_LENGKAP"
                          ? "bg-amber-50 text-amber-700 border-amber-200"
                          : "bg-slate-100 text-slate-600 border-slate-200"
                      }`}
                    >
                      Kehadiran: {formatKehadiranLabel(sesiPreview.kehadiran)}
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded-md text-[10.5px] font-medium border ${
                        sesiPreview.lectureNote
                          ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                          : "bg-slate-50 text-slate-400 border-slate-200"
                      }`}
                    >
                      LN {sesiPreview.lectureNote ? "✓" : "–"}
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded-md text-[10.5px] font-medium border ${
                        sesiPreview.slide
                          ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                          : "bg-slate-50 text-slate-400 border-slate-200"
                      }`}
                    >
                      Slide {sesiPreview.slide ? "✓" : "–"}
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded-md text-[10.5px] font-medium border ${
                        sesiPreview.tugas
                          ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                          : "bg-slate-50 text-slate-400 border-slate-200"
                      }`}
                    >
                      Tugas {sesiPreview.tugas ? "✓" : "–"}
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded-md text-[10.5px] font-medium border ${
                        sesiPreview.kuis
                          ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                          : "bg-slate-50 text-slate-400 border-slate-200"
                      }`}
                    >
                      Kuis {sesiPreview.kuis ? "✓" : "–"}
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded-md text-[10.5px] font-medium border ${
                        sesiPreview.video
                          ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                          : "bg-slate-50 text-slate-400 border-slate-200"
                      }`}
                    >
                      Video {sesiPreview.video ? "✓" : "–"}
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded-md text-[10.5px] font-medium border ${
                        sesiPreview.conference
                          ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                          : "bg-slate-50 text-slate-400 border-slate-200"
                      }`}
                    >
                      Live Conf {sesiPreview.conference ? "✓" : "–"}
                    </span>
                  </div>
                ) : (
                  <span className="text-slate-400 italic text-[11px] py-0.5">
                    Belum ada data monitoring untuk sesi ini
                  </span>
                )}
              </div>

              {/* Kategori Kendala (5 tombol sebaris) */}
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
                  Kategori Kendala <span className="text-rose-500">*</span>
                </label>
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
                  {[
                    { val: "KEHADIRAN_ALPHA", label: "Salah Alpha / Hadir", desc: "Dosen hadir tapi tercatat Alpha" },
                    { val: "LIVE_CONFERENCE", label: "Live Conference", desc: "Sudah live tapi belum tercentang" },
                    { val: "KONTEN_MATERI", label: "Konten Materi", desc: "Modul/PPT/Tugas belum tercatat" },
                    { val: "DOSEN_PENGGANTI", label: "Dosen Pengganti", desc: "Ada pergantian Dosen" },
                    { val: "LAINNYA", label: "Lainnya", desc: "Kendala teknis sistem" },
                  ].map((k) => (
                    <button
                      key={k.val}
                      type="button"
                      onClick={() => setFormKategori(k.val as any)}
                      className={`p-2.5 rounded-xl text-left border transition-all cursor-pointer ${
                        formKategori === k.val
                          ? "bg-[#fdf2f8] border-[#a80063] text-[#a80063] shadow-2xs ring-1 ring-[#a80063]/30"
                          : "bg-slate-50/70 border-slate-200 text-slate-700 hover:bg-slate-100 hover:border-slate-300"
                      }`}
                    >
                      <p className="text-xs font-bold leading-tight">{k.label}</p>
                      <p className="text-[10px] text-slate-400 font-normal mt-0.5 leading-snug">{k.desc}</p>
                    </button>
                  ))}
                </div>
              </div>

              {/* Penjelasan Kendala */}
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
                  Penjelasan & Kronologi <span className="text-rose-500">*</span>
                </label>
                <textarea
                  rows={3}
                  required
                  value={formKeterangan}
                  onChange={(e) => setFormKeterangan(e.target.value)}
                  placeholder="Tuliskan penjelasan detail kendala atau kronologi sanggahan..."
                  className="w-full px-3.5 py-2.5 bg-slate-50/70 focus:bg-white text-xs text-slate-900 rounded-xl border border-slate-200 focus:border-[#a80063] focus:ring-2 focus:ring-[#a80063]/10 outline-none leading-relaxed transition-all placeholder:text-slate-400"
                />
              </div>

              {/* Tautan URL Bukti (Opsional) */}
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 uppercase tracking-wider mb-1.5 flex items-center justify-between">
                  <span>Tautan URL Bukti (Opsional)</span>
                  <span className="text-[10px] text-slate-400 font-normal lowercase">(link drive/zoom/rekaman)</span>
                </label>
                <input
                  type="url"
                  value={formTautanBukti}
                  onChange={(e) => setFormTautanBukti(e.target.value)}
                  placeholder="https://..."
                  className="w-full px-3.5 py-2 bg-slate-50/70 focus:bg-white text-xs text-slate-900 rounded-xl border border-slate-200 focus:border-[#a80063] focus:ring-2 focus:ring-[#a80063]/10 outline-none transition-all placeholder:text-slate-400"
                />
              </div>

              {/* Actions */}
              <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-slate-100 mt-4">
                <button
                  type="button"
                  onClick={() => setIsCreateOpen(false)}
                  disabled={submitting}
                  className="px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-100 rounded-xl transition-colors cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={submitting || availableClasses.length === 0}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-[#a80063] hover:bg-[#8f0054] text-white rounded-xl shadow-xs transition-all cursor-pointer disabled:opacity-50"
                >
                  {submitting ? (
                    <Loader2 size={13} className="animate-spin" />
                  ) : (
                    <Send size={13} />
                  )}
                  <span>Kirim Laporan ke CDU</span>
                </button>
              </div>
            </form>
          </div>
        </div>,
        document.body
      )}

      {/* ── Modal 2: Detail Laporan & Penanganan CDU ───────────────────────── */}
      {mounted && isDetailOpen && selectedItem && createPortal(
        <div
          onClick={(e) => {
            if (e.target === e.currentTarget) setIsDetailOpen(false);
          }}
          className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-900/50 backdrop-blur-sm p-4 animate-fade-in"
        >
          <div className="w-full max-w-4xl bg-white rounded-2xl p-6 shadow-2xl border border-slate-200 relative max-h-[92vh] overflow-y-auto space-y-4">
            {/* Header Modal & Navigasi Langsung */}
            <div className="pb-4 border-b border-slate-100 space-y-3">
              {/* Baris 1: Status Badges (Kiri) & Tombol Aksi + Tutup (Kanan) */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center px-2.5 py-1 rounded-lg text-xs font-mono font-bold bg-slate-100 text-slate-700 border border-slate-200">
                    #{selectedItem.id.slice(-6).toUpperCase()}
                  </span>
                  {getStatusBadge(selectedItem.status, "md")}
                  <span className="inline-flex items-center px-2.5 py-1 rounded-lg text-xs font-semibold bg-[#fdf2f8] text-[#a80063] border border-[#fbcfe8]">
                    {getKategoriLabel(selectedItem.kategori).label}
                  </span>
                </div>

                {/* Tombol Menuju Kelas Tersebut & Tombol Tutup Modal */}
                <div className="flex items-center gap-2 shrink-0">
                  <a
                    href={`/monitoring/${selectedItem.kelasId}?sesi=${selectedItem.nomorSesi}`}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold bg-[#fdf2f8] text-[#a80063] border border-[#fbcfe8] hover:bg-[#fce7f3] transition-all shadow-2xs group"
                    title="Buka halaman monitoring sesi untuk kelas ini di tab baru"
                  >
                    <Radio size={13} className="text-[#a80063]" />
                    <span>Buka Monitoring Kelas</span>
                    <ExternalLink size={12} className="opacity-60 group-hover:opacity-100 transition-opacity" />
                  </a>
                  <button
                    onClick={() => setIsDetailOpen(false)}
                    className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer"
                    title="Tutup (Esc)"
                  >
                    <X size={18} />
                  </button>
                </div>
              </div>

              {/* Baris 2: Judul Mata Kuliah & Informasi Kelas yang Terstruktur Rapi */}
              <div className="space-y-2 pt-0.5">
                <h3 className="text-base sm:text-lg font-bold text-slate-900 tracking-tight">
                  [{selectedItem.kelas.kodeKelas}] {selectedItem.kelas.mataKuliah.nama}
                </h3>
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[#fdf2f8] text-[#a80063] font-bold border border-[#fbcfe8]">
                    <Calendar size={13} className="text-[#a80063]" />
                    <span>Sesi {selectedItem.nomorSesi}</span>
                  </span>
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-slate-50 text-slate-700 font-medium border border-slate-200">
                    <GraduationCap size={13} className="text-slate-500" />
                    <span>{selectedItem.prodi.nama}</span>
                    <span className="text-slate-400 font-mono text-[11px]">({selectedItem.prodi.kode})</span>
                  </span>
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-slate-50 text-slate-700 font-medium border border-slate-200">
                    <User size={13} className="text-slate-500" />
                    <span>Dosen:</span>
                    <strong className="text-slate-900 font-semibold">{selectedItem.kelas.dosen.nama}</strong>
                  </span>
                </div>
              </div>
            </div>

            {/* Laporan dari Pelapor & Kronologi */}
            <div className="bg-slate-50/70 rounded-xl p-3.5 border border-slate-200/80 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2">
                  <div className="w-7 h-7 rounded-lg bg-white border border-slate-200 text-slate-600 flex items-center justify-center font-bold text-xs shrink-0">
                    <User size={13} />
                  </div>
                  <div>
                    <span className="font-semibold text-slate-900 block leading-tight">
                      {selectedItem.pelapor.name}
                    </span>
                    <span className="text-[10px] text-slate-400">
                      {selectedItem.pelapor.email}
                    </span>
                  </div>
                </div>

                {(() => {
                  const safeBuktiUrl = selectedItem.tautanBukti
                    ? formatExternalUrl(selectedItem.tautanBukti)
                    : "";
                  return safeBuktiUrl ? (
                    <a
                      href={safeBuktiUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-bold text-blue-700 bg-blue-50 border border-blue-200 hover:bg-blue-100 transition-colors"
                    >
                      <ExternalLink size={12} />
                      <span>Buka Tautan Bukti</span>
                    </a>
                  ) : null;
                })()}
              </div>

              <div className="bg-white rounded-lg p-3 border border-slate-200/80 text-xs text-slate-800 leading-relaxed font-normal whitespace-pre-wrap shadow-2xs">
                {selectedItem.keterangan}
              </div>
            </div>

            {/* Status Monitoring Sesi Saat Ini di Sistem */}
            {selectedItem.monitoringSesi && (
              <div className="p-3 rounded-xl bg-white border border-slate-200 text-xs flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] font-bold text-slate-600 flex items-center gap-1.5">
                  <Clock size={13} className="text-[#a80063]" />
                  <span>Status Sesi {selectedItem.nomorSesi} di Sistem Saat Ini:</span>
                </span>

                <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                  <span
                    className={`px-2 py-0.5 rounded-md font-bold text-[10.5px] border ${
                      selectedItem.monitoringSesi.kehadiran === "HADIR"
                        ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                        : selectedItem.monitoringSesi.kehadiran === "TIDAK_HADIR"
                        ? "bg-rose-50 text-rose-700 border-rose-200"
                        : selectedItem.monitoringSesi.kehadiran === "HADIR_TIDAK_LENGKAP"
                        ? "bg-amber-50 text-amber-700 border-amber-200"
                        : "bg-slate-100 text-slate-600 border-slate-200"
                    }`}
                  >
                    Kehadiran: {formatKehadiranLabel(selectedItem.monitoringSesi.kehadiran)}
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded-md text-[10.5px] font-medium border ${
                      selectedItem.monitoringSesi.lectureNote
                        ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                        : "bg-slate-50 text-slate-400 border-slate-200"
                    }`}
                  >
                    LN {selectedItem.monitoringSesi.lectureNote ? "✓" : "–"}
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded-md text-[10.5px] font-medium border ${
                      selectedItem.monitoringSesi.slide
                        ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                        : "bg-slate-50 text-slate-400 border-slate-200"
                    }`}
                  >
                    Slide {selectedItem.monitoringSesi.slide ? "✓" : "–"}
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded-md text-[10.5px] font-medium border ${
                      selectedItem.monitoringSesi.tugas
                        ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                        : "bg-slate-50 text-slate-400 border-slate-200"
                    }`}
                  >
                    Tugas {selectedItem.monitoringSesi.tugas ? "✓" : "–"}
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded-md text-[10.5px] font-medium border ${
                      selectedItem.monitoringSesi.kuis
                        ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                        : "bg-slate-50 text-slate-400 border-slate-200"
                    }`}
                  >
                    Kuis {selectedItem.monitoringSesi.kuis ? "✓" : "–"}
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded-md text-[10.5px] font-medium border ${
                      selectedItem.monitoringSesi.video
                        ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                        : "bg-slate-50 text-slate-400 border-slate-200"
                    }`}
                  >
                    Video {selectedItem.monitoringSesi.video ? "✓" : "–"}
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded-md text-[10.5px] font-medium border ${
                      selectedItem.monitoringSesi.conference
                        ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                        : "bg-slate-50 text-slate-400 border-slate-200"
                    }`}
                  >
                    Live Conf {selectedItem.monitoringSesi.conference ? "✓" : "–"}
                  </span>
                </div>
              </div>
            )}

            {/* Riwayat Penanganan (Jika sudah selesai diproses) */}
            {selectedItem.status !== "PENDING" && selectedItem.diprosesOleh && (
              <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 text-xs space-y-1.5">
                <div className="flex items-center justify-between text-slate-600">
                  <span className="font-semibold">
                    Diproses oleh: <strong>{selectedItem.diprosesOleh.name}</strong>
                  </span>
                  {selectedItem.tanggalDiproses && (
                    <span className="text-slate-400 text-[11px]">
                      {new Date(selectedItem.tanggalDiproses).toLocaleDateString("id-ID", {
                        day: "numeric",
                        month: "short",
                        year: "numeric",
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </span>
                  )}
                </div>
                {selectedItem.catatanCdu && (
                  <p className="text-slate-700 bg-white p-2.5 rounded-lg border border-slate-200 text-xs italic">
                    "{selectedItem.catatanCdu}"
                  </p>
                )}
              </div>
            )}

            {/* Panel Tindakan Tim CDU (Hanya untuk Admin / Super Admin dan saat PENDING) */}
            {isAdminOrSuper && selectedItem.status === "PENDING" && (
              <div className="pt-3 border-t border-slate-200 space-y-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    Catatan Respon / Feedback ke Pelapor:
                  </label>
                  <textarea
                    rows={2}
                    value={responCatatan}
                    onChange={(e) => setResponCatatan(e.target.value)}
                    placeholder="Tulis catatan balasan (wajib diisi jika menolak laporan)..."
                    className="w-full px-3 py-2 bg-slate-50 focus:bg-white text-xs text-slate-900 rounded-lg border border-slate-200 focus:border-[#a80063] outline-none"
                  />
                </div>

                <div className="flex items-center justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={handleReject}
                    disabled={processingAction}
                    className="px-4 py-2 text-xs font-semibold text-rose-600 bg-rose-50 hover:bg-rose-100 border border-rose-200 rounded-lg cursor-pointer transition-colors"
                  >
                    Tolak Laporan
                  </button>
                  <button
                    type="button"
                    onClick={handleApprove}
                    disabled={processingAction}
                    className="btn-brand inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold shadow-xs cursor-pointer"
                  >
                    {processingAction && <Loader2 size={13} className="animate-spin" />}
                    <span>Setujui Laporan</span>
                  </button>
                </div>
              </div>
            )}

            {/* Tombol Tutup jika Dosen atau sudah selesai */}
            {(!isAdminOrSuper || selectedItem.status !== "PENDING") && (
              <div className="flex justify-end pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setIsDetailOpen(false)}
                  className="px-4 py-1.5 text-xs font-semibold bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg cursor-pointer"
                >
                  Tutup
                </button>
              </div>
            )}
          </div>
        </div>,
        document.body
      )}

      {/* ── Modal 3: Konfirmasi Hapus Laporan ───────────────────────────────── */}
      {mounted && isDeleteOpen && selectedItem && createPortal(
        <div
          onClick={(e) => {
            if (e.target === e.currentTarget) setIsDeleteOpen(false);
          }}
          className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-900/50 backdrop-blur-sm p-4 animate-fade-in"
        >
          <div className="w-full max-w-sm bg-white rounded-2xl p-6 shadow-2xl border border-slate-200 text-center">
            <div className="w-12 h-12 rounded-full bg-rose-50 text-rose-600 mx-auto flex items-center justify-center mb-3">
              <Trash2 size={24} />
            </div>
            <h3 className="text-sm font-bold text-slate-900 mb-1">Hapus Laporan Kendala?</h3>
            <p className="text-xs text-slate-500 font-normal mb-4">
              Laporan untuk [{selectedItem.kelas.kodeKelas}] {selectedItem.kelas.mataKuliah.nama} Sesi {selectedItem.nomorSesi} akan dihapus secara permanen.
            </p>
            <div className="flex items-center justify-center gap-2">
              <button
                type="button"
                onClick={() => setIsDeleteOpen(false)}
                disabled={processingAction}
                className="px-4 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-100 rounded-lg cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={handleDelete}
                disabled={processingAction}
                className="px-4 py-1.5 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-700 rounded-lg shadow-xs cursor-pointer"
              >
                {processingAction ? "Menghapus..." : "Ya, Hapus"}
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}
    </div>
  );
}
