// Custom print requests from print.html, and the owner's tools for them in admin-shop.html.
// Public:
//   { action: "start", kind, name, email, details, size?, quantity?, material_id?, colour_id?, wanted?, rights?, source?, files?: [{ name, size }] }
//       -> { id, ref, uploads: [{ name, path, token }] }   (upload each file to the custom-uploads bucket with its token)
//   { action: "done", id, ref }   confirm uploads and send the emails
// Admin (is_admin()):
//   { action: "files", id }                       short-lived download links
//   { action: "quote", id, pence, note? }         Stripe payment link, emailed to the customer
//   { action: "update", id, status, tracking?, note?, message? }   message: emailed to the customer when declining
import { createClient } from "jsr:@supabase/supabase-js@2";
import { admin, cors, stripe } from "../_shared/stripe.ts";
import { esc, layout, money, ownerEmail, send, shopOptions, SITE } from "../_shared/shop.ts";
import { addressLine, KIND_LABEL } from "../_shared/custom.ts";
import { report, tooMany } from "../_shared/guard.ts";

const BUCKET = "custom-uploads";
const MAX_FILES = 6;
const MAX_BYTES = 52428800;
const EXT: Record<string, RegExp> = {
  file: /\.(stl|3mf|obj|step|stp)$/i,
  design: /\.(stl|3mf|obj|step|stp|jpe?g|png|webp|heic|heif|pdf|svg|dxf)$/i,
};
const STATUSES = ["new", "quoted", "paid", "making", "dispatched", "declined", "cancelled"];
const EMAIL = /^[^\s@<>"]{1,64}@[^\s@<>"]{1,190}\.[a-z]{2,}$/i;

const clean = (v: unknown, n: number) => typeof v === "string" ? v.replaceAll("\u0000", "").trim().slice(0, n) : "";
const safeName = (n: string) => n.replace(/[^\w.\-]+/g, "_").replace(/^\.+/, "").slice(-100) || "file";
const newRef = () => "C-" + crypto.randomUUID().replace(/-/g, "").slice(0, 6).toUpperCase();

Deno.serve(async (req) => {
  const origin = req.headers.get("Origin");
  const headers = { ...cors(origin), "Content-Type": "application/json" };
  const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers });
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors(origin) });
  if (req.method !== "POST") return reply(405, { error: "Method not allowed" });

  const db = admin();
  const body = await req.json().catch(() => ({}));
  try {
    /* ---------- public ---------- */
    if (body.action === "start") {
      if (clean(body.website, 200)) return reply(200, { id: crypto.randomUUID(), ref: newRef(), uploads: [] }); // honeypot
      const kind = String(body.kind);
      if (!KIND_LABEL[kind]) return reply(400, { error: "Choose what kind of request this is." });
      const name = clean(body.name, 100), email = clean(body.email, 200).toLowerCase();
      const details = clean(body.details, 4000), wanted = clean(body.wanted, 200), size = clean(body.size, 200);
      const quantity = Math.max(1, Math.min(500, Math.floor(Number(body.quantity) || 1)));
      if (!name) return reply(400, { error: "Please add your name." });
      if (!EMAIL.test(email)) return reply(400, { error: "Please check your email address." });
      if (kind === "material" && !wanted) return reply(400, { error: "Say which material or colour you'd like." });
      if (kind !== "material" && details.length < 10) return reply(400, { error: "Tell us a bit more about what you need." });

      let material_id: string | null = null, colour_id: string | null = null;
      if (kind !== "material") {
        const opts = await shopOptions();
        const c = clean(body.colour_id, 40);
        if (c && c !== "any") {
          const hit = opts?.colours.find((x: any) => x.id === c);
          if (!hit || hit.status === "unavailable") return reply(400, { error: "That colour isn't available right now. Choose another, or ask us for it." });
          colour_id = hit.id;
          material_id = hit.material;
        }
      }

      const files = (Array.isArray(body.files) ? body.files : []).slice(0, MAX_FILES + 1);
      if (files.length > MAX_FILES) return reply(400, { error: `You can send up to ${MAX_FILES} files.` });
      if (kind === "file" && !files.length) return reply(400, { error: "Add the file you'd like printed." });
      if (kind === "material" && files.length) return reply(400, { error: "Files aren't needed for this request." });
      for (const f of files) {
        const n = clean(f?.name, 200), s = Number(f?.size);
        if (!n || !EXT[kind]?.test(n)) {
          return reply(400, {
            error: kind === "file"
              ? `${n || "That file"} isn't a 3D model file. Send STL, 3MF, OBJ or STEP.`
              : `${n || "That file"} can't be sent. Send photos, PDFs, sketches or 3D model files.`,
          });
        }
        if (!(s > 0 && s <= MAX_BYTES)) return reply(400, { error: `${n} is over 50 MB. Email us and we'll find another way.` });
      }

      // Anyone sending a file must say they may have it printed. Checked here, not just in the page.
      if (files.length && body.rights !== true) {
        return reply(400, { error: "Please confirm you own the design or have permission to have it printed." });
      }
      const source = files.length ? clean(body.source, 300) : "";
      if (kind === "file" && !source) return reply(400, { error: "Please tell us where the file came from." });

      // A light limit on repeat requests from one address.
      const since = new Date(Date.now() - 3600_000).toISOString();
      const { count } = await db.from("custom_requests").select("id", { count: "exact", head: true })
        .ilike("email", email).gte("created_at", since);
      if ((count ?? 0) >= 5) {
        return reply(429, { error: "You've sent a few requests already. Please email support@axencraft.co.uk instead." });
      }

      // And per visitor, whatever email they type, so nobody can fill the file store or send our emails to strangers.
      if (await tooMany(req, "custom", 8, 60)) {
        return reply(429, { error: "You've sent a few requests already. Please email support@axencraft.co.uk instead." });
      }

      let row: any = null;
      for (let i = 0; i < 3 && !row; i++) {
        const { data, error } = await db.from("custom_requests").insert({
          ref: newRef(),
          kind,
          name,
          email,
          details: details || wanted,
          size: size || null,
          quantity,
          material_id,
          colour_id,
          wanted: wanted || null,
          ...(files.length ? { rights_confirmed_at: new Date().toISOString(), file_source: source || null } : {}),
        }).select("id,ref").single();
        if (!error) row = data;
        else if (!String(error.message).includes("duplicate")) throw error;
      }
      if (!row) throw new Error("Couldn't save request");

      const uploads = [];
      for (const f of files) {
        const path = `${row.id}/${Date.now()}-${safeName(String(f.name))}`;
        const { data, error } = await db.storage.from(BUCKET).createSignedUploadUrl(path);
        if (error) throw error;
        uploads.push({ name: String(f.name), path, token: data.token });
      }
      return reply(200, { id: row.id, ref: row.ref, uploads });
    }

    if (body.action === "done") {
      const { data: r } = await db.from("custom_requests").select("*").eq("id", String(body.id)).eq("ref", String(body.ref))
        .maybeSingle();
      if (!r) return reply(404, { error: "Request not found." });
      if (r.submitted_at) return reply(200, { ref: r.ref });
      const { data: list } = await db.storage.from(BUCKET).list(r.id, { limit: 20 });
      const files = (list ?? []).map((o: any) => ({
        path: `${r.id}/${o.name}`,
        name: o.name.replace(/^\d+-/, ""),
        size: o.metadata?.size ?? null,
      }));
      await db.from("custom_requests").update({
        files,
        submitted_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
        .eq("id", r.id);

      const opts = await shopOptions();
      const col = opts?.colours.find((x: any) => x.id === r.colour_id);
      const what = [
        `<b>${esc(KIND_LABEL[r.kind])}</b>`,
        r.wanted ? `Asked for: ${esc(r.wanted)}` : "",
        r.kind !== "material" ? `Quantity: ${r.quantity}` : "",
        col ? `Colour: ${esc(col.name)} ${esc(col.materialName)}` : r.kind !== "material" ? "Colour: any, or advise" : "",
        r.size ? `Size: ${esc(r.size)}` : "",
        files.length ? `Files: ${files.map((f) => esc(f.name)).join(", ")}` : "",
        r.file_source ? `Where the file came from: ${esc(r.file_source)}` : "",
      ].filter(Boolean).join("<br>");
      await send(
        await ownerEmail(),
        `New custom request ${r.ref}: ${KIND_LABEL[r.kind]}`,
        layout(
          `New custom request ${esc(r.ref)}`,
          `<p style="margin:0 0 10px">${esc(r.name)} (${
            esc(r.email)
          })</p><p style="margin:0 0 10px">${what}</p><p style="margin:0;white-space:pre-wrap">${esc(r.details)}</p>`,
          { label: "Open custom orders", url: `${SITE}/admin-shop.html` },
        ),
      );
      await send(
        r.email,
        r.kind === "material" ? `Thanks for your suggestion (${r.ref})` : `We've got your custom request ${r.ref}`,
        layout(
          `Thanks, ${esc(r.name.split(" ")[0])}`,
          r.kind === "material"
            ? `<p style="margin:0 0 10px">Thanks for asking for <b>${
              esc(r.wanted)
            }</b>. We'll look into it and email you if we add it to the shop.</p>`
            : `<p style="margin:0 0 10px">We've got your request <b>${
              esc(r.ref)
            }</b>. We'll look at it and email you a price within 2 working days. Nothing is charged until you accept the price and pay.</p><p style="margin:0">${what}</p>`,
        ),
      );
      return reply(200, { ref: r.ref });
    }

    /* ---------- admin ---------- */
    const auth = req.headers.get("Authorization") ?? "";
    const asUser = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
      global: { headers: { Authorization: auth } },
      auth: { persistSession: false },
    });
    const { data: isAdmin } = await asUser.rpc("is_admin");
    if (isAdmin !== true) return reply(403, { error: "Admins only." });

    const { data: r } = await db.from("custom_requests").select("*").eq("id", String(body.id)).maybeSingle();
    if (!r) return reply(404, { error: "Request not found." });

    if (body.action === "files") {
      const paths = (r.files ?? []).map((f: any) => f.path);
      if (!paths.length) return reply(200, { files: [] });
      const { data } = await db.storage.from(BUCKET).createSignedUrls(paths, 600, { download: true });
      return reply(200, {
        files: (r.files ?? []).map((f: any, i: number) => ({ ...f, url: data?.[i]?.signedUrl ?? null })),
      });
    }

    if (body.action === "quote") {
      const pence = Math.round(Number(body.pence));
      if (!(pence >= 100 && pence <= 500000)) return reply(400, { error: "Enter a price between £1 and £5,000." });
      if (!["new", "quoted"].includes(r.status)) return reply(400, { error: "This request can't be quoted now." });
      const note = clean(body.note, 1500);
      if (r.payment_link_id) {
        try {
          await stripe(`payment_links/${r.payment_link_id}`, { active: "false" });
        } catch (_) { /* old link already off */ }
      }
      const price = await stripe("prices", {
        currency: "gbp",
        unit_amount: String(pence),
        "product_data[name]": `Custom print ${r.ref}`,
      });
      const link = await stripe("payment_links", {
        "line_items[0][price]": price.id,
        "line_items[0][quantity]": "1",
        "metadata[kind]": "custom",
        "metadata[request_id]": r.id,
        "metadata[ref]": r.ref,
        "shipping_address_collection[allowed_countries][0]": "GB",
        "phone_number_collection[enabled]": "true",
        "restrictions[completed_sessions][limit]": "1",
        "after_completion[type]": "redirect",
        "after_completion[redirect][url]": `${SITE}/print.html?custom=paid#custom`,
        "payment_intent_data[description]": `Custom print ${r.ref}`,
      });
      const { data: u, error } = await db.from("custom_requests").update({
        status: "quoted",
        quote_pence: pence,
        quote_note: note || null,
        quoted_at: new Date().toISOString(),
        checkout_url: link.url,
        payment_link_id: link.id,
        updated_at: new Date().toISOString(),
      }).eq("id", r.id).select().single();
      if (error) throw error;
      const emailed = await send(
        r.email,
        `Your price for custom order ${r.ref}: ${money(pence)}`,
        layout(
          `Your price: ${money(pence)}`,
          `<p style="margin:0 0 10px">Thanks for waiting. Here's our price for custom order <b>${
            esc(r.ref)
          }</b>, including UK postage.</p>${
            note ? `<p style="margin:0 0 10px;white-space:pre-wrap">${esc(note)}</p>` : ""
          }<p style="margin:0">If you're happy, pay below and we'll start making it. It leaves us within 7 days of payment. Questions? Just reply to this email.</p>`,
          { label: `Pay ${money(pence)}`, url: link.url },
        ),
      );
      return reply(200, { request: u, emailed });
    }

    if (body.action === "update") {
      if (!STATUSES.includes(body.status)) return reply(400, { error: "Unknown status." });
      const patch: Record<string, unknown> = {
        status: body.status,
        updated_at: new Date().toISOString(),
        tracking: typeof body.tracking === "string" ? clean(body.tracking, 80) || null : r.tracking,
        admin_note: typeof body.note === "string" ? clean(body.note, 1000) || null : r.admin_note,
      };
      if (["declined", "cancelled"].includes(body.status) && r.payment_link_id && r.status === "quoted") {
        try {
          await stripe(`payment_links/${r.payment_link_id}`, { active: "false" });
        } catch (_) { /* ignore */ }
      }
      const { data: u, error } = await db.from("custom_requests").update(patch).eq("id", r.id).select().single();
      if (error) throw error;
      let emailed = false;
      const message = clean(body.message, 2000);
      if (u.status === "declined" && r.status !== "declined" && message) {
        emailed = await send(u.email, `About your custom request ${u.ref}`,
          layout(`Your custom request ${esc(u.ref)}`, `<p style="margin:0;white-space:pre-wrap">${esc(message)}</p>`));
      }
      if (u.status === "dispatched" && !u.dispatch_emailed_at) {
        const track = u.tracking
          ? `<p style="margin:0 0 10px">Your Royal Mail tracking number is <b>${
            esc(u.tracking)
          }</b>. You can follow it at <a href="https://www.royalmail.com/track-your-item#/tracking-results/${
            encodeURIComponent(u.tracking)
          }" style="color:#14503c">royalmail.com</a>.</p>`
          : "";
        emailed = await send(
          u.email,
          `Custom order ${u.ref} is on its way`,
          layout(
            "Your custom order is on its way",
            `<p style="margin:0 0 10px">We've made and posted custom order <b>${esc(u.ref)}</b>${
              u.address ? ` to ${esc(addressLine(u.address))}` : ""
            }. It should arrive in 2 to 3 working days.</p>${track}`,
          ),
        );
        if (emailed) await db.from("custom_requests").update({ dispatch_emailed_at: new Date().toISOString() }).eq("id", u.id);
      }
      return reply(200, { request: u, emailed });
    }
    return reply(400, { error: "Unknown action." });
  } catch (err) {
    console.error(err);
    await report("Custom orders", err);
    return reply(500, { error: "Something went wrong. Please try again, or email support@axencraft.co.uk." });
  }
});
