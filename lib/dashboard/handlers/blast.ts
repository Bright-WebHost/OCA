import { getSettings, HttpError, needRole, str } from "@/lib/dashboard/server";
import type { Handler } from "./index";

export const blastHandler: Handler = {
  sections: ["blast"],
  async get(ctx) {
    const settings = await getSettings(ctx);
    let sentThisMonth = 0;
    let eligible = 0;
    if (ctx.admin) {
      try {
        const monthStart = new Date();
        monthStart.setDate(1);
        monthStart.setHours(0, 0, 0, 0);
        const [cnt, cust] = await Promise.all([
          ctx.admin
            .from("outbound_messages")
            .select("id", { count: "exact", head: true })
            .gte("created_at", monthStart.toISOString()),
          ctx.admin
            .from("customers")
            .select("id", { count: "exact", head: true })
            .eq("opted_out", false),
        ]);
        sentThisMonth = cnt.count ?? 0;
        eligible = cust.count ?? 0;
      } catch {
        // table optional
      }
    }
    return {
      eligible,
      sentThisMonth,
      cap: Number(settings.blast_monthly_limit || 1000),
      headerImage: settings.blast_header_image || "",
      headerVideo: settings.blast_header_video || "",
      template: settings.blast_template,
      nameParams: {},
      campaigns: [],
      campaignStats: {},
    };
  },
  actions: {
    async send(ctx, body) {
      needRole(ctx, "owner");
      if (!ctx.admin)
        throw new HttpError(
          400,
          "Connect Supabase & YCloud n8n workflow to send promotions.",
        );
      const phones = Array.isArray(body.phones) ? body.phones : [];
      const text = str(body.text, 1000);
      if (!phones.length) throw new HttpError(400, "Select at least one recipient");
      const rows = phones.map((phone: string) => ({
        phone,
        body: text,
        template_name: str(body.template, 80) || "oca_promo_en",
        status: "pending",
      }));
      await ctx.admin.from("outbound_messages").insert(rows);
      return { ok: true, queued: rows.length };
    },
  },
};
