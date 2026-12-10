import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Cache-Control": "no-store",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, "Content-Type": "application/json; charset=utf-8" },
  });

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

type Payment = {
  id: string;
  local_id: string;
  session_id: string;
  method: string;
  provider: string;
  status: string;
  amount_cents: number;
  checkout_url: string | null;
  external_id: string | null;
};

type LocalMini = {
  name: string;
  slug: string;
  online_payments: boolean;
  currency: string;
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "Método no permitido." }, 405);

  const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
  const mpToken = Deno.env.get("MP_ACCESS_TOKEN") || "";
  const siteUrl = (Deno.env.get("SITE_URL") || "").replace(/\/+$/, "");
  const sandbox = Deno.env.get("MP_SANDBOX") === "true";

  if (!supabaseUrl || !serviceKey) return json({ error: "Falta configuración de Supabase." }, 500);
  if (!mpToken) return json({ error: "Falta configurar MP_ACCESS_TOKEN en Supabase." }, 500);
  if (!siteUrl) return json({ error: "Falta configurar SITE_URL en Supabase." }, 500);

  let body: { payment_id?: string; token?: string };
  try {
    body = await req.json();
  } catch {
    return json({ error: "Pedido inválido." }, 400);
  }

  const paymentId = String(body.payment_id || "");
  const tableToken = String(body.token || "");
  if (!UUID.test(paymentId) || !UUID.test(tableToken)) {
    return json({ error: "Datos de pago inválidos." }, 400);
  }

  const sb = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } });

  const { data: payment, error: payErr } = await sb
    .from("payments")
    .select("id, local_id, session_id, method, provider, status, amount_cents, checkout_url, external_id")
    .eq("id", paymentId)
    .single<Payment>();

  if (payErr || !payment) return json({ error: "Pago no encontrado." }, 404);
  if (payment.method !== "mp" || payment.provider !== "mercadopago") {
    return json({ error: "Ese pago no es online." }, 400);
  }
  if (payment.status === "paid") return json({ error: "El pago ya está confirmado." }, 409);
  if (payment.status !== "pending") return json({ error: "El pago ya no está pendiente." }, 409);

  const { data: session, error: sesErr } = await sb
    .from("table_sessions")
    .select("id, token, status, table_id, locals(name, slug, online_payments, currency), tables(number)")
    .eq("id", payment.session_id)
    .single<{
      id: string;
      token: string;
      status: string;
      table_id: string;
      locals: LocalMini | LocalMini[] | null;
      tables: { number: number } | { number: number }[] | null;
    }>();

  if (sesErr || !session) return json({ error: "Mesa no encontrada." }, 404);
  if (String(session.token) !== tableToken) return json({ error: "Token de mesa inválido." }, 403);
  if (session.status !== "open") return json({ error: "La mesa está cerrada." }, 409);

  const local = Array.isArray(session.locals) ? session.locals[0] : session.locals;
  const table = Array.isArray(session.tables) ? session.tables[0] : session.tables;
  if (!local || !table) return json({ error: "Datos de la mesa incompletos." }, 409);
  if (!local.online_payments) return json({ error: "El cobro online no está habilitado." }, 403);
  if (payment.checkout_url) return json({ checkout_url: payment.checkout_url }, 200);

  const amount = Math.round(Number(payment.amount_cents)) / 100;
  if (!Number.isFinite(amount) || amount <= 0) return json({ error: "Importe inválido." }, 400);

  const base = `${siteUrl}/m/${local.slug}/${table.number}`;
  const preference = {
    items: [{
      id: payment.id,
      title: `Mesa ${table.number} · ${local.name}`.slice(0, 250),
      description: "Pedido en el local",
      quantity: 1,
      currency_id: local.currency || "ARS",
      unit_price: amount,
    }],
    external_reference: payment.id,
    notification_url: `${supabaseUrl}/functions/v1/mp-webhook?source_news=webhooks`,
    back_urls: {
      success: `${base}?pago=ok`,
      pending: `${base}?pago=pend`,
      failure: `${base}?pago=error`,
    },
    ...(siteUrl.startsWith("https://") ? { auto_return: "approved" } : {}),
    expires: true,
    expiration_date_from: new Date().toISOString(),
    expiration_date_to: new Date(Date.now() + 30 * 60 * 1000).toISOString(),
    metadata: {
      payment_id: payment.id,
      local_id: payment.local_id,
      session_id: payment.session_id,
      table: table.number,
    },
  };

  const mpRes = await fetch("https://api.mercadopago.com/checkout/preferences", {
    method: "POST",
    headers: {
      "Authorization": `Bearer ${mpToken}`,
      "Content-Type": "application/json",
      "X-Idempotency-Key": payment.id,
    },
    body: JSON.stringify(preference),
  });

  const mpBody = await mpRes.json().catch(() => ({}));
  if (!mpRes.ok) {
    console.error("Mercado Pago preference error", mpRes.status, mpBody);
    try {
      await sb.rpc("reconcile_mp_payment", {
        p_payment: payment.id,
        p_status: "failed",
        p_ref: null,
      });
    } catch (e) {
      console.error("No se pudo anular el pago pendiente", e);
    }
    return json({ error: "No se pudo iniciar el pago. Probá de nuevo." }, 502);
  }

  const checkoutUrl = sandbox
    ? (mpBody.sandbox_init_point || mpBody.init_point)
    : mpBody.init_point;

  if (!checkoutUrl || !mpBody.id) {
    console.error("Mercado Pago devolvió una preferencia incompleta", mpBody);
    return json({ error: "Mercado Pago no devolvió el link de pago." }, 502);
  }

  const { data: savedUrl, error: attachErr } = await sb.rpc("attach_checkout", {
    p_payment: payment.id,
    p_checkout_url: checkoutUrl,
    p_external_id: String(mpBody.id),
  });

  if (attachErr) {
    console.error("attach_checkout", attachErr);
    return json({ error: "No se pudo guardar el link de pago." }, 500);
  }

  return json({ checkout_url: typeof savedUrl === "string" ? savedUrl : checkoutUrl }, 200);
});
