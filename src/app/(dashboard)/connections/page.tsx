"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import Script from "next/script";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { useToast } from "@/components/ui/Toast";
import { Button } from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { EMBEDDED_SIGNUP_EXTRAS } from "@/lib/meta/embedded-signup-launch";

type ConnectionHealthStatus =
  | "healthy"
  | "warning_inactive"
  | "disconnected"
  | "pending"
  | "error";

type SignupStep = "idle" | "popup" | "saving";

interface WhatsAppConnectionItem {
  id: string;
  workspace_id: string | null;
  sales_member_id: string | null;
  phone_number_id: string;
  waba_id: string | null;
  display_phone_number: string | null;
  verified_name: string | null;
  connection_status: string;
  integration_mode: string;
  last_echo_at: string | null;
  connected_at: string | null;
  disconnected_at: string | null;
  created_at: string;
  updated_at: string;
  health_status: ConnectionHealthStatus;
  days_since_echo: number | null;
}

interface ConnectionsResponse {
  success: boolean;
  workspace?: {
    id: string;
    name: string;
    slug: string;
  };
  userRole?: "owner" | "admin" | "sales" | "viewer";
  quota?: {
    connected_count: number;
    max_whatsapp_connections: number;
    plan: string;
    subscription_status: string;
  };
  connections?: WhatsAppConnectionItem[];
  error?: string;
}

interface FacebookLoginResponse {
  authResponse?: {
    code?: string;
  };
  status?: string;
}

declare global {
  interface Window {
    fbAsyncInit?: () => void;
    FB?: {
      init: (params: {
        appId: string;
        autoLogAppEvents?: boolean;
        xfbml?: boolean;
        version: string;
      }) => void;
      login: (
        callback: (response: FacebookLoginResponse) => void,
        options: {
          config_id: string;
          response_type: "code";
          override_default_response_type: boolean;
          extras: typeof EMBEDDED_SIGNUP_EXTRAS;
        }
      ) => void;
    };
  }
}

const META_APP_ID = (process.env.NEXT_PUBLIC_META_APP_ID ?? "").trim();
const META_CONFIG_ID = (process.env.NEXT_PUBLIC_META_EMBEDDED_SIGNUP_CONFIG_ID ?? "").trim();
const META_GRAPH_VERSION =
  (process.env.NEXT_PUBLIC_META_GRAPH_API_VERSION ?? "v27.0").trim() || "v27.0";

const TRUSTED_FACEBOOK_ORIGINS = new Set([
  "https://www.facebook.com",
  "https://web.facebook.com",
  "https://business.facebook.com",
]);

function canOpenMetaPopup(): boolean {
  if (typeof window === "undefined") return false;
  if (window.location.protocol === "https:") return true;
  const host = window.location.hostname;
  return host === "localhost" || host === "127.0.0.1";
}

function isTrustedFacebookOrigin(origin: string): boolean {
  if (TRUSTED_FACEBOOK_ORIGINS.has(origin)) return true;
  try {
    const parsed = new URL(origin);
    if (parsed.protocol !== "https:") return false;
    const host = parsed.hostname.toLowerCase();
    return host === "facebook.com" || host.endsWith(".facebook.com");
  } catch {
    return false;
  }
}

function formatDate(value: string | null, locale: string): string {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString(locale === "id" ? "id-ID" : "en-US", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function getStatusBadgeConfig(
  item: WhatsAppConnectionItem,
  isId: boolean
): { label: string; className: string; dotClassName: string } {
  if (item.health_status === "warning_inactive") {
    return {
      label: isId ? "Perlu Aktivitas HP" : "Check Phone App",
      className:
        "border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-300",
      dotClassName: "bg-amber-500",
    };
  }
  if (item.connection_status === "connected") {
    return {
      label: isId ? "Terhubung" : "Connected",
      className:
        "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
      dotClassName: "bg-emerald-500",
    };
  }
  if (item.connection_status === "pending" || item.connection_status === "connecting") {
    return {
      label: isId ? "Menunggu" : "Pending",
      className:
        "border-blue-500/30 bg-blue-500/10 text-blue-700 dark:text-blue-300",
      dotClassName: "bg-blue-500",
    };
  }
  if (item.connection_status === "error" || item.connection_status === "reconnect_required") {
    return {
      label: isId ? "Perlu Koneksi Ulang" : "Reconnect Required",
      className:
        "border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300",
      dotClassName: "bg-rose-500",
    };
  }
  return {
    label: isId ? "Terputus" : "Disconnected",
    className:
      "border-zinc-300 bg-zinc-100 text-zinc-600 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-300",
    dotClassName: "bg-zinc-400",
  };
}

function WhatsAppIcon({ className = "h-4 w-4" }: { className?: string }) {
  return (
    <svg
      className={className}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.9}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M3 21l1.65-3.8a9 9 0 1 1 3.4 2.9L3 21" />
      <path d="M9 10a.5.5 0 0 0 1 0V9a.5.5 0 0 0-1 0v1a5 5 0 0 0 5 5h1a.5.5 0 0 0 0-1h-1a.5.5 0 0 0 0 1" />
    </svg>
  );
}

export default function WhatsAppConnectionsPage() {
  const { locale } = useI18n();
  const toast = useToast();
  const isId = locale === "id";

  const [data, setData] = useState<ConnectionsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [sdkReady, setSdkReady] = useState(false);
  const [signupStep, setSignupStep] = useState<SignupStep>("idle");
  const [disconnectingId, setDisconnectingId] = useState<string | null>(null);
  const [confirmDisconnectItem, setConfirmDisconnectItem] =
    useState<WhatsAppConnectionItem | null>(null);
  const [showDisclosure, setShowDisclosure] = useState(false);

  const pendingSignupRef = useRef<{
    code: string | null;
    phoneNumberId: string | null;
    wabaId: string | null;
    submitted: boolean;
  }>({
    code: null,
    phoneNumberId: null,
    wabaId: null,
    submitted: false,
  });

  const resetPendingSignup = useCallback(() => {
    setSignupStep("idle");
    pendingSignupRef.current = {
      code: null,
      phoneNumberId: null,
      wabaId: null,
      submitted: false,
    };
  }, []);

  const loadConnections = useCallback(
    async (options?: { manual?: boolean }) => {
      const isManual = Boolean(options?.manual);
      if (isManual) setRefreshing(true);

      try {
        const res = await fetch("/api/whatsapp/connections", { cache: "no-store" });
        const json = (await res.json()) as ConnectionsResponse;
        if (!res.ok || !json.success) {
          const errMsg =
            json.error ||
            (isId ? "Gagal memuat daftar koneksi WhatsApp." : "Failed to load WhatsApp connections.");
          setLoadError(errMsg);
          if (isManual) toast.error(errMsg, isId ? "Gagal Memuat Data" : "Failed to Load");
        } else {
          setLoadError(null);
          setData(json);
        }
      } catch {
        const netErr = isId
          ? "Terjadi kesalahan jaringan saat memuat koneksi."
          : "Network error while loading connections.";
        setLoadError(netErr);
        toast.error(netErr, isId ? "Koneksi Bermasalah" : "Network Error");
      } finally {
        setLoading(false);
        if (isManual) setRefreshing(false);
      }
    },
    [isId, toast]
  );

  useEffect(() => {
    let cancelled = false;
    async function fetchInitial() {
      try {
        const res = await fetch("/api/whatsapp/connections", { cache: "no-store" });
        const json = (await res.json()) as ConnectionsResponse;
        if (cancelled) return;
        if (!res.ok || !json.success) {
          const errMsg =
            json.error ||
            (isId ? "Gagal memuat daftar koneksi WhatsApp." : "Failed to load WhatsApp connections.");
          setLoadError(errMsg);
        } else {
          setLoadError(null);
          setData(json);
        }
      } catch {
        if (!cancelled) {
          const netErr = isId
            ? "Terjadi kesalahan jaringan saat memuat koneksi."
            : "Network error while loading connections.";
          setLoadError(netErr);
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    }
    void fetchInitial();
    return () => {
      cancelled = true;
    };
  }, [isId]);

  const tryFinalizeSignup = useCallback(async () => {
    const state = pendingSignupRef.current;
    const workspaceId = data?.workspace?.id;
    if (state.submitted || !workspaceId || !state.code || !state.wabaId) {
      return;
    }

    state.submitted = true;
    setSignupStep("saving");

    try {
      const res = await fetch("/api/whatsapp/embedded-signup/callback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          workspaceId,
          code: state.code,
          ...(state.phoneNumberId ? { phoneNumberId: state.phoneNumberId } : {}),
          wabaId: state.wabaId,
          integrationMode: "coexistence",
        }),
      });
      const json = (await res.json()) as { success?: boolean; error?: string; syncWarnings?: string[] };

      if (!res.ok || !json.success) {
        toast.error(
          json.error ||
            (isId
              ? "Gagal menyelesaikan onboarding WhatsApp Business."
              : "Failed to complete WhatsApp Business onboarding."),
          isId ? "Gagal Menghubungkan" : "Connection Failed"
        );
      } else {
        toast.success(
          isId
            ? "WhatsApp Business Sales berhasil terhubung. Chat & balasan HP kini tersinkronisasi otomatis."
            : "Sales WhatsApp Business connected successfully. Chats & mobile replies now sync automatically.",
          isId ? "WhatsApp Terhubung" : "WhatsApp Connected"
        );
        if (json.syncWarnings && json.syncWarnings.length > 0) {
          toast.warning(json.syncWarnings.join(" "), isId ? "Sinkronisasi belum lengkap" : "Sync incomplete");
        }
        await loadConnections();
      }
    } catch {
      toast.error(
        isId
          ? "Gagal menghubungi server saat menyimpan koneksi WhatsApp."
          : "Failed to reach server while saving WhatsApp connection.",
        isId ? "Kesalahan Server" : "Server Error"
      );
    } finally {
      resetPendingSignup();
    }
  }, [data?.workspace?.id, isId, loadConnections, resetPendingSignup, toast]);

  const logEmbeddedSignupSession = useCallback(
    (entry: {
      event:
        | "FINISH"
        | "FINISH_ONLY_WABA"
        | "FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING"
        | "CANCEL"
        | "ERROR"
        | "UNKNOWN";
      currentStep?: string | null;
      errorCode?: string | number | null;
      errorMessage?: string | null;
      sessionId?: string | null;
      wabaId?: string | null;
      phoneNumberId?: string | null;
    }) => {
      void fetch("/api/whatsapp/embedded-signup/session-log", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          workspaceId: data?.workspace?.id ?? null,
          timestamp: new Date().toISOString(),
          configId: META_CONFIG_ID || null,
          ...entry,
        }),
      }).catch(() => undefined);
    },
    [data?.workspace?.id]
  );

  // Embedded Signup posts WA_EMBEDDED_SIGNUP. Coexistence uses
  // waba_id (ES v4) or messaging_account_ids (ES v5); all session events are logged server-side.
  useEffect(() => {
    function handleMetaMessage(event: MessageEvent) {
      if (!isTrustedFacebookOrigin(event.origin)) return;

      let payload: unknown = event.data;
      if (typeof payload === "string") {
        try {
          payload = JSON.parse(payload);
        } catch {
          return;
        }
      }

      if (!payload || typeof payload !== "object") return;
      const msg = payload as {
        type?: string;
        event?: string;
        data?: {
          phone_number_id?: string;
          waba_id?: string;
          messaging_account_ids?: string[];
          current_step?: string;
          error_message?: string;
          error_code?: string | number;
          error_id?: string;
          session_id?: string;
          timestamp?: string;
        };
      };

      if (msg.type !== "WA_EMBEDDED_SIGNUP") return;

      const messagingAccountId =
        msg.data?.waba_id ||
        (Array.isArray(msg.data?.messaging_account_ids) ? msg.data.messaging_account_ids.find(Boolean) : undefined);

      if (msg.event === "CANCEL" || msg.event === "ERROR") {
        logEmbeddedSignupSession({
          event: msg.event,
          currentStep: msg.data?.current_step ?? null,
          errorCode: msg.data?.error_code ?? msg.data?.error_id ?? null,
          errorMessage: msg.data?.error_message ?? null,
          sessionId: msg.data?.session_id ?? null,
          wabaId: messagingAccountId ? String(messagingAccountId) : null,
          phoneNumberId: msg.data?.phone_number_id ? String(msg.data.phone_number_id) : null,
        });
        resetPendingSignup();
        if (msg.event === "ERROR") {
          const codeHint = msg.data?.error_code ? ` (Kode: ${msg.data.error_code})` : "";
          const sessionHint = msg.data?.session_id ? ` · Session ID: ${msg.data.session_id}` : "";
          toast.error(
            `${msg.data?.error_message || (isId ? "Terjadi kesalahan pada alur Meta Embedded Signup. Silakan coba lagi." : "An error occurred during Meta Embedded Signup. Please try again.")}${codeHint}${sessionHint}`,
            isId ? "Otorisasi Meta Gagal" : "Meta Signup Error"
          );
        } else {
          toast.info(
            isId
              ? "Proses menghubungkan WhatsApp dibatalkan."
              : "WhatsApp connection flow was canceled.",
            isId ? "Koneksi Dibatalkan" : "Canceled"
          );
        }
        return;
      }

      const isFinishEvent =
        msg.event === "FINISH" ||
        msg.event === "FINISH_ONLY_WABA" ||
        msg.event === "FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING" ||
        Boolean(msg.data?.phone_number_id && messagingAccountId);

      if (!isFinishEvent) {
        logEmbeddedSignupSession({
          event: "UNKNOWN",
          currentStep: msg.data?.current_step ?? null,
          sessionId: msg.data?.session_id ?? null,
          wabaId: messagingAccountId ? String(messagingAccountId) : null,
          phoneNumberId: msg.data?.phone_number_id ? String(msg.data.phone_number_id) : null,
        });
        return;
      }

      const normalizedFinishEvent =
        msg.event === "FINISH" ||
        msg.event === "FINISH_ONLY_WABA" ||
        msg.event === "FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING"
          ? msg.event
          : "FINISH";

      logEmbeddedSignupSession({
        event: normalizedFinishEvent,
        sessionId: msg.data?.session_id ?? null,
        wabaId: messagingAccountId ? String(messagingAccountId) : null,
        phoneNumberId: msg.data?.phone_number_id ? String(msg.data.phone_number_id) : null,
      });

      if (messagingAccountId) {
        pendingSignupRef.current.wabaId = String(messagingAccountId);
      }
      if (msg.data?.phone_number_id) {
        pendingSignupRef.current.phoneNumberId = String(msg.data.phone_number_id);
      }

      if (pendingSignupRef.current.wabaId) {
        void tryFinalizeSignup();
      }
    }

    window.addEventListener("message", handleMetaMessage);
    return () => window.removeEventListener("message", handleMetaMessage);
  }, [isId, logEmbeddedSignupSession, resetPendingSignup, toast, tryFinalizeSignup]);

  const initFacebookSdk = useCallback(() => {
    if (!META_APP_ID || typeof window === "undefined" || !window.FB) return;
    window.FB.init({
      appId: META_APP_ID,
      autoLogAppEvents: true,
      xfbml: true,
      version: META_GRAPH_VERSION,
    });
    setSdkReady(true);
  }, []);

  useEffect(() => {
    if (!META_APP_ID) return;
    window.fbAsyncInit = initFacebookSdk;
    if (window.FB) {
      queueMicrotask(initFacebookSdk);
    }
  }, [initFacebookSdk]);

  const handleLaunchEmbeddedSignup = async () => {
    if (!META_APP_ID || !META_CONFIG_ID) {
      toast.error(
        isId
          ? "Koneksi WhatsApp belum siap di server. Hubungi admin workspace."
          : "WhatsApp connection is not ready on the server. Contact your workspace admin.",
        isId ? "Belum bisa menghubungkan" : "Cannot connect yet"
      );
      return;
    }

    if (!canOpenMetaPopup()) {
      toast.warning(
        isId
          ? "Buka halaman lewat https://hdcreative.cloud agar jendela Facebook bisa muncul."
          : "Open the page on https://hdcreative.cloud so the Facebook window can appear.",
        isId ? "Butuh halaman aman" : "Secure page required"
      );
      return;
    }

    if (!window.FB) {
      const ready = await new Promise<boolean>((resolve) => {
        const started = Date.now();
        const timer = window.setInterval(() => {
          if (window.FB || Date.now() - started > 4000) {
            window.clearInterval(timer);
            resolve(Boolean(window.FB));
          }
        }, 100);
      });
      if (!ready || !window.FB) {
        toast.error(
          isId
            ? "Jendela Facebook belum siap. Muat ulang halaman, lalu klik Hubungkan lagi."
            : "The Facebook window is not ready. Reload the page, then click Connect again.",
          isId ? "Coba muat ulang" : "Reload and retry"
        );
        return;
      }
    }

    pendingSignupRef.current = {
      code: null,
      phoneNumberId: null,
      wabaId: null,
      submitted: false,
    };
    setSignupStep("popup");

    try {
      window.FB.login(
        (response: FacebookLoginResponse) => {
          const code = response?.authResponse?.code;
          if (!code) {
            resetPendingSignup();
            toast.info(
              isId
                ? "Popup ditutup sebelum otorisasi selesai."
                : "Popup closed before authorization completed.",
              isId ? "Koneksi Dibatalkan" : "Connection Canceled"
            );
            return;
          }
          pendingSignupRef.current.code = code;
          void tryFinalizeSignup();
        },
        {
          config_id: META_CONFIG_ID,
          response_type: "code",
          override_default_response_type: true,
          extras: EMBEDDED_SIGNUP_EXTRAS,
        }
      );
    } catch {
      resetPendingSignup();
      toast.error(
        isId
          ? "Gagal membuka popup otorisasi Meta. Pastikan pop-up diizinkan pada browser ini."
          : "Failed to open Meta authorization popup. Make sure pop-ups are allowed.",
        isId ? "Popup Diblokir" : "Popup Blocked"
      );
    }
  };

  const handleConfirmDisconnect = async () => {
    if (!confirmDisconnectItem) return;
    const target = confirmDisconnectItem;
    setDisconnectingId(target.id);

    try {
      const res = await fetch(`/api/whatsapp/connections/${target.id}/disconnect`, {
        method: "POST",
      });
      const json = (await res.json()) as { success?: boolean; error?: string };
      if (!res.ok || !json.success) {
        toast.error(
          json.error ||
            (isId ? "Gagal memutuskan koneksi nomor WhatsApp." : "Failed to disconnect number."),
          isId ? "Gagal Memutuskan Koneksi" : "Disconnect Failed"
        );
      } else {
        toast.success(
          isId
            ? `Nomor ${
                target.display_phone_number || target.phone_number_id
              } diputuskan. Data percakapan & analisis lead tetap tersimpan.`
            : `Number ${
                target.display_phone_number || target.phone_number_id
              } disconnected. Historical conversations & lead analyses are preserved.`,
          isId ? "Koneksi Diputuskan" : "Disconnected"
        );
        await loadConnections();
      }
    } catch {
      toast.error(
        isId
          ? "Gagal menghubungi server saat memutuskan koneksi."
          : "Network error while disconnecting number.",
        isId ? "Kesalahan Jaringan" : "Network Error"
      );
    } finally {
      setDisconnectingId(null);
      setConfirmDisconnectItem(null);
    }
  };

  const handleCopyPhoneId = async (phoneNumberId: string) => {
    try {
      await navigator.clipboard.writeText(phoneNumberId);
      toast.success(
        isId ? "ID nomor disalin." : "Number ID copied.",
        isId ? "Disalin" : "Copied",
        2500
      );
    } catch {
      toast.error(isId ? "Gagal menyalin ke clipboard." : "Failed to copy to clipboard.");
    }
  };

  const canManageConnections = data?.userRole === "owner" || data?.userRole === "admin";
  const connections = data?.connections ?? [];
  const quota = data?.quota ?? {
    connected_count: 0,
    max_whatsapp_connections: 1,
    plan: "starter",
    subscription_status: "active",
  };
  const isQuotaFull = quota.connected_count >= quota.max_whatsapp_connections;
  const quotaPct = Math.min(
    100,
    Math.round((quota.connected_count / Math.max(1, quota.max_whatsapp_connections)) * 100)
  );
  const envConfigured = Boolean(META_APP_ID && META_CONFIG_ID);
  const connecting = signupStep !== "idle";

  const healthyCount = connections.filter(
    (c) => c.connection_status === "connected" && c.health_status === "healthy"
  ).length;
  const warningCount = connections.filter((c) => c.health_status === "warning_inactive").length;

  return (
    <div className="space-y-6">
      {META_APP_ID && (
        <Script
          src="https://connect.facebook.net/en_US/sdk.js"
          strategy="afterInteractive"
          onLoad={initFacebookSdk}
        />
      )}

      {/* Page Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-xl font-bold tracking-tight text-zinc-900 dark:text-zinc-50">
              {isId ? "Nomor WhatsApp sales" : "Sales WhatsApp numbers"}
            </h1>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
              {isId ? "Chat tetap di HP" : "Chats stay on the phone"}
            </span>
          </div>
          <p className="mt-1 max-w-xl text-sm text-zinc-600 dark:text-zinc-400">
            {isId
              ? "Sambungkan nomor sales. Tim tetap membalas dari HP, dan dashboard membaca calon pembeli dari chat yang masuk."
              : "Connect a sales number. The team keeps replying from the phone, and the dashboard reads incoming buyer chats."}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {data?.workspace && (
            <div className="inline-flex max-w-full items-center gap-2 whitespace-nowrap rounded-xl border border-zinc-200 bg-white px-3 py-1.5 text-xs shadow-[var(--shadow-card)] dark:border-zinc-800 dark:bg-zinc-900">
              <span className="text-zinc-500 dark:text-zinc-400">Workspace</span>
              <span className="max-w-[12rem] truncate font-semibold text-zinc-900 dark:text-zinc-100">
                {data.workspace.name}
              </span>
              {data.userRole && (
                <span className="rounded bg-zinc-100 px-1.5 py-0.5 font-mono text-[10px] uppercase text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300">
                  {data.userRole}
                </span>
              )}
            </div>
          )}

          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void loadConnections({ manual: true })}
            isLoading={refreshing}
            disabled={loading}
          >
            {isId ? "Muat Ulang" : "Refresh"}
          </Button>
        </div>
      </div>

      {/* Inline Load Error Recovery Banner */}
      {loadError && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-800 dark:text-rose-200"
        >
          <span>{loadError}</span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void loadConnections({ manual: true })}
            isLoading={refreshing}
          >
            {isId ? "Coba Lagi" : "Retry"}
          </Button>
        </div>
      )}

      {/* Primary Two-Column Layout */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Onboarding Card */}
        <section className="lg:col-span-7 rounded-2xl border border-zinc-200 bg-white p-5 sm:p-6 shadow-[var(--shadow-card)] dark:border-zinc-800 dark:bg-zinc-900 flex flex-col justify-between gap-5">
          <div className="space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-emerald-500/10 text-emerald-600 dark:bg-emerald-500/15 dark:text-emerald-400">
                  <WhatsAppIcon className="h-5 w-5" />
                </div>
                <div>
                  <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                    {isId ? "Hubungkan nomor yang dipakai sales" : "Connect the number sales uses"}
                  </h2>
                  <p className="text-xs text-zinc-500 dark:text-zinc-400">
                    {isId
                      ? "Satu klik membuka jendela Facebook. Siapkan HP sales di samping Anda."
                      : "One click opens the Facebook window. Keep the sales phone nearby."}
                  </p>
                </div>
              </div>
            </div>

            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <Button
                type="button"
                variant="primary"
                size="lg"
                onClick={() => {
                  void handleLaunchEmbeddedSignup();
                }}
                isLoading={connecting}
                leftIcon={<WhatsAppIcon className="h-4 w-4" />}
                disabled={
                  loading || connecting || !canManageConnections || isQuotaFull || !envConfigured
                }
                className="w-full shrink-0 sm:w-auto"
              >
                {signupStep === "saving"
                  ? isId
                    ? "Menyimpan..."
                    : "Saving..."
                  : isId
                    ? "Hubungkan nomor"
                    : "Connect number"}
              </Button>
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                {!canManageConnections && !loading
                  ? isId
                    ? "Minta owner atau admin workspace untuk menekan tombol ini."
                    : "Ask a workspace owner or admin to press this button."
                  : !envConfigured
                    ? isId
                      ? "Tombol ini belum bisa dipakai. Hubungi admin."
                      : "This button is not ready yet. Contact an admin."
                    : sdkReady
                      ? isId
                        ? "Siap. Nomor sales tetap dipakai di HP."
                        : "Ready. The sales number stays on the phone."
                      : isId
                        ? "Menyiapkan tombol..."
                        : "Preparing the button..."}
              </p>
            </div>

            {connecting && (
              <div
                role="status"
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-900 dark:text-amber-200"
              >
                <span className="flex items-center gap-2 font-medium">
                  <span className="h-2 w-2 animate-pulse rounded-full bg-amber-500" />
                  {signupStep === "saving"
                    ? isId
                      ? "Menyimpan nomor..."
                      : "Saving the number..."
                    : isId
                      ? "Jendela Facebook terbuka. Selesaikan pilihan di sana, lalu kembali ke halaman ini."
                      : "The Facebook window is open. Finish the steps there, then return to this page."}
                </span>
                {signupStep === "popup" && (
                  <button
                    type="button"
                    onClick={() => {
                      resetPendingSignup();
                      toast.info(isId ? "Sambungan dibatalkan." : "Connection cancelled.", undefined, 2500);
                    }}
                    className="cursor-pointer font-semibold underline hover:no-underline"
                  >
                    {isId ? "Batalkan" : "Cancel"}
                  </button>
                )}
              </div>
            )}

            <ol className="grid gap-2 sm:grid-cols-3">
              {[
                isId ? "Pakai WhatsApp Business, bukan WhatsApp biasa." : "Use WhatsApp Business, not regular WhatsApp.",
                isId ? "Sales tetap membalas dari HP. Tidak perlu pindah aplikasi." : "Sales keep replying on the phone. No app switch.",
                isId
                  ? "Di jendela Facebook, masukkan nomor yang sudah dipakai di aplikasi WhatsApp Business, lalu ikuti verifikasi kode dan ketuk Connect di aplikasi WhatsApp Business Anda."
                  : "In the Facebook window, enter the number already used in the WhatsApp Business app, then follow the code verification and tap Connect in your WhatsApp Business app.",
              ].map((step, index) => (
                <li
                  key={step}
                  className="rounded-xl border border-zinc-100 bg-zinc-50/70 p-3 text-xs leading-relaxed text-zinc-700 dark:border-zinc-800/80 dark:bg-zinc-950/40 dark:text-zinc-300"
                >
                  <span className="mb-1 block text-[11px] font-semibold text-zinc-400">{index + 1}</span>
                  {step}
                </li>
              ))}
            </ol>

            {/* Collapsible Data Transparency Disclosure */}
            <div className="rounded-xl border border-zinc-200/80 bg-zinc-50/50 dark:border-zinc-800 dark:bg-zinc-950/30">
              <button
                type="button"
                onClick={() => setShowDisclosure((prev) => !prev)}
                aria-expanded={showDisclosure}
                className="flex w-full items-center justify-between px-3.5 py-2.5 text-left text-xs font-medium text-zinc-700 hover:text-zinc-900 dark:text-zinc-300 dark:hover:text-zinc-100 cursor-pointer"
              >
                <span>
                  {isId ? "Apa yang dibaca, dan apa yang tidak" : "What is read, and what is not"}
                </span>
                <svg
                  className={`h-4 w-4 shrink-0 text-zinc-400 transition-transform duration-150 ${
                    showDisclosure ? "rotate-180" : ""
                  }`}
                  viewBox="0 0 20 20"
                  fill="currentColor"
                  aria-hidden="true"
                >
                  <path
                    fillRule="evenodd"
                    d="M5.23 7.21a.75.75 0 011.06.02L10 11.168l3.71-3.938a.75.75 0 111.08 1.04l-4.25 4.5a.75.75 0 01-1.08 0l-4.25-4.5a.75.75 0 01.02-1.06z"
                    clipRule="evenodd"
                  />
                </svg>
              </button>

              {showDisclosure && (
                <ul className="space-y-1.5 border-t border-zinc-200/80 px-3.5 py-3 text-xs leading-relaxed text-zinc-600 dark:border-zinc-800 dark:text-zinc-400">
                  <li>
                    •{" "}
                    {isId
                      ? "Dashboard membaca chat yang masuk untuk mengenali calon pembeli."
                      : "The dashboard reads incoming chats to recognize buyers."}
                  </li>
                  <li>
                    •{" "}
                    {isId
                      ? "Aplikasi ini tidak mengirim pesan dan tidak membalas otomatis."
                      : "This app does not send messages and does not reply automatically."}
                  </li>
                  <li>
                    •{" "}
                    {isId
                      ? "Nomor bisa dilepas kapan saja. Chat di HP tetap ada."
                      : "You can remove the number anytime. Chats on the phone stay."}
                  </li>
                </ul>
              )}
            </div>
          </div>
        </section>

        {/* Quota & Diagnostics Summary Card */}
        <aside className="lg:col-span-5 rounded-2xl border border-zinc-200 bg-white p-5 sm:p-6 shadow-[var(--shadow-card)] dark:border-zinc-800 dark:bg-zinc-900 flex flex-col justify-between gap-5">
          <div className="space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                  {isId ? "Nomor yang bisa disambungkan" : "Numbers you can connect"}
                </p>
                {loading ? (
                  <div className="mt-2 h-8 w-28 animate-pulse rounded-lg bg-zinc-100 dark:bg-zinc-800" />
                ) : (
                  <p className="mt-1.5 text-2xl font-bold tracking-tight text-zinc-900 dark:text-zinc-50">
                    {quota.connected_count}{" "}
                    <span className="text-base font-normal text-zinc-400 dark:text-zinc-500">
                      / {quota.max_whatsapp_connections}
                    </span>{" "}
                    <span className="text-xs font-medium text-zinc-500 dark:text-zinc-400">
                      {isId ? "nomor" : "numbers"}
                    </span>
                  </p>
                )}
              </div>
              {loading ? (
                <span className="h-6 w-16 animate-pulse rounded-full bg-zinc-100 dark:bg-zinc-800" />
              ) : (
                <span className="rounded-full border border-zinc-200 bg-zinc-100 px-3 py-1 text-[11px] font-semibold uppercase text-zinc-700 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200">
                  {quota.plan}
                </span>
              )}
            </div>

            <div>
              <div className="h-2.5 w-full overflow-hidden rounded-full bg-zinc-100 dark:bg-zinc-800">
                <div
                  className={`h-full rounded-full transition-all duration-300 ${
                    isQuotaFull ? "bg-amber-500" : "bg-emerald-500"
                  }`}
                  style={{ width: `${quotaPct}%` }}
                />
              </div>
              {isQuotaFull && (
                <p className="mt-2.5 rounded-lg border border-amber-500/25 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-300">
                  {isId
                    ? `Kuota paket ${quota.plan} (${quota.max_whatsapp_connections} nomor) sudah penuh. Putuskan nomor lama atau upgrade paket untuk menambah nomor baru.`
                    : `Your ${quota.plan} plan limit (${quota.max_whatsapp_connections} active numbers) is full. Disconnect a number or upgrade to add more.`}
                </p>
              )}
            </div>

            <div className="grid grid-cols-2 gap-3 pt-1">
              <div className="rounded-xl border border-zinc-100 bg-zinc-50/80 p-3 dark:border-zinc-800 dark:bg-zinc-950/40">
                <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                  {isId ? "Sinkronisasi Sehat" : "Healthy Sync"}
                </p>
                <p className="mt-1 text-lg font-bold text-emerald-600 dark:text-emerald-400">
                  {healthyCount}
                </p>
              </div>

              <div className="rounded-xl border border-zinc-100 bg-zinc-50/80 p-3 dark:border-zinc-800 dark:bg-zinc-950/40">
                <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                  {isId ? "Perlu Perhatian" : "Needs Attention"}
                </p>
                <p
                  className={`mt-1 text-lg font-bold ${
                    warningCount > 0
                      ? "text-amber-600 dark:text-amber-400"
                      : "text-zinc-900 dark:text-zinc-100"
                  }`}
                >
                  {warningCount}
                </p>
              </div>
            </div>
          </div>

          <div className="rounded-xl border border-zinc-100 bg-zinc-50/70 p-3.5 text-xs leading-relaxed text-zinc-600 dark:border-zinc-800 dark:bg-zinc-950/40 dark:text-zinc-400">
            <p className="font-semibold text-zinc-800 dark:text-zinc-200">
              {isId ? "Supaya sambungan tidak putus" : "Keep the link alive"}
            </p>
            <p className="mt-1">
              {isId
                ? "Buka WhatsApp Business di HP sales minimal sekali setiap 14 hari."
                : "Open WhatsApp Business on the sales phone at least once every 14 days."}
            </p>
          </div>
        </aside>
      </div>

      {/* Connections List */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
              {isId ? "Nomor yang sudah tersambung" : "Connected numbers"}
            </h2>
            {!loading && (
              <span className="rounded-full bg-zinc-100 px-2 py-0.5 text-xs font-medium text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300">
                {connections.length}
              </span>
            )}
          </div>
        </div>

        {loading ? (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {[0, 1].map((idx) => (
              <div
                key={idx}
                className="animate-pulse rounded-2xl border border-zinc-200 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-900 space-y-4"
              >
                <div className="flex items-start justify-between">
                  <div className="space-y-2">
                    <div className="h-4 w-40 rounded bg-zinc-200 dark:bg-zinc-800" />
                    <div className="h-3 w-28 rounded bg-zinc-100 dark:bg-zinc-800/70" />
                  </div>
                  <div className="h-5 w-20 rounded-full bg-zinc-100 dark:bg-zinc-800" />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div className="h-12 rounded-xl bg-zinc-100 dark:bg-zinc-800/60" />
                  <div className="h-12 rounded-xl bg-zinc-100 dark:bg-zinc-800/60" />
                </div>
              </div>
            ))}
          </div>
        ) : connections.length === 0 ? (
          <p className="text-sm text-zinc-500 dark:text-zinc-400">
            {isId
              ? "Belum ada nomor. Tekan Hubungkan nomor di atas."
              : "No numbers yet. Press Connect number above."}
          </p>
        ) : (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {connections.map((item) => {
              const isConnected = item.connection_status === "connected";
              const hasInactivityWarning = item.health_status === "warning_inactive";
              const badge = getStatusBadgeConfig(item, isId);

              return (
                <div
                  key={item.id}
                  className="flex flex-col justify-between rounded-2xl border border-zinc-200 bg-white p-5 shadow-[var(--shadow-card)] dark:border-zinc-800 dark:bg-zinc-900"
                >
                  <div className="space-y-3.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="truncate text-base font-semibold text-zinc-900 dark:text-zinc-50">
                          {item.verified_name ||
                            item.display_phone_number ||
                            item.phone_number_id}
                        </p>
                        <p className="mt-0.5 font-mono text-xs text-zinc-500 dark:text-zinc-400">
                          {item.display_phone_number || `ID: ${item.phone_number_id}`}
                        </p>
                      </div>

                      <span
                        className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${badge.className}`}
                      >
                        <span className={`h-1.5 w-1.5 rounded-full ${badge.dotClassName}`} />
                        {badge.label}
                      </span>
                    </div>

                    <div className="grid grid-cols-2 gap-2.5 rounded-xl bg-zinc-50 p-3 text-xs dark:bg-zinc-950/60">
                      <div>
                        <span className="block text-[11px] text-zinc-500 dark:text-zinc-400">
                          Mode
                        </span>
                        <span className="font-medium text-zinc-800 dark:text-zinc-200">
                          {item.integration_mode === "coexistence"
                            ? isId
                              ? "Tetap di HP"
                              : "Stays on phone"
                            : item.integration_mode}
                        </span>
                      </div>
                      <div>
                        <span className="block text-[11px] text-zinc-500 dark:text-zinc-400">
                          {isId ? "Terakhir aktif di HP" : "Last active on phone"}
                        </span>
                        <span className="font-medium text-zinc-800 dark:text-zinc-200">
                          {formatDate(item.last_echo_at, locale)}
                        </span>
                      </div>
                      <div>
                        <span className="block text-[11px] text-zinc-500 dark:text-zinc-400">
                          {isId ? "Terhubung Sejak" : "Connected At"}
                        </span>
                        <span className="font-medium text-zinc-800 dark:text-zinc-200">
                          {formatDate(item.connected_at, locale)}
                        </span>
                      </div>
                      <div>
                        <span className="block text-[11px] text-zinc-500 dark:text-zinc-400">
                          {isId ? "ID bantuan" : "Support ID"}
                        </span>
                        <button
                          type="button"
                          onClick={() => void handleCopyPhoneId(item.phone_number_id)}
                          title={isId ? "Salin ID untuk bantuan" : "Copy support ID"}
                          className="inline-flex max-w-full items-center gap-1 font-mono text-[11px] text-zinc-700 hover:text-zinc-950 dark:text-zinc-300 dark:hover:text-white cursor-pointer"
                        >
                          <span className="truncate">{item.phone_number_id}</span>
                        </button>
                      </div>
                    </div>

                    {hasInactivityWarning && (
                      <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs leading-relaxed text-amber-800 dark:text-amber-200">
                        {isId
                          ? "HP sales sudah lama tidak membuka WhatsApp. Buka aplikasinya supaya sambungan tidak putus."
                          : "The sales phone has not opened WhatsApp for a while. Open the app so the link stays active."}
                      </div>
                    )}
                  </div>

                  {isConnected && canManageConnections && (
                    <div className="mt-4 flex justify-end border-t border-zinc-100 pt-3 dark:border-zinc-800">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => setConfirmDisconnectItem(item)}
                        disabled={disconnectingId === item.id}
                        className="border-rose-200 text-rose-700 hover:border-rose-300 hover:bg-rose-50 hover:text-rose-800 dark:border-rose-500/30 dark:text-rose-300 dark:hover:bg-rose-500/10"
                      >
                        {disconnectingId === item.id
                          ? isId
                            ? "Melepas..."
                            : "Removing..."
                          : isId
                            ? "Lepas nomor"
                            : "Remove number"}
                      </Button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Disconnect Confirmation Dialog */}
      <ConfirmDialog
        isOpen={Boolean(confirmDisconnectItem)}
        onClose={() => {
          if (disconnectingId === null) setConfirmDisconnectItem(null);
        }}
        onConfirm={() => void handleConfirmDisconnect()}
        title={isId ? "Lepas nomor ini?" : "Remove this number?"}
        description={
          confirmDisconnectItem
            ? isId
              ? `Nomor ${
                  confirmDisconnectItem.display_phone_number ||
                  confirmDisconnectItem.phone_number_id
                } dilepas dari dashboard. Chat di HP tidak dihapus.`
              : `Number ${
                  confirmDisconnectItem.display_phone_number ||
                  confirmDisconnectItem.phone_number_id
                } is removed from the dashboard. Chats on the phone stay.`
            : undefined
        }
        confirmText={isId ? "Ya, lepas nomor" : "Yes, remove"}
        cancelText={isId ? "Batal" : "Cancel"}
        variant="danger"
        isLoading={disconnectingId !== null}
      />
    </div>
  );
}
