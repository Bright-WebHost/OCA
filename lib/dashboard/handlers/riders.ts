import { HttpError, int, needRole, optStr, str } from "@/lib/dashboard/server";
import type { Handler } from "./index";

export const ridersHandler: Handler = {
  sections: ["riders", "orders"],
  async get(ctx) {
    if (!ctx.admin) return { riders: [], payments: [] };
    const {data:riders,error} = await ctx.admin.from("riders").select("*").order("name");
    if (error) throw error;
    if (ctx.staff.role==="staff") return {riders,payments:[]};
    const payments = [];
    for (;;) {
      const {data,error} = await ctx.admin.from("rider_payments").select("*")
        .order("created_at",{ascending:false}).order("id").range(payments.length,payments.length+499);
      if (error) throw error;
      payments.push(...data);
      if (data.length<500) return {riders,payments};
    }
  },
  actions: {
    async add(ctx, body) {
      needRole(ctx, "owner", "manager");
      if (!ctx.admin) throw new HttpError(400, "Connect Supabase to manage riders.");
      const name = str(body.name, 80);
      const phone = str(body.phone, 20);
      if (!name || !phone) throw new HttpError(400, "Enter rider name and phone");
      const { error } = await ctx.admin.from("riders").insert({ name, phone, is_active: true });
      if (error) throw new HttpError(500, error.message);
      return { ok: true };
    },
    async create(ctx, body) {
      needRole(ctx, "owner", "manager");
      if (!ctx.admin) throw new HttpError(400, "Connect Supabase to manage riders.");
      const name = str(body.name, 80);
      const phone = str(body.phone, 20);
      if (!name || !phone) throw new HttpError(400, "Enter rider name and phone");
      const { error } = await ctx.admin.from("riders").insert({ name, phone, is_active: true });
      if (error) throw new HttpError(500, error.message);
      return { ok: true };
    },
    async remove(ctx, body) {
      needRole(ctx, "owner", "manager");
      if (!ctx.admin) throw new HttpError(400, "Supabase required");
      await ctx.admin.from("riders").delete().eq("id", str(body.id, 64)).throwOnError();
      return { ok: true };
    },
    async handover(ctx, body) {
      needRole(ctx, "owner", "manager");
      if (!ctx.admin) throw new HttpError(400, "Supabase required");
      const riderId = str(body.id ?? body.riderId, 64);
      const amountPaise = body.amount != null ? Math.round(Number(body.amount) * 100) : int(body.amountPaise, 0);
      if (!riderId || !Number.isSafeInteger(amountPaise) || amountPaise <= 0) throw new HttpError(400, "Enter a valid amount");
      await ctx.admin.from("rider_payments").insert({
        rider_id: riderId,
        amount_paise: amountPaise,
        note: optStr(body.note, 200),
        received_by: ctx.staff.name,
      }).throwOnError();
      return { ok: true };
    },
    async toggle(ctx, body) {
      needRole(ctx, "owner", "manager");
      if (!ctx.admin) throw new HttpError(400, "Supabase required");
      if (typeof body.is_active !== "boolean") throw new HttpError(400, "Choose rider status");
      const { data } = await ctx.admin.from("riders").update({ is_active: body.is_active })
        .eq("id", str(body.id, 64)).select("is_active").single().throwOnError();
      return { active: data!.is_active };
    },
    async record_payment(ctx, body) {
      needRole(ctx, "owner", "manager");
      if (!ctx.admin) throw new HttpError(400, "Supabase required");
      const riderId = str(body.riderId, 64);
      const amountPaise = int(body.amountPaise, 0);
      if (!riderId || !Number.isSafeInteger(amountPaise) || amountPaise <= 0) throw new HttpError(400, "Enter a valid amount");
      await ctx.admin.from("rider_payments").insert({
        rider_id: riderId,
        amount_paise: amountPaise,
        note: optStr(body.note, 200),
        received_by: ctx.staff.name,
      }).throwOnError();
      return { ok: true };
    },
  },
};
