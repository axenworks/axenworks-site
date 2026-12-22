// Pure shop rules: stock status, prices and dispatch times. No imports, so they run in tests and in Deno.
// shop/basket.js mirrors priceOf and waitFor for display; the server's answer always wins.

export type Stock = { status?: string; extra_days?: number };

// A colour is only as available as its material, and the longer wait counts.
export function combine(material: Stock, colour: Stock): { status: string; extra: number } {
  const both = [material, colour];
  if (both.some((x) => x.status === "unavailable")) return { status: "unavailable", extra: 0 };
  const waits = both.filter((x) => x.status === "on_order").map((x) => Number(x.extra_days) || 7);
  return waits.length ? { status: "on_order", extra: Math.max(...waits) } : { status: "available", extra: 0 };
}

// Price of one item in pence, including the extra for its pot shape.
export function priceOf(item: any, style?: { extra?: number }): number {
  const usesStyle = (item.options ?? []).includes("style");
  return Number(item.price) + (usesStyle ? Number(style?.extra ?? 0) * Number(item.pots ?? 1) : 0);
}

// Swap the database's products and pot shapes into the catalogue. Categories and options stay in the file.
export function withProducts(cat: any, products: any[], styles: any[]): any {
  const known: Record<string, any> = {};
  for (const g of cat.print.categories) for (const it of g.items) known[it.id] = it;
  for (const it of cat.grow.items) known[it.id] = it;
  const item = (r: any) => {
    const k = known[r.id] ?? {};
    const out: any = { ...k, id: r.id, name: r.name, desc: r.description ?? "", size: r.size ?? "", price: r.price_pence };
    delete out.was;
    delete out.pack;
    if (r.was_pence) out.was = r.was_pence;
    if (r.pack) out.pack = r.pack;
    if (r.photo) out.photo = r.photo;
    if (!known[r.id]) out.added = true;
    if (r.studio === "grow") {
      out.type = r.category;
      if (!k.options) out.options = r.category === "kit" || r.category === "set" ? ["style", "colour", "seed"] : r.category === "pot" ? ["style", "colour"] : ["colour"];
    }
    return out;
  };
  const rows = [...products].sort((a, b) => a.sort - b.sort);
  return {
    ...cat,
    print: {
      ...cat.print,
      categories: cat.print.categories
        .map((g: any) => ({ ...g, items: rows.filter((r) => r.studio === "print" && r.category === g.id).map(item) }))
        .filter((g: any) => g.items.length),
    },
    grow: {
      ...cat.grow,
      items: rows.filter((r) => r.studio === "grow").map(item),
      styles: styles.length ? [...styles].sort((a, b) => a.sort - b.sort).map((s) => ({ id: s.id, name: s.name, extra: s.extra_pence })) : cat.grow.styles,
    },
  };
}
