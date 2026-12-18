import { categoryArt } from "@/lib/catalog";
import { menu } from "@/lib/store";
import { dietOf } from "@/lib/ordering";
import { HttpError, int, needRole, optStr, str } from "@/lib/dashboard/server";
import type { DCategory, DMenuItem } from "@/lib/dashboard/types";
import type { Handler } from "./index";

export const stockHandler: Handler = {
  sections: ["stock", "pnl"],
  async get(ctx, params) {
    if (params.get("view") === "movements") {
      if (!ctx.admin) return { movements: [] };
      try {
        const { data } = await ctx.admin
          .from("stock_movements")
          .select("*")
          .order("created_at", { ascending: false })
          .limit(200);
        return { movements: data ?? [] };
      } catch {
        return { movements: [] };
      }
    }

    const dishes = await menu();
    const catNames = [...new Set(dishes.map((d) => d.category))];
    const categories: DCategory[] = catNames.map((name, i) => ({
      id: name,
      name,
      sort_order: i,
      is_active: true,
      image_url: null,
    }));
    const items: DMenuItem[] = dishes.map((d, i) => ({
      id: String(d.id),
      category_id: d.category,
      name: d.name,
      description: d.notes || null,
      price_paise: Math.min(...Object.values(d.prices)) * 100,
      image_url: d.image_url || categoryArt(d.category),
      is_veg: dietOf(d.category, d.name) === "Veg",
      is_active: d.available,
      sort_order: i,
      featured: false,
      track_stock: false,
      stock_qty: 0,
      low_stock_threshold: null,
      par_level: null,
      stock_updated_at: null,
      stock_updated_by: null,
    }));

    let ingredients: unknown[] = [];
    let recipes: unknown[] = [];
    let movements: unknown[] = [];

    if (ctx.admin) {
      try {
        const [ing, rec, mov] = await Promise.all([
          ctx.admin.from("ingredients").select("*").order("name"),
          ctx.admin.from("recipes").select("*"),
          ctx.admin
            .from("stock_movements")
            .select("*")
            .order("created_at", { ascending: false })
            .limit(200),
        ]);
        ingredients = ing.data ?? [];
        recipes = rec.data ?? [];
        movements = mov.data ?? [];
      } catch {
        // tables optional until 03_dashboard_schema.sql is run
      }
    }
    return { categories, items, ingredients, recipes, movements, suppliers: [] };
  },
  actions: {
    async saveIngredient(ctx, body) {
      needRole(ctx, "owner", "manager");
      if (!ctx.admin) throw new HttpError(400, "Connect Supabase to manage ingredients.");
      const id = optStr(body.id, 64);
      const name = str(body.name, 120);
      if (!name) throw new HttpError(400, "Enter an ingredient name");
      const row = {
        name,
        category: optStr(body.category, 80),
        unit: str(body.unit, 20) || "kg",
        quantity: Number(body.quantity ?? 0),
        reorder_level: body.reorder_level != null && body.reorder_level !== "" ? Number(body.reorder_level) : null,
        par_level: body.par_level != null && body.par_level !== "" ? Number(body.par_level) : null,
        cost_paise: body.cost_paise != null && body.cost_paise !== "" ? int(body.cost_paise) : null,
        nearest_expiry: optStr(body.nearest_expiry, 20),
        stock_updated_by: ctx.staff.name,
      };
      if (id) await ctx.admin.from("ingredients").update(row).eq("id", id);
      else await ctx.admin.from("ingredients").insert(row);
      return { ok: true };
    },
    async bump(ctx, body) {
      needRole(ctx, "owner", "manager");
      if (str(body.type) === "ingredient" && ctx.admin) {
        return stockHandler.actions!.move_ingredient(ctx, { id: body.id, delta: Number(body.delta ?? 0), reason: "manual_adjust" });
      }
      return { ok: true };
    },
    async restock(ctx, body) {
      needRole(ctx, "owner", "manager");
      if (str(body.type) === "ingredient" && ctx.admin) {
        return stockHandler.actions!.move_ingredient(ctx, { ...body, delta: Math.abs(Number(body.qty ?? body.delta ?? 0)), reason: "restock" });
      }
      return { ok: true };
    },
    async waste(ctx, body) {
      needRole(ctx, "owner", "manager");
      if (str(body.type) === "ingredient" && ctx.admin) {
        return stockHandler.actions!.move_ingredient(ctx, { ...body, delta: -Math.abs(Number(body.qty ?? body.delta ?? 0)), reason: "waste" });
      }
      return { ok: true };
    },
    async topUp() {
      return { ok: true };
    },
    async create_ingredient(ctx, body) {
      needRole(ctx, "owner", "manager");
      if (!ctx.admin)
        throw new HttpError(400, "Connect Supabase to manage ingredients.");
      const name = str(body.name, 120);
      if (!name) throw new HttpError(400, "Enter an ingredient name");
      const { error } = await ctx.admin.from("ingredients").insert({
        name,
        category: optStr(body.category, 80),
        unit: str(body.unit, 20) || "kg",
        quantity: Number(body.quantity ?? 0),
        reorder_level:
          body.reorder_level != null ? Number(body.reorder_level) : null,
        par_level: body.par_level != null ? Number(body.par_level) : null,
        cost_paise: body.cost_paise != null ? int(body.cost_paise) : null,
        nearest_expiry: optStr(body.nearest_expiry, 20),
        stock_updated_by: ctx.staff.name,
      });
      if (error) throw new HttpError(500, error.message);
      return { ok: true };
    },

    async move_ingredient(ctx, body) {
      needRole(ctx, "owner", "manager");
      if (!ctx.admin)
        throw new HttpError(400, "Connect Supabase to update stock.");
      const id = str(body.id, 64);
      const delta = Number(body.delta ?? 0);
      const reason = str(body.reason, 40) || "adjustment";
      const { data: cur } = await ctx.admin
        .from("ingredients")
        .select("*")
        .eq("id", id)
        .maybeSingle();
      if (!cur) throw new HttpError(404, "Ingredient not found");
      const nextQty = Math.max(0, Number(cur.quantity) + delta);
      await ctx.admin
        .from("ingredients")
        .update({
          quantity: nextQty,
          updated_at: new Date().toISOString(),
          stock_updated_by: ctx.staff.name,
        })
        .eq("id", id);
      await ctx.admin.from("stock_movements").insert({
        entity_type: "ingredient",
        entity_id: id,
        entity_name: cur.name,
        reason,
        qty_change: delta,
        balance_after: nextQty,
        unit: cur.unit,
        supplier_name: optStr(body.supplier_name, 120),
        cost_per_unit_paise:
          body.cost_per_unit_paise != null
            ? int(body.cost_per_unit_paise)
            : null,
        note: optStr(body.note, 200),
        staff: ctx.staff.name,
      });
      return { ok: true, quantity: nextQty };
    },
  },
};
