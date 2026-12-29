// Lets a customer see their own order from the link in their email (ref + secret token).
// Returns no address or email, only what the order page shows.
//   { ref, t }                                                          the order
//   { ref, t, action: "address", name, line1, line2, city, postcode }   change where it goes  } only until
//   { ref, t, action: "cancel" }                                        cancel and refund      } printing starts
import { admin, cors, stripe } from "../_shared/stripe.ts";
import { addressText, esc, layout, money, ownerEmail, send, SITE } from "../_shared/shop.ts";
import { canChange, cleanAddress, discountOf } from "../_shared/rules.ts";
import { report } from "../_shared/guard.ts";

Deno.serve(async (req) => {
  const origin = req.headers.get("Origin");
  const headers = { ...cors(origin), "Content-Type": "application/json" };
  const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers });
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors(origin) });
  if (req.method !== "POST") return reply(405, { error: "Method not allowed" });

  const body = await req.json().catch(() => ({}));
  const { ref, t } = body;
  if (!/^AX-[A-Z0-9]{6}$/.test(String(ref)) || !/^[0-9a-f]{32}$/.test(String(t))) return reply(404, { error: "Order not found." });

  const db = admin();
  let { data: o } = await db.from("shop_orders")
    .select("*")
    .eq("ref", ref).maybeSingle();
  if (!o || o.view_token !== t) return reply(404, { error: "Order not found." });

  if (body.action === "address" || body.action === "cancel") {
    const late = "We've started printing this order, so it can't be changed here. Email support@axencraft.co.uk and we'll help.";
    if (!canChange(o)) return reply(409, { error: late });

    if (body.action === "address") {
      const a = cleanAddress(body);
      if (!a.ok) return reply(400, { error: a.error });
      const { data: u, error } = await db.from("shop_orders").update({ name: a.name, address: a.address, updated_at: new Date().toISOString() })
        .eq("id", o.id).eq("status", "paid").select().maybeSingle();
      if (error) return reply(500, { error: "That didn't save. Please try again." });
      if (!u) return reply(409, { error: late });
      await send(await ownerEmail(), `New address for order ${o.ref}`, layout(`New address for ${esc(o.ref)}`,
        `<p style="margin:0">Now going to: ${esc(a.name)}, ${esc(addressText(a.address))}</p>`, { label: "Open the order queue", url: `${SITE}/admin-orders.html` }));
      if (o.email) await send(o.email, `Order ${o.ref}: address changed`, layout("Your delivery address was changed",
        `<p style="margin:0">Order <b>${esc(o.ref)}</b> will now go to ${esc(a.name)}, ${esc(addressText(a.address))}. If you didn't ask for this, reply to this email straight away.</p>`));
      o = u;
    } else {
      if (!o.stripe_payment_intent) return reply(409, { error: "Please email support@axencraft.co.uk and we'll cancel this for you." });
      // Take the order out of the print queue first. Only one request can win, so it can't be refunded and printed.
      const { data: u, error } = await db.from("shop_orders").update({ status: "cancelled", updated_at: new Date().toISOString() })
        .eq("id", o.id).eq("status", "paid").select().maybeSingle();
      if (error) return reply(500, { error: "That didn't work. Please try again." });
      if (!u) return reply(409, { error: late });
      try {
        await stripe("refunds", { payment_intent: o.stripe_payment_intent, reason: "requested_by_customer" }, "POST", `cancel-${o.id}`);
      } catch (e) {
        // Stays cancelled so it isn't printed. The owner is told to finish the refund by hand.
        await report("Refund needed", `Order ${o.ref} was cancelled by the customer but Stripe didn't refund it: ${(e as Error).message}. Refund it in Stripe.`);
        return reply(200, { cancelled: true, order: null, message: "Your order is cancelled. We're sorting your refund by hand and will email you." });
      }
      const { data: r } = await db.from("shop_orders").update({ status: "refunded", updated_at: new Date().toISOString() }).eq("id", o.id).select().maybeSingle();
      await send(await ownerEmail(), `Order ${o.ref} cancelled and refunded`, layout(`${esc(o.ref)} was cancelled`,
        `<p style="margin:0">The customer cancelled before printing. ${money(o.total_pence)} has been refunded. Don't print it.</p>`, { label: "Open the order queue", url: `${SITE}/admin-orders.html` }));
      if (o.email) await send(o.email, `Order ${o.ref} is cancelled`, layout("Your order is cancelled",
        `<p style="margin:0">We've cancelled order <b>${esc(o.ref)}</b> and refunded ${money(o.total_pence)} to the card you paid with. It usually shows within 5 to 10 working days.</p>`));
      o = r ?? { ...u, status: "refunded" };
    }
  }

  const safe = {
    ref: o.ref, status: o.status, items: o.items, subtotal_pence: o.subtotal_pence, postage_pence: o.postage_pence,
    total_pence: o.total_pence, tracking: o.tracking, created_at: o.created_at, paid_at: o.paid_at,
    dispatched_at: o.dispatched_at, dispatch_days: o.dispatch_days ?? 7,
    discount_pence: discountOf(o), can_change: canChange(o),
  };
  return reply(200, { order: safe });
});
