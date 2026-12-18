import { orders as loadOrders, menu as loadMenu, tables as loadTables } from "@/lib/store";
import { getSettings, HttpError, str, type Ctx } from "@/lib/dashboard/server";
import type { Handler } from "./index";

const IST_MS = 330 * 60000;
const istDay = (iso: string) => new Date(new Date(iso).getTime() + IST_MS).toISOString().slice(0, 10);

/** Live restaurant data the assistant answers from (read-only). */
async function snapshot(ctx: Ctx) {
  const [orders, dishes, tables] = await Promise.all([loadOrders(), loadMenu(), loadTables()]);
  const today = istDay(new Date().toISOString());
  const todayOrders = orders.filter((o) => o.created_at && istDay(o.created_at) === today && o.status !== "cancelled");
  const revenue = todayOrders.reduce((s, o) => s + (o.total || 0), 0);
  const byStatus: Record<string, number> = {};
  for (const o of orders.filter((o) => istDay(o.created_at) === today)) byStatus[o.status] = (byStatus[o.status] || 0) + 1;
  const byType: Record<string, number> = {};
  for (const o of todayOrders) {
    const m = o.checkout?.mode ?? "table";
    byType[m] = (byType[m] || 0) + 1;
  }
  const itemQty = new Map<string, number>();
  for (const o of todayOrders) for (const l of o.lines ?? []) itemQty.set(l.name, (itemQty.get(l.name) || 0) + l.qty);
  const topItems = [...itemQty].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([name, qty]) => ({ name, qty }));
  const pending = orders
    .filter((o) => o.status === "New" || o.status === "pending")
    .map((o) => ({ ref: o.id.slice(0, 6).toUpperCase(), table: o.table_name, total: o.total }));
  const openTableOrders = orders.filter(
    (o) =>
      o.checkout?.mode === "table" &&
      !["Served", "delivered", "cancelled"].includes(o.status),
  );
  const openTables = [...new Set(openTableOrders.map((o) => o.table_name))];

  let lowStock: Array<{ name: string; quantity: number; unit: string; reorder_level: number | null }> = [];
  let stockKnown = false;
  if (ctx.admin) {
    try {
      const { data, error } = await ctx.admin.from("ingredients").select("name, unit, quantity, reorder_level");
      if (!error && data) {
        stockKnown = true;
        lowStock = data
          .filter((i) => i.reorder_level != null && Number(i.quantity) <= Number(i.reorder_level))
          .map((i) => ({ name: i.name, quantity: Number(i.quantity), unit: i.unit, reorder_level: i.reorder_level }));
      }
    } catch {
      /* stock tables optional */
    }
  }
  return {
    date: today,
    todaySales: { orders: todayOrders.length, revenueRupees: revenue, byType, topItems },
    ordersByStatusToday: byStatus,
    pendingOrders: pending,
    tables: { configured: tables.length, withActiveOrders: openTables },
    menu: { total: dishes.length, available: dishes.filter((d) => d.available).length, soldOut: dishes.filter((d) => !d.available).map((d) => d.name) },
    lowStockIngredients: stockKnown ? lowStock : "unavailable",
  };
}

type Snap = Awaited<ReturnType<typeof snapshot>>;

function localAnswer(q: string, d: Snap) {
  const t = d.todaySales;
  const low = Array.isArray(d.lowStockIngredients) ? d.lowStockIngredients : null;
  const parts: string[] = [];
  const all = !/sales|revenue|stock|sold out|low|table|pending/.test(q);
  if (all || /sales|revenue|today/.test(q))
    parts.push(`Today's sales: ₹${t.revenueRupees} from ${t.orders} order(s)${t.topItems.length ? `. Top items: ${t.topItems.map((i) => `${i.name} ×${i.qty}`).join(", ")}` : ""}.`);
  if (all || /pending|order/.test(q))
    parts.push(d.pendingOrders.length ? `Pending orders (${d.pendingOrders.length}): ${d.pendingOrders.map((o) => `#${o.ref} ${o.table} ₹${o.total}`).join("; ")}.` : "No pending orders.");
  if (all || /table|open/.test(q))
    parts.push(`${d.tables.configured} tables configured; ${d.tables.withActiveOrders.length ? `active orders at ${d.tables.withActiveOrders.join(", ")}` : "no tables with active orders"}.`);
  if (all || /stock|sold out|low/.test(q)) {
    parts.push(low === null ? "Ingredient stock data is not available." : low.length ? `Low stock: ${low.map((i) => `${i.name} (${i.quantity} ${i.unit})`).join(", ")}.` : "No ingredients are below their reorder level.");
    parts.push(d.menu.soldOut.length ? `Sold out dishes: ${d.menu.soldOut.slice(0, 10).join(", ")}.` : `All ${d.menu.total} dishes are available.`);
  }
  return parts.join("\n");
}

export const aiHandler: Handler = {
  sections: ["ai"],
  async get(ctx) {
    const settings = await getSettings(ctx);
    return {
      configured: Boolean(settings.ai_webhook_url),
      restaurantName: ctx.branch.name,
    };
  },
  actions: {
    async ask(ctx, body) {
      const prompt = str(body.question ?? body.prompt, 1000);
      if (!prompt) throw new HttpError(400, "Ask a question first");
      const settings = await getSettings(ctx);

      const data = await snapshot(ctx);

      if (settings.ai_webhook_url) {
        try {
          const enriched =
            `${prompt}

[LIVE RESTAURANT DATA for ${ctx.branch.name} — answer only from this data; never say data is unavailable if it appears here]
` +
            JSON.stringify(data);
          const res = await fetch(settings.ai_webhook_url, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            signal: AbortSignal.timeout(25000),
            body: JSON.stringify({
              question: enriched,
              prompt: enriched,
              originalQuestion: prompt,
              context: data,
              history: body.history ?? [],
              restaurant: ctx.branch.name,
            }),
          });
          if (!res.ok) throw new Error(`AI webhook ${res.status}`);
          const out = await res.json().catch(() => ({}));
          const reply = out.reply ?? out.output ?? out.text;
          if (reply) return { reply: String(reply), proposals: Array.isArray(out.proposals) ? out.proposals : [] };
        } catch {
          /* fall through to the built-in answer */
        }
      }

      return {
        reply: localAnswer(prompt.toLowerCase(), data) + (settings.ai_webhook_url ? "" : "\n\n(Live data summary. Connect the AI webhook in Settings for free-form answers.)"),
        proposals: [],
      };
    },

    async execute() {
      throw new HttpError(
        400,
        "Connect the One Craving Away | Dashboard AI n8n webhook in Settings to execute AI actions.",
      );
    },
  },
};
