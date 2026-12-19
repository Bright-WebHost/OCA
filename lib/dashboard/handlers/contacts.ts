import { orders as loadRawOrders } from "@/lib/store";
import { HttpError, needRole, optStr, str, type Ctx } from "@/lib/dashboard/server";
import type { DCustomer } from "@/lib/dashboard/types";
import type { Handler } from "./index";

const DAY_MS = 86400000;

function filterCustomers(all: DCustomer[], q: string, seg: string, sort: string): DCustomer[] {
  const now = Date.now();
  const lq = q.trim().toLowerCase();
  let list = all.filter((c) => {
    if (lq && !(c.name ?? "").toLowerCase().includes(lq) && !c.phone.includes(lq)) return false;
    const lastMs = c.last_order_at ? new Date(c.last_order_at).getTime() : 0;
    const ageDays = lastMs ? (now - lastMs) / DAY_MS : Infinity;
    switch (seg) {
      case "recent30":
        return lastMs > 0 && ageDays <= 30;
      case "inactive1":
        return lastMs > 0 && ageDays > 30 && ageDays < 60;
      case "inactive2":
        return lastMs > 0 && ageDays >= 60;
      case "repeat":
        return c.total_orders >= 2;
      case "onetime":
        return c.total_orders === 1;
      case "optout":
        return c.opted_out;
      case "never_promo":
        return (c.promo_count ?? 0) === 0;
      default:
        return true;
    }
  });

  const cmpStr = (a: string | null | undefined, b: string | null | undefined) =>
    (a ?? "").localeCompare(b ?? "", undefined, { sensitivity: "base" });
  const cmpTime = (a: string | null | undefined, b: string | null | undefined) =>
    (a ? new Date(a).getTime() : 0) - (b ? new Date(b).getTime() : 0);

  list = [...list].sort((a, b) => {
    switch (sort) {
      case "last_asc":
        return cmpTime(a.last_order_at, b.last_order_at);
      case "orders_desc":
        return b.total_orders - a.total_orders;
      case "orders_asc":
        return a.total_orders - b.total_orders;
      case "name_asc":
        return cmpStr(a.name, b.name);
      case "name_desc":
        return cmpStr(b.name, a.name);
      case "promo_desc":
        return cmpTime(b.last_promo_at, a.last_promo_at);
      case "promo_asc":
        return cmpTime(a.last_promo_at, b.last_promo_at);
      default:
        return cmpTime(b.last_order_at, a.last_order_at);
    }
  });
  return list;
}

async function loadAllCustomers(ctx: Ctx): Promise<DCustomer[]> {
  const map = new Map<string, DCustomer>();
  const promoByPhone = new Map<string, { count: number; last: string }>();

  if (ctx.admin) {
    try {
      for (let from = 0; ; from += 1000) {
        const { data, error } = await ctx.admin
          .from("customers")
          .select("*")
          .order("created_at", { ascending: false })
          .range(from, from + 999);
        if (error || !data?.length) break;
        for (const c of data) {
          map.set(c.phone, {
            id: c.id,
            phone: c.phone,
            name: c.name,
            created_at: c.created_at,
            opted_out: Boolean(c.opted_out),
            source: c.source ?? "web",
            total_orders: c.total_orders ?? 0,
            last_order_at: c.last_order_at ?? null,
            points_balance: 0,
            lifetime_points: 0,
            tier: null,
            promo_count: c.promo_count ?? 0,
            last_promo_at: c.last_promo_at ?? null,
          });
        }
        if (data.length < 1000) break;
      }

      for (let from = 0; ; from += 1000) {
        const { data, error } = await ctx.admin
          .from("outbound_messages")
          .select("phone, created_at").not("template_name","is",null)
          .order("created_at", { ascending: false })
          .range(from, from + 999);
        if (error || !data?.length) break;
        for (const m of data) {
          const cur = promoByPhone.get(m.phone);
          if (!cur) promoByPhone.set(m.phone, { count: 1, last: m.created_at });
          else cur.count += 1;
        }
        if (data.length < 1000) break;
      }
    } catch {
      // fallback to extracting from orders
    }
  }

  const raw = await loadRawOrders({limit:Infinity});
  for (const o of raw) {
    const rawPhone = o.checkout?.phone?.replace(/\D/g,"");
    const phone = rawPhone?.length===10 ? "91"+rawPhone : rawPhone;
    if (!phone) continue;
    const existing = map.get(phone);
    if (!existing) {
      map.set(phone, {
        id: phone,
        phone,
        name: o.checkout?.name ?? "Guest",
        created_at: o.created_at,
        opted_out: false,
        source: "web",
        total_orders: 1,
        last_order_at: o.created_at,
        points_balance: 0,
        lifetime_points: 0,
        tier: null,
        promo_count: 0,
        last_promo_at: null,
      });
    } else if (!existing.total_orders) {
      existing.total_orders += 1;
      if (!existing.last_order_at || o.created_at > existing.last_order_at) {
        existing.last_order_at = o.created_at;
      }
    }
  }

  for (const c of map.values()) {
    const p = promoByPhone.get(c.phone);
    if (p && !c.promo_count) {
      c.promo_count = p.count;
      c.last_promo_at = p.last;
    }
  }

  return Array.from(map.values());
}

type OutboundRow = {
  id: string;
  phone: string;
  template_name: string | null;
  status: string;
  campaign_id: string | null;
  created_at: string;
  payload?: {staff?:string;audience?:string};
  error_message?: string | null;
};

function mapState(status: string): "waiting" | "sent" | "delivered" | "read" | "failed" {
  const s = (status || "").toLowerCase();
  if (s === "read") return "read";
  if (s === "delivered") return "delivered";
  if (s === "sent") return "sent";
  if (s === "failed") return "failed";
  return "waiting";
}

function groupCampaignKey(m: OutboundRow): string {
  return m.campaign_id ?? `${m.template_name ?? "promo"}|${m.created_at.slice(0, 13)}`;
}

async function loadOutbound(ctx: Ctx): Promise<OutboundRow[]> {
  if (!ctx.admin) return [];
  const rows: OutboundRow[] = [];
  for (let from = 0; from < 5000; from += 1000) {
    const { data, error } = await ctx.admin
      .from("outbound_messages")
      .select("id, phone, template_name, status, campaign_id, created_at, payload").not("template_name","is",null)
      .order("created_at", { ascending: false })
      .range(from, from + 999);
    if (error || !data?.length) break;
    rows.push(...(data as OutboundRow[]));
    if (data.length < 1000) break;
  }
  return rows;
}

function parseImportLines(text: string): Array<{ name: string | null; phone: string }> {
  const out: Array<{ name: string | null; phone: string }> = [];
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const parts = line.split(/[,\t;]/).map((s) => s.trim());
    let name: string | null = null;
    let digits = "";
    if (parts.length >= 2) {
      const d0 = parts[0].replace(/\D/g, "");
      const d1 = parts[1].replace(/\D/g, "");
      if (d1.length >= 10) {
        digits = d1.slice(-10);
        name = parts[0] || null;
      } else if (d0.length >= 10) {
        digits = d0.slice(-10);
        name = parts[1] || null;
      }
    } else {
      digits = line.replace(/\D/g, "").slice(-10);
    }
    if (digits.length === 10) out.push({ name, phone: `91${digits}` });
  }
  return out;
}

export const contactsHandler: Handler = {
  sections: ["contacts", "blast"],
  async get(ctx, params) {
    const view = params.get("view");
    if (view === "promos") {
      const rows = await loadOutbound(ctx);
      type Stat = { total: number; waiting: number; sent: number; delivered: number; read: number; failed: number; top_error: string | null };
      const groups = new Map<
        string,
        {
          id: string;
          title: string;
          audience: string;
          template_name: string | null;
          recipient_count: number;
          created_by_name: string | null;
          created_at: string;
          stat: Stat;
        }
      >();
      for (const m of rows) {
        const key = groupCampaignKey(m);
        let g = groups.get(key);
        if (!g) {
          g = {
            id: key,
            title: m.template_name || "Promotion",
            template_name: m.template_name,
            recipient_count: 0,
            created_by_name: m.payload?.staff ?? null,
            audience: m.payload?.audience ?? "selected",
            created_at: m.created_at,
            stat: { total: 0, waiting: 0, sent: 0, delivered: 0, read: 0, failed: 0, top_error: null },
          };
          groups.set(key, g);
        }
        g.recipient_count += 1;
        g.stat.total += 1;
        g.stat[mapState(m.status)] += 1;
      }
      const campaigns = [...groups.values()].map(({ stat: _s, ...c }) => c);
      const stats: Record<string, Stat> = {};
      for (const [k, v] of groups) stats[k] = v.stat;
      return { campaigns, stats };
    }

    if (view === "promo") {
      const id = str(params.get("id"), 120);
      const only = params.get("only") === "failed" ? "failed" : "all";
      const page = Math.max(1, Number(params.get("page") ?? 1));
      const size = 100;
      const rows = (await loadOutbound(ctx)).filter((m) => groupCampaignKey(m) === id);
      const filtered = only === "failed" ? rows.filter((r) => mapState(r.status) === "failed") : rows;
      const customers = await loadAllCustomers(ctx);
      const nameByPhone = new Map(customers.map((c) => [c.phone, c.name]));
      const slice = filtered.slice((page - 1) * size, page * size);
      return {
        page,
        size,
        matching: filtered.length,
        recipients: slice.map((r) => ({
          phone: r.phone,
          name: nameByPhone.get(r.phone) ?? null,
          state: mapState(r.status),
          error: r.error_message ?? null,
          at: r.created_at,
        })),
      };
    }

    const all = await loadAllCustomers(ctx);
    const q = str(params.get("q"), 80);
    const seg = str(params.get("seg"), 32) || "all";
    const sort = str(params.get("sort"), 32) || "last_desc";
    const filtered = filterCustomers(all, q, seg, sort);
    const page = Math.max(1, Number(params.get("page") ?? 1));
    const size = Math.max(1, Number(params.get("size") ?? 100));

    return {
      customers: filtered.slice((page - 1) * size, page * size),
      matching: filtered.length,
      total: all.length,
      optedOut: all.filter((c) => c.opted_out).length,
      page,
      size,
      promo: true,
    };
  },
  actions: {
    async phones(ctx, body) {
      const all = await loadAllCustomers(ctx);
      const q = str(body.q, 80);
      const seg = str(body.seg, 32) || "all";
      const sort = str(body.sort, 32) || "last_desc";
      const limit = Number(body.limit ?? 0);
      let phones = filterCustomers(all, q, seg, sort)
        .filter((c) => !c.opted_out)
        .map((c) => c.phone);
      if (limit > 0) phones = phones.slice(0, limit);
      return { phones };
    },
    async promoPhones(ctx, body) {
      const id = str(body.id, 120);
      const only = body.only === "failed" ? "failed" : "all";
      const rows = (await loadOutbound(ctx)).filter((m) => groupCampaignKey(m) === id);
      const filtered = only === "failed" ? rows.filter((r) => mapState(r.status) === "failed") : rows;
      const phones = Array.from(new Set(filtered.map((r) => r.phone)));
      return { phones };
    },
    async import(ctx, body) {
      needRole(ctx, "owner");
      if (!ctx.admin) throw new HttpError(400, "Supabase required");
      const parsed = parseImportLines(String(body.text ?? ""));
      const dedup = new Map<string, string | null>();
      for (const p of parsed) if (!dedup.has(p.phone) || p.name) dedup.set(p.phone, p.name);
      const phones = [...dedup.keys()];
      if (!phones.length) throw new HttpError(400, "No valid 10-digit numbers found");

      const { data: existing } = await ctx.admin
        .from("customers")
        .select("phone, name")
        .in("phone", phones);
      const existingMap = new Map((existing ?? []).map((e) => [e.phone, e.name]));

      let added = 0;
      let named = 0;
      const toUpsert: Array<{ phone: string; name?: string | null; source: string }> = [];
      for (const [phone, name] of dedup) {
        if (!existingMap.has(phone)) {
          added += 1;
          toUpsert.push({ phone, name, source: "import" });
        } else if (name && !existingMap.get(phone)) {
          named += 1;
          toUpsert.push({ phone, name, source: "import" });
        }
      }
      if (toUpsert.length) {
        await ctx.admin.from("customers").upsert(toUpsert, { onConflict: "phone" }).throwOnError();
      }
      const withName = [...dedup.values()].filter(Boolean).length;
      return { phones, added, withName, named };
    },
    async setName(ctx, body) {
      needRole(ctx, "owner");
      if (!ctx.admin) throw new HttpError(400, "Supabase required");
      const phone = str(body.phone, 20);
      const name = optStr(body.name, 100);
      if (!phone) throw new HttpError(400, "Phone number required");
      await ctx.admin.from("customers").upsert({ phone, name, source: "manual" }, { onConflict: "phone" }).throwOnError();
      return { ok: true };
    },
    async toggle_opt_out(ctx, body) {
      needRole(ctx, "owner");
      if (!ctx.admin) throw new HttpError(400, "Supabase required");
      await ctx.admin
        .from("customers")
        .update({ opted_out: Boolean(body.opted_out) })
        .eq("id", str(body.id, 64));
      return { ok: true };
    },
    async add(ctx, body) {
      needRole(ctx, "owner");
      if (!ctx.admin) throw new HttpError(400, "Supabase required");
      const phone = str(body.phone, 20);
      const name = optStr(body.name, 100);
      if (!phone) throw new HttpError(400, "Phone number required");
      await ctx.admin
        .from("customers")
        .upsert({ phone, name, source: "manual" }, { onConflict: "phone" }).throwOnError();
      return { ok: true };
    },
  },
};
