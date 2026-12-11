import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import {
  MetaTemplateApiError,
  maskRecipientPhone,
  normalizeRecipientPhone,
  recordTemplateSendReceipt,
  resolveWorkspaceConnectionCredentials,
  sendWhatsAppTemplateMessage,
  type TemplateSendReceipt,
} from "@/lib/meta/whatsapp-templates";

const SendTemplateSchema = z.object({
  connectionId: z.string().uuid("connectionId tidak valid"),
  templateName: z.string().trim().min(1, "Nama template wajib diisi").max(512),
  language: z.string().trim().min(2, "Kode bahasa wajib diisi").max(15),
  to: z
    .string()
    .trim()
    .min(8, "Nomor tujuan minimal 8 digit")
    .max(25, "Nomor tujuan terlalu panjang"),
  bodyParameters: z.array(z.string().trim().max(500)).max(20).optional(),
});

export async function POST(req: NextRequest) {
  try {
    const supabase = await createClient();
    const {
      data: { user },
      error: authErr,
    } = await supabase.auth.getUser();

    if (authErr || !user) {
      return NextResponse.json(
        { success: false, error: "Authentication required" },
        { status: 401 }
      );
    }

    const rawBody = await req.json().catch(() => null);
    const parsed = SendTemplateSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        {
          success: false,
          error: "Data pengiriman template tidak valid.",
          details: parsed.error.flatten().fieldErrors,
        },
        { status: 400 }
      );
    }

    const normalizedTo = normalizeRecipientPhone(parsed.data.to);
    if (!/^\d{8,15}$/.test(normalizedTo)) {
      return NextResponse.json(
        {
          success: false,
          error: "Nomor tujuan harus berisi 8-15 digit nomor WhatsApp (contoh: 6281234567890).",
        },
        { status: 400 }
      );
    }

    const resolved = await resolveWorkspaceConnectionCredentials(user, parsed.data.connectionId, {
      requireManagerRole: true,
    });
    if (!resolved.ok) {
      return NextResponse.json(
        { success: false, error: resolved.error },
        { status: resolved.status }
      );
    }

    const sent = await sendWhatsAppTemplateMessage(
      resolved.data.phoneNumberId,
      resolved.data.accessToken,
      {
        templateName: parsed.data.templateName,
        language: parsed.data.language,
        to: normalizedTo,
        bodyParameters: parsed.data.bodyParameters,
      }
    );

    const receipt: TemplateSendReceipt = {
      id: crypto.randomUUID(),
      templateName: parsed.data.templateName,
      language: parsed.data.language,
      recipientMasked: maskRecipientPhone(sent.recipientWaId ?? normalizedTo),
      messageId: sent.messageId,
      messageStatus: sent.messageStatus,
      sentAt: new Date().toISOString(),
    };

    const sendHistory = await recordTemplateSendReceipt(
      resolved.data.connectionId,
      resolved.data.workspaceId,
      resolved.data.metadata,
      receipt
    );

    return NextResponse.json({
      success: true,
      receipt,
      sendHistory,
    });
  } catch (err: unknown) {
    if (err instanceof MetaTemplateApiError) {
      return NextResponse.json(
        {
          success: false,
          error: err.message,
          metaError: err.detail,
        },
        { status: err.detail.httpStatus >= 400 && err.detail.httpStatus < 600 ? err.detail.httpStatus : 502 }
      );
    }

    const message = err instanceof Error ? err.message : "Gagal mengirim pesan template WhatsApp.";
    console.error("[POST /api/whatsapp/templates/send] Error:", message);
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}
