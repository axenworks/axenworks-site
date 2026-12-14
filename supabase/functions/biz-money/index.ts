// Money actually taken through Stripe, for the admin Business page. Admin accounts only.
//   { action: "summary" }  ->  { mode, months: [{ month, gross, refunds, fees, net, count }], balance }
// Reads Stripe balance transactions for the last 13 calendar months (amounts in pounds).
// Read-only: it never changes anything in Stripe.
import { createClient } from "jsr:@supabase/supabase-js@2";
import { cors, stripe } from "../_shared/stripe.ts";

const MONEY_IN = new Set(["charge", "payment"]);
const MONEY_BACK = new Set(["refund", "payment_refund", "payment_failure_refund"]);

Deno.serve(async (req) => {
  const origin = req.headers.get("Origin");
  const headers = { ...cors(origin), "Content-Type": "application/json" };
  const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers });
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors(origin) });
  if (req.method !== "POST") return reply(405, { error: "Method not allowed" });

  const auth = req.headers.get("Authorization") ?? "";
  const asUser = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: auth } },
    auth: { persistSession: false },
  });
  const { data: isAdmin } = await asUser.rpc("is_admin");
  if (isAdmin !== true) return reply(403, { error: "Admins only." });

  const body = await req.json().catch(() => ({}));
  if (body.action !== "summary") return reply(400, { error: "Unknown action." });

  try {
    const now = new Date();
    const from = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 12, 1));
    const months = new Map<string, { month: string; gross: number; refunds: number; fees: number; net: number; count: number }>();
    for (let i = 0; i <= 12; i++) {
      const d = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth() + i, 1));
      const k = d.toISOString().slice(0, 7);
      months.set(k, { month: k, gross: 0, refunds: 0, fees: 0, net: 0, count: 0 });
    }

    let after: string | undefined, pages = 0, more = true, partial = false;
    while (more) {
      const q = new URLSearchParams({ limit: "100", "created[gte]": String(Math.floor(from.getTime() / 1000)) });
      if (after) q.set("starting_after", after);
      const page = await stripe(`balance_transactions?${q}`, undefined, "GET");
      for (const t of page.data ?? []) {
        const m = months.get(new Date(t.created * 1000).toISOString().slice(0, 7));
        if (!m || t.currency !== "gbp") continue;
        if (MONEY_IN.has(t.type)) {
          m.gross += t.amount;
          m.count++;
        } else if (MONEY_BACK.has(t.type)) m.refunds += -t.amount;
        // Stripe's own charges (e.g. Billing) arrive as separate negative lines with no fee field.
        if (t.type === "stripe_fee" || t.type === "stripe_fx_fee" || t.type === "tax_fee") {
          m.fees += -t.amount;
          m.net += t.amount;
          continue;
        }
        if (t.type !== "payout" && t.type !== "payout_cancel" && t.type !== "payout_failure") {
          m.fees += t.fee;
          m.net += t.net;
        }
      }
      more = !!page.has_more && page.data?.length > 0;
      after = page.data?.[page.data.length - 1]?.id;
      if (++pages >= 30) {
        partial = more;
        break;
      }
    }

    const bal = await stripe("balance", undefined, "GET");
    const sum = (a: { amount: number; currency: string }[] = []) =>
      a.filter((x) => x.currency === "gbp").reduce((s, x) => s + x.amount, 0) / 100;
    const p = (n: number) => Math.round(n) / 100;
    return reply(200, {
      mode: /_live_/.test(Deno.env.get("STRIPE_SECRET_KEY") ?? "") ? "live" : "test",
      partial,
      months: [...months.values()].map((m) => ({
        month: m.month,
        gross: p(m.gross),
        refunds: p(m.refunds),
        fees: p(m.fees),
        net: p(m.net),
        count: m.count,
      })),
      balance: { available: sum(bal.available), pending: sum(bal.pending) },
    });
  } catch (e) {
    console.error(e);
    return reply(502, { error: "Couldn't reach Stripe just now. Try again in a minute." });
  }
});
