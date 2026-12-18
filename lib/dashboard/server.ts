import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getStaffContext, type StaffContext } from "@/lib/auth";
import { canSee, type StaffRole } from "@/lib/dashboard/access";
import { SETTING_DEFAULTS, type SettingKey } from "@/lib/dashboard/settings";
import { client, cloud } from "@/lib/store";
import { getRules } from "@/lib/delivery-settings";
import type { DBranch } from "@/lib/dashboard/types";

export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

export interface Ctx {
  staff: StaffContext;
  branch: DBranch;
  admin: SupabaseClient | null;
}

export const RESTAURANT_BRANCH: DBranch = {
  id: "oca",
  name: "One Craving Away",
  slug: "oca",
  address: "",
  phone: "",
  opens_at: "11:00",
  closes_at: "23:00",
};

let branchCache: { at: number; branch: DBranch } | null = null;
let settingsCache: { at: number; data: Record<SettingKey, string> } | null =
  null;
export function clearBranchCache() {
  branchCache = null;
  settingsCache = null;
}

async function loadBranch(admin: SupabaseClient | null): Promise<DBranch> {
  if (branchCache && Date.now() - branchCache.at < 60_000) {
    return branchCache.branch;
  }
  let branch = { ...RESTAURANT_BRANCH };
  if (admin) {
    try {
      const { data } = await admin
        .from("restaurant_settings")
        .select("key, value")
        .in("key", [
          "restaurant_name",
          "restaurant_address",
          "restaurant_phone",
          "opens_at",
          "closes_at",
        ]);
      const map = new Map((data ?? []).map((r) => [r.key, r.value]));
      branch = {
        ...branch,
        name: map.get("restaurant_name") || branch.name,
        address: map.get("restaurant_address") || branch.address,
        phone: map.get("restaurant_phone") || branch.phone,
        opens_at: map.get("opens_at") || branch.opens_at,
        closes_at: map.get("closes_at") || branch.closes_at,
      };
    } catch {
      // restaurant_settings table may not be created yet
    }
  }
  branchCache = { at: Date.now(), branch };
  return branch;
}

export async function resolveCtx(): Promise<Ctx> {
  const admin = cloud ? client() : null;
  const [staff, branch] = await Promise.all([
    getStaffContext(),
    loadBranch(admin),
  ]);
  if (!staff) throw new HttpError(401, "Please sign in again");
  return { staff, branch, admin };
}

export function needSection(ctx: Ctx, section: string) {
  if (!canSee(ctx.staff.role, section))
    throw new HttpError(403, "Your role cannot do that");
}

export function needRole(ctx: Ctx, ...roles: StaffRole[]) {
  if (!roles.includes(ctx.staff.role))
    throw new HttpError(403, "Only a manager can do that");
}

export async function getSettings(
  ctx: Ctx,
): Promise<Record<SettingKey, string>> {
  if (settingsCache && Date.now() - settingsCache.at < 30_000) {
    return { ...settingsCache.data };
  }

  const out = { ...SETTING_DEFAULTS };
  const [rulesRes, dbRes] = await Promise.allSettled([
    getRules(),
    ctx.admin
      ? ctx.admin.from("restaurant_settings").select("key, value")
      : Promise.resolve({ data: null }),
  ]);

  if (rulesRes.status === "fulfilled") {
    const rules = rulesRes.value;
    out.pincodes = rules.pincodes.join(", ");
    out.deliver_all_pincodes = rules.allPincodes ? "true" : "false";
    out.delivery_fee = String(rules.fee);
    out.min_order = String(rules.minimum);
    out.free_delivery_enabled = rules.freeAt !== null ? "true" : "false";
    out.free_delivery_above = String(rules.freeAt ?? 0);
  }
  if (dbRes.status === "fulfilled" && dbRes.value?.data) {
    for (const row of dbRes.value.data) {
      if (row.key in out && row.value != null) {
        out[row.key as SettingKey] = row.value;
      }
    }
  }
  settingsCache = { at: Date.now(), data: out };
  return { ...out };
}

export async function audit(
  ctx: Ctx,
  entry: {
    orderId?: string | null;
    orderNumber?: number | null;
    action: string;
    from?: string | null;
    to?: string | null;
    detail?: string | null;
  },
) {
  if (!ctx.admin) return;
  try {
    await ctx.admin.from("order_audit").insert({
      order_id: entry.orderId ?? null,
      order_number: entry.orderNumber ?? null,
      action: entry.action,
      from_value: entry.from ?? null,
      to_value: entry.to ?? null,
      detail: entry.detail ?? null,
      staff: ctx.staff.name,
    });
  } catch {
    // ignore if table not migrated yet
  }
}

export async function emitOrderEvent(
  ctx: Ctx,
  orderId: string,
  eventType: string,
  payload: Record<string, unknown>,
) {
  if (!ctx.admin) return false;
  try {
    const { error } = await ctx.admin.from("order_events").insert({
      order_id: orderId,
      event_type: eventType,
      payload: { orderId, branchSlug: "oca", ...payload },
    });
    return !error;
  } catch {
    return false;
  }
}

export const str = (v: unknown, max = 200) =>
  String(v ?? "").trim().slice(0, max);
export const optStr = (v: unknown, max = 200) => str(v, max) || null;
export const int = (v: unknown, fallback = 0) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.round(n) : fallback;
};
