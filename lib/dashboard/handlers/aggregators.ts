import { HttpError, optStr, str, type Ctx } from "@/lib/dashboard/server";
import { isBoss } from "@/lib/dashboard/access";
import type { Handler } from "./index";

const PLATFORMS = ["zomato", "swiggy"];
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Zomato / Swiggy sales typed in at the POS (one row per order: platform + amount + day).
 * Reads never fail the page: until supabase/06_pos_aggregators_dayclose_promostats.sql is run the list is simply empty.
 */
export const aggregatorsHandler: Handler = {
  sections: ["pos", "analytics", "pnl"],
  async get(ctx, params) {
    if (!ctx.admin) return { sales: [] };
    const from = params.get("from") ?? "";
    const to = params.get("to") ?? "";
    let q = ctx.admin
      .from("aggregator_sales")
      .select("id, platform, amount_paise, sale_date, note, created_by_name, created_at")
      .order("created_at", { ascending: false })
      .order("id");
    if (DAY.test(from)) q = q.gte("sale_date", from);
    if (DAY.test(to)) q = q.lte("sale_date", to);
    const sales = [];
    for (;;) {
      const {data,error}=await q.range(sales.length,sales.length+499);
      if (error) throw error;
      sales.push(...data);
      if (data.length < 500) return {sales};
    }
  },
  actions: {
    async add(ctx: Ctx, b) {
      if (!ctx.admin) throw new HttpError(400, "Supabase required");
      const platform = str(b.platform, 20).toLowerCase();
      if (!PLATFORMS.includes(platform)) throw new HttpError(400, "Pick Zomato or Swiggy");
      const rupees = Number(b.amount ?? 0);
      if (!Number.isFinite(rupees)) throw new HttpError(400, "Enter the amount in rupees");
      const amount = Math.round(rupees * 100);
      if (amount < 100 || amount > 10_000_000) throw new HttpError(400, "Enter the amount in rupees");
      const date = str(b.date, 10);
      if (!DAY.test(date)) throw new HttpError(400, "Invalid date");
      const diff = Math.abs(new Date(`${date}T00:00:00Z`).getTime() - Date.now());
      if (diff > 3 * 86400000) throw new HttpError(400, "That date is not today");
      const { data, error } = await ctx.admin
        .from("aggregator_sales")
        .insert({
          platform,
          amount_paise: amount,
          sale_date: date,
          note: optStr(b.note, 120),
          created_by_name: ctx.staff.name,
        })
        .select("id")
        .single();
      if (error) {
        throw new HttpError(500, "Could not save. Run the latest database update (06_pos_aggregators_dayclose_promostats.sql).");
      }
      return { id: data.id };
    },
    async remove(ctx: Ctx, b) {
      if (!ctx.admin) throw new HttpError(400, "Supabase required");
      const rowId = str(b.id, 64);
      if (!rowId) throw new HttpError(400, "Missing id");
      const row = await ctx.admin
        .from("aggregator_sales")
        .select("id, created_at")
        .eq("id", rowId)
        .maybeSingle();
      if (!row.data) throw new HttpError(404, "Entry not found");
      if (!isBoss(ctx.staff.role) && Date.now() - new Date(row.data.created_at).getTime() > 12 * 3600000) {
        throw new HttpError(403, "Only a manager can remove older entries");
      }
      const { error } = await ctx.admin.from("aggregator_sales").delete().eq("id", row.data.id);
      if (error) throw new HttpError(500, "Could not remove the entry");
      return { ok: true };
    },
  },
};
