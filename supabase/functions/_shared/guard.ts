// Two small safety helpers: how often one visitor may do something, and telling the owner when something breaks.
// Both are built so that if they fail themselves, the customer's order or request still goes through.
import { admin } from "./stripe.ts";

async function hash(s: string) {
  const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
}

// true = too many. perHour: for one visitor. allPerHour: for everybody together, a backstop against a flood.
export async function tooMany(req: Request, kind: string, perHour: number, allPerHour: number): Promise<boolean> {
  try {
    const db = admin();
    const ip = req.headers.get("cf-connecting-ip") ?? (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim();
    const ip_hash = await hash(`${ip || "unknown"}|${Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")}`);
    const since = new Date(Date.now() - 3600_000).toISOString();
    const [mine, all] = await Promise.all([
      db.from("rate_events").select("id", { count: "exact", head: true }).eq("kind", kind).eq("ip_hash", ip_hash).gte("created_at", since),
      db.from("rate_events").select("id", { count: "exact", head: true }).eq("kind", kind).gte("created_at", since),
    ]);
    if (mine.error || all.error) throw mine.error ?? all.error;
    if ((mine.count ?? 0) >= perHour || (all.count ?? 0) >= allPerHour) return true;
    await db.from("rate_events").insert({ kind, ip_hash });
    await db.from("rate_events").delete().lt("created_at", new Date(Date.now() - 2 * 864e5).toISOString());
    return false;
  } catch (e) {
    console.error("rate limit skipped", e);
    return false;
  }
}

// Write a problem down and email the owner, at most once an hour for each place.
export async function report(place: string, err: unknown, email = true) {
  try {
    const message = String((err as Error)?.message ?? err).slice(0, 900);
    const db = admin();
    let send = false;
    if (email) {
      const { count, error } = await db.from("error_log").select("id", { count: "exact", head: true })
        .eq("place", place).eq("emailed", true).gte("created_at", new Date(Date.now() - 3600_000).toISOString());
      send = !error && !count;
    }
    const { error } = await db.from("error_log").insert({ place, message, emailed: send });
    if (error || !send) return;
    const key = Deno.env.get("RESEND_API_KEY");
    const { data } = await db.from("app_settings").select("key,value").in("key", ["email_from", "owner_email"]);
    const s = Object.fromEntries((data ?? []).map((r: any) => [r.key, r.value]));
    if (!key || !s.email_from || !s.owner_email) return;
    await fetch("https://api.resend.com/emails", {
      method: "POST", headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from: s.email_from, to: [s.owner_email], subject: `Problem on Axencraft: ${place}`,
        text: `Something went wrong: ${place}\n\n${message}\n\nSee it at https://axencraft.co.uk/admin-tools.html. You'll get at most one email an hour about this.` }),
    });
  } catch (e) {
    console.error("report failed", e);
  }
}
