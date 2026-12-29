import { test as nodeTest } from "node:test";
import { readFile } from "node:fs/promises";
import { combine, priceOf, withProducts } from "./stock.ts";
const eq = (a: unknown, b: unknown) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${JSON.stringify(a)} != ${JSON.stringify(b)}`); };

nodeTest("a colour is only as available as its material", () => {
  eq(combine({ status: "available" }, { status: "available" }), { status: "available", extra: 0 });
  eq(combine({}, {}), { status: "available", extra: 0 }); // before the migration runs
  eq(combine({ status: "unavailable" }, { status: "available" }).status, "unavailable");
  eq(combine({ status: "on_order", extra_days: 5 }, { status: "on_order", extra_days: 12 }), { status: "on_order", extra: 12 });
  eq(combine({ status: "on_order", extra_days: 5 }, { status: "unavailable" }).status, "unavailable");
});
nodeTest("pot shape adds to the price only where a shape is chosen", () => {
  eq(priceOf({ price: 799, options: ["style"] }, { extra: 200 }), 999);
  eq(priceOf({ price: 2299, options: ["style"], pots: 3 }, { extra: 200 }), 2899);
  eq(priceOf({ price: 399, options: ["colour"] }, { extra: 200 }), 399);
  eq(priceOf({ price: 799, options: ["style"] }), 799);
});
nodeTest("database products replace the file, hidden ones go, new ones get options", async () => {
  const cat = JSON.parse(await readFile(new URL("../../../shop/catalog.json", import.meta.url), "utf8"));
  const first = cat.print.categories[0].items[0];
  const r = (o: any) => ({ description: "", size: "", was_pence: null, pack: null, photo: null, sort: 1, ...o });
  const out = withProducts(cat, [
    r({ id: first.id, studio: "print", category: cat.print.categories[0].id, name: "New name", price_pence: 1234 }),
    r({ id: "kit_5", studio: "grow", category: "kit", name: "Kit", price_pence: 900 }),
    r({ id: "new_pot", studio: "grow", category: "pot", name: "Pot", price_pence: 500 }),
  ], []);
  eq(out.print.categories.length, 1);
  eq([out.print.categories[0].items[0].name, out.print.categories[0].items[0].price], ["New name", 1234]);
  eq(out.grow.items.map((i: any) => i.options), [cat.grow.items[0].options, ["style", "colour"]]);
  eq(out.grow.styles, cat.grow.styles);
});
