import { test } from "node:test";
import assert from "node:assert/strict";
import { buildFeed, canChange, cleanAddress, discountOf, newlyLow, ownFile, questionnaireTargets, shopClosed, subAction, trialUsed } from "./rules.ts";
import { validatePatch } from "./ai-edit.ts";

test("an old subscription ending can't switch off the current one", () => {
  const now = { stripe_subscription_id: "sub_new", status: "active" };
  assert.equal(subAction(now, { id: "sub_old", status: "canceled" }), "ignore");
  assert.equal(subAction(now, { id: "sub_new", status: "canceled" }), "sync");
  assert.equal(subAction(now, { id: "sub_x", status: "trialing" }), "double");
  assert.equal(subAction({ stripe_subscription_id: "sub_old", status: "canceled" }, { id: "sub_new", status: "trialing" }), "sync");
  assert.equal(subAction(null, { id: "a", status: "active" }), "sync");
});
test("the trial isn't used up while the website is being built", () => {
  assert.equal(trialUsed({ trial_end: 9, metadata: { awaiting_go_live: "true" } }), false);
  assert.equal(trialUsed({ trial_end: 9, metadata: {} }), true);
  assert.equal(trialUsed({ trial_end: null }), false);
});
test("only a customer's own uploads are used", () => {
  assert.equal(ownFile("u1", "u1/a.jpg"), true);
  for (const bad of ["u2/a.jpg", "u1/../u2/a.jpg", null, 5, "u1"]) assert.equal(ownFile("u1", bad), false);
});
test("holiday mode closes the shop and ends by itself", () => {
  const h = { on: true, back: "2027-01-10" };
  assert.match(shopClosed(true, h, new Date("2027-01-09T23:00:00Z")).message, /Sunday,? 10 January/);
  assert.equal(shopClosed(true, h, new Date("2027-01-10T00:01:00Z")).closed, false);
  assert.equal(shopClosed(false, { on: false }).closed, true);
  assert.equal(shopClosed(undefined, undefined).closed, false);
});
test("orders can only change before printing", () => {
  assert.equal(canChange({ status: "paid", made: [] }), true);
  assert.equal(canChange({ status: "paid", made: [0] }), false);
  assert.equal(canChange({ status: "printing" }), false);
});
test("addresses", () => {
  assert.equal(cleanAddress({ name: "Jo", line1: "1 St", city: "Exeter", postcode: "ex1 1aa" }).ok, true);
  assert.equal(cleanAddress({ name: "Jo", line1: "1 St", city: "Exeter", postcode: "75001" }).ok, false);
  assert.equal(cleanAddress({ name: "", line1: "1 St", city: "Exeter", postcode: "EX1 1AA" }).ok, false);
});
test("discount is what wasn't paid", () => {
  assert.equal(discountOf({ subtotal_pence: 1000, postage_pence: 399, total_pence: 1299 }), 100);
  assert.equal(discountOf({ subtotal_pence: 1000, postage_pence: 399, total_pence: 1399 }), 0);
});
test("questionnaire reminder goes once, to paying customers, after 3 days", () => {
  const now = new Date("2026-12-29T12:00:00Z"), d = (n: number) => new Date(now.getTime() - n * 864e5).toISOString();
  const p = (o: object) => ({ user_id: "a", status: "draft", updated_at: d(4), reminded_at: null, ...o });
  const pick = (o: object, pay = ["a"]) => questionnaireTargets([p(o)], new Set(pay), now).length;
  assert.equal(pick({}), 1); assert.equal(pick({ updated_at: d(1) }), 0); assert.equal(pick({ updated_at: d(40) }), 0);
  assert.equal(pick({ reminded_at: d(1) }), 0); assert.equal(pick({ status: "submitted" }), 0); assert.equal(pick({}, []), 0);
});
test("feed counts what needs doing", () => {
  const now = new Date("2026-12-29T12:00:00Z"), d = (n: number) => new Date(now.getTime() - n * 864e5).toISOString();
  const f = buildFeed({
    orders: [{ status: "paid", paid_at: d(1), total_pence: 1000 }, { status: "printing", paid_at: d(9), total_pence: 500 }, { status: "refunded", paid_at: d(1), total_pence: 900 }],
    custom: [{ status: "new", submitted_at: d(1) }, { status: "new", submitted_at: null }], projects: [{ status: "submitted" }], changes: [{ status: "done" }],
    stock: [{ name: "Boxes", quantity: 2, unit: "", reorder_at: 5 }, { name: "Seeds", quantity: 9, reorder_at: 5 }], spools: [{ colour: "Orange", material: "PETG", total_g: 1000, remaining_g: 100 }], problems: 0, profiles: [{ created_at: d(2) }],
  }, now);
  assert.deepEqual([f.to_print, f.late, f.custom_waiting, f.sites_to_draft, f.changes_open, f.week.orders, f.week.pence, f.week.accounts], [2, 1, 1, 1, 0, 1, 1000, 1]);
  assert.deepEqual(f.low_stock, ["Boxes: 2 left", "Orange PETG: 100 g left"]);
});
test("low stock is only mentioned once until it recovers", () => {
  assert.deepEqual(newlyLow(["Boxes: 2 left"], []), { fresh: ["Boxes: 2 left"], remember: ["Boxes"] });
  assert.deepEqual(newlyLow(["Boxes: 1 left"], ["Boxes"]).fresh, []);
  assert.deepEqual(newlyLow([], ["Boxes"]).remember, []);
});
const site = { team: [{ name: "Al", role: "", bio: "", photo: "al.jpg" }, { name: "Bo", role: "", bio: "", photo: "bo.jpg" }], testimonials: [{ quote: "Good", name: "X", detail: "", rating: null }] };
test("AI edits: photos stay with the right person", () => {
  const r: any = validatePatch(site, { team: [{ name: "Bo", role: "Boss", bio: "" }] });
  assert.equal(r.site.team[0].photo, "bo.jpg");
  const n: any = validatePatch(site, { team: [{ name: "Al" }, { name: "Cy" }, { name: "Bo" }] });
  assert.deepEqual(n.site.team.map((x: any) => x.photo), ["al.jpg", null, "bo.jpg"]);
  const rename: any = validatePatch(site, { team: [{ name: "Alan" }, { name: "Bo" }] });
  assert.equal(rename.site.team[0].photo, "al.jpg");
});
test("AI edits: never invent a star rating", () => {
  const r: any = validatePatch(site, { testimonials: [{ quote: "Very good", name: "X", detail: "", rating: null }] });
  assert.equal(r.site.testimonials[0].rating, null);
});
