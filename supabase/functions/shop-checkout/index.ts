// Starts a Stripe Checkout for a Print Studio / Grow Studio basket. No login needed.
// The browser sends only product ids, options and quantities. Every price comes
// from the live catalogue, so a changed basket in the browser can't change a price.
import { admin, cors, siteFor, stripe } from "../_shared/stripe.ts";
import { catalog, index } from "../_shared/shop.ts";
import { postageFor } from "../_shared/growth.ts";
import { priceOf } from "../_shared/stock.ts";
import { shopClosed } from "../_shared/rules.ts";
import { report, tooMany } from "../_shared/guard.ts";

const REF_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
function newRef() {
  const b = crypto.getRandomValues(new Uint8Array(6));
  return "AX-" + Array.from(b, (x) => REF_CHARS[x % REF_CHARS.length]).join("");
}

Deno.serve(async (req) => {
  const origin = req.headers.get("Origin");
  const headers = { ...cors(origin), "Content-Type": "application/json" };
  const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers });
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors(origin) });
  if (req.method !== "POST") return reply(405, { error: "Method not allowed" });

  try {
    const db = admin();
    const { data: set } = await db.from("app_settings").select("key,value").in("key", ["shop_open", "holiday", "discounts_on"]);
    const cfg: Record<string, any> = Object.fromEntries((set ?? []).map((r: any) => [r.key, r.value]));
    const shut = shopClosed(cfg.shop_open, cfg.holiday);
    if (shut.closed) return reply(503, { error: shut.message });

    const body = await req.json().catch(() => ({}));
    const raw = Array.isArray(body?.items) ? body.items : [];
    if (!raw.length || raw.length > 40) return reply(400, { error: "Your basket is empty." });

    const cat = await catalog();
    const { items, lists } = index(cat);
    const lines: any[] = [];
    let extra = 0; // longest wait among colours that are on order
    for (const r of raw) {
      const it = Object.hasOwn(items, String(r?.id)) ? items[String(r?.id)] : undefined;
      const qty = Math.floor(Number(r?.qty));
      if (!it || !(qty >= 1 && qty <= 20)) return reply(400, { error: "Something in your basket is no longer available. Please remove it and try again." });
      const details: string[] = [];
      const opts: Record<string, string> = {};
      let style: any;
      for (const k of it.options ?? []) {
        const v = String(r?.opts?.[k] ?? "");
        const hit = (lists[k] ?? []).find((x: any) => x.id === v);
        if (!hit) {
          return reply(400, {
            error: k === "colour" && v
              ? `The colour you chose for ${it.name} isn't available right now. Remove it and add it again in another colour.`
              : `Please choose a ${k} for ${it.name}.`,
          });
        }
        if (k === "colour" && hit.status === "unavailable") {
          return reply(400, { error: `${hit.name} has run out, so we can't print ${it.name} in it right now. Remove it and choose another colour.` });
        }
        if (k === "colour" && hit.status === "on_order") extra = Math.max(extra, hit.extra);
        if (k === "style") style = hit;
        opts[k] = v;
        details.push(k === "colour" && hit.materialName ? `${hit.name} ${hit.materialName}` : hit.name);
      }
      if (it.pack) details.push(it.pack);
      lines.push({ id: it.id, studio: it.studio, name: it.name, details: details.join(" · "), opts, qty, unit_pence: priceOf(it, style) });
    }
    const subtotal = lines.reduce((n, l) => n + l.unit_pence * l.qty, 0);
    const postage = postageFor(subtotal, cat.postage);

    const days = Number(cat.dispatchDays) + extra;
    // The page says what the customer was shown. If anything has changed since, tell them before they pay.
    if (Number.isFinite(body?.expect?.subtotal) && (body.expect.subtotal !== subtotal || body.expect.days < days)) {
      return reply(409, { error: "Prices or waiting times have just changed. Refresh the page to see the new ones, then check out again.", changed: true });
    }

    if (await tooMany(req, "checkout", 30, 600)) return reply(429, { error: "You've opened checkout a lot in the last hour. Please try again a little later." });

    // Save the order first, so the webhook only has to mark it paid.
    let order: any = null;
    for (let i = 0; i < 3 && !order; i++) {
      const { data, error } = await db.from("shop_orders").insert({
        ref: newRef(), items: lines, subtotal_pence: subtotal, postage_pence: postage, total_pence: subtotal + postage,
        ...(extra ? { dispatch_days: days } : {}),
      }).select().single();
      if (!error) order = data;
      else if (!String(error.message).includes("duplicate")) throw error;
    }
    if (!order) throw new Error("could not create order");

    const site = siteFor(origin);
    const p: Record<string, string> = {
      mode: "payment",
      currency: "gbp",
      client_reference_id: order.ref,
      "metadata[kind]": "shop",
      "metadata[order_id]": order.id,
      "metadata[ref]": order.ref,
      "payment_intent_data[metadata][order_ref]": order.ref,
      "payment_intent_data[description]": `Axencraft order ${order.ref}`,
      "shipping_address_collection[allowed_countries][0]": "GB",
      "phone_number_collection[enabled]": "false",
      "shipping_options[0][shipping_rate_data][type]": "fixed_amount",
      "shipping_options[0][shipping_rate_data][display_name]": `${postage === 0 ? "Free postage: " : ""}${cat.postage.name} (made to order, dispatched within ${days} days)`,
      "shipping_options[0][shipping_rate_data][fixed_amount][amount]": String(postage),
      "shipping_options[0][shipping_rate_data][fixed_amount][currency]": "gbp",
      "shipping_options[0][shipping_rate_data][delivery_estimate][minimum][unit]": "business_day",
      "shipping_options[0][shipping_rate_data][delivery_estimate][minimum][value]": "3",
      "shipping_options[0][shipping_rate_data][delivery_estimate][maximum][unit]": "business_day",
      "shipping_options[0][shipping_rate_data][delivery_estimate][maximum][value]": String(days + 3),
      "custom_text[submit][message]":
        `Made to order in Devon: dispatched within ${days} days${extra ? " (longer than usual because a colour is on order)" : ""}. By paying you agree to our terms at axencraft.co.uk/terms.html, including your 14-day right to cancel.`,
      success_url: `${site}/order.html?ref=${order.ref}&t=${order.view_token}&paid=1`,
      cancel_url: `${site}/${lines.some((l) => l.studio === "grow") ? "grow" : "print"}.html?checkout=cancelled`,
      expires_at: String(Math.floor(Date.now() / 1000) + 3600),
    };
    if (cfg.discounts_on === true) p["allow_promotion_codes"] = "true"; // codes themselves are made in Stripe
    lines.forEach((l, i) => {
      p[`line_items[${i}][quantity]`] = String(l.qty);
      p[`line_items[${i}][price_data][currency]`] = "gbp";
      p[`line_items[${i}][price_data][unit_amount]`] = String(l.unit_pence);
      p[`line_items[${i}][price_data][product_data][name]`] = l.name;
      if (l.details) p[`line_items[${i}][price_data][product_data][description]`] = l.details;
    });

    const session = await stripe("checkout/sessions", p);
    await db.from("shop_orders").update({ stripe_session_id: session.id }).eq("id", order.id);
    return reply(200, { url: session.url });
  } catch (err) {
    console.error(err);
    await report("Shop checkout", err);
    return reply(500, { error: "We couldn’t open checkout. Please try again in a moment." });
  }
});
