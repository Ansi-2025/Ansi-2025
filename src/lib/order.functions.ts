import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { z } from "zod";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import {
  atualizarDadosClientePedido,
  criarPedido,
  gerarLetraPedido,
  gerarMusicaPreview,
  marcarLetraAprovada,
  refazerLetraPedido,
  type PedidoEntrada,
} from "@/lib/pedido.service";
import { criarCheckoutStripe, criarPaymentIntentStripe, getOrderPriceBase } from "@/lib/stripe.service";
import { assertPublicRequest } from "@/lib/public-request";
import { isValidPersonName } from "@/lib/utils";
import { isValidBrazilianPhone, normalizeBrazilianPhone } from "@/lib/phone";
import { generateOrderAccessToken, validateOrderAccess } from "@/lib/order-access.server";

const orderIdSchema = z
  .string()
  .trim()
  .regex(
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
    "Código do pedido inválido.",
  )
  .transform((value) => value.trim());

const phoneLookupSchema = z
  .string()
  .trim()
  .min(10)
  .max(30)
  .transform(normalizeBrazilianPhone)
  .refine(isValidBrazilianPhone, "Informe um WhatsApp válido com DDD.");

const OrderSchema = z
  .object({
    nome_cliente: z
      .string()
      .trim()
      .max(120)
      .refine((value) => isValidPersonName(value), {
        message: "Informe um nome real para continuar.",
      }),
    email_cliente: z.preprocess((value) => {
      if (typeof value === "string") {
        const trimmed = value.trim();
        return trimmed === "" ? undefined : trimmed;
      }
      return value;
    }, z.string().email().optional().nullable()),
    telefone_cliente: z.preprocess(
      (value) => {
        if (typeof value === "string") {
          const trimmed = value.trim();
          return trimmed === "" ? undefined : trimmed;
        }
        return value;
      },
      z
        .string()
        .trim()
        .min(10, "Informe um WhatsApp válido.")
        .max(30)
        .transform(normalizeBrazilianPhone)
        .refine(isValidBrazilianPhone, "Informe um WhatsApp válido."),
    ),
    cpf_cliente: z.preprocess((value) => {
      if (typeof value === "string") {
        const digits = value.replace(/\D/g, "");
        return digits === "" ? undefined : digits;
      }
      return value;
    }, z.string().trim().min(11).max(14).optional().nullable()),
    para_quem: z.string().trim().min(2).max(120),
    nome_receptor: z.preprocess((value) => {
      if (typeof value === "string") {
        const trimmed = value.trim();
        return trimmed === "" ? undefined : trimmed;
      }
      return value;
    }, z.string().trim().max(120).optional().nullable()),
    ocasiao: z.string().trim().min(2).max(120),
    descricao: z.string().trim().min(15).max(2000),
    genero_musical: z.string().trim().min(2).max(80),
    outro_genero: z.string().trim().max(120).optional(),
    tipo_cantor: z.enum(["feminino", "masculino"]).optional().default("feminino"),
    bot_field: z.string().trim().max(255).optional().default(""),
    form_started_at: z.preprocess((value) => {
      if (typeof value === "string") {
        const parsed = Number(value);
        return Number.isFinite(parsed) ? parsed : undefined;
      }
      return value;
    }, z.number().int().optional().nullable()),
  })
  .superRefine((data, ctx) => {
    if (data.bot_field?.trim()) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Pedido inválido.",
        path: ["bot_field"],
      });
    }

    if (data.genero_musical === "Outro" && !data.outro_genero?.trim()) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Escolha um gênero quando selecionar 'Outro'.",
        path: ["outro_genero"],
      });
    }
  })
  .transform((data) => {
    const {
      bot_field: _botField,
      form_started_at: _formStartedAt,
      nome_receptor: _nomeReceptor,
      ...rest
    } = data;
    const paraQuem = [data.para_quem.trim(), data.nome_receptor?.trim()]
      .filter(Boolean)
      .join(" — ");

    return {
      ...rest,
      para_quem: paraQuem || data.para_quem.trim(),
      genero_musical:
        data.genero_musical === "Outro" && data.outro_genero?.trim()
          ? data.outro_genero.trim()
          : data.genero_musical,
      tipo_cantor: data.tipo_cantor ?? "feminino",
      duracao_segundos: 90,
    };
  });

export const STATUS_FLOW = [
  "recebido",
  "gerando_letra",
  "letra_pronta",
  "aguardando_aprovacao_letra",
  "letra_aprovada",
  "gerando_musica",
  "previa",
  "pagamento",
  "pago",
  "musica_pronta",
  "entregue",
] as const;
export type PedidoStatus = (typeof STATUS_FLOW)[number];

export const STATUS_LABELS: Record<PedidoStatus, string> = {
  recebido: "Recebido",
  gerando_letra: "Gerando letra",
  letra_pronta: "Letra pronta",
  aguardando_aprovacao_letra: "Aguardando aprovação da letra",
  letra_aprovada: "Letra aprovada",
  gerando_musica: "Gerando prévia da música",
  previa: "Prévia pronta",
  pagamento: "Aguardando pagamento",
  pago: "Pagamento aprovado",
  musica_pronta: "Música completa liberada",
  entregue: "Entregue",
};

/**
 * Extrai o IP real do cliente considerando proxies e CDNs
 */
function getClientIp(request: Request | undefined): string {
  if (!request) return "unknown";

  // Tenta extrair do header X-Forwarded-For (Cloudflare, Vercel, etc)
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) {
    return forwarded.split(",")[0].trim();
  }

  // Fallback para CF-Connecting-IP (Cloudflare específico)
  const cloudflareIp = request.headers.get("cf-connecting-ip");
  if (cloudflareIp) {
    return cloudflareIp;
  }

  return "unknown";
}

/**
 * Verifica se há uma visita duplicada recente do mesmo fingerprint.
 * Implementa rate limiting: máx 1 visita por minuto
 */
async function isDuplicateVisit(
  fingerprint: string,
  source: string,
): Promise<{ isDuplicate: boolean; count: number }> {
  const oneMinuteAgo = new Date(Date.now() - 60 * 1000);
  const { data, error } = await supabaseAdmin
    .from("landing_cta_tracking")
    .select("id")
    .eq("browser_fingerprint", fingerprint)
    .eq("source", source)
    .gte("created_at", oneMinuteAgo.toISOString());

  if (error) {
    console.error("[tracking] Erro ao consultar duplicatas:", error);
    throw new Error("Não foi possível verificar o rastreamento da visita.");
  }

  const count = data?.length ?? 0;
  return { isDuplicate: count > 0, count };
}

/**
 * Registra a visita no Supabase para auditoria e deduplicação
 */
async function recordLandingCtaVisit(
  fingerprint: string,
  clientIp: string,
  buttonLabel: string,
  source: string,
  url: string | undefined,
): Promise<void> {
  const { error } = await supabaseAdmin.from("landing_cta_tracking").insert([
    {
      browser_fingerprint: fingerprint,
      client_ip: clientIp,
      button_label: buttonLabel,
      source,
      url: url ?? null,
      created_at: new Date().toISOString(),
    },
  ]);
  if (error) {
    console.warn("[tracking] Erro ao registrar visita:", error);
    throw new Error("Não foi possível registrar a visita.");
  }
}

export const trackLandingCta = createServerFn({ method: "POST" })
  .validator((data: unknown) =>
    z
      .object({
        buttonLabel: z.string().trim().min(1).max(120),
        source: z.string().trim().min(1).max(120),
        url: z.string().trim().max(500).url().transform((value) => {
          const parsed = new URL(value);
          return `${parsed.origin}${parsed.pathname}`;
        }).optional().nullable(),
        fingerprint: z.string().trim().min(1).max(128).optional(),
      })
      .parse(data),
  )
  .handler(async ({ data }) => {
    const request = getRequest();
    assertPublicRequest(request, { scope: "landing_cta" });

    const clientIp = getClientIp(request);
    const fingerprint = data.fingerprint || "unknown";

    // Verifica duplicata e rate limiting
    const { isDuplicate, count } = await isDuplicateVisit(fingerprint, data.source);

    if (isDuplicate) {
      console.info("[tracking] Visita duplicada detectada:", {
        fingerprint,
        source: data.source,
        ip: clientIp,
        tentativas: count,
      });

      const fraude = count >= 3;
      return {
        ok: false,
        reason: fraude ? "suspicious_activity" : "duplicate_visit",
        message: fraude 
          ? `Atividade suspeita detectada: ${count} tentativas em 60s`
          : "Visita já foi registrada recentemente. Aguarde um minuto.",
        attempts: count,
      };
    }

    // Registra a visita para auditoria
    await recordLandingCtaVisit(fingerprint, clientIp, data.buttonLabel, data.source, data.url ?? undefined);

    return { ok: true, reason: "tracked" as const };
  });

export const sendOrder = createServerFn({ method: "POST" })
  .validator((data: unknown) => {
    try {
      console.log("[sendOrder.validator] Validando dados:", { hasData: Boolean(data) });
      const validated = OrderSchema.parse(data);
      console.log("[sendOrder.validator] Dados validados com sucesso");
      return validated;
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      console.error("[sendOrder.validator] Erro de validação:", msg, error);
      throw error;
    }
  })
  .handler(async ({ data }) => {
    const request = getRequest();
    assertPublicRequest(request, { scope: "order_submission" });

    try {
      console.log("[sendOrder.handler] Iniciando criação de pedido...", {
        nome: data.nome_cliente,
        telefone: data.telefone_cliente?.substring(0, 3) + "***",
      });

      const pedidoData: PedidoEntrada = data;
      const pedido = await criarPedido(pedidoData);
      console.log("[sendOrder.handler] Pedido criado com ID:", pedido.id);

      console.log("[sendOrder.handler] Gerando letra...");
      const pedidoComLetra = await gerarLetraPedido(pedido.id, pedidoData);
      console.log("[sendOrder.handler] Letra gerada com sucesso");

      return {
        ok: true,
        id: pedido.id,
        token: generateOrderAccessToken(pedido.id),
        letra_gerada: pedidoComLetra.letra_gerada,
        status: pedidoComLetra.status,
      };
    } catch (error) {
      const mensagem = error instanceof Error ? error.message : String(error);
      console.error("[sendOrder.handler] ERRO FATAL:", mensagem, error);
      throw new Error(`Erro ao criar sua música: ${mensagem}`);
    }
  });

export const approveLyric = createServerFn({ method: "POST" })
  .validator((data: unknown) =>
    z.object({ id: orderIdSchema, token: z.string().optional() }).parse(data),
  )
  .handler(async ({ data }) => {
    validateOrderAccess(data.id, data.token);
    const approvedOrder = await marcarLetraAprovada(data.id);

    try {
      return await gerarMusicaPreview(data.id);
    } catch (error) {
      console.error("Falha ao iniciar geração de prévia após aprovação da letra:", error);
      return approvedOrder;
    }
  });

export const requestLyricRevision = createServerFn({ method: "POST" })
  .validator((data: unknown) =>
    z
      .object({
        id: orderIdSchema,
        token: z.string().optional(),
        feedback: z
          .string()
          .trim()
          .max(1000)
          .optional()
          .transform((value) => value ?? ""),
      })
      .parse(data),
  )
  .handler(async ({ data }) => {
    validateOrderAccess(data.id, data.token);
    return refazerLetraPedido(data.id, data.feedback);
  });

export const updateCheckoutCustomerInfo = createServerFn({ method: "POST" })
  .validator((data: unknown) =>
    z
      .object({
        id: orderIdSchema,
        token: z.string().optional(),
        email_cliente: z.string().trim().email().optional().nullable(),
        telefone_cliente: z.string().trim().max(30).optional().nullable(),
        cpf_cliente: z.string().trim().max(14).optional().nullable(),
      })
      .parse(data),
  )
  .handler(async ({ data }) => {
    validateOrderAccess(data.id, data.token);
    return atualizarDadosClientePedido(data.id, {
      email_cliente: data.email_cliente,
      telefone_cliente: data.telefone_cliente,
      cpf_cliente: data.cpf_cliente,
    });
  });

export const createStripeCheckout = createServerFn({ method: "POST" })
  .validator((data: unknown) =>
    z
      .object({
        id: orderIdSchema,
        token: z.string().optional(),
        secondVersion: z.boolean().optional(),
        paymentMethod: z.enum(["card", "pix"]).default("card"),
      })
      .parse(data),
  )
  .handler(async ({ data }) => {
    validateOrderAccess(data.id, data.token);
    return criarCheckoutStripe(data.id, data.secondVersion ?? false, data.paymentMethod);
  });

export const createStripePaymentIntent = createServerFn({ method: "POST" })
  .validator((data: unknown) =>
    z
      .object({
        id: orderIdSchema,
        token: z.string().optional(),
        secondVersion: z.boolean().optional(),
      })
      .parse(data),
  )
  .handler(async ({ data }) => {
    validateOrderAccess(data.id, data.token);
    return criarPaymentIntentStripe(data.id, data.secondVersion ?? false);
  });

export const getOrderStatus = createServerFn({ method: "POST" })
  .validator((data: unknown) =>
    z.object({ id: orderIdSchema, token: z.string().optional() }).parse(data),
  )
  .handler(async ({ data }) => {
    validateOrderAccess(data.id, data.token);

    const { data: row, error } = await supabaseAdmin
      .from("pedidos")
      .select(
        "id, nome_cliente, email_cliente, telefone_cliente, cpf_cliente, genero_musical, duracao_segundos, descricao, para_quem, ocasiao, letra_refazer_contador, letra_aprovada, letra_gerada, roteiro_ia, status, url_previa, url_previa_segunda_versao, url_musica, url_musica_segunda_versao, segunda_versao, pix_qr_code, pix_fixado, valor_pix, pago_em, stripe_checkout_url, stripe_session_id, stripe_payment_intent_id, stripe_payment_status, created_at, status_atualizado_em",
      )
      .eq("id", data.id)
      .maybeSingle();

    if (error) throw new Error(error.message);
    if (!row) throw new Error("Pedido não encontrado.");
    const basePriceCents = await getOrderPriceBase(row);
    return { ...row, basePriceCents } as typeof row & {
      id: string;
      nome_cliente: string;
      email_cliente: string;
      telefone_cliente: string;
      cpf_cliente: string | null;
      genero_musical: string;
      duracao_segundos: number;
      descricao: string;
      status: PedidoStatus;
      letra_gerada: string | null;
      roteiro_ia: string | null;
      url_previa: string | null;
      url_previa_segunda_versao: string | null;
      url_musica: string | null;
      url_musica_segunda_versao: string | null;
      segunda_versao: boolean;
      pix_qr_code: string | null;
      pix_fixado: boolean;
      valor_pix: string | null;
      pago_em: string | null;
      stripe_checkout_url: string | null;
      stripe_session_id: string | null;
      stripe_payment_intent_id: string | null;
      stripe_payment_status: string | null;
      created_at: string;
      status_atualizado_em: string;
      basePriceCents: number;
    };
  });

export const getOrdersByPhone = createServerFn({ method: "POST" })
  .validator((data: unknown) =>
    z
      .object({
        telefone_cliente: phoneLookupSchema,
      })
      .parse(data),
  )
  .handler(async ({ data }) => {
    const telefoneCliente = phoneLookupSchema.parse(data.telefone_cliente);
    assertPublicRequest(getRequest(), { scope: "order_lookup" });

    const { data: orders, error } = await supabaseAdmin.rpc("find_orders_by_whatsapp", {
      p_phone_digits: telefoneCliente,
    });

    if (error) throw new Error(error.message);
    if (!orders?.length) return [];

    const audioFields = [
      "url_previa",
      "url_previa_segunda_versao",
      "url_musica",
      "url_musica_segunda_versao",
    ] as const;
    const rpcIncludesAudioFields = orders.every((order) =>
      audioFields.every((field) => Object.prototype.hasOwnProperty.call(order, field)),
    );

    if (rpcIncludesAudioFields) return orders;

    const { data: audioRows, error: audioError } = await supabaseAdmin
      .from("pedidos")
      .select("id, url_previa, url_previa_segunda_versao, url_musica, url_musica_segunda_versao")
      .in(
        "id",
        orders.map((order) => order.id),
      );

    if (audioError) throw new Error(audioError.message);

    const audioByOrderId = new Map((audioRows ?? []).map((row) => [row.id, row]));
    return orders.map((order) => {
      const audio = audioByOrderId.get(order.id);
      return {
        ...order,
        url_previa: audio?.url_previa ?? order.url_previa ?? null,
        url_previa_segunda_versao:
          audio?.url_previa_segunda_versao ?? order.url_previa_segunda_versao ?? null,
        url_musica: audio?.url_musica ?? order.url_musica ?? null,
        url_musica_segunda_versao:
          audio?.url_musica_segunda_versao ?? order.url_musica_segunda_versao ?? null,
      };
    });
  });

export const getOrderStatusHistory = createServerFn({ method: "POST" })
  .validator((data: unknown) =>
    z.object({ id: orderIdSchema, token: z.string().optional() }).parse(data),
  )
  .handler(async ({ data }) => {
    validateOrderAccess(data.id, data.token);

    const { data: rows, error } = await supabaseAdmin
      .from("status_history")
      .select("*")
      .eq("pedido_id", data.id)
      .order("criado_em", { ascending: false });

    if (error) throw new Error(error.message);
    return rows as Array<{
      id: string;
      pedido_id: string;
      status_anterior: string | null;
      status_novo: string;
      admin_user: string | null;
      mensagem_whatsapp: string | null;
      criado_em: string;
    }>;
  });
