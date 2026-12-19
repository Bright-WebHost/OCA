import { getRules } from "@/lib/delivery-settings";
import { activeProgram } from "./loyalty";
import { categoryArt } from "@/lib/catalog";
import { randomUUID } from "node:crypto";
import { menu, submit, tables as loadTables } from "@/lib/store";
import { dietForDish } from "@/lib/ordering";
import { emitOrderEvent, getSettings, HttpError, str, type Ctx } from "@/lib/dashboard/server";
import type { DCategory, DMenuItem } from "@/lib/dashboard/types";
import type { Handler } from "./index";

export const posHandler: Handler = {
  sections: ["pos", "orders", "tables"],
  async get(ctx, params) {
    const lookup = str(params.get("lookup"), 60);
    if (lookup) {
      if (!/^\d{3,12}$/.test(lookup)) return {hits:[]};
      if (!ctx.admin) return { hits: [] };
      const digits = lookup.slice(-10);
      const exact = digits.length === 10;
      const phones = ["91"+digits, digits, "+91"+digits];
      const query = ctx.admin.from("customers")
        .select("id,phone,name,total_orders,loyalty_accounts(points_balance,tier,updated_at)");
      const {data,error} = await (exact ? query.in("phone",phones) : query.ilike("phone","%"+digits+"%")).limit(10);
      if (error) throw new HttpError(503,"Customer lookup unavailable");
      const program = exact ? await activeProgram(ctx) : null;
      const hits = data.map(c => {
        const account = Array.isArray(c.loyalty_accounts) ? c.loyalty_accounts[0] : c.loyalty_accounts;
        const expired = !!(account && program?.points_expiry_days &&
          Date.parse(account.updated_at) < Date.now() - program.points_expiry_days * 86400000);
        return {
          id:c.id, phone:c.phone, name:c.name, total_orders:c.total_orders ?? 0,
          points_balance:expired ? 0 : account?.points_balance ?? 0,
          tier:account?.tier ?? null, expired,
        };
      });
      if (!exact) return {hits};
      // Prefer the same canonical phone as the order rewards trigger.
      hits.sort((a,b)=>phones.indexOf(a.phone)-phones.indexOf(b.phone));
      const customer = hits[0];
      let dailyRemaining = program?.max_redeem_paise_per_day ?? null;
      if (customer && dailyRemaining !== null) {
        const today = new Date(Date.now()+19800000).toISOString().slice(0,10);
        const ledger = await ctx.admin.from("loyalty_ledger").select("delta")
          .eq("customer_id",customer.id).in("reason",["redeem","refund"])
          .gte("created_at",today+"T00:00:00+05:30");
        if (ledger.error) throw new HttpError(503,"Daily rewards limit unavailable");
        const used = Math.max(0,ledger.data.reduce((sum,row)=>sum-row.delta,0));
        dailyRemaining = Math.max(0,dailyRemaining-used*program!.redemption_paise_per_point);
      }
      return {hits:hits.slice(0,1),program,dailyRemaining};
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
        is_veg: dietForDish(d.category, d.name, d.is_veg) === "Veg",
        is_active: d.available && (!d.track_stock || Number(d.stock_qty)>0),
        sort_order: i,
        featured: !!d.featured,
        track_stock: !!d.track_stock,
        stock_qty: d.stock_qty ?? 0,
        low_stock_threshold: null,
        par_level: null,
        stock_updated_at: null,
        stock_updated_by: null,
        prices: d.prices,
      };
    });
    const popularIds = items.slice(0, 8).map((i) => i.id);
    return { categories, items, popularIds, rules: await getRules(), program: await activeProgram(ctx) };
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
      if (!["pickup","delivery","dine-in"].includes(orderType)) throw new HttpError(400,"Invalid order type");
      const rawPhone = str(body.phone ?? body.customerPhone, 20);
      const rawName = str(body.name ?? body.customerName, 100);
      const customerName = rawName || (rawPhone ? "Walk-in Guest" : "Guest");
      const phoneDigits = rawPhone.replace(/\D/g,"");
      if (rawPhone && !/^(91)?\d{10}$/.test(phoneDigits)) throw new HttpError(400,"Enter a 10-digit mobile number");
      const customerPhone = phoneDigits.slice(-10);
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

      const discountPct = Number(body.discountPct ?? 0);
      const points = Number(body.redeemPoints ?? 0);
      if (!Number.isFinite(discountPct) || discountPct < 0 || discountPct > 100 || !Number.isSafeInteger(points) || points < 0)
        throw new HttpError(400, "Invalid discount or points");
      const program = points ? await activeProgram(ctx) : null;
      if (points && (!program || !customerPhone)) throw new HttpError(400, "Select a rewards customer");
      if (discountPct) {
        if (ctx.staff.role === "staff") throw new HttpError(403,"Manager required");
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
            qty: Number(entry.quantity),
            quotedPrice: d.prices[portion],
            note: entry.note,
          };
        },
      );

      const id = randomUUID();
      const mode = orderType === "dine-in" ? "table" : orderType === "delivery" ? "delivery" : "pickup";
      const now = new Date().toISOString();
      const fields = {
        client_order_id: idempotencyKey || null, table_number: tableNum,
        accepted_at: now, accepted_by: ctx.staff.name, taken_by: ctx.staff.name,
        ...(paymentMethod ? { payment_method:paymentMethod, cash_collected:true,
          cash_collected_at:now, payment_taken_by:ctx.staff.name } : {}),
      };
      const result = await submit(id, tableId, lines, {
        mode, name:customerName, phone:customerPhone, address, pincode, instructions:notes
      }, undefined, undefined, {source:"pos",status:"Preparing",discountPct,points,
        pointValue:program?.redemption_paise_per_point ?? 0,expected:body.expectedTotalPaise,fields
      }).catch(err => { throw new HttpError(400,err.message || "Could not create order"); });
      const {totalPaise} = result;
      const orderNumber = result.orderNumber ?? id.slice(0,6).toUpperCase();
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
