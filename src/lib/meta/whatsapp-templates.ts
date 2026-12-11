import "server-only";

import type { User } from "@supabase/supabase-js";
import type { Json } from "@/types/database.types";
import { createAdminClient } from "@/lib/supabase/admin";
import { getMetaGraphApiVersion } from "@/lib/meta/config";
import { decryptToken } from "@/lib/security/token-crypto";

const META_GRAPH_BASE_URL = "https://graph.facebook.com";
const REQUEST_TIMEOUT_MS = 15_000;
const MAX_SEND_HISTORY_ENTRIES = 20;

export type WhatsAppTemplateCategory = "UTILITY" | "MARKETING" | "AUTHENTICATION";

export interface WhatsAppTemplateComponent {
  type: string;
  format?: string;
  text?: string;
  example?: Record<string, unknown>;
  buttons?: Array<Record<string, unknown>>;
}

export interface WhatsAppTemplateItem {
  id: string;
  name: string;
  category: string;
  language: string;
  status: string;
  rejectedReason: string | null;
  components: WhatsAppTemplateComponent[];
}

export interface CreateWhatsAppTemplateInput {
  name: string;
  category: WhatsAppTemplateCategory;
  language: string;
  bodyText: string;
  bodyExamples?: string[];
  headerText?: string | null;
  footerText?: string | null;
}

export interface CreatedWhatsAppTemplateResult {
  id: string;
  status: string;
  category: string;
  name: string;
  language: string;
}

export interface SendWhatsAppTemplateInput {
  templateName: string;
  language: string;
  to: string;
  bodyParameters?: string[];
}

export interface TemplateSendReceipt {
  id: string;
  templateName: string;
  language: string;
  recipientMasked: string;
  messageId: string | null;
  messageStatus: string;
  sentAt: string;
}

export interface MetaGraphErrorDetail {
  httpStatus: number;
  code: number | null;
  subcode: number | null;
  type: string | null;
  message: string;
  userTitle: string | null;
  userMsg: string | null;
  fbtraceId: string | null;
}

export class MetaTemplateApiError extends Error {
  readonly detail: MetaGraphErrorDetail;

  constructor(detail: MetaGraphErrorDetail) {
    const codeTag = detail.code !== null ? `[Meta ${detail.code}${detail.subcode !== null ? `/${detail.subcode}` : ""}] ` : "";
    super(`${codeTag}${detail.message}`);
    this.name = "MetaTemplateApiError";
    this.detail = detail;
  }
}

interface RawGraphErrorPayload {
  error?: {
    message?: string;
    type?: string;
    code?: number;
    error_subcode?: number;
    error_user_title?: string;
    error_user_msg?: string;
    fbtrace_id?: string;
  };
}

function parseMetaError(httpStatus: number, payload: unknown, fallbackContext: string): MetaTemplateApiError {
  const err = (payload as RawGraphErrorPayload | null)?.error;
  return new MetaTemplateApiError({
    httpStatus,
    code: typeof err?.code === "number" ? err.code : null,
    subcode: typeof err?.error_subcode === "number" ? err.error_subcode : null,
    type: typeof err?.type === "string" ? err.type : null,
    message:
      typeof err?.message === "string" && err.message.trim().length > 0
        ? err.message.trim()
        : `${fallbackContext} failed with HTTP ${httpStatus}.`,
    userTitle: typeof err?.error_user_title === "string" ? err.error_user_title : null,
    userMsg: typeof err?.error_user_msg === "string" ? err.error_user_msg : null,
    fbtraceId: typeof err?.fbtrace_id === "string" ? err.fbtrace_id : null,
  });
}

export function extractTemplateBodyPlaceholders(bodyText: string): number[] {
  const found = new Set<number>();
  const regex = /\{\{(\d+)\}\}/g;
  let match: RegExpExecArray | null = regex.exec(bodyText);
  while (match) {
    const idx = Number.parseInt(match[1], 10);
    if (Number.isFinite(idx) && idx > 0) {
      found.add(idx);
    }
    match = regex.exec(bodyText);
  }
  return Array.from(found).sort((a, b) => a - b);
}

export function maskRecipientPhone(digits: string): string {
  const clean = digits.replace(/\D/g, "");
  if (clean.length <= 6) return clean;
  return `${clean.slice(0, 4)}****${clean.slice(-3)}`;
}

export function normalizeRecipientPhone(raw: string): string {
  const digits = raw.replace(/\D/g, "");
  if (digits.startsWith("0") && digits.length >= 9 && digits.length <= 14) {
    return `62${digits.slice(1)}`;
  }
  return digits;
}

export function buildCreateTemplatePayload(input: CreateWhatsAppTemplateInput): {
  name: string;
  category: WhatsAppTemplateCategory;
  language: string;
  components: Array<Record<string, unknown>>;
} {
  const components: Array<Record<string, unknown>> = [];

  const headerText = input.headerText?.trim();
  if (headerText) {
    components.push({
      type: "HEADER",
      format: "TEXT",
      text: headerText,
    });
  }

  const bodyText = input.bodyText.trim();
  const placeholders = extractTemplateBodyPlaceholders(bodyText);
  const bodyComponent: Record<string, unknown> = {
    type: "BODY",
    text: bodyText,
  };
  if (placeholders.length > 0) {
    const providedExamples = (input.bodyExamples ?? []).map((v) => v.trim());
    const sampleValues = placeholders.map((placeholderIdx, i) => {
      const val = providedExamples[i];
      return val && val.length > 0 ? val : `contoh_${placeholderIdx}`;
    });
    bodyComponent.example = {
      body_text: [sampleValues],
    };
  }
  components.push(bodyComponent);

  const footerText = input.footerText?.trim();
  if (footerText) {
    components.push({
      type: "FOOTER",
      text: footerText,
    });
  }

  return {
    name: input.name.trim().toLowerCase(),
    category: input.category,
    language: input.language.trim(),
    components,
  };
}

export function buildSendTemplatePayload(input: SendWhatsAppTemplateInput): Record<string, unknown> {
  const to = normalizeRecipientPhone(input.to);
  const params = (input.bodyParameters ?? []).map((v) => v.trim());

  const template: Record<string, unknown> = {
    name: input.templateName.trim(),
    language: { code: input.language.trim() },
  };

  if (params.length > 0) {
    template.components = [
      {
        type: "body",
        parameters: params.map((text) => ({
          type: "text",
          text,
        })),
      },
    ];
  }

  return {
    messaging_product: "whatsapp",
    recipient_type: "individual",
    to,
    type: "template",
    template,
  };
}

export interface ResolvedConnectionCredentials {
  connectionId: string;
  workspaceId: string;
  wabaId: string;
  phoneNumberId: string;
  displayPhoneNumber: string | null;
  verifiedName: string | null;
  connectionStatus: string;
  metadata: Record<string, unknown>;
  role: string;
  accessToken: string;
}

export type ResolveCredentialsOutcome =
  | { ok: true; data: ResolvedConnectionCredentials }
  | { ok: false; status: number; error: string };

/**
 * Loads a WhatsApp connection strictly within a workspace where `user` is a member,
 * then decrypts the stored AES-256-GCM token from `whatsapp_connection_secrets`.
 */
export async function resolveWorkspaceConnectionCredentials(
  user: User,
  connectionId: string,
  options: { requireManagerRole?: boolean } = {}
): Promise<ResolveCredentialsOutcome> {
  const admin = createAdminClient();

  const { data: conn, error: connErr } = await admin
    .from("whatsapp_connections")
    .select(
      "id, workspace_id, waba_id, phone_number_id, display_phone_number, verified_name, connection_status, metadata"
    )
    .eq("id", connectionId)
    .maybeSingle();

  if (connErr || !conn || !conn.workspace_id) {
    return { ok: false, status: 404, error: "Koneksi WhatsApp tidak ditemukan." };
  }

  const { data: membership, error: memberErr } = await admin
    .from("workspace_members")
    .select("id, role")
    .eq("workspace_id", conn.workspace_id)
    .eq("user_id", user.id)
    .maybeSingle();

  if (memberErr || !membership) {
    return {
      ok: false,
      status: 403,
      error: "Forbidden: Anda tidak memiliki akses ke workspace koneksi ini.",
    };
  }

  if (options.requireManagerRole && !["owner", "admin"].includes(membership.role)) {
    return {
      ok: false,
      status: 403,
      error: "Forbidden: Hanya owner atau admin workspace yang dapat membuat atau mengirim template.",
    };
  }

  if (conn.connection_status !== "connected") {
    return {
      ok: false,
      status: 400,
      error: `Koneksi WhatsApp belum berstatus terhubung (status saat ini: ${conn.connection_status}).`,
    };
  }

  if (!conn.waba_id) {
    return {
      ok: false,
      status: 400,
      error: "WABA ID tidak tersedia pada koneksi WhatsApp ini.",
    };
  }

  const { data: secretRow, error: secretErr } = await admin
    .from("whatsapp_connection_secrets")
    .select("encrypted_access_token")
    .eq("connection_id", conn.id)
    .eq("workspace_id", conn.workspace_id)
    .maybeSingle();

  if (secretErr || !secretRow?.encrypted_access_token) {
    return {
      ok: false,
      status: 422,
      error:
        "Kredensial akses Meta tidak ditemukan untuk koneksi ini. Hubungkan ulang nomor WhatsApp terlebih dahulu.",
    };
  }

  let accessToken: string;
  try {
    accessToken = decryptToken(secretRow.encrypted_access_token);
  } catch {
    return {
      ok: false,
      status: 500,
      error: "Gagal mendekripsi token akses koneksi WhatsApp.",
    };
  }

  const metadata =
    conn.metadata && typeof conn.metadata === "object" && !Array.isArray(conn.metadata)
      ? (conn.metadata as Record<string, unknown>)
      : {};

  return {
    ok: true,
    data: {
      connectionId: conn.id,
      workspaceId: conn.workspace_id,
      wabaId: conn.waba_id,
      phoneNumberId: conn.phone_number_id,
      displayPhoneNumber: conn.display_phone_number,
      verifiedName: conn.verified_name,
      connectionStatus: conn.connection_status,
      metadata,
      role: membership.role,
      accessToken,
    },
  };
}

export function readTemplateSendHistory(metadata: Record<string, unknown>): TemplateSendReceipt[] {
  const raw = metadata.template_send_history;
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
    .map((item) => ({
      id: typeof item.id === "string" ? item.id : "",
      templateName: typeof item.templateName === "string" ? item.templateName : "",
      language: typeof item.language === "string" ? item.language : "",
      recipientMasked: typeof item.recipientMasked === "string" ? item.recipientMasked : "",
      messageId: typeof item.messageId === "string" ? item.messageId : null,
      messageStatus: typeof item.messageStatus === "string" ? item.messageStatus : "accepted",
      sentAt: typeof item.sentAt === "string" ? item.sentAt : "",
    }))
    .filter((item) => Boolean(item.id && item.templateName));
}

export async function recordTemplateSendReceipt(
  connectionId: string,
  workspaceId: string,
  previousMetadata: Record<string, unknown>,
  receipt: TemplateSendReceipt
): Promise<TemplateSendReceipt[]> {
  const existing = readTemplateSendHistory(previousMetadata);
  const updated = [receipt, ...existing].slice(0, MAX_SEND_HISTORY_ENTRIES);

  const updatedMetadata: { [key: string]: Json | undefined } = {
    ...(previousMetadata as { [key: string]: Json | undefined }),
    template_send_history: updated.map((item) => ({
      id: item.id,
      templateName: item.templateName,
      language: item.language,
      recipientMasked: item.recipientMasked,
      messageId: item.messageId,
      messageStatus: item.messageStatus,
      sentAt: item.sentAt,
    })),
  };

  const admin = createAdminClient();
  await admin
    .from("whatsapp_connections")
    .update({
      metadata: updatedMetadata,
    })
    .eq("id", connectionId)
    .eq("workspace_id", workspaceId);

  return updated;
}

/**
 * GET /{waba-id}/message_templates
 */
export async function listWhatsAppTemplates(
  wabaId: string,
  accessToken: string,
  limit = 50
): Promise<WhatsAppTemplateItem[]> {
  const graphVersion = getMetaGraphApiVersion();
  const url = new URL(
    `${META_GRAPH_BASE_URL}/${graphVersion}/${encodeURIComponent(wabaId.trim())}/message_templates`
  );
  url.searchParams.set("fields", "id,name,category,language,status,rejected_reason,components");
  url.searchParams.set("limit", String(Math.min(Math.max(limit, 1), 100)));

  const res = await fetch(url.toString(), {
    method: "GET",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      Accept: "application/json",
    },
    cache: "no-store",
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });

  const payload = (await res.json().catch(() => null)) as
    | {
        data?: Array<{
          id?: string;
          name?: string;
          category?: string;
          language?: string;
          status?: string;
          rejected_reason?: string;
          components?: WhatsAppTemplateComponent[];
        }>;
      }
    | RawGraphErrorPayload
    | null;

  if (!res.ok) {
    throw parseMetaError(res.status, payload, "Meta list message_templates");
  }

  const rows = (payload as { data?: Array<Record<string, unknown>> } | null)?.data ?? [];
  return rows.map((row) => ({
    id: String(row.id ?? ""),
    name: String(row.name ?? ""),
    category: String(row.category ?? "UTILITY"),
    language: String(row.language ?? ""),
    status: String(row.status ?? "PENDING"),
    rejectedReason:
      typeof row.rejected_reason === "string" && row.rejected_reason !== "NONE"
        ? row.rejected_reason
        : null,
    components: Array.isArray(row.components)
      ? (row.components as WhatsAppTemplateComponent[])
      : [],
  }));
}

/**
 * POST /{waba-id}/message_templates
 */
export async function createWhatsAppTemplate(
  wabaId: string,
  accessToken: string,
  input: CreateWhatsAppTemplateInput
): Promise<CreatedWhatsAppTemplateResult> {
  const graphVersion = getMetaGraphApiVersion();
  const url = `${META_GRAPH_BASE_URL}/${graphVersion}/${encodeURIComponent(wabaId.trim())}/message_templates`;
  const body = buildCreateTemplatePayload(input);

  const res = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify(body),
    cache: "no-store",
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });

  const payload = (await res.json().catch(() => null)) as
    | { id?: string; status?: string; category?: string }
    | RawGraphErrorPayload
    | null;

  if (!res.ok) {
    throw parseMetaError(res.status, payload, "Meta create message_templates");
  }

  const created = payload as { id?: string; status?: string; category?: string } | null;
  return {
    id: String(created?.id ?? ""),
    status: String(created?.status ?? "PENDING"),
    category: String(created?.category ?? body.category),
    name: body.name,
    language: body.language,
  };
}

/**
 * POST /{phone-number-id}/messages (type: "template")
 */
export async function sendWhatsAppTemplateMessage(
  phoneNumberId: string,
  accessToken: string,
  input: SendWhatsAppTemplateInput
): Promise<{
  messageId: string | null;
  messageStatus: string;
  recipientWaId: string | null;
}> {
  const graphVersion = getMetaGraphApiVersion();
  const url = `${META_GRAPH_BASE_URL}/${graphVersion}/${encodeURIComponent(phoneNumberId.trim())}/messages`;
  const body = buildSendTemplatePayload(input);

  const res = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify(body),
    cache: "no-store",
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });

  const payload = (await res.json().catch(() => null)) as
    | {
        contacts?: Array<{ input?: string; wa_id?: string }>;
        messages?: Array<{ id?: string; message_status?: string }>;
      }
    | RawGraphErrorPayload
    | null;

  if (!res.ok) {
    throw parseMetaError(res.status, payload, "Meta send template message");
  }

  const sent = payload as {
    contacts?: Array<{ input?: string; wa_id?: string }>;
    messages?: Array<{ id?: string; message_status?: string }>;
  } | null;

  const firstMsg = sent?.messages?.[0];
  const firstContact = sent?.contacts?.[0];

  return {
    messageId: firstMsg?.id ? String(firstMsg.id) : null,
    messageStatus: firstMsg?.message_status ? String(firstMsg.message_status) : "accepted",
    recipientWaId: firstContact?.wa_id ? String(firstContact.wa_id) : null,
  };
}
