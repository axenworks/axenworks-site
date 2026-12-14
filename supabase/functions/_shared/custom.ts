// Custom print requests: shared by the custom-request function and the Stripe webhook.
import { admin, stripe } from "./stripe.ts";
import { esc, layout, money, ownerEmail, send, SITE } from "./shop.ts";

export const KIND_LABEL: Record<string, string> = {
  design: "Design and print",
  file: "Print my file",
  material: "Material or colour request",
};

export function addressLine(a: any) {
  if (!a) return "";
  return [a.line1, a.line2, a.city, a.state, a.postal_code].filter(Boolean).join(", ");
}

// Called by the Stripe webhook when a quote's payment link is paid. Safe to call twice.
export async function markCustomPaid(session: any) {
  const id = session.metadata?.request_id;
  if (!id || session.payment_status !== "paid") return;
  const db = admin();
  const { data: r } = await db.from("custom_requests").select("*").eq("id", id).maybeSingle();
  if (!r) {
    console.warn("No custom request for session", session.id);
    return;
  }
  if (r.status === "quoted" || r.status === "new") {
    const ship = session.collected_information?.shipping_details ?? session.shipping_details ?? {};
    const { error } = await db.from("custom_requests").update({
      status: "paid",
      paid_at: new Date().toISOString(),
      stripe_session_id: session.id,
      address: ship.address ?? session.customer_details?.address ?? null,
      updated_at: new Date().toISOString(),
    }).eq("id", id).in("status", ["quoted", "new"]);
    if (error) throw error;
    // One payment per quote: switch the link off.
    if (r.payment_link_id) {
      try {
        await stripe(`payment_links/${r.payment_link_id}`, { active: "false" });
      } catch (e) {
        console.error("deactivate link", e);
      }
    }
    const to = await ownerEmail();
    await send(
      to,
      `Custom order ${r.ref} paid: ${money(session.amount_total ?? r.quote_pence)}`,
      layout(
        `Custom order ${esc(r.ref)} is paid`,
        `<p style="margin:0 0 10px">${esc(r.name)} (${esc(r.email)}) has paid ${
          money(session.amount_total ?? r.quote_pence)
        } for: ${esc(r.details.slice(0, 300))}</p><p style="margin:0">Ship to: ${
          esc(addressLine(ship.address ?? session.customer_details?.address))
        }</p>`,
        { label: "Open custom orders", url: `${SITE}/admin-shop.html` },
      ),
    );
    await send(
      r.email,
      `Custom order ${r.ref}: thank you`,
      layout(
        `Thanks, ${esc((r.name ?? "").split(" ")[0] || "there")}`,
        `<p style="margin:0 0 10px">We've got your payment for custom order <b>${
          esc(r.ref)
        }</b>. We'll make it and email you the tracking number when it's posted.</p>`,
      ),
    );
  }
}
