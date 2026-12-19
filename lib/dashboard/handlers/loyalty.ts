import { type Ctx, HttpError, int, needRole, str } from "@/lib/dashboard/server";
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

export async function activeProgram(ctx: Ctx) {
  if (!ctx.admin) return null;
  const {data,error} = await ctx.admin.from("loyalty_programs").select("*").eq("is_active",true).limit(1).maybeSingle();
  if (error) throw error;
  return data ? toDProgram(data) : null;
}

export const loyaltyHandler: Handler = {
  sections: ["loyalty"],
  async get(ctx) {
    if (!ctx.admin) return { program: DEFAULT_PROGRAM, accounts: [], transactions: [] };
    {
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
      if (p.error || a.error || l.error) throw p.error || a.error || l.error;
      return {
        program: toDProgram(p.data as Record<string, unknown> | null),
        accounts: (a.data ?? []).map(row=>({...row,id:row.customer_id})),
        transactions: (l.data ?? []).map(row=>({...row,account_id:row.customer_id,points:row.delta,type:row.reason})),
      };
    }
  },
  actions: {
    async saveProgram(ctx, body) {
      return loyaltyHandler.actions!.save_program(ctx, body);
    },
    async redeem(ctx,body) {
      needRole(ctx,"manager","owner");
      if (!ctx.admin) throw new HttpError(400,"Connect Supabase to redeem points");
      const points = Number(body.points);
      if (!Number.isSafeInteger(points) || points <= 0) throw new HttpError(400,"Enter positive whole points");
      const {data,error} = await ctx.admin.rpc("oca_redeem",{customer:body.customerId,points,operator_name:ctx.staff.name,memo:str(body.note,200)});
      if (error) throw new HttpError(400,error.message);
      return {redeemed:points,value_paise:data};
    },
    async saveTiers(ctx,body) {
      needRole(ctx,"manager","owner");
      if (!ctx.admin) throw new HttpError(400,"Connect Supabase to save tiers");
      if (!Array.isArray(body.tiers)) throw new HttpError(400,"Invalid tiers");
      const tiers = body.tiers.map(t=>({name:str(t.name,60),perk:str(t.perk,200),min_lifetime_points:Number(t.min_lifetime_points)}));
      if (tiers.some(t=>!t.name || !Number.isSafeInteger(t.min_lifetime_points) || t.min_lifetime_points<0)) throw new HttpError(400,"Check tier thresholds");
      const program = await activeProgram(ctx);
      const db = ctx.admin.from("loyalty_programs");
      await (program ? db.update({tiers}).eq("id",program.id) : db.insert({tiers})).throwOnError();
      return {ok:true};
    },
    async save_program(ctx, body) {
      needRole(ctx,"manager","owner");
      if (!ctx.admin) throw new HttpError(400,"Connect Supabase to save rewards");
      const value = (v:unknown, scale=1,min=0,max=2147483647)=>{
        const n = Math.round(Number(v)*scale);
        if (!Number.isSafeInteger(n) || n<min || n>max) throw new HttpError(400,"Check rewards values");
        return n;
      };
      const payload = {
        name:str(body.name,80) || DEFAULT_PROGRAM.name,currency_name:str(body.currencyName,30)||"points",
        type:["visit","points","cashback"].includes(body.type)?body.type:"points",
        earn_rate_per_visit:value(body.earnRatePerVisit ?? 10),
        points_per_100_rupees:value(body.earnRatePerRupee ?? .05,100),
        paise_per_point:value(body.redemptionValue ?? 1,100,1),
        min_order_paise:value(body.minSpend ?? 100,100),
        max_redeem_pct_per_order:value(body.maxRedeemPct ?? 25,1,0,100),
        max_redeem_paise_per_day:body.maxRedeemPerDay ? value(body.maxRedeemPerDay,100):null,
        points_expiry_days:body.expiryDays ? value(body.expiryDays,1,1):null,
        updated_at:new Date().toISOString()
      };
      const program = await activeProgram(ctx);
      const db = ctx.admin.from("loyalty_programs");
      await (program ? db.update(payload).eq("id",program.id) : db.insert(payload)).throwOnError();
      return {ok:true};
    },
  },
};
