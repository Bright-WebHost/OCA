import { orders as loadOrders, menu as loadMenu, tables as loadTables } from "@/lib/store";
import { getSettings, HttpError, str, needRole, type Ctx } from "@/lib/dashboard/server";
import type { Handler, Body } from "./index";
import { stockHandler } from "./stock";
import { menuHandler } from "./menu";
import { ordersHandler } from "./orders";

// Only offer operations we can resolve against current data. Rebuild the preview
// on confirmation so an outdated or misleading summary cannot authorize a change.
async function preview(ctx:Ctx,a:Body) {
  const type = str(a.type,32);
  const item = str(a.item,120);
  const qty = Number(a.qty);
  if (["stock_add","stock_remove","stock_set"].includes(type) && ctx.admin &&
      Number.isFinite(qty) && qty >= 0 && (qty>0 || type==="stock_set")) {
    const {data}=await ctx.admin.from("ingredients").select("id,name,unit,quantity").eq("track_stock",true).throwOnError();
    const matches=data?.filter(r=>r.name.toLowerCase()===item.toLowerCase());
    if (matches?.length===1) {
      const r=matches[0];
      return {type,item,id:r.id,qty,summary:[type.replace("_"," "),qty,r.unit,"of",r.name,"(current",r.quantity,r.unit+")"].join(" ")};
    }
  }
  if (type==="dish_available" && typeof a.available==="boolean") {
    const matches=(await loadMenu()).filter(d=>d.name.toLowerCase()===item.toLowerCase());
    if (matches.length===1) return {type,item,id:matches[0].id,available:a.available,summary:(a.available?"Make available: ":"Mark sold out: ")+item};
  }
  if (type==="order_accept") {
    const order = Number(a.order);
    const current = await ordersHandler.get!(ctx,new URLSearchParams("pending=1")) as {orders:Array<{order_number:number;id:string}>};
    const target=current.orders.find(o=>o.order_number===order);
    if (target) return {type,id:target.id,order,summary:"Accept order #"+order+" with 20 minutes preparation"};
  }
  return null;
}

const IST_MS = 330 * 60000;
const istDay = (iso: string) => new Date(new Date(iso).getTime() + IST_MS).toISOString().slice(0, 10);

/** Live restaurant data the assistant answers from (read-only). */
async function snapshot(ctx: Ctx) {
  const [orders, dishes, tables] = await Promise.all([loadOrders({limit:Infinity}), loadMenu(), loadTables()]);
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
      const { data, error } = await ctx.admin.from("ingredients").select("name, unit, quantity, reorder_level").eq("track_stock",true);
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

      const stock = /^add\s+([0-9.]+)\s+(.+?)\s+to stock$/i.exec(prompt);
      const accept = /^accept order #?(\d+)$/i.exec(prompt);
      const dish = /^mark (.+?) (sold out|available)$/i.exec(prompt);
      const action = stock ? {type:"stock_add",qty:stock[1],item:stock[2]} :
        accept ? {type:"order_accept",order:accept[1]} :
        dish ? {type:"dish_available",item:dish[1],available:dish[2].toLowerCase()==="available"} : null;
      if (action) {
        const result=await preview(ctx,action);
        return result ? {reply:"Review this change before confirming.",proposals:[result]} :
          {reply:"No unique match. Check the exact name or pending order number.",proposals:[]};
      }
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
          if (reply) {
            const suggestion = out.proposals?.length===1 ? await preview(ctx,out.proposals[0]) : null;
            return {reply:String(reply),proposals:suggestion?[suggestion]:[]};
          }
        } catch {
          /* fall through to the built-in answer */
        }
      }

      return {
        reply: localAnswer(prompt.toLowerCase(), data) + (settings.ai_webhook_url ? "" : "\n\n(Live data summary. Connect the AI webhook in Settings for free-form answers.)"),
        proposals: [],
      };
    },

    async execute(ctx,body) {
      needRole(ctx,"manager","owner");
      if (!Array.isArray(body.actions) || body.actions.length!==1) throw new HttpError(400,"Confirm one change at a time");
      const requested=body.actions[0];
      const a=await preview(ctx,requested);
      if (!a || a.id!==requested.id || a.summary!==requested.summary) throw new HttpError(409,"Data changed. Ask again before confirming.");
      if (a.type==="dish_available") await menuHandler.actions!.toggle_item(ctx,{id:a.id,is_active:a.available});
      else if (a.type==="order_accept") await ordersHandler.actions!.accept(ctx,{orderId:a.id,prepMinutes:20});
      else {
        const entry={type:"ingredient",id:a.id,qty:a.qty};
        if (a.type==="stock_set") await stockHandler.actions!.stockTake(ctx,{counts:[{...entry,counted:a.qty}]});
        else await stockHandler.actions![a.type==="stock_add"?"restock":"waste"](ctx,entry);
      }
      return {summary:"Saved. "+a.summary};
    },
  },
};
