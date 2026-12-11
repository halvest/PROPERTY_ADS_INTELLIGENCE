import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { resolveActiveWorkspace } from "@/lib/workspaces/active-workspace";

const SessionLogSchema = z.object({
  workspaceId: z.string().uuid().optional().nullable(),
  event: z.enum([
    "FINISH",
    "FINISH_ONLY_WABA",
    "FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING",
    "CANCEL",
    "ERROR",
    "UNKNOWN",
  ]),
  timestamp: z.string().datetime().optional(),
  currentStep: z.string().trim().max(120).optional().nullable(),
  errorCode: z.union([z.string().trim().max(64), z.number()]).optional().nullable(),
  errorMessage: z.string().trim().max(400).optional().nullable(),
  sessionId: z.string().trim().max(128).optional().nullable(),
  wabaId: z.string().trim().max(64).optional().nullable(),
  phoneNumberId: z.string().trim().max(64).optional().nullable(),
  configId: z.string().trim().max(64).optional().nullable(),
});

/**
 * Records Meta Embedded Signup session lifecycle events (FINISH, FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING,
 * CANCEL + current_step, ERROR + error_code/error_message/session_id) in structured server logs.
 * Strictly excludes OAuth codes, access tokens, App Secret, and customer message content.
 */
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
    const parsed = SessionLogSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        { success: false, error: "Invalid session log payload" },
        { status: 400 }
      );
    }

    const activeCtx = await resolveActiveWorkspace(user, parsed.data.workspaceId ?? null);
    if (!activeCtx) {
      return NextResponse.json(
        { success: false, error: "Forbidden: workspace membership required" },
        { status: 403 }
      );
    }

    const entry = {
      timestamp: parsed.data.timestamp ?? new Date().toISOString(),
      workspaceId: activeCtx.workspace.id,
      userId: user.id,
      event: parsed.data.event,
      current_step: parsed.data.currentStep ?? null,
      error_code: parsed.data.errorCode !== undefined && parsed.data.errorCode !== null
        ? String(parsed.data.errorCode)
        : null,
      error_message: parsed.data.errorMessage ?? null,
      session_id: parsed.data.sessionId ?? null,
      waba_id: parsed.data.wabaId ?? null,
      phone_number_id: parsed.data.phoneNumberId ?? null,
      config_id: parsed.data.configId ?? null,
    };

    if (entry.event === "ERROR") {
      console.warn("[WhatsApp Embedded Signup Session]", JSON.stringify(entry));
    } else {
      console.info("[WhatsApp Embedded Signup Session]", JSON.stringify(entry));
    }

    return NextResponse.json({
      success: true,
      logged: true,
      event: entry.event,
      timestamp: entry.timestamp,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Failed to record session log";
    console.error("[POST /api/whatsapp/embedded-signup/session-log] Error:", message);
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}
