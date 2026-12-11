import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  MetaTemplateApiError,
  buildCreateTemplatePayload,
  buildSendTemplatePayload,
  createWhatsAppTemplate,
  extractTemplateBodyPlaceholders,
  listWhatsAppTemplates,
  maskRecipientPhone,
  normalizeRecipientPhone,
  sendWhatsAppTemplateMessage,
} from "@/lib/meta/whatsapp-templates";

describe("WhatsApp Message Templates & Cloud API Send (App Review Tugas 1)", () => {
  const ORIGINAL_ENV = { ...process.env };

  beforeEach(() => {
    process.env = {
      ...ORIGINAL_ENV,
      META_GRAPH_API_VERSION: "v27.0",
    };
  });

  afterEach(() => {
    process.env = ORIGINAL_ENV;
    vi.restoreAllMocks();
  });

  it("extracts placeholders, normalizes ID numbers, and masks recipient phones", () => {
    expect(extractTemplateBodyPlaceholders("Halo {{1}}, jadwal {{2}} di {{1}}")).toEqual([1, 2]);
    expect(extractTemplateBodyPlaceholders("Tanpa variabel")).toEqual([]);
    expect(normalizeRecipientPhone("0812-3456-7890")).toBe("6281234567890");
    expect(normalizeRecipientPhone("+62 812 3456 7890")).toBe("6281234567890");
    expect(maskRecipientPhone("6281234567890")).toBe("6281****890");
  });

  it("builds Meta template creation payload with required body examples for placeholders", () => {
    const payload = buildCreateTemplatePayload({
      name: "hdcreative_test_utility",
      category: "UTILITY",
      language: "id",
      headerText: "Konfirmasi Kunjungan",
      bodyText: "Halo {{1}}, jadwal Anda pada {{2}}.",
      bodyExamples: ["Budi", "Sabtu 14:00"],
      footerText: "HD Creative",
    });

    expect(payload).toEqual({
      name: "hdcreative_test_utility",
      category: "UTILITY",
      language: "id",
      components: [
        { type: "HEADER", format: "TEXT", text: "Konfirmasi Kunjungan" },
        {
          type: "BODY",
          text: "Halo {{1}}, jadwal Anda pada {{2}}.",
          example: { body_text: [["Budi", "Sabtu 14:00"]] },
        },
        { type: "FOOTER", text: "HD Creative" },
      ],
    });
  });

  it("builds template send payload with normalized E.164 recipient and body parameters", () => {
    const payload = buildSendTemplatePayload({
      templateName: "hdcreative_test_utility",
      language: "id",
      to: "+62 812-3456-7890",
      bodyParameters: ["Budi", "Sabtu 14:00"],
    });

    expect(payload).toEqual({
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: "6281234567890",
      type: "template",
      template: {
        name: "hdcreative_test_utility",
        language: { code: "id" },
        components: [
          {
            type: "body",
            parameters: [
              { type: "text", text: "Budi" },
              { type: "text", text: "Sabtu 14:00" },
            ],
          },
        ],
      },
    });
  });

  it("uses configured Meta Graph API version and preserves verbatim Meta error details", async () => {
    process.env.META_GRAPH_API_VERSION = "v26.0";

    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          data: [
            {
              id: "tpl_123",
              name: "hdcreative_test_utility",
              category: "UTILITY",
              language: "id",
              status: "APPROVED",
              rejected_reason: "NONE",
              components: [{ type: "BODY", text: "Halo {{1}}" }],
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )
    );

    const list = await listWhatsAppTemplates("123456789", "test_token");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain(
      "https://graph.facebook.com/v26.0/123456789/message_templates"
    );
    expect(list[0]).toMatchObject({
      id: "tpl_123",
      name: "hdcreative_test_utility",
      status: "APPROVED",
      rejectedReason: null,
    });

    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          error: {
            message: "Invalid parameter",
            type: "OAuthException",
            code: 100,
            error_subcode: 2388047,
            error_user_title: "Duplicate template name",
            error_user_msg: "A template with this name already exists.",
            fbtrace_id: "TRACE_ABC",
          },
        }),
        { status: 400, headers: { "Content-Type": "application/json" } }
      )
    );

    await expect(
      createWhatsAppTemplate("123456789", "test_token", {
        name: "hdcreative_test_utility",
        category: "UTILITY",
        language: "id",
        bodyText: "Halo dunia",
      })
    ).rejects.toMatchObject({
      name: "MetaTemplateApiError",
      detail: {
        httpStatus: 400,
        code: 100,
        subcode: 2388047,
        message: "Invalid parameter",
        fbtraceId: "TRACE_ABC",
      },
    });
  });

  it("sends a template message via /{phone-number-id}/messages and returns message_id + status", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          messaging_product: "whatsapp",
          contacts: [{ input: "6281234567890", wa_id: "6281234567890" }],
          messages: [{ id: "wamid.HBgMNjI4MTIzNDU2Nzg5MA==", message_status: "accepted" }],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )
    );

    const result = await sendWhatsAppTemplateMessage("99887766", "test_token", {
      templateName: "hdcreative_test_utility",
      language: "id",
      to: "6281234567890",
    });

    expect(String(fetchMock.mock.calls[0]?.[0])).toBe(
      "https://graph.facebook.com/v27.0/99887766/messages"
    );
    expect(result).toEqual({
      messageId: "wamid.HBgMNjI4MTIzNDU2Nzg5MA==",
      messageStatus: "accepted",
      recipientWaId: "6281234567890",
    });
    expect(MetaTemplateApiError).toBeDefined();
  });
});
