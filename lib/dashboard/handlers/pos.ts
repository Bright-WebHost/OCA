import { categoryArt } from "@/lib/catalog";
import { randomUUID } from "node:crypto";
import { menu, submit, tables as loadTables } from "@/lib/store";
import { dietOf } from "@/lib/ordering";
import { emitOrderEvent, getSettings, HttpError, str, type Ctx } from "@/lib/dashboard/server";
import type { DCategory, DMenuItem } from "@/lib/dashboard/types";
import type { Handler } from "./index";

export const posHandler: Handler = {
  sections: ["pos", "orders", "tables"],
  async get(ctx, params) {
    const lookup = str(params.get("lookup"), 60);
    if (lookup) {
      if (!ctx.admin) return { hits: [] };
      try {
        const { data } = await ctx.admin
          .from("customers")
          .select("*")
          .or(`phone.ilike.%${lookup}%,name.ilike.%${lookup}%`)
          .limit(10);
        return { hits: data ?? [] };
      } catch {
        return { hits: [] };
      }
    }

    const dishes = await menu();
    const catNames = [...new Set(dishes.map((d) => d.category))];
    const categories: DCategory[] = catNames.map((name, i) => ({
      id: name,
      name,
      sort_order: i,
      is_active: true,
      image_url: null,
    }));
    const items: DMenuItem[] = dishes.map((d, i) => {
      const minPrice = Math.min(...Object.values(d.prices));
      return {
        id: String(d.id),
        category_id: d.category,
        name: d.name,
        description: d.notes || null,
        price_paise: Math.round(minPrice * 100),
        image_url: d.image_url || categoryArt(d.category),
        is_veg: d.is_veg ?? (dietOf(d.category, d.name) === "Veg"),
        is_active: d.available,
        sort_order: i,
        featured: !!d.featured,
        track_stock: false,
        stock_qty: 0,
        low_stock_threshold: null,
        par_level: null,
        stock_updated_at: null,
        stock_updated_by: null,
        prices: d.prices,
      };
    });
    const popularIds = items.slice(0, 8).map((i) => i.id);
    return { categories, items, popularIds, program: null };
  },
  actions: {
    async create(ctx, body) {
      const rawItems = Array.isArray(body.lines)
        ? body.lines
        : Array.isArray(body.items)
          ? body.items
          : [];
      if (!rawItems.length) throw new HttpError(400, "Add at least one item");

      const orderType = str(body.orderType, 20) || "pickup";
      const rawPhone = str(body.phone ?? body.customerPhone, 20);
      const rawName = str(body.name ?? body.customerName, 100);
      const customerName = rawName || (rawPhone ? "Walk-in Guest" : "Guest");
      const customerPhone = rawPhone;
      const address = str(body.address ?? body.deliveryAddress, 400);
      const pincode = str(body.pincode ?? body.deliveryPincode, 10);
      const notes = str(body.notes, 400);
      const paymentMethod = ["cash", "upi"].includes(str(body.paymentMethod, 16).toLowerCase())
        ? str(body.paymentMethod, 16).toLowerCase()
        : "";
      const idempotencyKey = str(body.idempotencyKey, 80);

      if (idempotencyKey && ctx.admin) {
        try {
          const { data: existing } = await ctx.admin
            .from("orders")
            .select("id, order_number, total_paise")
            .eq("client_order_id", idempotencyKey)
            .maybeSingle();
          if (existing) {
            return {
              ok: true,
              id: existing.id,
              orderId: existing.id,
              orderNumber: existing.order_number ?? existing.id.slice(0, 6).toUpperCase(),
              totalPaise: existing.total_paise ?? 0,
            };
          }
        } catch {
          /* client_order_id column may not exist yet */
        }
      }

      if (body.discountPct) {
        const settings = await getSettings(ctx);
        if (str(body.discountPasscode, 20) !== settings.discount_passcode) {
          throw new HttpError(403, "Wrong discount passcode");
        }
      }

      let tableId = str(body.tableId, 64);
      const tableNum = orderType === "dine-in" && body.tableNumber != null ? Number(body.tableNumber) : null;
      if (orderType === "dine-in" && !tableId && tableNum != null) {
        const allTables = await loadTables();
        const targetNum = String(tableNum);
        const match = allTables.find(
          (t, idx) =>
            String(Number(t.name.replace(/\D/g, "")) || idx + 1) === targetNum,
        );
        if (!match) {
          throw new HttpError(400, `Table ${targetNum} not found. Create it in Tables first.`);
        }
        tableId = match.id;
      }

      const dishes = await menu();
      const lines = rawItems.map(
        (entry: {
          itemId: string | number;
          quantity: number;
          portion?: string;
          note?: string;
        }) => {
          const d = dishes.find((x) => String(x.id) === String(entry.itemId));
          if (!d) throw new HttpError(400, "Dish not found");
          const portion =
            entry.portion && d.prices[entry.portion]
              ? entry.portion
              : Object.keys(d.prices)[0];
          return {
            dish: d.id,
            portion,
            qty: Math.max(1, Number(entry.quantity || 1)),
            quotedPrice: d.prices[portion],
            note: entry.note,
          };
        },
      );

      const totalRupees = lines.reduce(
        (sum: number, l: { qty: number; quotedPrice: number }) =>
          sum + l.qty * l.quotedPrice,
        0,
      );

      const id = randomUUID();
      const mode =
        orderType === "dine-in"
          ? "table"
          : orderType === "delivery"
            ? "delivery"
            : "pickup";

      try {
        await submit(id, tableId, lines, {
          mode,
          name: customerName,
          phone: customerPhone,
          address,
          pincode,
          instructions: notes,
        }, undefined, undefined, { source: "pos", status: "Preparing" });
      } catch (err) {
        throw new HttpError(
          400,
          err instanceof Error ? err.message : "Could not create order",
        );
      }

      const totalPaise = Math.round(totalRupees * 100);
      let orderNumber: string | number = id.slice(0, 6).toUpperCase();

      if (ctx.admin) {
        let sessionId: string | null = null;
        if (orderType === "dine-in" && tableNum != null) {
          try {
            const { data: openSess } = await ctx.admin
              .from("table_sessions")
              .select("id")
              .eq("status", "open")
              .or(tableId ? `table_id.eq.${tableId},table_number.eq.${tableNum}` : `table_number.eq.${tableNum}`)
              .limit(1)
              .maybeSingle();
            if (openSess?.id) {
              sessionId = openSess.id;
            } else {
              const { data: newSess } = await ctx.admin
                .from("table_sessions")
                .insert({
                  table_id: tableId || null,
                  table_number: tableNum,
                  status: "open",
                  customer_name: customerName || null,
                  customer_phone: customerPhone || null,
                  opened_by: ctx.staff.name,
                })
                .select("id")
                .single();
              sessionId = newSess?.id ?? null;
            }
          } catch {
            /* table_sessions optional */
          }
        }

        try {
          const nowIso = new Date().toISOString();
          const patch: Record<string, unknown> = {
            status: "Preparing",
            accepted_at: nowIso,
            accepted_by: ctx.staff.name,
            source: "pos",
            taken_by: ctx.staff.name,
            total_paise: totalPaise,
            subtotal_paise: totalPaise,
            customer_name: customerName,
            customer_phone: customerPhone || null,
            ...(tableNum != null ? { table_number: tableNum } : {}),
            ...(sessionId ? { table_session_id: sessionId } : {}),
          };
          if (paymentMethod) {
            patch.payment_method = paymentMethod;
            patch.cash_collected = true;
            patch.cash_amount_paise = totalPaise;
            patch.cash_collected_at = nowIso;
            patch.payment_taken_by = ctx.staff.name;
          }
          if (idempotencyKey) patch.client_order_id = idempotencyKey;
          const { data: upd } = await ctx.admin
            .from("orders")
            .update(patch)
            .eq("id", id)
            .select("order_number")
            .maybeSingle();
          if (upd?.order_number) orderNumber = upd.order_number;
        } catch {
          // retry without client_order_id if column hasn't been added yet
          const nowIso = new Date().toISOString();
          await ctx.admin
            .from("orders")
            .update({
              status: "Preparing",
              accepted_at: nowIso,
              accepted_by: ctx.staff.name,
              source: "pos",
              taken_by: ctx.staff.name,
              ...(paymentMethod
                ? {
                    payment_method: paymentMethod,
                    cash_collected: true,
                    cash_amount_paise: totalPaise,
                    cash_collected_at: nowIso,
                    payment_taken_by: ctx.staff.name,
                  }
                : {}),
            })
            .eq("id", id);
        }
      }

      await emitOrderEvent(ctx, id, "order_created", { source: "pos", paymentMethod });
      return {
        ok: true,
        id,
        orderId: id,
        orderNumber,
        totalPaise,
      };
    },
  },
};
