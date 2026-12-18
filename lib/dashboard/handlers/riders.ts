import { HttpError, int, needRole, optStr, str } from "@/lib/dashboard/server";
import type { Handler } from "./index";

export const ridersHandler: Handler = {
  sections: ["riders", "orders"],
  async get(ctx) {
    if (!ctx.admin) return { riders: [], payments: [] };
    try {
      const [r, p] = await Promise.all([
        ctx.admin.from("riders").select("*").order("name"),
        ctx.admin.from("rider_payments").select("*").order("created_at", { ascending: false }).limit(200),
      ]);
      return { riders: r.data ?? [], payments: p.data ?? [] };
    } catch {
      return { riders: [], payments: [] };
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
      await ctx.admin.from("riders").delete().eq("id", str(body.id, 64));
      return { ok: true };
    },
    async handover(ctx, body) {
      needRole(ctx, "owner", "manager");
      if (!ctx.admin) throw new HttpError(400, "Supabase required");
      const riderId = str(body.id ?? body.riderId, 64);
      const amountPaise = int(body.amount ?? body.amountPaise, 0);
      if (!riderId || amountPaise <= 0) throw new HttpError(400, "Enter a valid amount");
      await ctx.admin.from("rider_payments").insert({
        rider_id: riderId,
        amount_paise: amountPaise,
        note: optStr(body.note, 200),
        received_by: ctx.staff.name,
      });
      return { ok: true };
    },
    async toggle(ctx, body) {
      needRole(ctx, "owner", "manager");
      if (!ctx.admin) throw new HttpError(400, "Supabase required");
      await ctx.admin.from("riders").update({ is_active: Boolean(body.is_active) }).eq("id", str(body.id, 64));
      return { ok: true };
    },
    async record_payment(ctx, body) {
      needRole(ctx, "owner", "manager");
      if (!ctx.admin) throw new HttpError(400, "Supabase required");
      const riderId = str(body.riderId, 64);
      const amountPaise = int(body.amountPaise, 0);
      if (!riderId || amountPaise <= 0) throw new HttpError(400, "Enter a valid amount");
      await ctx.admin.from("rider_payments").insert({
        rider_id: riderId,
        amount_paise: amountPaise,
        note: optStr(body.note, 200),
        received_by: ctx.staff.name,
      });
      return { ok: true };
    },
  },
};
