import { connection, NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import {
  MetaTemplateApiError,
  createWhatsAppTemplate,
  listWhatsAppTemplates,
  readTemplateSendHistory,
  resolveWorkspaceConnectionCredentials,
} from "@/lib/meta/whatsapp-templates";

const ConnectionIdSchema = z.string().uuid("connectionId tidak valid");

const CreateTemplateSchema = z.object({
  connectionId: z.string().uuid("connectionId tidak valid"),
  name: z
    .string()
    .trim()
    .min(1, "Nama template wajib diisi")
    .max(512, "Nama template maksimal 512 karakter")
    .regex(
      /^[a-z0-9_]+$/,
      "Nama template hanya boleh huruf kecil, angka, dan underscore (contoh: hdcreative_test_utility)."
    ),
  category: z.enum(["UTILITY", "MARKETING", "AUTHENTICATION"]),
  language: z
    .string()
    .trim()
    .min(2, "Kode bahasa wajib diisi")
    .max(15, "Kode bahasa terlalu panjang")
    .regex(/^[a-zA-Z]{2,3}(_[a-zA-Z0-9]{2,4})?$/, "Format bahasa tidak valid (contoh: id, en_US)."),
  bodyText: z
    .string()
    .trim()
    .min(1, "Isi body template wajib diisi")
    .max(1024, "Isi body maksimal 1024 karakter"),
  bodyExamples: z.array(z.string().max(256)).max(20).optional(),
  headerText: z.string().trim().max(60, "Header maksimal 60 karakter").optional().nullable(),
  footerText: z.string().trim().max(60, "Footer maksimal 60 karakter").optional().nullable(),
});

export async function GET(req: NextRequest) {
  await connection();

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

    const rawConnectionId = req.nextUrl.searchParams.get("connectionId");
    const parsedId = ConnectionIdSchema.safeParse(rawConnectionId);
    if (!parsedId.success) {
      return NextResponse.json(
        { success: false, error: "Parameter connectionId (UUID) wajib diisi." },
        { status: 400 }
      );
    }

    const resolved = await resolveWorkspaceConnectionCredentials(user, parsedId.data);
    if (!resolved.ok) {
      return NextResponse.json(
        { success: false, error: resolved.error },
        { status: resolved.status }
      );
    }

    const templates = await listWhatsAppTemplates(
      resolved.data.wabaId,
      resolved.data.accessToken
    );
    const sendHistory = readTemplateSendHistory(resolved.data.metadata);

    return NextResponse.json({
      success: true,
      connection: {
        id: resolved.data.connectionId,
        wabaId: resolved.data.wabaId,
        phoneNumberId: resolved.data.phoneNumberId,
        displayPhoneNumber: resolved.data.displayPhoneNumber,
        verifiedName: resolved.data.verifiedName,
      },
      templates,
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

    const message = err instanceof Error ? err.message : "Gagal memuat template WhatsApp.";
    console.error("[GET /api/whatsapp/templates] Error:", message);
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}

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
    const parsed = CreateTemplateSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        {
          success: false,
          error: "Data template tidak valid.",
          details: parsed.error.flatten().fieldErrors,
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

    const created = await createWhatsAppTemplate(
      resolved.data.wabaId,
      resolved.data.accessToken,
      {
        name: parsed.data.name,
        category: parsed.data.category,
        language: parsed.data.language,
        bodyText: parsed.data.bodyText,
        bodyExamples: parsed.data.bodyExamples,
        headerText: parsed.data.headerText,
        footerText: parsed.data.footerText,
      }
    );

    return NextResponse.json(
      {
        success: true,
        template: created,
      },
      { status: 201 }
    );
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

    const message = err instanceof Error ? err.message : "Gagal membuat template WhatsApp.";
    console.error("[POST /api/whatsapp/templates] Error:", message);
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}
