// Pure rules added in the December 2026 review. No imports, so they run in tests and in Deno.

export const LIVE_PLAN = ["trialing", "active", "past_due"];
type Sub = { stripe_subscription_id?: string | null; status?: string | null } | null | undefined;

// A customer has one row but may, rarely, have had two Stripe subscriptions (cancelled and came back, or paid twice).
//  "ignore": news about an old, finished subscription must not switch off the current one.
//  "double": two are live at once, so the owner should look.
export function subAction(stored: Sub, incoming: { id: string; status: string }): "sync" | "ignore" | "double" {
  const other = stored?.stripe_subscription_id && stored.stripe_subscription_id !== incoming.id &&
    LIVE_PLAN.includes(stored.status ?? "");
  if (!other) return "sync";
  return LIVE_PLAN.includes(incoming.status) ? "double" : "ignore";
}

// The free trial is only used up once the website is live. Until then Stripe holds a long placeholder trial.
export const trialUsed = (s: { trial_end?: number | null; metadata?: Record<string, string> | null }) =>
  !!s.trial_end && s.metadata?.awaiting_go_live !== "true";

// Uploads named in a questionnaire must be in that customer's own folder.
export const ownFile = (userId: string, path: unknown): path is string =>
  typeof path === "string" && path.startsWith(`${userId}/`) && !path.includes("..");

// Is checkout closed, and what do we tell people? Holiday mode ends by itself on the "back" date.
export function shopClosed(open: unknown, holiday: any, now = new Date()): { closed: boolean; message: string } {
  const today = now.toISOString().slice(0, 10);
  const back = /^\d{4}-\d\d-\d\d$/.test(holiday?.back ?? "") ? holiday.back as string : null;
  if (holiday?.on === true && (!back || today < back)) {
    const when = back
      ? ` We're back on ${new Date(back + "T12:00:00Z").toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" })}.`
      : "";
    return { closed: true, message: `We're on a short break, so the shop isn't taking orders.${when} Your basket is saved.` };
  }
  if (open === false || open === "false") {
    return { closed: true, message: "We've paused new orders for a few days while we catch up. Please try again soon." };
  }
  return { closed: false, message: "" };
}

// Money off the order (a discount code), worked out from what was really paid.
export const discountOf = (o: { subtotal_pence: number; postage_pence: number; total_pence: number }) =>
  Math.max(0, o.subtotal_pence + o.postage_pence - o.total_pence);

// Customers can change or cancel an order only until printing starts.
export const canChange = (o: { status: string; made?: unknown }) =>
  o.status === "paid" && !(Array.isArray(o.made) && o.made.length);

const UK_POSTCODE = /^(GIR ?0AA|[A-Z]{1,2}\d[A-Z\d]? ?\d[A-Z]{2})$/i;
export function cleanAddress(b: any): { ok: true; name: string; address: Record<string, string | null> } | { ok: false; error: string } {
  const t = (v: unknown, n: number) => typeof v === "string" ? v.replace(/[\u0000-\u001f]/g, " ").trim().slice(0, n) : "";
  const name = t(b?.name, 100), line1 = t(b?.line1, 120), line2 = t(b?.line2, 120), city = t(b?.city, 80), postcode = t(b?.postcode, 10).toUpperCase();
  if (!name || !line1 || !city) return { ok: false, error: "Please add a name, first line of the address and town." };
  if (!UK_POSTCODE.test(postcode)) return { ok: false, error: "Please check the postcode. We only post within the UK." };
  return { ok: true, name, address: { line1, line2: line2 || null, city, state: null, postal_code: postcode, country: "GB" } };
}

// Paid customers whose questionnaire has sat unfinished for 3 to 21 days and who haven't been reminded.
export function questionnaireTargets(projects: any[], paying: Set<string>, now = new Date()): any[] {
  const days = (iso: string) => (now.getTime() - new Date(iso).getTime()) / 864e5;
  return projects.filter((p) => p.status === "draft" && !p.reminded_at && paying.has(p.user_id) && days(p.updated_at) >= 3 && days(p.updated_at) <= 21);
}

export type Feed = {
  at: string;
  to_print: number; late: number; next_due: string | null; custom_waiting: number; sites_to_draft: number; changes_open: number;
  low_stock: string[]; problems: number;
  week: { orders: number; pence: number; accounts: number };
};

// What needs the owner's attention, from raw rows.
export function buildFeed(r: { orders: any[]; custom: any[]; projects: any[]; changes: any[]; stock: any[]; spools: any[]; problems: number; profiles: any[] }, now = new Date()): Feed {
  const due = (o: any) => new Date(o.paid_at).getTime() + (o.dispatch_days ?? 7) * 864e5;
  const todo = r.orders.filter((o) => ["paid", "printing"].includes(o.status) && o.paid_at);
  const weekAgo = now.getTime() - 7 * 864e5;
  const recent = r.orders.filter((o) => o.paid_at && new Date(o.paid_at).getTime() >= weekAgo && !["cancelled", "refunded"].includes(o.status));
  return {
    at: now.toISOString(),
    to_print: todo.length,
    late: todo.filter((o) => due(o) < now.getTime()).length,
    next_due: todo.length ? new Date(Math.min(...todo.map(due))).toISOString() : null,
    custom_waiting: r.custom.filter((c) => ["new", "paid", "making"].includes(c.status) && c.submitted_at).length,
    sites_to_draft: r.projects.filter((p) => p.status === "submitted").length,
    changes_open: r.changes.filter((c) => ["requested", "in_progress"].includes(c.status)).length,
    low_stock: [
      ...r.stock.filter((s) => s.reorder_at != null && Number(s.quantity) <= Number(s.reorder_at)).map((s) => `${s.name}: ${Number(s.quantity)} ${s.unit ?? ""} left`.replace(/\s+/g, " ")),
      ...r.spools.filter((s) => Number(s.total_g) > 0 && Number(s.remaining_g) / Number(s.total_g) < 0.15).map((s) => `${s.colour || "Unnamed"} ${s.material || "filament"}: ${Math.round(Number(s.remaining_g))} g left`),
    ],
    problems: r.problems,
    week: { orders: recent.length, pence: recent.reduce((n, o) => n + (o.total_pence ?? 0), 0), accounts: r.profiles.filter((p) => new Date(p.created_at).getTime() >= weekAgo).length },
  };
}

// Only tell the owner about things that have newly run low. The name before the colon identifies each item.
export function newlyLow(low: string[], alerted: unknown): { fresh: string[]; remember: string[] } {
  const key = (s: string) => s.slice(0, s.lastIndexOf(":"));
  const before = new Set(Array.isArray(alerted) ? alerted.map(String) : []);
  return { fresh: low.filter((s) => !before.has(key(s))), remember: [...new Set(low.map(key))] };
}
