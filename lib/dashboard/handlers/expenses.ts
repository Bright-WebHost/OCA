import { HttpError, int, needRole, str } from "@/lib/dashboard/server";
import type { Handler } from "./index";

export const expensesHandler: Handler = {
  sections: ["pnl", "analytics"],
  async get(ctx) {
    if (!ctx.admin) return { expenses: [] };
    try {
      const { data } = await ctx.admin
        .from("expenses")
        .select("*")
        .order("expense_date", { ascending: false })
        .limit(300);
      return { expenses: data ?? [] };
    } catch {
      return { expenses: [] };
    }
  },
  actions: {
    async add(ctx, body) {
      needRole(ctx, "owner", "manager");
      if (!ctx.admin) throw new HttpError(400, "Connect Supabase to record expenses.");
      const category = str(body.category, 80) || "Other";
      const description = str(body.description ?? body.note, 200) || category;
      const amountPaise = int(body.amount_paise ?? (Number(body.amount || 0) * 100), 0);
      const expenseDate = str(body.expense_date, 20) || new Date().toISOString().slice(0, 10);
      if (amountPaise <= 0) throw new HttpError(400, "Enter a valid amount");
      const { error } = await ctx.admin.from("expenses").insert({
        category,
        description,
        amount_paise: amountPaise,
        expense_date: expenseDate,
        created_by: ctx.staff.name,
      });
      if (error) throw new HttpError(500, error.message);
      return { ok: true };
    },
    async create(ctx, body) {
      needRole(ctx, "owner", "manager");
      if (!ctx.admin) throw new HttpError(400, "Connect Supabase to record expenses.");
      const category = str(body.category, 80) || "Other";
      const description = str(body.description, 200);
      const amountPaise = int(body.amount_paise, 0);
      const expenseDate = str(body.expense_date, 20) || new Date().toISOString().slice(0, 10);
      if (!description || amountPaise <= 0) throw new HttpError(400, "Enter description and amount");
      const { error } = await ctx.admin.from("expenses").insert({
        category,
        description,
        amount_paise: amountPaise,
        expense_date: expenseDate,
        created_by: ctx.staff.name,
      });
      if (error) throw new HttpError(500, error.message);
      return { ok: true };
    },
    async remove(ctx, body) {
      needRole(ctx, "owner", "manager");
      if (!ctx.admin) throw new HttpError(400, "Supabase required");
      await ctx.admin.from("expenses").delete().eq("id", str(body.id, 64));
      return { ok: true };
    },
  },
};
