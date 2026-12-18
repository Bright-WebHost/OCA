import { HttpError, int, needRole, str } from "@/lib/dashboard/server";
import type { DProgram } from "@/lib/dashboard/types";
import type { Handler } from "./index";

const DEFAULT_PROGRAM: DProgram = {
  id: "default",
  name: "One Craving Away Rewards",
  currency_name: "points",
  type: "points",
  earn_rate_per_rupee: 0.05,
  earn_rate_per_visit: 10,
  redemption_paise_per_point: 100,
  min_spend_to_earn_paise: 10000,
  max_redeem_pct_per_order: 25,
  max_redeem_paise_per_day: null,
  points_expiry_days: null,
  tiers: [
    { name: "Silver", min_lifetime_points: 0, perk: "Earn 5 points per ₹100 spent" },
    { name: "Gold", min_lifetime_points: 500, perk: "Priority seating & birthday treat" },
  ],
};

function toDProgram(row: Record<string, unknown> | null): DProgram {
  if (!row) return DEFAULT_PROGRAM;
  return {
    id: String(row.id ?? "default"),
    name: String(row.name ?? DEFAULT_PROGRAM.name),
    currency_name: String(row.currency_name ?? DEFAULT_PROGRAM.currency_name),
    type: (["points", "visit", "cashback"].includes(String(row.type))
      ? String(row.type)
      : "points") as DProgram["type"],
    earn_rate_per_rupee:
      typeof row.earn_rate_per_rupee === "number"
        ? row.earn_rate_per_rupee
        : Number(row.points_per_100_rupees ?? 5) / 100,
    earn_rate_per_visit: Number(row.earn_rate_per_visit ?? 10),
    redemption_paise_per_point: Number(row.paise_per_point ?? row.redemption_paise_per_point ?? 100),
    min_spend_to_earn_paise: Number(row.min_order_paise ?? row.min_spend_to_earn_paise ?? 10000),
    max_redeem_pct_per_order: Number(row.max_redeem_pct_per_order ?? 25),
    max_redeem_paise_per_day:
      row.max_redeem_paise_per_day != null ? Number(row.max_redeem_paise_per_day) : null,
    points_expiry_days:
      row.points_expiry_days != null ? Number(row.points_expiry_days) : null,
    tiers: Array.isArray(row.tiers) ? (row.tiers as DProgram["tiers"]) : DEFAULT_PROGRAM.tiers,
  };
}

export const loyaltyHandler: Handler = {
  sections: ["loyalty"],
  async get(ctx) {
    if (!ctx.admin) return { program: DEFAULT_PROGRAM, accounts: [], transactions: [] };
    try {
      const [p, a, l] = await Promise.all([
        ctx.admin.from("loyalty_programs").select("*").limit(1).maybeSingle(),
        ctx.admin
          .from("loyalty_accounts")
          .select("*, customer:customers(name, phone)")
          .order("points_balance", { ascending: false })
          .limit(100),
        ctx.admin
          .from("loyalty_ledger")
          .select("*")
          .order("created_at", { ascending: false })
          .limit(100),
      ]);
      return {
        program: toDProgram(p.data as Record<string, unknown> | null),
        accounts: a.data ?? [],
        transactions: l.data ?? [],
      };
    } catch {
      return { program: DEFAULT_PROGRAM, accounts: [], transactions: [] };
    }
  },
  actions: {
    async saveProgram(ctx, body) {
      return loyaltyHandler.actions!.save_program(ctx, body);
    },
    async saveTiers() {
      return { ok: true };
    },
    async save_program(ctx, body) {
      needRole(ctx, "owner", "manager");
      if (!ctx.admin)
        throw new HttpError(400, "Connect Supabase to configure loyalty.");
      const payload = {
        name: str(body.name, 80) || "One Craving Away Rewards",
        currency_name: str(body.currency_name, 30) || "points",
        is_active: body.is_active !== undefined ? Boolean(body.is_active) : true,
        points_per_100_rupees: Math.round(Number(body.earn_rate_per_rupee ?? 0.05) * 100) || int(body.points_per_100_rupees, 5),
        paise_per_point: int(body.redemption_paise_per_point ?? body.paise_per_point, 100),
        max_redeem_pct_per_order: int(body.max_redeem_pct_per_order, 25),
        min_order_paise: int(body.min_spend_to_earn_paise ?? body.min_order_paise, 10000),
        updated_at: new Date().toISOString(),
      };
      const { data: existing } = await ctx.admin
        .from("loyalty_programs")
        .select("id")
        .limit(1)
        .maybeSingle();
      if (existing?.id) {
        await ctx.admin
          .from("loyalty_programs")
          .update(payload)
          .eq("id", existing.id);
      } else {
        await ctx.admin.from("loyalty_programs").insert(payload);
      }
      return { ok: true };
    },
  },
};
