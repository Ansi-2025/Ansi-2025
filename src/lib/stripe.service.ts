import Stripe from "stripe";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import type { Database } from "@/integrations/supabase/types";
import { notifyPedidoTelegram } from "@/lib/telegram.service";
import { generateOrderAccessToken } from "@/lib/order-access.server";
import { getMusicPriceCents } from "@/lib/pricing";
import { getOrderBasePriceCents } from "@/lib/stripe-pricing.server";

type PedidoStatus = Database["public"]["Enums"]["pedido_status"];

const STRIPE_SECRET_KEY = process.env.STRIPE_SECRET_KEY;
const STRIPE_WEBHOOK_SECRET = process.env.STRIPE_WEBHOOK_SECRET;
const STRIPE_APP_URL = process.env.STRIPE_APP_URL ?? process.env.APP_URL;
const STRIPE_ITEM_TITLE = process.env.STRIPE_ITEM_TITLE ?? "Canção de Fé Exclusiva";
function isStripeMarkedAsPaid(status?: string | null) {
  return ["paid", "succeeded", "complete"].includes(String(status ?? "").toLowerCase());
}

if (!STRIPE_SECRET_KEY) {
  console.error("STRIPE_SECRET_KEY is not configured.");
}

if (!STRIPE_APP_URL) {
  console.error("STRIPE_APP_URL is not configured.");
}

function getStripeClient() {
  if (!STRIPE_SECRET_KEY) {
    return null;
  }

  return new Stripe(STRIPE_SECRET_KEY, {
    apiVersion: "2026-07-29.dahlia",
  });
}

const stripe = getStripeClient();

export async function getOrderPriceBase(order: Parameters<typeof getOrderBasePriceCents>[1]) {
  if (!["previa", "pagamento"].includes(order.status) ||
      (!order.stripe_session_id && !order.stripe_payment_intent_id && !order.stripe_checkout_url)) {
    return getMusicPriceCents();
  }
  const stripeClient = getStripeClient();
  if (!stripeClient) throw new Error("STRIPE_SECRET_KEY não configurado.");
  return getOrderBasePriceCents(stripeClient, order);
}

function getSuccessUrl(orderId: string) {
  if (!STRIPE_APP_URL) {
    throw new Error("STRIPE_APP_URL não configurado.");
  }
  return `${STRIPE_APP_URL}/acompanhar?id=${encodeURIComponent(orderId)}&token=${generateOrderAccessToken(orderId)}&session_id={CHECKOUT_SESSION_ID}`;
}

function getCancelUrl(orderId: string) {
  if (!STRIPE_APP_URL) {
    throw new Error("STRIPE_APP_URL não configurado.");
  }
  return `${STRIPE_APP_URL}/acompanhar?id=${encodeURIComponent(orderId)}&token=${generateOrderAccessToken(orderId)}`;
}

export async function criarCheckoutStripe(
  pedidoId: string,
  secondVersion = false,
  paymentMethod: "card" | "pix" = "card",
) {
  const stripeClient = getStripeClient();
  if (!stripeClient) {
    throw new Error("STRIPE_SECRET_KEY não configurado. Configure a variável de ambiente STRIPE_SECRET_KEY.");
  }

  const { data: pedido, error } = await supabaseAdmin
    .from("pedidos")
    .select(
      "id, nome_cliente, email_cliente, telefone_cliente, genero_musical, descricao, para_quem, ocasiao, status, url_previa, stripe_checkout_url, stripe_session_id, stripe_payment_intent_id, stripe_payment_status, segunda_versao",
    )
    .eq("id", pedidoId)
    .maybeSingle();

  if (error) {
    throw new Error(`Falha ao buscar pedido: ${error.message}`);
  }

  if (!pedido) {
    throw new Error("Pedido não encontrado.");
  }

  const canCheckout =
    ["previa", "pagamento"].includes(pedido.status as string) ||
    (["letra_aprovada", "gerando_musica"].includes(pedido.status as string) && Boolean(pedido.url_previa));
  if (!canCheckout) {
    throw new Error("O pedido precisa ter a prévia pronta antes de criar o checkout.");
  }

  if (!STRIPE_SECRET_KEY) {
    throw new Error("STRIPE_SECRET_KEY não configurado. Configure a variável de ambiente STRIPE_SECRET_KEY.");
  }

  if (!STRIPE_APP_URL) {
    throw new Error("STRIPE_APP_URL não configurado. Configure a URL pública do app em STRIPE_APP_URL.");
  }

  const totalAmount = getMusicPriceCents(secondVersion, await getOrderBasePriceCents(stripeClient, pedido));

  if (pedido.status === "pagamento" && pedido.stripe_checkout_url && pedido.stripe_session_id?.startsWith("cs_")) {
    const existing = await stripeClient.checkout.sessions.retrieve(pedido.stripe_session_id);
    if (existing.payment_status === "paid") {
      throw new Error("Este checkout já foi pago. Aguarde a confirmação do pagamento.");
    }
    if (
      existing.status === "complete" &&
      existing.payment_status !== "paid"
    ) {
      throw new Error(
        "Seu pagamento está aguardando confirmação. Aguarde antes de iniciar outro checkout.",
      );
    }
    if (existing.status === "open") {
      if (
        existing.amount_total === totalAmount &&
        (existing.metadata?.segunda_versao === "true") === secondVersion &&
        existing.metadata?.checkout_payment_method === paymentMethod &&
        existing.payment_method_types.length === 1 &&
        existing.payment_method_types[0] === paymentMethod
      ) {
        return {
          checkoutUrl: pedido.stripe_checkout_url,
          sessionId: pedido.stripe_session_id,
          status: pedido.status,
        };
      }

      await stripeClient.checkout.sessions.expire(existing.id);
    }
  }

  const session = await stripeClient.checkout.sessions.create({
    payment_method_types: [paymentMethod],
    mode: "payment",
    line_items: [
      {
        price_data: {
          currency: "brl",
          product_data: {
            name: `${STRIPE_ITEM_TITLE}${secondVersion ? " + Segunda versão" : ""} - ${pedido.nome_cliente ?? "Cliente"}`,
          },
          unit_amount: totalAmount,
        },
        quantity: 1,
      },
    ],
    customer_email: pedido.email_cliente ?? undefined,
    metadata: {
      pedido_id: pedidoId,
      origem: "Canção de Fé",
      segunda_versao: String(secondVersion),
      checkout_payment_method: paymentMethod,
    },
    success_url: getSuccessUrl(pedidoId),
    cancel_url: getCancelUrl(pedidoId),
    locale: "pt-BR",
  });

  const checkoutUrl = session.url;
  const sessionId = session.id;
  const paymentIntentId = typeof session.payment_intent === "string" ? session.payment_intent : session.payment_intent?.id ?? null;

  if (!checkoutUrl) {
    throw new Error("Resposta inválida do Stripe: checkout URL ausente.");
  }

  const agora = new Date().toISOString();

  const { data: updatedPedido, error: updateError } = await supabaseAdmin
    .from("pedidos")
    .update({
      stripe_checkout_url: checkoutUrl,
      stripe_session_id: sessionId,
      stripe_payment_intent_id: paymentIntentId,
      stripe_payment_status: session.payment_status ?? "open",
      segunda_versao: secondVersion,
      status: "pagamento",
      status_atualizado_em: agora,
    })
    .eq("id", pedidoId)
    .select("*")
    .single();

  if (updateError || !updatedPedido) {
    throw new Error(`Falha ao salvar checkout do pedido: ${updateError?.message ?? "pedido não encontrado"}`);
  }

  await supabaseAdmin.from("status_history").insert({
    pedido_id: pedidoId,
    status_anterior: pedido.status,
    status_novo: "pagamento",
    mensagem_whatsapp: "Checkout Stripe criado e aguardando pagamento",
    criado_em: agora,
  });

  const totalValue = totalAmount / 100;
  await notifyPedidoTelegram(
    {
      id: updatedPedido.id,
      nome_cliente: updatedPedido.nome_cliente,
      telefone_cliente: updatedPedido.telefone_cliente,
      email_cliente: updatedPedido.email_cliente,
      para_quem: updatedPedido.para_quem,
      ocasiao: updatedPedido.ocasiao,
      descricao: updatedPedido.descricao,
      status: "pagamento",
    },
    "Aguardando pagamento",
    [
      `Código do pedido: ${updatedPedido.id}`,
      `Cliente: ${updatedPedido.nome_cliente}`,
      `Valor: R$ ${totalValue.toFixed(2).replace(".", ",")}`,
      `Método: Stripe`,
      "Aguardando confirmação do pagamento pelo Stripe.",
    ].join("\n"),
  );

  return {
    checkoutUrl,
    sessionId,
    status: updatedPedido.status,
  };
}

export async function criarPaymentIntentStripe(pedidoId: string, secondVersion = false) {
  const stripeClient = getStripeClient();
  if (!stripeClient) {
    throw new Error("STRIPE_SECRET_KEY não configurado. Configure a variável de ambiente STRIPE_SECRET_KEY.");
  }

  const { data: pedido, error } = await supabaseAdmin
    .from("pedidos")
    .select(
      "id, nome_cliente, email_cliente, telefone_cliente, genero_musical, descricao, para_quem, ocasiao, status, stripe_checkout_url, stripe_session_id, stripe_payment_intent_id, stripe_payment_status, segunda_versao",
    )
    .eq("id", pedidoId)
    .maybeSingle();

  if (error) {
    throw new Error(`Falha ao buscar pedido: ${error.message}`);
  }

  if (!pedido) {
    throw new Error("Pedido não encontrado.");
  }

  if (!["previa", "pagamento"].includes(pedido.status as string)) {
    throw new Error("O pedido precisa ter a prévia pronta antes de criar o checkout.");
  }

  if (!STRIPE_SECRET_KEY) {
    throw new Error("STRIPE_SECRET_KEY não configurado. Configure a variável de ambiente STRIPE_SECRET_KEY.");
  }

  if (!STRIPE_APP_URL) {
    throw new Error("STRIPE_APP_URL não configurado. Configure a URL pública do app em STRIPE_APP_URL.");
  }

  const totalAmount = getMusicPriceCents(secondVersion, await getOrderBasePriceCents(stripeClient, pedido));
  const description = `${STRIPE_ITEM_TITLE}${secondVersion ? ' + Segunda versão' : ''} - ${pedido.nome_cliente ?? 'Cliente'}`;

  const paymentIntent = await stripeClient.paymentIntents.create({
    amount: totalAmount,
    currency: "brl",
    payment_method_types: ["card"],
    metadata: {
      pedido_id: pedidoId,
      origem: "Canção de Fé",
      segunda_versao: String(secondVersion),
    },
    description,
    receipt_email: pedido.email_cliente ?? undefined,
  });

  if (!paymentIntent.client_secret) {
    throw new Error("Não foi possível criar o pagamento no Stripe.");
  }

  const agora = new Date().toISOString();
  const { data: updatedPedido, error: updateError } = await supabaseAdmin
    .from("pedidos")
    .update({
      stripe_session_id: pedido.stripe_session_id ?? paymentIntent.id,
      stripe_payment_intent_id: paymentIntent.id,
      stripe_payment_status: paymentIntent.status,
      segunda_versao: secondVersion,
      status: "pagamento",
      status_atualizado_em: agora,
    })
    .eq("id", pedidoId)
    .select("*")
    .single();

  if (updateError || !updatedPedido) {
    throw new Error(`Falha ao salvar payment intent do pedido: ${updateError?.message ?? "pedido não encontrado"}`);
  }

  await supabaseAdmin.from("status_history").insert({
    pedido_id: pedidoId,
    status_anterior: pedido.status,
    status_novo: "pagamento",
    mensagem_whatsapp: "Pagamento Stripe criado e aguardando confirmação",
    criado_em: agora,
  });

  const totalValue = totalAmount / 100;
  await notifyPedidoTelegram(
    {
      id: updatedPedido.id,
      nome_cliente: updatedPedido.nome_cliente,
      telefone_cliente: updatedPedido.telefone_cliente,
      email_cliente: updatedPedido.email_cliente,
      para_quem: updatedPedido.para_quem,
      ocasiao: updatedPedido.ocasiao,
      descricao: updatedPedido.descricao,
      status: "pagamento",
    },
    "Aguardando pagamento",
    [
      `Código do pedido: ${updatedPedido.id}`,
      `Cliente: ${updatedPedido.nome_cliente}`,
      `Valor: R$ ${totalValue.toFixed(2).replace(".", ",")}`,
      `Método: Stripe`,
      "Aguardando confirmação do pagamento pelo Stripe.",
    ].join("\n"),
  );

  return {
    clientSecret: paymentIntent.client_secret,
    amount: totalAmount,
    currency: "brl",
    paymentIntentId: paymentIntent.id,
  };
}

export async function handleStripeWebhook(request: Request) {
  const stripeClient = getStripeClient();
  if (!stripeClient) {
    console.error("STRIPE_SECRET_KEY is not configured.");
    return new Response(JSON.stringify({ error: "Webhook secret not configured" }), {
      status: 500,
      headers: { "content-type": "application/json" },
    });
  }

  if (request.method === "GET") {
    return new Response("ok", { status: 200 });
  }

  if (request.method !== "POST") {
    return new Response(JSON.stringify({ error: "Method not allowed" }), {
      status: 405,
      headers: { "content-type": "application/json" },
    });
  }

  const payload = await request.text();
  const signature = request.headers.get("stripe-signature") ?? "";

  if (!STRIPE_WEBHOOK_SECRET) {
    console.error("STRIPE_WEBHOOK_SECRET is not configured.");
    return new Response(JSON.stringify({ error: "Webhook secret not configured" }), {
      status: 500,
      headers: { "content-type": "application/json" },
    });
  }

  let event: Stripe.Event;
  try {
    event = stripeClient.webhooks.constructEvent(payload, signature, STRIPE_WEBHOOK_SECRET);
  } catch (error) {
    console.error("Stripe webhook signature verification failed:", error);
    return new Response(JSON.stringify({ error: "Invalid webhook signature" }), {
      status: 400,
      headers: { "content-type": "application/json" },
    });
  }

  const object = event.data.object as Stripe.Checkout.Session | Stripe.PaymentIntent;
  const paymentStatus = "payment_status" in object
    ? String(object.payment_status ?? "").toLowerCase()
    : "status" in object
      ? String(object.status ?? "").toLowerCase()
      : "";
  const metadata = "metadata" in object ? object.metadata : undefined;
  const pedidoId = metadata?.pedido_id ? String(metadata.pedido_id) : "";
  const requestedSecondVersion = String(metadata?.segunda_versao ?? "").toLowerCase() === "true";
  const sessionId = event.type.startsWith("checkout.session.") && "id" in object ? object.id : undefined;
  const paymentIntentId = "payment_intent" in object && typeof object.payment_intent === "string"
    ? object.payment_intent
    : event.type.startsWith("payment_intent.") && "id" in object && object.id
      ? object.id
      : undefined;
  const isSuccessfulPayment =
    event.type === "checkout.session.completed" ||
    event.type === "checkout.session.async_payment_succeeded" ||
    event.type === "payment_intent.succeeded";
  const isFailedOrExpiredPayment =
    event.type === "checkout.session.expired" ||
    event.type === "checkout.session.async_payment_failed" ||
    event.type === "payment_intent.payment_failed" ||
    ["failed", "canceled", "incomplete", "expired"].includes(paymentStatus);

  let resolvedPedidoId = pedidoId;

  if (!resolvedPedidoId && (sessionId || paymentIntentId)) {
    const lookupCandidates: Array<["stripe_session_id" | "stripe_payment_intent_id", string]> = [];

    if (sessionId) {
      lookupCandidates.push(["stripe_session_id", sessionId]);
    }

    if (paymentIntentId) {
      lookupCandidates.push(["stripe_payment_intent_id", paymentIntentId]);
    }

    for (const [field, value] of lookupCandidates) {
      const { data: matchingPedido, error: lookupError } = await supabaseAdmin
        .from("pedidos")
        .select("id")
        .eq(field, value)
        .maybeSingle();

      if (lookupError) {
        throw new Error(`Falha ao localizar pedido por ${field}: ${lookupError.message}`);
      }

      if (matchingPedido) {
        resolvedPedidoId = matchingPedido.id;
        break;
      }
    }
  }

  if (!resolvedPedidoId) {
    console.warn("Stripe webhook missing pedido_id metadata and no Stripe session/payment intent match", {
      eventType: event.type,
      sessionId,
      paymentIntentId,
    });
    return new Response(JSON.stringify({ ok: true, message: "Missing pedido_id" }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }

  try {
    const { data: pedido, error: pedidoError } = await supabaseAdmin
      .from("pedidos")
      .select(
        "id, nome_cliente, status, stripe_payment_status, stripe_session_id, stripe_payment_intent_id, url_previa, url_previa_segunda_versao, url_musica, url_musica_segunda_versao, segunda_versao, para_quem, ocasiao",
      )
      .eq("id", resolvedPedidoId)
      .maybeSingle();

    if (pedidoError) {
      throw new Error(`Falha ao buscar pedido: ${pedidoError.message}`);
    }

    if (!pedido) {
      console.warn("Stripe webhook did not find order", resolvedPedidoId);
      return new Response(JSON.stringify({ ok: true, message: "No matching order found" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }

    let novoStatus: PedidoStatus = pedido.status;
    const updates = {
      stripe_payment_status: paymentStatus || pedido.stripe_payment_status,
      stripe_session_id: sessionId ?? pedido.stripe_session_id,
      stripe_payment_intent_id: paymentIntentId ?? pedido.stripe_payment_intent_id,
    } as any;

    if (
      isSuccessfulPayment &&
      (isStripeMarkedAsPaid(paymentStatus) ||
        event.type === "payment_intent.succeeded" ||
        event.type === "checkout.session.async_payment_succeeded")
    ) {
      const shouldReleaseSecondVersion = Boolean(
        (metadata?.segunda_versao === undefined ? pedido.segunda_versao : requestedSecondVersion) &&
        pedido.url_previa_segunda_versao,
      );
      const releasedPrimaryTrack = pedido.url_previa ?? pedido.url_musica;

      updates.status = releasedPrimaryTrack ? "musica_pronta" : "pago";
      updates.pago_em = new Date().toISOString();
      updates.status_atualizado_em = new Date().toISOString();
      updates.segunda_versao = shouldReleaseSecondVersion;

      if (releasedPrimaryTrack) {
        updates.url_musica = releasedPrimaryTrack;
        updates.url_musica_segunda_versao = shouldReleaseSecondVersion
          ? pedido.url_previa_segunda_versao ?? pedido.url_musica_segunda_versao
          : null;
      }

      novoStatus = updates.status as PedidoStatus;
    } else if (isFailedOrExpiredPayment) {
      updates.status = (pedido.status === "entregue" ? pedido.status : "previa") as any;
      updates.status_atualizado_em = new Date().toISOString();
      novoStatus = updates.status as PedidoStatus;
    }

    const { error: updateError } = await supabaseAdmin
      .from("pedidos")
      .update(updates)
      .eq("id", pedido.id);

    if (updateError) {
      throw new Error(`Falha ao atualizar pedido: ${updateError.message}`);
    }

    if (pedido.status !== novoStatus) {
      await supabaseAdmin.from("status_history").insert({
        pedido_id: pedido.id,
        status_anterior: pedido.status,
        status_novo: novoStatus,
        mensagem_whatsapp:
          novoStatus === "musica_pronta"
            ? "Pagamento confirmado via Stripe. Música completa liberada automaticamente."
            : novoStatus === "pago"
              ? "Pagamento confirmado via Stripe. Aguardando finalização da liberação da música."
              : "Status do pedido atualizado pelo webhook da Stripe.",
        criado_em: new Date().toISOString(),
      });
    }

    return new Response(JSON.stringify({ ok: true, message: "Payment processed" }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  } catch (error) {
    console.error("Stripe webhook error:", error);
    return new Response(JSON.stringify({ error: "Failed to process webhook" }), {
      status: 500,
      headers: { "content-type": "application/json" },
    });
  }
}
