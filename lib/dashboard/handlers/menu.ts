import { categoryArt } from "@/lib/catalog";
import { revalidatePath } from "next/cache";
import { menu, editDish, client, cloud, addLocalDish, removeLocalDish } from "@/lib/store";
import { dietForDish } from "@/lib/ordering";
import { HttpError, needRole, str } from "@/lib/dashboard/server";
import type { DCategory, DMenuItem } from "@/lib/dashboard/types";
import type { Handler } from "./index";

async function uploadDishImage(
  file: unknown,
  itemId: number,
): Promise<string | null> {
  if (!cloud || !file || typeof file !== "object" || !("arrayBuffer" in file))
    return null;
  const f = file as File;
  if (!f.size) return null;
  const ext = (f.name.split(".").pop() || "webp").toLowerCase();
  const path = `dishes/${itemId}-${Date.now()}.${ext}`;
  const storage = client().storage;
  const { error: bucketErr } = await storage.createBucket("menu-images", {
    public: true,
  });
  if (bucketErr && !/already exists|duplicate/i.test(bucketErr.message))
    return null;
  const buf = Buffer.from(await f.arrayBuffer());
  const { error } = await storage.from("menu-images").upload(path, buf, {
    upsert: true,
    contentType: f.type || "image/webp",
  });
  if (error) return null;
  const { data } = storage.from("menu-images").getPublicUrl(path);
  return data.publicUrl;
}

export const menuHandler: Handler = {
  sections: ["menu", "pos", "stock", "pnl"],
  async get(ctx) {
    const dishes = await menu();
    const catNames = [...new Set(dishes.map((d) => d.category))];
    const categories: DCategory[] = catNames.map((name, i) => ({
      id: name,
      name,
      sort_order: i,
      is_active: true,
      image_url: null,
    }));
    const items: DMenuItem[] = dishes.map((d, i) => {
      const raw = d as unknown as Record<string, unknown>;
      const minPrice = Math.min(...Object.values(d.prices));
      return {
        id: String(d.id),
        category_id: d.category,
        name: d.name,
        description: d.notes || null,
        price_paise: Math.round(minPrice * 100),
        image_url:
          (typeof raw.image_url === "string" && raw.image_url) ||
          categoryArt(d.category),
        is_veg:
          dietForDish(
            d.category,
            d.name,
            typeof raw.is_veg === "boolean" ? raw.is_veg : null,
          ) === "Veg",
        is_active: d.available,
        sort_order: Number(raw.sort_order ?? i),
        featured: Boolean(raw.featured),
        track_stock: Boolean(raw.track_stock),
        stock_qty: Number(raw.stock_qty ?? 0),
        low_stock_threshold:
          raw.low_stock_threshold != null
            ? Number(raw.low_stock_threshold)
            : null,
        par_level: raw.par_level != null ? Number(raw.par_level) : null,
        stock_updated_at: raw.stock_updated_at as string || null,
        stock_updated_by: raw.stock_updated_by as string || null,
        prices: d.prices,
      };
    });

    let promotions: unknown[] = [];
    let ingredients: unknown[] = [];
    let recipes: unknown[] = [];
    if (ctx.admin) {
      {
        const [p, ing, rec] = await Promise.all([
          ctx.admin.from("promotions").select("*").order("sort_order"),
          ctx.admin.from("ingredients").select("*").order("name"),
          ctx.admin.from("recipes").select("*"),
        ]);
        if (ing.error || rec.error) throw ing.error || rec.error;
        promotions = p.data ?? [];
        ingredients = ing.data ?? [];
        recipes = (rec.data ?? []).map(r=>({...r,menu_item_id:String(r.menu_item_id)}));
      }
    }

    return { categories, items, ingredients, recipes, promotions };
  },
  actions: {
    async save(ctx, body) {
      needRole(ctx, "owner", "manager");
      const id = body.itemId ? Number(body.itemId) : null;
      const name = str(body.name, 120);
      const category = str(body.newCategory || body.categoryId, 80);
      const priceRupees = Math.round(Number(body.price));
      if (!name || !category || !Number.isFinite(priceRupees) || priceRupees <= 0) {
        throw new HttpError(400, "Name, category and valid price are required");
      }
      const notes = str(body.description, 250);
      const available =
        body.isActive !== undefined
          ? body.isActive === "true" || body.isActive === true
          : true;
      const isVeg = body.isVeg === "true" || body.isVeg === true;
      const featured = body.featured === "true" || body.featured === true;

      if (!cloud && body.image) throw new HttpError(400, "Image uploads require Supabase storage.");
      const dishes = await menu();
      const current = dishes.find(d=>d.id===id);
      if (id && !current) throw new HttpError(404,"Dish not found");
      const target = id ?? Math.max(0,...dishes.map(d=>d.id))+1;
      const recipe = body.recipe ? JSON.parse(body.recipe) : null;
      if (recipe && !cloud && recipe.length) throw new HttpError(400,"Recipes require Supabase");
      const count = (v:unknown) => {
        if (v == null || v === "") return null;
        const qty = Number(v);
        if (!Number.isSafeInteger(qty) || qty<0) throw new HttpError(400,"Enter a whole stock count");
        return qty;
      };
      const prices = {...current?.prices};
      prices[Object.keys(prices)[0] ?? "Regular"] = priceRupees;
      const uploaded = await uploadDishImage(body.image,target);
      if (body.image && !uploaded) throw new HttpError(400,"Image upload failed");
      const row = {category,name,notes,prices,available,featured,is_veg:body.isVeg===undefined?current?.is_veg:isVeg,
        ...(uploaded ? {image_url:uploaded} : {}),
        ...(body.trackStock != null ? {
          track_stock:String(body.trackStock)==="true",stock_qty:count(body.stockQty) ?? 0,
          low_stock_threshold:count(body.lowStock),par_level:count(body.parLevel),
          stock_updated_at:new Date().toISOString(),stock_updated_by:ctx.staff.name
        } : {})};
      if (cloud) {
        const {error}=await client().rpc("oca_save_dish",{dish_id:target,creating:!id,fields:row,recipe});
        if (error) throw new HttpError(400,error.message);
      } else if (current) await editDish({...current,...row});
      else addLocalDish(row);
      revalidatePath("/");
      return { ok: true };
    },

    async toggle(ctx, body) {
      needRole(ctx, "owner", "manager");
      const id = Number(body.itemId ?? body.id);
      const field = str(body.field, 30);
      const dishes = await menu();
      const d = dishes.find((x) => x.id === id);
      if (!d) throw new HttpError(404, "Dish not found");

      if (field === "featured") {
        const raw = d as unknown as Record<string, unknown>;
        const nextVal = !Boolean(raw.featured);
        if (cloud) {
          await client().from("menu").update({ featured: nextVal }).eq("id", id).throwOnError();
        } else await editDish({...d, featured: nextVal});
        revalidatePath("/");
        return { ok: true, value: nextVal };
      }

      const nextVal = !d.available;
      await editDish({ ...d, available: nextVal });
      revalidatePath("/");
      return { ok: true, value: nextVal };
    },

    async remove(ctx, body) {
      needRole(ctx, "owner", "manager");
      if (cloud) {
        await client()
          .from("menu")
          .delete()
          .eq("id", Number(body.itemId ?? body.id)).select("id").single().throwOnError();
      } else removeLocalDish(Number(body.itemId ?? body.id));
      revalidatePath("/");
      return { ok: true };
    },

    async toggle_item(ctx, body) {
      needRole(ctx, "owner", "manager");
      const id = Number(body.id);
      const dishes = await menu();
      const d = dishes.find((x) => x.id === id);
      if (!d) throw new HttpError(404, "Dish not found");
      await editDish({
        ...d,
        available: Boolean(body.is_active ?? !d.available),
      });
      revalidatePath("/");
      return { ok: true };
    },

    async update_item(ctx, body) {
      needRole(ctx, "owner", "manager");
      const id = Number(body.id);
      const dishes = await menu();
      const d = dishes.find((x) => x.id === id);
      if (!d) throw new HttpError(404, "Dish not found");
      const name = str(body.name, 120) || d.name;
      const notes =
        body.description !== undefined ? str(body.description, 250) : d.notes;
      const prices = { ...d.prices };
      if (typeof body.price_paise === "number" && body.price_paise > 0) {
        const firstKey = Object.keys(prices)[0] ?? "Regular";
        prices[firstKey] = Math.round(body.price_paise / 100);
      }
      await editDish({
        ...d,
        name,
        notes,
        prices,
        available:
          body.is_active !== undefined ? Boolean(body.is_active) : d.available,
      });
      revalidatePath("/");
      return { ok: true };
    },

    async toggle_featured(ctx, body) {
      needRole(ctx, "owner", "manager");
      if (cloud) {
        await client()
          .from("menu")
          .update({ featured: Boolean(body.featured) })
          .eq("id", Number(body.id));
      }
      revalidatePath("/");
      return { ok: true };
    },
  },
};
