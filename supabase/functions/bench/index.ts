// What's on the printer right now, for the public "On the printer now" note on the homepage and Print Studio.
// Public and read-only. Shares only prints marked "Printing" in the print tracker whose model or job name is
// exactly a product in the public price list, plus the spool colour. Free text (which could name a customer)
// is never shown. GET or POST -> { printing: [{ name, colour }] }
import { admin, cors } from "../_shared/stripe.ts";

let cached: { at: number; body: string } | null = null;

Deno.serve(async (req) => {
  const origin = req.headers.get("Origin");
  const headers = { ...cors(origin), "Content-Type": "application/json", "Cache-Control": "public, max-age=60" };
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: { ...cors(origin), "Access-Control-Allow-Methods": "GET, POST, OPTIONS" } });
  }
  if (req.method !== "GET" && req.method !== "POST") return new Response("Method not allowed", { status: 405, headers });

  if (cached && Date.now() - cached.at < 60_000) return new Response(cached.body, { headers });
  try {
    const db = admin();
    const since = new Date(Date.now() - 36 * 3600 * 1000).toISOString(); // ignore jobs left on "printing" by mistake
    const { data, error } = await db.from("print_jobs")
      .select("name, created_at, filament_spools(colour), print_models(name)")
      .eq("status", "printing").gte("created_at", since)
      .order("created_at", { ascending: false }).limit(3);
    if (error) throw error;
    const cat = await (await fetch("https://axencraft.co.uk/shop/catalog.json")).json();
    const names = new Map<string, string>();
    for (const g of cat.print.categories) for (const it of g.items) names.set(String(it.name).toLowerCase(), it.name);
    for (const it of cat.grow.items) names.set(String(it.name).toLowerCase(), it.name);
    // Spool colours are brand names ("Jade White"); show the matching shop colour ("White"), longest match first.
    const colours: string[] = (cat.colours ?? []).map((c: any) => String(c.name)).sort((a: string, b: string) => b.length - a.length);
    const shopColour = (s: string) => colours.find((c) => s.toLowerCase().includes(c.toLowerCase())) ?? "";
    const pick = (s: unknown) => typeof s === "string" ? names.get(s.trim().toLowerCase()) : undefined;
    const printing = (data ?? []).map((j: any) => {
      const name = pick(j.print_models?.name) ?? pick(j.name);
      return { name, colour: shopColour(String(j.filament_spools?.colour ?? "")) };
    }).filter((j) => j.name);
    const body = JSON.stringify({ printing });
    cached = { at: Date.now(), body };
    return new Response(body, { headers });
  } catch (e) {
    console.error(e);
    return new Response(JSON.stringify({ printing: [] }), { headers });
  }
});
