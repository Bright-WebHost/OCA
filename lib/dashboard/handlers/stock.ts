import { HttpError, needRole, str, type Ctx } from "@/lib/dashboard/server";
import { menuHandler } from "./menu";
import type { Body, Handler } from "./index";

function database(ctx: Ctx) {
  needRole(ctx,"owner","manager");
  if (!ctx.admin) throw new HttpError(400,"Connect Supabase to manage inventory.");
  return ctx.admin;
}

function amount(value: unknown, scale = 1) {
  if (value == null || value === "") return null;
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) throw new HttpError(400,"Invalid inventory value");
  return scale === 1 ? n : Math.round(n * scale);
}

function ingredient(b: Body) {
  const name = str(b.name,120);
  const quantity = amount(b.qty ?? b.quantity);
  if (!name || quantity == null) throw new HttpError(400,"Name and quantity required");
  return {
    ...(b.id ? {id:b.id} : {}), name, quantity, category:str(b.category,80)||null, unit:str(b.unit,20)||"kg",
    reorder_level:amount(b.lowStock ?? b.reorder_level), par_level:amount(b.parLevel ?? b.par_level),
    cost_paise:b.cost !== undefined ? amount(b.cost,100) : amount(b.cost_paise),
  };
}

async function save(ctx: Ctx, rows: Body[]) {
  const db = database(ctx);
  if (!Array.isArray(rows) || !rows.length) throw new HttpError(400,"No ingredients selected");
  const payload = rows.map(b=>({...ingredient(b),stock_updated_by:ctx.staff.name,updated_at:new Date().toISOString()}));
  await db.from("ingredients").upsert(payload,{defaultToNull:false}).throwOnError();
  const updated = rows.filter(b=>b.id).length;
  return {ok:true,created:rows.length-updated,updated};
}

async function move(ctx: Ctx, reason: string, entries: Body[]) {
  const db = database(ctx);
  if (!Array.isArray(entries)) throw new HttpError(400,"Select stock");
  const rows = entries.filter(b=>reason==="top_up_par" || (reason==="stock_take" ? b.counted : b.qty ?? b.delta) !== "")
    .map(b=>({kind:b.type,id:b.id,qty:b.counted ?? b.qty ?? b.delta,cost:amount(b.cost,100),
      supplier:str(b.supplier,120)||null,note:str(b.note,200)||null,expiry:str(b.expiry,10)||null}));
  if (!rows.length) throw new HttpError(400,"No quantities entered");
  const {data,error} = await db.rpc("oca_stock",{entries:rows,operation:reason,operator_name:ctx.staff.name});
  if (error) throw new HttpError(400,error.message);
  return {ok:true,count:data};
}

export const stockHandler: Handler = {
  sections:["stock","pnl"],
  async get(ctx,params) {
    if (params.get("view")==="movements") {
      if (!ctx.admin) return {movements:[]};
      const movements = [];
      for (;;) {
        let query = ctx.admin.from("stock_movements").select("*").order("created_at",{ascending:false}).order("id");
        if (params.get("since")) query=query.gte("created_at",params.get("since")!);
        if (params.get("until")) query=query.lt("created_at",params.get("until")!);
        const {data,error}=await query.range(movements.length,movements.length+499);
        if (error) throw error;
        movements.push(...data);
        if (data.length<500) return {movements};
      }
    }
    const menu = await menuHandler.get!(ctx,params) as object;
    const {data}=ctx.admin ? await ctx.admin.from("stock_movements").select("supplier_name").not("supplier_name","is",null).throwOnError() : {data:[]};
    return {...menu,suppliers:[...new Set(data?.map(r=>r.supplier_name))]};
  },
  actions:{
    saveIngredient:(ctx,b)=>save(ctx,[b]),
    create_ingredient:(ctx,b)=>save(ctx,[b]),
    importCsv:(ctx,b)=>save(ctx,b.rows),
    bump:(ctx,b)=>move(ctx,"manual_adjust",[b]),
    restock:(ctx,b)=>move(ctx,"restock",[b]),
    waste:(ctx,b)=>move(ctx,"waste",[b]),
    topUp:(ctx,b)=>move(ctx,"top_up_par",[b]),
    bulkRestock:(ctx,b)=>move(ctx,"restock",b.rows),
    stockTake:(ctx,b)=>move(ctx,"stock_take",b.counts),
    async history(ctx,b) {
      const {data}=await database(ctx).from("stock_movements").select("*").eq("entity_type",b.type)
        .eq("entity_id",b.id).order("created_at",{ascending:false}).limit(100).throwOnError();
      return {movements:data};
    },
    async cost(ctx,b) {
      await database(ctx).from("ingredients").update({cost_paise:amount(b.cost,100)}).eq("id",b.id).select("id").single().throwOnError();
      return {ok:true};
    },
    async archiveIngredient(ctx,b) {
      await database(ctx).from("ingredients").update({track_stock:false}).eq("id",b.id).select("id").single().throwOnError();
      return {ok:true};
    },
    async deleteIngredient(ctx,b) {
      const db = database(ctx);
      const {data}=await db.from("recipes").select("id").eq("stock_item_id",b.id).limit(1).throwOnError();
      if (data?.length) return {inRecipe:true};
      await db.from("ingredients").delete().eq("id",b.id).select("id").single().throwOnError();
      return {ok:true};
    }
  }
};
