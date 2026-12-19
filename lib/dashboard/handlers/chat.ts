import { HttpError, needRole, str } from "@/lib/dashboard/server";
import type { Handler } from "./index";

export const chatHandler: Handler = {
  sections: ["chat"],
  async get(ctx, params) {
    if (!ctx.admin) return { sessions: [], messages: [] };
    try {
      const phone = str(params.get("phone"), 30);
      if (phone) {
        const { data } = await ctx.admin
          .from("chat_messages")
          .select("*, content:body")
          .eq("phone", phone)
          .order("created_at", { ascending: false })
          .limit(200);
        return { messages: (data ?? []).reverse() };
      }
      const { data } = await ctx.admin
        .from("chat_sessions")
        .select("*")
        .order("last_message_at", { ascending: false })
        .limit(100);
      return { sessions: data ?? [] };
    } catch {
      return { sessions: [], messages: [] };
    }
  },
  actions: {
    async read(ctx,body) {
      if (!ctx.admin) throw new HttpError(400,"Supabase required");
      await ctx.admin.from("chat_sessions").update({unread_count:0}).eq("phone",str(body.phone,30)).select("phone").single().throwOnError();
      return { ok: true };
    },
    async reply(ctx, body) {
      needRole(ctx, "owner", "manager");
      if (!ctx.admin) throw new HttpError(400, "Connect Supabase & YCloud to send chat replies.");
      const phone = str(body.phone, 30);
      const text = str(body.message ?? body.text, 1000);
      if (!phone || !text) throw new HttpError(400, "Message required");
      await ctx.admin.from("chat_messages").insert({
        phone,
        direction: "outbound",
        body: text,
        sender: ctx.staff.name,
        delivery_status: "pending",
      }).throwOnError();
      return { ok: true };
    },
    async ai(ctx, body) {
      needRole(ctx, "owner", "manager");
      if (!ctx.admin) throw new HttpError(400, "Supabase required");
      await ctx.admin
        .from("chat_sessions")
        .update({ ai_enabled: Boolean(body.enabled) })
        .eq("phone", str(body.phone, 30)).throwOnError();
      return { ok: true };
    },
    async toggle_ai(ctx, body) {
      needRole(ctx, "owner", "manager");
      if (!ctx.admin) throw new HttpError(400, "Supabase required");
      await ctx.admin
        .from("chat_sessions")
        .update({ ai_enabled: Boolean(body.ai_enabled) })
        .eq("phone", str(body.phone, 30)).throwOnError();
      return { ok: true };
    },
  },
};
