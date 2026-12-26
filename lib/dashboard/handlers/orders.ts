import { orders as loadRawOrders, patchLocalOrder, menu, client, cloud } from "@/lib/store";
import {
  audit,
  emitOrderEvent,
  getSettings,
  HttpError,
  int,
  needRole,
  optStr,
  str,
  type Ctx,
} from "@/lib/dashboard/server";
import type { DOrder, DOrderItem, OrderStatus, OrderType } from "@/lib/dashboard/types";
import type { Ticket } from "@/lib/types";
import type { Handler } from "./index";

function mapStatus(s: string): OrderStatus {
  const lower = s.toLowerCase();
  if (lower === "new" || lower === "pending") return "pending";
  if (lower === "confirmed") return "confirmed";
  if (lower === "preparing") return "preparing";
  if (lower === "ready") return "ready";
  if (lower === "served" || lower === "delivered") return "delivered";
  if (lower === "cancelled") return "cancelled";
  return "pending";
}

function toDbStatus(s: OrderStatus): string {
  if (s === "pending") return "New";
  if (s === "preparing") return "Preparing";
  if (s === "delivered") return "Served";
  return s;
}

export function ticketToDOrder(t: Ticket & Record<string, unknown>, idx: number): DOrder {
  const raw = t as Record<string, unknown>;
  const mode = t.checkout?.mode ?? (raw.order_type as string | undefined) ?? "table";
  const orderType: OrderType =
    mode === "delivery" ? "delivery" : mode === "pickup" ? "pickup" : "dine-in";
  // "dinein" = walk-in dine-in ordered from the menu page, no table number
  const totalPaise =
    typeof raw.total_paise === "number" ? raw.total_paise : Math.round((t.total || 0) * 100);
  const subtotalPaise =
    typeof raw.subtotal_paise === "number"
      ? raw.subtotal_paise
      : Math.round(((t.total || 0) - (t.deliveryFee || 0)) * 100);

  const items: DOrderItem[] = (t.lines ?? []).map((l, i) => ({
    id: `${t.id}-${i}`,
    menu_item_id: String(l.dish),
    name_snapshot: l.portion && l.portion !== "Regular" ? `${l.name} (${l.portion})` : l.name,
    unit_price_paise: Math.round((l.price || 0) * 100),
    quantity: l.qty,
    line_total_paise: Math.round((l.price || 0) * l.qty * 100),
    notes: l.note ?? null,
    menu_item: null,
  }));

  const phone = t.checkout?.phone ?? (raw.customer_phone as string | undefined) ?? "";
  const name = t.checkout?.name ?? (raw.customer_name as string | undefined) ?? (t.table_name || "Guest");

  return {
    id: t.id,
    order_number: typeof raw.order_number === "number" ? raw.order_number : 1000 + idx,
    token_number: raw.token_number == null ? null : Number(raw.token_number),
    status: mapStatus(t.status),
    order_type: orderType,
    source: (raw.source as DOrder["source"]) ?? "web",
    from_table: orderType === "dine-in" && mode !== "dinein",
    payment_method: String(raw.payment_method ?? "cash"),
    subtotal_paise: subtotalPaise,
    gst_paise: Number(raw.gst_paise ?? 0),
    total_paise: totalPaise,
    discount_paise: Number(raw.discount_paise ?? 0),
    discount_reason: (raw.discount_reason as string | null) ?? null,
    loyalty_points_redeemed: Number(raw.loyalty_points_redeemed ?? 0),
    loyalty_discount_paise: Number(raw.loyalty_discount_paise ?? 0),
    delivery_address: t.checkout?.address ?? (raw.delivery_address as string | null) ?? null,
    delivery_pincode: t.checkout?.pincode ?? (raw.delivery_pincode as string | null) ?? null,
    special_instructions:
      t.checkout?.instructions ?? (raw.special_instructions as string | null) ?? null,
    created_at: t.created_at,
    updated_at: String(raw.updated_at ?? t.created_at),
    accepted_at: (raw.accepted_at as string | null) ?? null,
    accepted_by: (raw.accepted_by as string | null) ?? null,
    prep_minutes: (raw.prep_minutes as number | null) ?? null,
    ready_at: (raw.ready_at as string | null) ?? null,
    delivered_at: (raw.delivered_at as string | null) ?? null,
    cancelled_at: (raw.cancelled_at as string | null) ?? null,
    cancelled_by: (raw.cancelled_by as string | null) ?? null,
    cancel_reason: (raw.cancel_reason as string | null) ?? null,
    taken_by: (raw.taken_by as string | null) ?? null,
    rider_id: (raw.rider_id as string | null) ?? null,
    rider_assigned_at: (raw.rider_assigned_at as string | null) ?? null,
    cash_collected: Boolean(raw.cash_collected),
    cash_amount_paise: (raw.cash_amount_paise as number | null) ?? null,
    cash_collected_at: (raw.cash_collected_at as string | null) ?? null,
    payment_taken_by: (raw.payment_taken_by as string | null) ?? null,
    printed_at: (raw.printed_at as string | null) ?? null,
    amendment_count: Number(raw.amendment_count ?? 0),
    table_session_id: (raw.table_session_id as string | null) ?? null,
    table_number:
      (raw.table_number as number | null) ??
      (orderType === "dine-in"
        ? Number(t.table_name.replace(/\D/g, "")) || 1
        : null),
    customer_id: phone || t.id,
    customer: { id: phone || t.id, name, phone },
    items,
  };
}

async function closeTableSessionIfEmpty(ctx: Ctx, orderId: string, now: string) {
  if (!ctx.admin) return;
  try {
    const { data: ord } = await ctx.admin
      .from("orders")
      .select("table_session_id")
      .eq("id", orderId)
      .maybeSingle();
    if (!ord?.table_session_id) return;
    const { data: rounds } = await ctx.admin
      .from("orders")
      .select("id, status")
      .eq("table_session_id", ord.table_session_id);
    const stillActive = (rounds ?? []).some((r) => {
      const s = String(r.status ?? "").toLowerCase();
      return s !== "cancelled" && s !== "served" && s !== "delivered";
    });
    if (!stillActive) {
      await ctx.admin
        .from("table_sessions")
        .update({ status: "closed", closed_by: ctx.staff.name, closed_at: now })
        .eq("id", ord.table_session_id)
        .eq("status", "open");
    }
  } catch {
    /* ignore if table_sessions not available */
  }
}

export async function updateOrderRow(id: string, patch: Record<string, unknown>, fallbackStatus?: string) {
  if (cloud) {
    await client().from("orders").update(patch).eq("id", id).select("id").single().throwOnError();
  } else patchLocalOrder(id,patch);
}

export const ordersHandler: Handler = {
  sections: ["pos", "orders", "tables", "analytics", "pnl"],
  async get(_ctx, params) {
    if (params.get("view") === "menu") {
      const { menu } = await import("@/lib/store");
      const dishes = await menu();
      return {
        items: dishes.map((d) => ({
          id: String(d.id),
          name: d.name,
          price_paise: Math.round(Math.min(...Object.values(d.prices)) * 100),
          is_active: d.available,
        })),
      };
    }
    const raw = await loadRawOrders({since:params.get("since"),until:params.get("until"),
      id:params.get("orderId"),limit:Number(params.get("limit")) || Infinity});
    const total = raw.length;
    let mapped = raw.map((t, i) =>
      ticketToDOrder(t as Ticket & Record<string, unknown>, total - i),
    );
    if (params.get("pending") === "1") {
      mapped = mapped.filter((o) => o.status === "pending");
    }
    return { orders: mapped, serverTime: new Date().toISOString() };
  },
  actions: {
    async edit(ctx, body) {
      const id = str(body.orderId,64);
      if (!id || !Array.isArray(body.lines) || !body.lines.length) throw new HttpError(400,"Order and items required");
      const [ticket] = await loadRawOrders({id});
      if (!ticket) throw new HttpError(404,"Order missing");
      const before = ticketToDOrder(ticket as Ticket & Record<string,unknown>,0);
      if (["delivered","cancelled"].includes(before.status)) throw new HttpError(409,"Order already closed");
      if (body.revision != null && body.revision !== before.amendment_count) throw new HttpError(409,"Reload this order");
      const dishes = await menu();
      const lines = body.lines.map((l:{key:string;quantity:number;index?:number})=>{
        const qty = Number(l.quantity);
        if (!Number.isInteger(qty) || qty < 1 || qty > 50) throw new HttpError(400,"Invalid quantity");
        const old = l.index != null ? ticket.lines[l.index] : ticket.lines.find(x=>String(x.dish)===l.key);
        if (old && String(old.dish)===l.key) return {...old,qty};
        const dish = dishes.find(x=>String(x.id)===l.key && x.available);
        if (!dish) throw new HttpError(400,"Dish unavailable");
        const [portion,price] = Object.entries(dish.prices).sort((a,b)=>a[1]-b[1])[0];
        return {dish:dish.id,name:dish.name,portion,price,qty};
      }) as Ticket["lines"];
      const subtotal = lines.reduce((sum,l)=>sum+l.qty*l.price*100,0);
      const pct = before.discount_reason?.match(/^([0-9.]+)%$/);
      const discount = pct ? Math.round(subtotal*Number(pct[1])/100) : before.discount_paise;
      let fee = ticket.deliveryFee ?? 0;
      if (ticket.checkout?.mode === "delivery") {
        const {getRules} = await import("@/lib/delivery-settings");
        const {deliveryCharge} = await import("@/lib/ordering");
        fee = deliveryCharge(subtotal/100,await getRules());
      }
      const totalPaise = subtotal - discount - before.loyalty_discount_paise + before.gst_paise + fee*100;
      if (totalPaise < 0 || (before.loyalty_points_redeemed && subtotal < before.subtotal_paise))
        throw new HttpError(409,"Cancel and rebook to change redeemed points");
      if (before.cash_collected && totalPaise !== before.total_paise)
        throw new HttpError(409,"Payment already recorded. Reconcile payment before changing the total.");
      const patch = {subtotal_paise:subtotal,discount_paise:discount,total:totalPaise/100,total_paise:totalPaise,
        amendment_count:before.amendment_count+1,updated_at:new Date().toISOString()};
      if (ctx.admin) {
        const {data} = await ctx.admin.from("orders").select("lines").eq("id",id).single().throwOnError();
        const stored = Array.isArray(data!.lines) ? lines : {...data!.lines,items:lines,deliveryFee:fee};
        await ctx.admin.from("orders").update({...patch,lines:stored}).eq("id",id).eq("status",ticket.status)
          .eq("cash_collected",before.cash_collected).eq("amendment_count",before.amendment_count).select("id").single().throwOnError();
      } else patchLocalOrder(id,{...patch,lines,deliveryFee:fee});
      await audit(ctx,{orderId:id,action:"edit",from:String(before.total_paise),to:String(totalPaise)});
      return {totalPaise};
    },
    async accept(ctx, body) {
      const id = str(body.orderId ?? body.id, 64);
      const prepMinutes =
        body.prepMinutes === null || body.prepMinutes === ""
          ? null
          : int(body.prepMinutes, 20);
      if (!id) throw new HttpError(400, "Order ID missing");
      const now = new Date().toISOString();
      await updateOrderRow(
        id,
        {
          status: "Preparing",
          accepted_at: now,
          accepted_by: ctx.staff.name,
          prep_minutes: prepMinutes,
          updated_at: now,
        },
        "Preparing",
      );
      await audit(ctx, { orderId: id, action: "accept", to: "preparing" });
      await emitOrderEvent(ctx, id, "order_status_changed", {
        status: "preparing",
        prepMinutes,
      });
      return { ok: true };
    },

    async decline(ctx, body) {
      const id = str(body.orderId ?? body.id, 64);
      const reason = optStr(body.reason, 200) ?? "Declined by restaurant";
      const [pending] = id ? await loadRawOrders({id}) : [];
      if (!pending || mapStatus(pending.status)!=="pending") throw new HttpError(409,"Order no longer pending");
      if (!id) throw new HttpError(400, "Order ID missing");
      const now = new Date().toISOString();
      await updateOrderRow(id, {
        status: "cancelled",
        cancelled_at: now,
        cancelled_by: ctx.staff.name,
        cancel_reason: reason,
        updated_at: now,
      });
      await closeTableSessionIfEmpty(ctx, id, now);
      await audit(ctx, { orderId: id, action: "decline", to: "cancelled", detail: reason });
      await emitOrderEvent(ctx, id, "order_status_changed", {
        status: "cancelled",
        reason,
      });
      return { ok: true };
    },

    async status(ctx, body) {
      const id = str(body.orderId ?? body.id, 64);
      const next = str(body.status, 30) as OrderStatus;
      const passcode = str(body.passcode, 20);
      if (!id || !next) throw new HttpError(400, "Missing order status");

      const flow = ["pending","confirmed","preparing","ready","delivered","cancelled"];
      if (!flow.includes(next)) throw new HttpError(400,"Invalid status");
      const [ticket] = await loadRawOrders({id});
      if (!ticket) throw new HttpError(404,"Order not found");
      const previous = mapStatus(ticket.status);
      const undo = flow.indexOf(next) < flow.indexOf(previous);
      if (undo) needRole(ctx,"owner","manager");
      if (next === "cancelled" || undo) {
        const settings = await getSettings(ctx);
        if (!passcode || passcode !== settings.undo_passcode) {
          throw new HttpError(403, "Wrong passcode");
        }
      }

      if (previous==="cancelled" && next!=="cancelled" && ticketToDOrder(ticket as Ticket & Record<string,unknown>,0).loyalty_points_redeemed)
        throw new HttpError(409,"Points were refunded. Create a new order to redeem again.");
      const now = new Date().toISOString();
      const dbStatus = toDbStatus(next);
      const patch: Record<string, unknown> = { status: dbStatus, updated_at: now };
      if (next === "ready") patch.ready_at = now;
      if (next === "delivered") patch.delivered_at = now;
      if (next === "cancelled") {
        patch.cancelled_at = now;
        patch.cancelled_by = ctx.staff.name;
        patch.cancel_reason = optStr(body.reason, 200);
      }
      await updateOrderRow(id, patch, dbStatus);
      if (next === "cancelled" || next === "delivered") {
        await closeTableSessionIfEmpty(ctx, id, now);
      }
      await audit(ctx, { orderId: id, action: "status", to: next });
      await emitOrderEvent(ctx, id, "order_status_changed", { status: next });
      return { ok: true };
    },

    async done(ctx, body) {
      const id = str(body.orderId ?? body.id, 64);
      if (!id) throw new HttpError(400, "Order ID missing");
      const now = new Date().toISOString();
      const patch: Record<string, unknown> = {
        status: "Served",
        delivered_at: now,
        updated_at: now,
      };
      if (body.paymentCollected) {
        patch.cash_collected = true;
        patch.cash_collected_at = now;
        patch.payment_taken_by = ctx.staff.name;
      }
      await updateOrderRow(id, patch, "Served");
      if (ctx.admin) {
        try {
          const { data: ord } = await ctx.admin
            .from("orders")
            .select("table_session_id, order_type")
            .eq("id", id)
            .maybeSingle();
          if (ord?.table_session_id) {
            const { data: rounds } = await ctx.admin
              .from("orders")
              .select("id, cash_collected, total_paise")
              .eq("table_session_id", ord.table_session_id)
              .neq("status", "cancelled");
            for (const r of rounds ?? []) {
              if (r.id === id) continue;
              const rPatch: Record<string, unknown> = {
                status: "Served",
                delivered_at: now,
                updated_at: now,
              };
              if (body.paymentCollected && !r.cash_collected) {
                rPatch.cash_collected = true;
                rPatch.cash_amount_paise = r.total_paise;
                rPatch.cash_collected_at = now;
                rPatch.payment_taken_by = ctx.staff.name;
              }
              await updateOrderRow(r.id, rPatch, "Served");
            }
            await ctx.admin
              .from("table_sessions")
              .update({ status: "closed", closed_by: ctx.staff.name, closed_at: now })
              .eq("id", ord.table_session_id);
          }
        } catch {
          /* ignore if table_sessions not available */
        }
      }
      await audit(ctx, { orderId: id, action: "done", to: "delivered" });
      await emitOrderEvent(ctx, id, "order_status_changed", { status: "delivered" });
      return { ok: true };
    },

    async rider(ctx, body) {
      const id = str(body.orderId ?? body.id, 64);
      const riderId = optStr(body.riderId, 64);
      if (!id) throw new HttpError(400, "Order ID missing");
      await updateOrderRow(id, {
        rider_id: riderId,
        rider_assigned_at: riderId ? new Date().toISOString() : null,
      });
      if (riderId) {
        await emitOrderEvent(ctx, id, "rider_assigned", { riderId });
      }
      return { ok: true };
    },

    async assign_rider(ctx, body) {
      const id = str(body.orderId ?? body.id, 64);
      const riderId = optStr(body.riderId, 64);
      if (!id) throw new HttpError(400, "Order ID missing");
      await updateOrderRow(id, {
        rider_id: riderId,
        rider_assigned_at: riderId ? new Date().toISOString() : null,
      });
      if (riderId) {
        await emitOrderEvent(ctx, id, "rider_assigned", { riderId });
      }
      return { ok: true };
    },

    async cash(ctx, body) {
      needRole(ctx, "owner", "manager", "staff");
      const id = str(body.orderId ?? body.id, 64);
      if (!id) throw new HttpError(400, "Order ID missing");
      await updateOrderRow(id, {
        cash_collected: true,
        cash_collected_at: new Date().toISOString(),
        payment_taken_by: ctx.staff.name,
      });
      return { ok: true };
    },

    async collect_cash(ctx, body) {
      needRole(ctx, "owner", "manager", "staff");
      const id = str(body.orderId ?? body.id, 64);
      if (!id) throw new HttpError(400, "Order ID missing");
      await updateOrderRow(id, {
        cash_collected: true,
        cash_collected_at: new Date().toISOString(),
        payment_taken_by: ctx.staff.name,
      });
      return { ok: true };
    },

    async printed(_ctx, body) {
      const id = str(body.orderId ?? body.id, 64);
      if (!id) return { ok: true };
      await updateOrderRow(id, { printed_at: new Date().toISOString() });
      return { ok: true };
    },
    async mark_printed(_ctx, body) {
      const id = str(body.orderId ?? body.id, 64);
      if (!id) return { ok: true };
      await updateOrderRow(id, { printed_at: new Date().toISOString() });
      return { ok: true };
    },
  },
};
