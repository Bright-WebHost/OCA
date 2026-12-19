import { getSettings } from "@/lib/dashboard/server";
import type { Handler } from "./index";

export const metaHandler: Handler = {
  sections: ["pos", "orders", "tables"],
  async get(ctx) {
    const settings = await getSettings(ctx);
    let riders: unknown[] = [];
    if (ctx.admin) {
      try {
        const res = await ctx.admin
          .from("riders")
          .select("id, name, phone, is_active")
          .order("name");
        riders = res.data ?? [];
      } catch {
        // table may not exist yet
      }
    }
    return {
      branch: ctx.branch,
      settings: Object.fromEntries(Object.entries(settings).filter(([key]) => !/passcode|webhook|shift_report_numbers/.test(key))),
      staff: {
        name: ctx.staff.name,
        email: ctx.staff.email,
        role: ctx.staff.role,
        branchId: null,
      },
      riders,
      serverTime: new Date().toISOString(),
    };
  },
};
