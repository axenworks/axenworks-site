// Lets a customer see their own order from the link in their email (ref + secret token).
// Returns no address or email, only what the order page shows.
import { admin, cors } from "../_shared/stripe.ts";

Deno.serve(async (req) => {
  const origin = req.headers.get("Origin");
  const headers = { ...cors(origin), "Content-Type": "application/json" };
  const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers });
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors(origin) });
  if (req.method !== "POST") return reply(405, { error: "Method not allowed" });

  const { ref, t } = await req.json().catch(() => ({}));
  if (!/^AX-[A-Z0-9]{6}$/.test(String(ref)) || !/^[0-9a-f]{32}$/.test(String(t))) return reply(404, { error: "Order not found." });

  const { data: o } = await admin().from("shop_orders")
    .select("*")
    .eq("ref", ref).maybeSingle();
  if (!o || o.view_token !== t) return reply(404, { error: "Order not found." });
  const safe = {
    ref: o.ref, status: o.status, items: o.items, subtotal_pence: o.subtotal_pence, postage_pence: o.postage_pence,
    total_pence: o.total_pence, tracking: o.tracking, created_at: o.created_at, paid_at: o.paid_at,
    dispatched_at: o.dispatched_at, dispatch_days: o.dispatch_days ?? 7,
  };
  return reply(200, { order: safe });
});
