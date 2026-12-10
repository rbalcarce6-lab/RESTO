import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";

type SB = ReturnType<typeof createClient>;

type MpPayment = {
  id: string | number;
  status: string;
  external_reference?: string | null;
  transaction_amount?: number | string;
  currency_id?: string;
  metadata?: Record<string, unknown>;
};

type PaymentRow = {
  id: string;
  local_id: string;
  session_id: string;
  method: string;
  provider: string;
  status: string;
  amount_cents: number;
  provider_ref: string | null;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });

function parseSignature(header: string) {
  const parts: Record<string, string> = {};
  for (const chunk of header.split(",")) {
    const i = chunk.indexOf("=");
    if (i > 0) parts[chunk.slice(0, i).trim()] = chunk.slice(i + 1).trim();
  }
  return parts;
}

async function hmacHex(secret: string, message: string) {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(message));
  return Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function safeEqual(a: string, b: string) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function verifySignature(req: Request, secret: string, dataId: string) {
  const header = req.headers.get("x-signature") || "";
  const requestId = req.headers.get("x-request-id") || "";
  const { ts, v1 } = parseSignature(header);
  if (!ts || !v1 || !requestId || !dataId) return false;

  const manifest = `id:${String(dataId).toLowerCase()};request-id:${requestId};ts:${ts};`;
  const expected = await hmacHex(secret, manifest);
  return safeEqual(expected, v1.toLowerCase());
}

async function fetchPayment(token: string, id: string) {
  const res = await fetch(`https://api.mercadopago.com/v1/payments/${encodeURIComponent(id)}`, {
    headers: { "Authorization": `Bearer ${token}` },
  });
  if (!res.ok) {
    console.error("Mercado Pago payment fetch error", res.status, await res.text().catch(() => ""));
    return null;
  }
  return await res.json() as MpPayment;
}

async function processPayment(sb: SB, mpPayment: MpPayment) {
  const ref = String(
    mpPayment.external_reference ||
      (mpPayment.metadata?.payment_id as string | undefined) ||
      "",
  );
  if (!UUID.test(ref)) {
    console.warn("Pago sin external_reference válido", mpPayment.id);
    return { retry: false };
  }

  const { data, error } = await sb
    .from("payments")
    .select("id, local_id, session_id, method, provider, status, amount_cents, provider_ref")
    .eq("id", ref)
    .single();

  if (error || !data) {
    console.error("Pago local no encontrado", ref, error);
    return { retry: false };
  }

  const payment = data as PaymentRow;
  if (payment.provider !== "mercadopago" || payment.method !== "mp") {
    console.warn("El pago local no es de Mercado Pago", payment.id);
    return { retry: false };
  }

  const status = String(mpPayment.status || "").toLowerCase();

  if (status === "approved") {
    const { data: local } = await sb
      .from("locals")
      .select("currency")
      .eq("id", payment.local_id)
      .single();

    const currency = (local as { currency?: string } | null)?.currency || "ARS";
    const expectedCents = Math.round(Number(payment.amount_cents));
    const paidCents = Math.round(Number(mpPayment.transaction_amount) * 100);

    if (!Number.isFinite(paidCents) || paidCents !== expectedCents) {
      console.error("Importe de Mercado Pago no coincide", {
        payment: payment.id,
        expectedCents,
        paidCents,
        mpPayment: mpPayment.id,
      });
      return { retry: false };
    }

    if ((mpPayment.currency_id || "ARS") !== currency) {
      console.error("Moneda de Mercado Pago no coincide", {
        payment: payment.id,
        expected: currency,
        received: mpPayment.currency_id,
      });
      return { retry: false };
    }

    const { error: rpcError } = await sb.rpc("reconcile_mp_payment", {
      p_payment: payment.id,
      p_status: "paid",
      p_ref: String(mpPayment.id),
    });
    if (rpcError) {
      console.error("reconcile_mp_payment paid", rpcError);
      return { retry: true };
    }
    return { retry: false };
  }

  if (status === "rejected" || status === "cancelled") {
    const { error: rpcError } = await sb.rpc("reconcile_mp_payment", {
      p_payment: payment.id,
      p_status: "failed",
      p_ref: String(mpPayment.id),
    });
    if (rpcError) {
      console.error("reconcile_mp_payment failed", rpcError);
      return { retry: true };
    }
    return { retry: false };
  }

  if (status === "refunded" || status === "charged_back") {
    const { error: rpcError } = await sb.rpc("reconcile_mp_payment", {
      p_payment: payment.id,
      p_status: "refunded",
      p_ref: String(mpPayment.id),
    });
    if (rpcError) {
      console.error("reconcile_mp_payment refunded", rpcError);
      return { retry: true };
    }
    return { retry: false };
  }

  // pending / in_process / authorized / in_mediation: todavía no hay nada que hacer.
  return { retry: false };
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ error: "Método no permitido." }, 405);

  const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
  const mpToken = Deno.env.get("MP_ACCESS_TOKEN") || "";
  const webhookSecret = Deno.env.get("MP_WEBHOOK_SECRET") || "";
  const allowUnsigned = Deno.env.get("MP_ALLOW_UNSIGNED") === "true";

  if (!supabaseUrl || !serviceKey || !mpToken) {
    console.error("Falta configuración de Supabase o Mercado Pago");
    return json({ error: "Configuración incompleta." }, 500);
  }
  if (!webhookSecret && !allowUnsigned) {
    console.error("Falta MP_WEBHOOK_SECRET");
    return json({ error: "Webhook sin secreto configurado." }, 500);
  }

  const url = new URL(req.url);
  const body = await req.json().catch(() => null) as
    | { type?: string; action?: string; data?: { id?: string | number } }
    | null;

  const type = String(
    body?.type || url.searchParams.get("type") || url.searchParams.get("topic") || "",
  ).toLowerCase();
  const dataId = String(
    url.searchParams.get("data.id") ||
      url.searchParams.get("id") ||
      body?.data?.id ||
      "",
  );

  if (!type || !dataId) return json({ error: "Notificación incompleta." }, 400);
  if (type !== "payment" && type !== "merchant_order") {
    return json({ ok: true, ignored: type }, 200);
  }

  if (!allowUnsigned) {
    const valid = await verifySignature(req, webhookSecret, dataId);
    if (!valid) {
      console.warn("Firma de webhook inválida", { type, dataId });
      return json({ error: "Firma inválida." }, 401);
    }
  } else {
    console.warn("MP_ALLOW_UNSIGNED=true: no usar en producción");
  }

  const sb = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } });
  let retry = false;

  if (type === "payment") {
    const mpPayment = await fetchPayment(mpToken, dataId);
    if (!mpPayment) return json({ error: "No se pudo consultar el pago." }, 500);
    retry = (await processPayment(sb, mpPayment)).retry;
  } else {
    const res = await fetch(
      `https://api.mercadopago.com/merchant_orders/${encodeURIComponent(dataId)}`,
      { headers: { "Authorization": `Bearer ${mpToken}` } },
    );
    if (!res.ok) {
      console.error("Mercado Pago merchant order error", res.status, await res.text().catch(() => ""));
      return json({ error: "No se pudo consultar la orden." }, 500);
    }

    const order = await res.json() as {
      external_reference?: string;
      payments?: Array<{ id: string | number }>;
    };

    for (const item of order.payments || []) {
      const mpPayment = await fetchPayment(mpToken, String(item.id));
      if (!mpPayment) {
        retry = true;
        continue;
      }
      if (!mpPayment.external_reference && order.external_reference) {
        mpPayment.external_reference = order.external_reference;
      }
      if ((await processPayment(sb, mpPayment)).retry) retry = true;
    }
  }

  return json({ ok: true }, retry ? 500 : 200);
});
