// What needs the owner's attention, in one place.
//   GET  with x-feed-key: <feed_key setting>           read-only JSON, for the assistant on Freddie's PC. No customer details.
//   POST { action: "monday" | "stock" } with x-cron-secret   sent by the database's timer: emails the owner
import { admin } from "../_shared/stripe.ts";
import { esc, layout, money, ownerEmail, send, SITE } from "../_shared/shop.ts";
import { buildFeed, newlyLow } from "../_shared/rules.ts";

const json = (status: number, b: unknown) => new Response(JSON.stringify(b), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });

async function load(db: any) {
  const since = new Date(Date.now() - 60 * 864e5).toISOString();
  const q = await Promise.all([
    db.from("shop_orders").select("status,paid_at,dispatch_days,total_pence").neq("status", "pending").gte("created_at", since),
    db.from("custom_requests").select("status,submitted_at"),
    db.from("projects").select("status"),
    db.from("change_requests").select("status"),
    db.from("biz_stock").select("name,quantity,unit,reorder_at"),
    db.from("filament_spools").select("colour,material,total_g,remaining_g"),
    db.from("error_log").select("id", { count: "exact", head: true }).eq("seen", false),
    db.from("profiles").select("created_at"),
  ]);
  for (const r of q) if (r.error) throw r.error;
  return buildFeed({ orders: q[0].data, custom: q[1].data, projects: q[2].data, changes: q[3].data, stock: q[4].data, spools: q[5].data, problems: q[6].count ?? 0, profiles: q[7].data });
}

Deno.serve(async (req) => {
  const db = admin();
  try {
    const { data } = await db.from("app_settings").select("key,value").in("key", ["cron_secret", "feed_key", "low_alerted"]);
    const s: Record<string, any> = Object.fromEntries((data ?? []).map((r: any) => [r.key, r.value]));

    if (req.method === "GET") {
      if (!s.feed_key || req.headers.get("x-feed-key") !== s.feed_key) return json(401, { error: "No" });
      return json(200, await load(db));
    }
    if (req.method !== "POST") return json(405, { error: "Method not allowed" });
    if (!s.cron_secret || req.headers.get("x-cron-secret") !== s.cron_secret) return json(401, { error: "No" });

    const { action } = await req.json().catch(() => ({}));
    const f = await load(db);

    if (action === "stock") {
      const { fresh, remember } = newlyLow(f.low_stock, s.low_alerted);
      if (fresh.length) {
        const ok = await send(await ownerEmail(), `Running low: ${fresh.length} ${fresh.length === 1 ? "item" : "items"}`,
          layout("Running low", `<ul style="margin:0;padding-left:20px">${fresh.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>`, { label: "Open stock", url: `${SITE}/admin-business.html` }));
        if (!ok) return json(502, { error: "Email failed" });
      }
      await db.from("app_settings").upsert({ key: "low_alerted", value: remember });
      return json(200, { emailed: fresh.length });
    }

    if (action === "monday") {
      const line = (n: number, one: string, many: string) => n ? `<li><b>${n}</b> ${n === 1 ? one : many}</li>` : "";
      const todo = line(f.late, "order is late", "orders are late") + line(f.to_print, "order to print and post", "orders to print and post") +
        line(f.custom_waiting, "custom request needs you", "custom requests need you") + line(f.sites_to_draft, "website to draft", "websites to draft") +
        line(f.changes_open, "change request open", "change requests open") + line(f.problems, "problem to look at", "problems to look at");
      const ok = await send(await ownerEmail(), "Your Monday summary", layout("Your Monday summary",
        `<p style="margin:0 0 10px">Last 7 days: <b>${f.week.orders}</b> ${f.week.orders === 1 ? "order" : "orders"}, <b>${money(f.week.pence)}</b> in shop sales, <b>${f.week.accounts}</b> new ${f.week.accounts === 1 ? "account" : "accounts"}.</p>` +
        (todo ? `<p style="margin:0 0 4px"><b>Waiting for you</b></p><ul style="margin:0 0 10px;padding-left:20px">${todo}</ul>` : `<p style="margin:0 0 10px">Nothing is waiting for you.</p>`) +
        (f.low_stock.length ? `<p style="margin:0 0 4px"><b>Running low</b></p><ul style="margin:0;padding-left:20px">${f.low_stock.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : ""),
        { label: "Open admin", url: `${SITE}/admin.html` }));
      return json(ok ? 200 : 502, { ok });
    }
    return json(400, { error: "Unknown action" });
  } catch (e) {
    console.error(e);
    return json(500, { error: "Something went wrong" });
  }
});
