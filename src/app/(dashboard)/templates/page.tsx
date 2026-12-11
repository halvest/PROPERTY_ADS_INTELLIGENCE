"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { useToast } from "@/components/ui/Toast";
import { Button } from "@/components/ui/Button";

interface WhatsAppConnectionSummary {
  id: string;
  workspace_id: string | null;
  phone_number_id: string;
  waba_id: string | null;
  display_phone_number: string | null;
  verified_name: string | null;
  connection_status: string;
  integration_mode: string;
}

interface ConnectionsApiResponse {
  success: boolean;
  workspace?: { id: string; name: string; slug: string };
  userRole?: "owner" | "admin" | "sales" | "viewer";
  connections?: WhatsAppConnectionSummary[];
  error?: string;
}

interface TemplateComponent {
  type: string;
  format?: string;
  text?: string;
}

interface WhatsAppTemplateItem {
  id: string;
  name: string;
  category: string;
  language: string;
  status: string;
  rejectedReason: string | null;
  components: TemplateComponent[];
}

interface TemplateSendReceipt {
  id: string;
  templateName: string;
  language: string;
  recipientMasked: string;
  messageId: string | null;
  messageStatus: string;
  sentAt: string;
}

interface MetaErrorDetail {
  httpStatus?: number;
  code?: number | null;
  subcode?: number | null;
  type?: string | null;
  message?: string;
  userTitle?: string | null;
  userMsg?: string | null;
  fbtraceId?: string | null;
}

interface TemplatesApiResponse {
  success: boolean;
  templates?: WhatsAppTemplateItem[];
  sendHistory?: TemplateSendReceipt[];
  error?: string;
  metaError?: MetaErrorDetail;
}

const INPUT_CLASS =
  "h-10 w-full rounded-lg border border-zinc-200/90 bg-white px-3 text-[13px] text-zinc-900 outline-none transition-all placeholder:text-zinc-400 hover:border-zinc-300 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 disabled:cursor-not-allowed disabled:bg-zinc-50 disabled:text-zinc-400 dark:border-zinc-700/90 dark:bg-zinc-950 dark:text-zinc-100 dark:placeholder:text-zinc-500 dark:hover:border-zinc-600 dark:focus:border-indigo-400 dark:focus:ring-indigo-400/20 dark:disabled:bg-zinc-900";

const TEXTAREA_CLASS =
  "w-full rounded-lg border border-zinc-200/90 bg-white px-3 py-2.5 text-[13px] text-zinc-900 outline-none transition-all placeholder:text-zinc-400 hover:border-zinc-300 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 disabled:cursor-not-allowed disabled:bg-zinc-50 disabled:text-zinc-400 dark:border-zinc-700/90 dark:bg-zinc-950 dark:text-zinc-100 dark:placeholder:text-zinc-500 dark:hover:border-zinc-600 dark:focus:border-indigo-400 dark:focus:ring-indigo-400/20 dark:disabled:bg-zinc-900";

function extractBodyPlaceholders(text: string): number[] {
  const found = new Set<number>();
  const regex = /\{\{(\d+)\}\}/g;
  let match: RegExpExecArray | null = regex.exec(text);
  while (match) {
    const idx = Number.parseInt(match[1], 10);
    if (Number.isFinite(idx) && idx > 0) found.add(idx);
    match = regex.exec(text);
  }
  return Array.from(found).sort((a, b) => a - b);
}

function getTemplateBodyText(template: WhatsAppTemplateItem): string {
  const body = template.components.find((c) => c.type?.toUpperCase() === "BODY");
  return body?.text ?? "";
}

function formatDateTime(iso: string, locale: string): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString(locale === "id" ? "id-ID" : "en-US", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

function statusPillClass(status: string): string {
  const normalized = status.toUpperCase();
  if (normalized === "APPROVED") {
    return "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300";
  }
  if (normalized === "PENDING" || normalized === "IN_APPEAL") {
    return "border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-300";
  }
  if (normalized === "REJECTED" || normalized === "DISABLED" || normalized === "PAUSED") {
    return "border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300";
  }
  return "border-zinc-300 bg-zinc-100 text-zinc-700 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-300";
}

function MetaErrorAlert({
  title,
  message,
  metaError,
}: {
  title: string;
  message: string;
  metaError?: MetaErrorDetail | null;
}) {
  return (
    <div
      role="alert"
      className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-900 dark:text-rose-200 space-y-1"
    >
      <p className="font-semibold">{title}</p>
      <p className="leading-relaxed break-words">{message}</p>
      {metaError ? (
        <div className="pt-1 font-mono text-[11px] opacity-85 space-y-0.5">
          {metaError.code !== undefined && metaError.code !== null ? (
            <p>
              Meta Code: {metaError.code}
              {metaError.subcode !== undefined && metaError.subcode !== null
                ? ` / Subcode: ${metaError.subcode}`
                : ""}
              {metaError.type ? ` (${metaError.type})` : ""}
            </p>
          ) : null}
          {metaError.userTitle || metaError.userMsg ? (
            <p>
              {[metaError.userTitle, metaError.userMsg].filter(Boolean).join(" — ")}
            </p>
          ) : null}
          {metaError.fbtraceId ? <p>fbtrace_id: {metaError.fbtraceId}</p> : null}
        </div>
      ) : null}
    </div>
  );
}

export default function WhatsAppTemplatesPage() {
  const { locale } = useI18n();
  const isId = locale === "id";
  const toast = useToast();

  // Workspace & connections state
  const [workspaceName, setWorkspaceName] = useState<string>("");
  const [userRole, setUserRole] = useState<string>("viewer");
  const [connections, setConnections] = useState<WhatsAppConnectionSummary[]>([]);
  const [loadingConnections, setLoadingConnections] = useState(true);
  const [connectionsError, setConnectionsError] = useState<string | null>(null);
  const [selectedConnectionId, setSelectedConnectionId] = useState<string>("");

  // Templates & send receipts state
  const [templates, setTemplates] = useState<WhatsAppTemplateItem[]>([]);
  const [sendHistory, setSendHistory] = useState<TemplateSendReceipt[]>([]);
  const [loadingTemplates, setLoadingTemplates] = useState(false);
  const [templatesError, setTemplatesError] = useState<{
    message: string;
    metaError?: MetaErrorDetail | null;
  } | null>(null);

  // Create template form state
  const [tplName, setTplName] = useState("hdcreative_test_utility");
  const [tplCategory, setTplCategory] = useState<"UTILITY" | "MARKETING" | "AUTHENTICATION">("UTILITY");
  const [tplLanguage, setTplLanguage] = useState("id");
  const [tplHeader, setTplHeader] = useState("");
  const [tplBody, setTplBody] = useState(
    "Halo {{1}}, konfirmasi jadwal kunjungan unit properti Anda tercatat pada {{2}}. Terima kasih."
  );
  const [tplFooter, setTplFooter] = useState("HD Creative Property");
  const [tplBodyExamples, setTplBodyExamples] = useState<string[]>([
    "Budi Santoso",
    "Sabtu, 14:00 WIB",
  ]);
  const [creatingTemplate, setCreatingTemplate] = useState(false);
  const [createResult, setCreateResult] = useState<{
    id: string;
    name: string;
    category: string;
    language: string;
    status: string;
  } | null>(null);
  const [createError, setCreateError] = useState<{
    message: string;
    metaError?: MetaErrorDetail | null;
  } | null>(null);

  // Send template form state
  const [sendTemplateKey, setSendTemplateKey] = useState("");
  const [recipientPhone, setRecipientPhone] = useState("");
  const [sendParams, setSendParams] = useState<string[]>([]);
  const [sendingTemplate, setSendingTemplate] = useState(false);
  const [lastReceipt, setLastReceipt] = useState<TemplateSendReceipt | null>(null);
  const [sendError, setSendError] = useState<{
    message: string;
    metaError?: MetaErrorDetail | null;
  } | null>(null);

  const canManage = userRole === "owner" || userRole === "admin";
  const activeConnections = useMemo(
    () => connections.filter((c) => c.connection_status === "connected" && Boolean(c.waba_id)),
    [connections]
  );
  const selectedConnection = useMemo(
    () => activeConnections.find((c) => c.id === selectedConnectionId) ?? null,
    [activeConnections, selectedConnectionId]
  );

  const approvedTemplates = useMemo(
    () => templates.filter((t) => t.status.toUpperCase() === "APPROVED"),
    [templates]
  );

  const selectedSendTemplate = useMemo(() => {
    if (!sendTemplateKey) return null;
    return (
      approvedTemplates.find((t) => `${t.name}::${t.language}` === sendTemplateKey) ?? null
    );
  }, [approvedTemplates, sendTemplateKey]);

  const sendPlaceholders = useMemo(() => {
    if (!selectedSendTemplate) return [];
    return extractBodyPlaceholders(getTemplateBodyText(selectedSendTemplate));
  }, [selectedSendTemplate]);

  const createPlaceholders = useMemo(() => extractBodyPlaceholders(tplBody), [tplBody]);

  const loadConnections = useCallback(async () => {
    setLoadingConnections(true);
    setConnectionsError(null);
    try {
      const res = await fetch("/api/whatsapp/connections", { cache: "no-store" });
      const json = (await res.json()) as ConnectionsApiResponse;
      if (!res.ok || !json.success) {
        setConnectionsError(
          json.error || (isId ? "Gagal memuat daftar koneksi WhatsApp." : "Failed to load WhatsApp connections.")
        );
        return;
      }
      setWorkspaceName(json.workspace?.name ?? "");
      setUserRole(json.userRole ?? "viewer");
      const list = json.connections ?? [];
      setConnections(list);
      const firstActive = list.find((c) => c.connection_status === "connected" && Boolean(c.waba_id));
      setSelectedConnectionId((prev) => {
        if (prev && list.some((c) => c.id === prev && c.connection_status === "connected")) {
          return prev;
        }
        return firstActive?.id ?? "";
      });
    } catch {
      setConnectionsError(
        isId
          ? "Gagal menghubungi server saat memuat koneksi WhatsApp."
          : "Network error loading WhatsApp connections."
      );
    } finally {
      setLoadingConnections(false);
    }
  }, [isId]);

  const loadTemplates = useCallback(
    async (connectionId: string) => {
      if (!connectionId) {
        setTemplates([]);
        setSendHistory([]);
        return;
      }
      setLoadingTemplates(true);
      setTemplatesError(null);
      try {
        const res = await fetch(
          `/api/whatsapp/templates?connectionId=${encodeURIComponent(connectionId)}`,
          { cache: "no-store" }
        );
        const json = (await res.json()) as TemplatesApiResponse;
        if (!res.ok || !json.success) {
          setTemplatesError({
            message:
              json.error ||
              (isId ? "Gagal memuat daftar template dari Meta." : "Failed to load templates from Meta."),
            metaError: json.metaError ?? null,
          });
          setTemplates([]);
          return;
        }
        const loaded = json.templates ?? [];
        setTemplates(loaded);
        setSendHistory(json.sendHistory ?? []);

        const firstApproved = loaded.find((t) => t.status.toUpperCase() === "APPROVED");
        setSendTemplateKey((prev) => {
          if (
            prev &&
            loaded.some((t) => t.status.toUpperCase() === "APPROVED" && `${t.name}::${t.language}` === prev)
          ) {
            return prev;
          }
          return firstApproved ? `${firstApproved.name}::${firstApproved.language}` : "";
        });
      } catch {
        setTemplatesError({
          message: isId
            ? "Gagal menghubungi server saat memuat template WhatsApp."
            : "Network error loading WhatsApp templates.",
        });
      } finally {
        setLoadingTemplates(false);
      }
    },
    [isId]
  );

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadConnections();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadConnections]);

  useEffect(() => {
    if (!selectedConnectionId) return;
    const timer = window.setTimeout(() => {
      void loadTemplates(selectedConnectionId);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [selectedConnectionId, loadTemplates]);

  const handleSelectTemplateForSend = (tpl: WhatsAppTemplateItem) => {
    const key = `${tpl.name}::${tpl.language}`;
    setSendTemplateKey(key);
    const placeholders = extractBodyPlaceholders(getTemplateBodyText(tpl));
    setSendParams(placeholders.map((_, idx) => sendParams[idx] ?? ""));
    setSendError(null);
  };

  const handleCreateTemplate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedConnectionId || !canManage) return;

    setCreatingTemplate(true);
    setCreateError(null);
    setCreateResult(null);

    try {
      const examplesForPlaceholders = createPlaceholders.map(
        (placeholderIdx, i) => tplBodyExamples[i]?.trim() || `contoh_${placeholderIdx}`
      );
      const res = await fetch("/api/whatsapp/templates", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          connectionId: selectedConnectionId,
          name: tplName.trim().toLowerCase(),
          category: tplCategory,
          language: tplLanguage.trim(),
          headerText: tplHeader.trim() || null,
          bodyText: tplBody.trim(),
          bodyExamples: examplesForPlaceholders.length > 0 ? examplesForPlaceholders : undefined,
          footerText: tplFooter.trim() || null,
        }),
      });
      const json = (await res.json()) as {
        success?: boolean;
        template?: { id: string; name: string; category: string; language: string; status: string };
        error?: string;
        details?: Record<string, string[]>;
        metaError?: MetaErrorDetail;
      };

      if (!res.ok || !json.success || !json.template) {
        const fieldDetail = json.details
          ? Object.values(json.details).flat().join(" ")
          : "";
        setCreateError({
          message:
            [json.error, fieldDetail].filter(Boolean).join(" ") ||
            (isId ? "Gagal membuat template pesan." : "Failed to create message template."),
          metaError: json.metaError ?? null,
        });
        return;
      }

      setCreateResult(json.template);
      toast.success(
        isId
          ? `Template "${json.template.name}" berhasil dikirim ke Meta (status: ${json.template.status}).`
          : `Template "${json.template.name}" submitted to Meta (status: ${json.template.status}).`,
        isId ? "Template Dibuat" : "Template Created"
      );
      await loadTemplates(selectedConnectionId);
    } catch {
      setCreateError({
        message: isId
          ? "Gagal menghubungi server saat membuat template."
          : "Network error while creating template.",
      });
    } finally {
      setCreatingTemplate(false);
    }
  };

  const handleSendTemplate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedConnectionId || !selectedSendTemplate || !canManage) return;

    setSendingTemplate(true);
    setSendError(null);
    setLastReceipt(null);

    try {
      const bodyParameters = sendPlaceholders.map((_, idx) => (sendParams[idx] ?? "").trim());
      if (bodyParameters.some((p) => p.length === 0)) {
        setSendError({
          message: isId
            ? "Isi seluruh parameter variabel template ({{1}}, {{2}}, ...) sebelum mengirim."
            : "Fill in all template variable parameters before sending.",
        });
        setSendingTemplate(false);
        return;
      }

      const res = await fetch("/api/whatsapp/templates/send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          connectionId: selectedConnectionId,
          templateName: selectedSendTemplate.name,
          language: selectedSendTemplate.language,
          to: recipientPhone.trim(),
          bodyParameters: bodyParameters.length > 0 ? bodyParameters : undefined,
        }),
      });
      const json = (await res.json()) as {
        success?: boolean;
        receipt?: TemplateSendReceipt;
        sendHistory?: TemplateSendReceipt[];
        error?: string;
        metaError?: MetaErrorDetail;
      };

      if (!res.ok || !json.success || !json.receipt) {
        setSendError({
          message:
            json.error ||
            (isId ? "Gagal mengirim pesan template WhatsApp." : "Failed to send WhatsApp template message."),
          metaError: json.metaError ?? null,
        });
        return;
      }

      setLastReceipt(json.receipt);
      if (json.sendHistory) {
        setSendHistory(json.sendHistory);
      }
      toast.success(
        isId
          ? `Pesan template "${json.receipt.templateName}" diterima Meta (ID: ${json.receipt.messageId || "—"}).`
          : `Template message "${json.receipt.templateName}" accepted by Meta (ID: ${json.receipt.messageId || "—"}).`,
        isId ? "Pesan Template Terkirim" : "Template Message Sent"
      );
    } catch {
      setSendError({
        message: isId
          ? "Gagal menghubungi server saat mengirim pesan template."
          : "Network error while sending template message.",
      });
    } finally {
      setSendingTemplate(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-zinc-900 dark:text-zinc-50">
            {isId ? "Template Pesan WhatsApp" : "WhatsApp Message Templates"}
          </h1>
          <p className="mt-1 max-w-2xl text-sm text-zinc-600 dark:text-zinc-400">
            {isId
              ? "Kelola template pesan milik WABA terhubung, pantau status persetujuan Meta, dan kirim pesan template ke nomor tujuan."
              : "Manage message templates for your connected WABA, monitor Meta approval status, and send approved template messages."}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {workspaceName ? (
            <div className="inline-flex items-center gap-2 rounded-xl border border-zinc-200 bg-white px-3 py-1.5 text-xs shadow-[var(--shadow-card)] dark:border-zinc-800 dark:bg-zinc-900">
              <span className="text-zinc-500 dark:text-zinc-400">Workspace</span>
              <span className="max-w-[12rem] truncate font-semibold text-zinc-900 dark:text-zinc-100">
                {workspaceName}
              </span>
              <span className="rounded bg-zinc-100 px-1.5 py-0.5 font-mono text-[10px] uppercase text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300">
                {userRole}
              </span>
            </div>
          ) : null}

          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              if (selectedConnectionId) {
                void loadTemplates(selectedConnectionId);
              } else {
                void loadConnections();
              }
            }}
            isLoading={loadingTemplates || loadingConnections}
          >
            {isId ? "Segarkan Status" : "Refresh Status"}
          </Button>
        </div>
      </div>

      {connectionsError ? (
        <MetaErrorAlert
          title={isId ? "Gagal Memuat Koneksi" : "Failed to Load Connections"}
          message={connectionsError}
        />
      ) : null}

      {/* Active Connection Selector */}
      <section className="surface-card rounded-2xl border border-zinc-200/90 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-900">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div className="min-w-0 flex-1 space-y-1.5">
            <label
              htmlFor="wa-connection-select"
              className="block text-xs font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400"
            >
              {isId ? "Koneksi WhatsApp Aktif (WABA)" : "Active WhatsApp Connection (WABA)"}
            </label>
            {loadingConnections ? (
              <div className="h-10 w-full max-w-md animate-pulse rounded-lg bg-zinc-100 dark:bg-zinc-800" />
            ) : activeConnections.length === 0 ? (
              <div className="flex flex-wrap items-center gap-3 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs text-amber-900 dark:text-amber-200">
                <span>
                  {isId
                    ? "Belum ada nomor WhatsApp aktif yang terhubung ke workspace ini."
                    : "No active WhatsApp number is connected to this workspace yet."}
                </span>
                <Link
                  href="/connections"
                  className="font-semibold text-indigo-700 underline hover:no-underline dark:text-indigo-300"
                >
                  {isId ? "Hubungkan nomor di /connections →" : "Connect a number at /connections →"}
                </Link>
              </div>
            ) : (
              <select
                id="wa-connection-select"
                value={selectedConnectionId}
                onChange={(e) => setSelectedConnectionId(e.target.value)}
                className={`${INPUT_CLASS} max-w-xl`}
              >
                {activeConnections.map((conn) => (
                  <option key={conn.id} value={conn.id}>
                    {conn.verified_name || conn.display_phone_number || conn.phone_number_id} ·{" "}
                    {conn.display_phone_number || conn.phone_number_id} (WABA: {conn.waba_id})
                  </option>
                ))}
              </select>
            )}
          </div>

          {selectedConnection ? (
            <div className="flex flex-wrap gap-2 text-[11px] font-mono text-zinc-600 dark:text-zinc-400">
              <span className="rounded-lg border border-zinc-200 bg-zinc-50 px-2.5 py-1.5 dark:border-zinc-800 dark:bg-zinc-950">
                WABA ID: {selectedConnection.waba_id}
              </span>
              <span className="rounded-lg border border-zinc-200 bg-zinc-50 px-2.5 py-1.5 dark:border-zinc-800 dark:bg-zinc-950">
                Phone ID: {selectedConnection.phone_number_id}
              </span>
            </div>
          ) : null}
        </div>
      </section>

      {selectedConnection ? (
        <>
          {/* Two-Column Forms: Create Template + Send Template */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            {/* Create Template Form */}
            <section className="surface-card lg:col-span-6 rounded-2xl border border-zinc-200/90 bg-white p-5 sm:p-6 dark:border-zinc-800 dark:bg-zinc-900">
              <div className="mb-4 flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h2 className="text-sm font-semibold text-zinc-950 dark:text-zinc-50">
                    {isId ? "1. Buat Template Pesan Baru" : "1. Create Message Template"}
                  </h2>
                  <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
                    POST /&#123;waba-id&#125;/message_templates
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setTplName("hdcreative_test_utility");
                    setTplCategory("UTILITY");
                    setTplLanguage("id");
                    setTplHeader("");
                    setTplBody(
                      "Halo {{1}}, konfirmasi jadwal kunjungan unit properti Anda tercatat pada {{2}}. Terima kasih."
                    );
                    setTplFooter("HD Creative Property");
                    setTplBodyExamples(["Budi Santoso", "Sabtu, 14:00 WIB"]);
                  }}
                  className="cursor-pointer rounded-lg border border-zinc-200 bg-zinc-50 px-2.5 py-1 text-[11px] font-medium text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
                >
                  {isId ? "Isi Contoh Uji" : "Fill Test Preset"}
                </button>
              </div>

              <form onSubmit={(e) => void handleCreateTemplate(e)} className="space-y-4">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="space-y-1">
                    <label htmlFor="tpl-name" className="block text-xs font-medium text-zinc-700 dark:text-zinc-300">
                      {isId ? "Nama Template" : "Template Name"}
                    </label>
                    <input
                      id="tpl-name"
                      type="text"
                      required
                      value={tplName}
                      onChange={(e) => setTplName(e.target.value)}
                      placeholder="hdcreative_test_utility"
                      className={`${INPUT_CLASS} font-mono`}
                      disabled={!canManage || creatingTemplate}
                    />
                    <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                      {isId ? "Huruf kecil, angka, dan underscore saja." : "Lowercase letters, digits, underscores only."}
                    </p>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <div className="space-y-1">
                      <label htmlFor="tpl-category" className="block text-xs font-medium text-zinc-700 dark:text-zinc-300">
                        {isId ? "Kategori" : "Category"}
                      </label>
                      <select
                        id="tpl-category"
                        value={tplCategory}
                        onChange={(e) =>
                          setTplCategory(e.target.value as "UTILITY" | "MARKETING" | "AUTHENTICATION")
                        }
                        className={INPUT_CLASS}
                        disabled={!canManage || creatingTemplate}
                      >
                        <option value="UTILITY">UTILITY</option>
                        <option value="MARKETING">MARKETING</option>
                        <option value="AUTHENTICATION">AUTHENTICATION</option>
                      </select>
                    </div>

                    <div className="space-y-1">
                      <label htmlFor="tpl-lang" className="block text-xs font-medium text-zinc-700 dark:text-zinc-300">
                        {isId ? "Bahasa" : "Language"}
                      </label>
                      <select
                        id="tpl-lang"
                        value={tplLanguage}
                        onChange={(e) => setTplLanguage(e.target.value)}
                        className={INPUT_CLASS}
                        disabled={!canManage || creatingTemplate}
                      >
                        <option value="id">id (Indonesia)</option>
                        <option value="en_US">en_US (English US)</option>
                        <option value="en">en (English)</option>
                      </select>
                    </div>
                  </div>
                </div>

                <div className="space-y-1">
                  <label htmlFor="tpl-header" className="block text-xs font-medium text-zinc-700 dark:text-zinc-300">
                    {isId ? "Header Teks (Opsional)" : "Text Header (Optional)"}
                  </label>
                  <input
                    id="tpl-header"
                    type="text"
                    maxLength={60}
                    value={tplHeader}
                    onChange={(e) => setTplHeader(e.target.value)}
                    placeholder={isId ? "Konfirmasi Jadwal Kunjungan" : "Site Visit Confirmation"}
                    className={INPUT_CLASS}
                    disabled={!canManage || creatingTemplate}
                  />
                </div>

                <div className="space-y-1">
                  <label htmlFor="tpl-body" className="block text-xs font-medium text-zinc-700 dark:text-zinc-300">
                    {isId ? "Isi Body Pesan (Wajib)" : "Message Body (Required)"}
                  </label>
                  <textarea
                    id="tpl-body"
                    required
                    rows={4}
                    maxLength={1024}
                    value={tplBody}
                    onChange={(e) => setTplBody(e.target.value)}
                    placeholder={
                      isId
                        ? "Halo {{1}}, jadwal survei unit Anda telah dikonfirmasi pada {{2}}."
                        : "Hello {{1}}, your property visit is confirmed for {{2}}."
                    }
                    className={TEXTAREA_CLASS}
                    disabled={!canManage || creatingTemplate}
                  />
                </div>

                {createPlaceholders.length > 0 ? (
                  <div className="space-y-2 rounded-xl border border-zinc-200/80 bg-zinc-50/70 p-3 dark:border-zinc-800 dark:bg-zinc-950/50">
                    <p className="text-[11px] font-semibold text-zinc-700 dark:text-zinc-300">
                      {isId
                        ? "Contoh Nilai Variabel (Wajib oleh Meta untuk Review Template)"
                        : "Sample Variable Values (Required by Meta for Template Review)"}
                    </p>
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      {createPlaceholders.map((placeholderIdx, i) => (
                        <div key={placeholderIdx} className="space-y-1">
                          <label
                            htmlFor={`tpl-example-${placeholderIdx}`}
                            className="block font-mono text-[11px] text-zinc-500 dark:text-zinc-400"
                          >
                            {`{{${placeholderIdx}}}`}
                          </label>
                          <input
                            id={`tpl-example-${placeholderIdx}`}
                            type="text"
                            value={tplBodyExamples[i] ?? ""}
                            onChange={(e) => {
                              const next = [...tplBodyExamples];
                              next[i] = e.target.value;
                              setTplBodyExamples(next);
                            }}
                            placeholder={`contoh_${placeholderIdx}`}
                            className={INPUT_CLASS}
                            disabled={!canManage || creatingTemplate}
                          />
                        </div>
                      ))}
                    </div>
                  </div>
                ) : null}

                <div className="space-y-1">
                  <label htmlFor="tpl-footer" className="block text-xs font-medium text-zinc-700 dark:text-zinc-300">
                    {isId ? "Footer (Opsional)" : "Footer (Optional)"}
                  </label>
                  <input
                    id="tpl-footer"
                    type="text"
                    maxLength={60}
                    value={tplFooter}
                    onChange={(e) => setTplFooter(e.target.value)}
                    placeholder="HD Creative Property"
                    className={INPUT_CLASS}
                    disabled={!canManage || creatingTemplate}
                  />
                </div>

                {createError ? (
                  <MetaErrorAlert
                    title={isId ? "Gagal Membuat Template di Meta" : "Meta Template Creation Failed"}
                    message={createError.message}
                    metaError={createError.metaError}
                  />
                ) : null}

                {createResult ? (
                  <div
                    role="status"
                    className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-xs text-emerald-900 dark:text-emerald-200 space-y-1"
                  >
                    <p className="font-semibold">
                      {isId ? "Template berhasil dibuat di Meta WhatsApp Manager" : "Template created in Meta WhatsApp Manager"}
                    </p>
                    <p className="font-mono text-[11px]">
                      ID: {createResult.id} · Nama: {createResult.name} ({createResult.language}) · Kategori:{" "}
                      {createResult.category} · Status: {createResult.status}
                    </p>
                  </div>
                ) : null}

                <div className="flex items-center justify-between gap-3 pt-1">
                  <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                    {!canManage
                      ? isId
                        ? "Hanya owner/admin workspace yang dapat membuat template."
                        : "Only workspace owners/admins can create templates."
                      : isId
                        ? "Template akan langsung muncul di WhatsApp Manager."
                        : "The template will appear in WhatsApp Manager."}
                  </p>
                  <Button
                    type="submit"
                    variant="primary"
                    size="sm"
                    disabled={!canManage || creatingTemplate}
                    isLoading={creatingTemplate}
                  >
                    {isId ? "Buat Template" : "Create Template"}
                  </Button>
                </div>
              </form>
            </section>

            {/* Send Template Form */}
            <section className="surface-card lg:col-span-6 rounded-2xl border border-zinc-200/90 bg-white p-5 sm:p-6 dark:border-zinc-800 dark:bg-zinc-900 flex flex-col justify-between gap-5">
              <div>
                <div className="mb-4">
                  <h2 className="text-sm font-semibold text-zinc-950 dark:text-zinc-50">
                    {isId ? "2. Kirim Pesan Template" : "2. Send Template Message"}
                  </h2>
                  <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
                    POST /&#123;phone-number-id&#125;/messages (type: &quot;template&quot;)
                  </p>
                </div>

                <form onSubmit={(e) => void handleSendTemplate(e)} className="space-y-4">
                  <div className="space-y-1">
                    <label
                      htmlFor="send-template-select"
                      className="block text-xs font-medium text-zinc-700 dark:text-zinc-300"
                    >
                      {isId ? "Pilih Template Berstatus APPROVED" : "Select an APPROVED Template"}
                    </label>
                    <select
                      id="send-template-select"
                      value={sendTemplateKey}
                      onChange={(e) => {
                        const val = e.target.value;
                        setSendTemplateKey(val);
                        const tpl = approvedTemplates.find((t) => `${t.name}::${t.language}` === val);
                        if (tpl) {
                          const ph = extractBodyPlaceholders(getTemplateBodyText(tpl));
                          setSendParams(ph.map(() => ""));
                        } else {
                          setSendParams([]);
                        }
                      }}
                      className={INPUT_CLASS}
                      disabled={!canManage || sendingTemplate || approvedTemplates.length === 0}
                    >
                      {approvedTemplates.length === 0 ? (
                        <option value="">
                          {isId
                            ? "-- Belum ada template APPROVED (klik Segarkan Status) --"
                            : "-- No APPROVED templates yet (click Refresh Status) --"}
                        </option>
                      ) : (
                        approvedTemplates.map((t) => (
                          <option key={`${t.id}-${t.language}`} value={`${t.name}::${t.language}`}>
                            {t.name} ({t.language} · {t.category})
                          </option>
                        ))
                      )}
                    </select>
                  </div>

                  {selectedSendTemplate ? (
                    <div className="rounded-xl border border-zinc-200/80 bg-zinc-50/70 p-3 text-xs text-zinc-700 dark:border-zinc-800 dark:bg-zinc-950/50 dark:text-zinc-300">
                      <p className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                        {isId ? "Pratinjau Isi Template" : "Template Body Preview"}
                      </p>
                      <p className="whitespace-pre-wrap leading-relaxed">
                        {getTemplateBodyText(selectedSendTemplate) || "—"}
                      </p>
                    </div>
                  ) : null}

                  <div className="space-y-1">
                    <label
                      htmlFor="send-recipient"
                      className="block text-xs font-medium text-zinc-700 dark:text-zinc-300"
                    >
                      {isId ? "Nomor WhatsApp Tujuan (Format Internasional)" : "Recipient WhatsApp Number (E.164)"}
                    </label>
                    <input
                      id="send-recipient"
                      type="tel"
                      required
                      value={recipientPhone}
                      onChange={(e) => setRecipientPhone(e.target.value)}
                      placeholder="6281234567890"
                      className={`${INPUT_CLASS} font-mono`}
                      disabled={!canManage || sendingTemplate || !selectedSendTemplate}
                    />
                    <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                      {isId
                        ? "Contoh: 6281234567890 (atau 0812... otomatis dinormalisasi ke 62)."
                        : "Example: 6281234567890 (digits only, with country code)."}
                    </p>
                  </div>

                  {sendPlaceholders.length > 0 ? (
                    <div className="space-y-2 rounded-xl border border-zinc-200/80 bg-zinc-50/70 p-3 dark:border-zinc-800 dark:bg-zinc-950/50">
                      <p className="text-[11px] font-semibold text-zinc-700 dark:text-zinc-300">
                        {isId ? "Parameter Body Template" : "Template Body Parameters"}
                      </p>
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        {sendPlaceholders.map((placeholderIdx, i) => (
                          <div key={placeholderIdx} className="space-y-1">
                            <label
                              htmlFor={`send-param-${placeholderIdx}`}
                              className="block font-mono text-[11px] text-zinc-500 dark:text-zinc-400"
                            >
                              {`Parameter {{${placeholderIdx}}}`}
                            </label>
                            <input
                              id={`send-param-${placeholderIdx}`}
                              type="text"
                              required
                              value={sendParams[i] ?? ""}
                              onChange={(e) => {
                                const next = [...sendParams];
                                next[i] = e.target.value;
                                setSendParams(next);
                              }}
                              placeholder={isId ? `Isi untuk {{${placeholderIdx}}}` : `Value for {{${placeholderIdx}}}`}
                              className={INPUT_CLASS}
                              disabled={!canManage || sendingTemplate}
                            />
                          </div>
                        ))}
                      </div>
                    </div>
                  ) : null}

                  {sendError ? (
                    <MetaErrorAlert
                      title={isId ? "Gagal Mengirim Pesan Template" : "Template Send Failed"}
                      message={sendError.message}
                      metaError={sendError.metaError}
                    />
                  ) : null}

                  {lastReceipt ? (
                    <div
                      role="status"
                      className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-xs text-emerald-900 dark:text-emerald-200 space-y-1"
                    >
                      <p className="font-semibold">
                        {isId ? "Pesan Template Berhasil Dikirim ke Meta Cloud API" : "Template Message Accepted by Meta Cloud API"}
                      </p>
                      <p className="font-mono text-[11px] break-all">
                        Message ID: {lastReceipt.messageId || "—"}
                      </p>
                      <p className="font-mono text-[11px]">
                        Status: {lastReceipt.messageStatus} · Tujuan: {lastReceipt.recipientMasked} ·{" "}
                        {formatDateTime(lastReceipt.sentAt, locale)}
                      </p>
                    </div>
                  ) : null}

                  <div className="flex justify-end pt-1">
                    <Button
                      type="submit"
                      variant="primary"
                      size="sm"
                      disabled={!canManage || sendingTemplate || !selectedSendTemplate}
                      isLoading={sendingTemplate}
                    >
                      {isId ? "Kirim Pesan Template" : "Send Template Message"}
                    </Button>
                  </div>
                </form>
              </div>

              {/* Recent Send Receipts */}
              <div className="border-t border-zinc-200/80 pt-4 dark:border-zinc-800">
                <p className="mb-2 text-xs font-semibold text-zinc-800 dark:text-zinc-200">
                  {isId ? "Bukti Pengiriman Terakhir" : "Recent Send Receipts"}
                </p>
                {sendHistory.length === 0 ? (
                  <p className="text-xs text-zinc-500 dark:text-zinc-400">
                    {isId ? "Belum ada pesan template yang dikirim dari koneksi ini." : "No template messages sent from this connection yet."}
                  </p>
                ) : (
                  <ul className="max-h-48 space-y-2 overflow-y-auto pr-1">
                    {sendHistory.map((item) => (
                      <li
                        key={item.id}
                        className="rounded-lg border border-zinc-200/80 bg-zinc-50/70 px-3 py-2 text-[11px] dark:border-zinc-800 dark:bg-zinc-950/60"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-semibold text-zinc-900 dark:text-zinc-100">
                            {item.templateName} ({item.language})
                          </span>
                          <span className="rounded border border-emerald-500/30 bg-emerald-500/10 px-1.5 py-0.5 font-mono text-[10px] uppercase text-emerald-700 dark:text-emerald-300">
                            {item.messageStatus}
                          </span>
                        </div>
                        <p className="mt-1 font-mono text-zinc-600 dark:text-zinc-400 break-all">
                          ID: {item.messageId || "—"}
                        </p>
                        <p className="mt-0.5 text-zinc-500 dark:text-zinc-400">
                          {item.recipientMasked} · {formatDateTime(item.sentAt, locale)}
                        </p>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </section>
          </div>

          {/* Templates List Table */}
          <section className="surface-card rounded-2xl border border-zinc-200/90 bg-white p-5 sm:p-6 dark:border-zinc-800 dark:bg-zinc-900">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-zinc-950 dark:text-zinc-50">
                  {isId ? "Daftar Template di WABA Ini" : "Templates on This WABA"}
                </h2>
                <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
                  GET /&#123;waba-id&#125;/message_templates · {templates.length}{" "}
                  {isId ? "template ditemukan" : "templates found"}
                </p>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void loadTemplates(selectedConnectionId)}
                isLoading={loadingTemplates}
              >
                {isId ? "Muat Ulang Daftar" : "Reload List"}
              </Button>
            </div>

            {templatesError ? (
              <div className="mb-4">
                <MetaErrorAlert
                  title={isId ? "Error dari Meta Graph API" : "Meta Graph API Error"}
                  message={templatesError.message}
                  metaError={templatesError.metaError}
                />
              </div>
            ) : null}

            {loadingTemplates ? (
              <div className="space-y-2.5" role="status">
                {[0, 1, 2].map((i) => (
                  <div key={i} className="h-14 animate-pulse rounded-xl bg-zinc-100 dark:bg-zinc-800" />
                ))}
              </div>
            ) : templates.length === 0 ? (
              <p className="rounded-xl border border-zinc-200/70 bg-zinc-50/70 px-4 py-6 text-center text-xs text-zinc-500 dark:border-zinc-800 dark:bg-zinc-950/40 dark:text-zinc-400">
                {isId
                  ? "Belum ada template pesan pada WABA ini. Gunakan formulir di atas untuk membuat template baru."
                  : "No message templates found on this WABA yet. Use the form above to create one."}
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[680px] border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-zinc-200/80 text-[11px] uppercase tracking-wider text-zinc-500 dark:border-zinc-800 dark:text-zinc-400">
                      <th className="py-2.5 pr-4 font-semibold">{isId ? "Nama" : "Name"}</th>
                      <th className="py-2.5 pr-4 font-semibold">{isId ? "Kategori" : "Category"}</th>
                      <th className="py-2.5 pr-4 font-semibold">{isId ? "Bahasa" : "Language"}</th>
                      <th className="py-2.5 pr-4 font-semibold">Status</th>
                      <th className="py-2.5 pr-4 font-semibold">{isId ? "Isi Body" : "Body"}</th>
                      <th className="py-2.5 text-right font-semibold">{isId ? "Aksi" : "Action"}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-200/60 dark:divide-zinc-800/80">
                    {templates.map((tpl) => {
                      const isApproved = tpl.status.toUpperCase() === "APPROVED";
                      const bodyText = getTemplateBodyText(tpl);
                      return (
                        <tr key={`${tpl.id}-${tpl.name}-${tpl.language}`} className="align-top">
                          <td className="py-3 pr-4">
                            <p className="font-mono font-semibold text-zinc-900 dark:text-zinc-100">
                              {tpl.name}
                            </p>
                            <p className="mt-0.5 font-mono text-[10px] text-zinc-400">ID: {tpl.id}</p>
                          </td>
                          <td className="py-3 pr-4 font-mono text-zinc-700 dark:text-zinc-300">
                            {tpl.category}
                          </td>
                          <td className="py-3 pr-4 font-mono text-zinc-700 dark:text-zinc-300">
                            {tpl.language}
                          </td>
                          <td className="py-3 pr-4">
                            <span
                              className={`inline-flex items-center rounded-full border px-2 py-0.5 font-mono text-[10px] font-semibold uppercase ${statusPillClass(tpl.status)}`}
                            >
                              {tpl.status}
                            </span>
                            {tpl.rejectedReason ? (
                              <p className="mt-1 text-[11px] text-rose-600 dark:text-rose-400">
                                {tpl.rejectedReason}
                              </p>
                            ) : null}
                          </td>
                          <td className="max-w-sm py-3 pr-4 text-zinc-600 dark:text-zinc-300">
                            <p className="line-clamp-3 whitespace-pre-wrap leading-relaxed">
                              {bodyText || "—"}
                            </p>
                          </td>
                          <td className="py-3 text-right">
                            {isApproved ? (
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                onClick={() => handleSelectTemplateForSend(tpl)}
                              >
                                {isId ? "Pilih untuk Kirim" : "Use to Send"}
                              </Button>
                            ) : (
                              <span className="text-[11px] text-zinc-400">
                                {isId ? "Menunggu APPROVED" : "Awaiting APPROVED"}
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      ) : null}
    </div>
  );
}
