import { tables as loadTables, addTable, orders as loadOrders } from "@/lib/store";
import { emitOrderEvent, HttpError, optStr, str, type Ctx } from "@/lib/dashboard/server";
import { ticketToDOrder, updateOrderRow } from "./orders";
import type { Ticket } from "@/lib/types";
import type { DOrder, DSession, DTable } from "@/lib/dashboard/types";
import type { Handler } from "./index";

async function loadFloorState(ctx: Ctx) {
  const [tableRows, orderRows] = await Promise.all([
    loadTables(),
    loadOrders(),
  ]);

  let metaById = new Map<string, { table_number?: number | null; seats?: number | null; section?: string | null }>();
  let openSessions: Array<{
    id: string;
    table_id: string | null;
    table_number: number;
    customer_name: string | null;
    customer_phone: string | null;
    opened_by: string | null;
    opened_at: string;
  }> = [];

  if (ctx.admin) {
    try {
      const [dtRes, tsRes] = await Promise.all([
        ctx.admin.from("dining_tables").select("id, table_number, seats, section"),
        ctx.admin.from("table_sessions").select("*").eq("status", "open"),
      ]);
      for (const r of dtRes.data ?? []) {
        metaById.set(r.id, r as { table_number?: number | null; seats?: number | null; section?: string | null });
      }
      openSessions = (tsRes.data ?? []) as typeof openSessions;
    } catch {
      /* optional columns/table */
    }
  }

  const tables: DTable[] = tableRows.map((t, idx) => {
    const meta = metaById.get(t.id);
    return {
      id: t.id,
      table_number: meta?.table_number ?? (Number(t.name.replace(/\D/g, "")) || idx + 1),
      seats: meta?.seats ?? 4,
      section: meta?.section ?? null,
      sort_order: idx,
    };
  });

  const dineIn: DOrder[] = orderRows
    .filter(
      (o) =>
        o.checkout?.mode === "table" ||
        (!o.checkout &&
          o.table_name !== "Takeaway" &&
          o.table_name !== "Delivery"),
    )
    .map((t, i) =>
      ticketToDOrder(
        t as Ticket & Record<string, unknown>,
        orderRows.length - i,
      ),
    );

  const sessions: DSession[] = [];
  for (const tb of tables) {
    const dbSess = openSessions.find(
      (s) => s.table_id === tb.id || s.table_number === tb.table_number,
    );
    const active = dineIn.filter(
      (o) =>
        o.status !== "delivered" &&
        o.status !== "cancelled" &&
        (o.table_number === tb.table_number ||
          (dbSess && o.table_session_id === dbSess.id)),
    );
    if (!active.length) continue;

    const sessId = dbSess?.id ?? active[0]?.table_session_id ?? tb.id;
    // Ensure every active order on this table carries the session ID so Tables.tsx & Orders.tsx group them together
    for (const o of active) {
      if (!o.table_session_id) o.table_session_id = sessId;
    }

    sessions.push({
      id: sessId,
      table_id: tb.id,
      status: "open",
      customer_name: dbSess?.customer_name ?? active[0]?.customer?.name ?? null,
      phone: dbSess?.customer_phone ?? active[0]?.customer?.phone ?? null,
      opened_at: dbSess?.opened_at ?? active[0]?.created_at ?? new Date().toISOString(),
      opened_by_name: dbSess?.opened_by ?? active[0]?.taken_by ?? "Website",
    });
  }

  return { tables, sessions, orders: dineIn };
}

export const tablesHandler: Handler = {
  sections: ["orders", "tables", "pos"],
  async get(ctx) {
    return loadFloorState(ctx);
  },
  actions: {
    async add(ctx: Ctx, body) {
      const tableNum = Number(body.tableNumber) || 0;
      const seats = Math.max(1, Number(body.seats) || 4);
      const section = optStr(body.section, 60);
      const name = str(body.name, 60) || (tableNum ? `Table ${tableNum}` : "");
      if (!name) throw new HttpError(400, "Enter a table number or name");

      await addTable(name);
      if (ctx.admin && (tableNum || seats !== 4 || section)) {
        try {
          await ctx.admin
            .from("dining_tables")
            .update({
              ...(tableNum ? { table_number: tableNum } : {}),
              seats,
              ...(section ? { section } : {}),
            })
            .eq("name", name);
        } catch {
          /* seats/section columns optional */
        }
      }
      return { ok: true };
    },
    async create(ctx: Ctx, body) {
      return tablesHandler.actions!.add(ctx, body);
    },
    async ready(ctx: Ctx, body) {
      const sessionId = str(body.sessionId, 64);
      if (!sessionId) throw new HttpError(400, "Missing sessionId");
      const { orders } = await loadFloorState(ctx);
      const rounds = orders.filter(
        (o) =>
          o.table_session_id === sessionId &&
          !["ready", "delivered", "cancelled"].includes(o.status),
      );
      const now = new Date().toISOString();
      for (const o of rounds) {
        await updateOrderRow(o.id, { status: "Ready", ready_at: now, updated_at: now }, "Ready");
      }
      return { ok: true };
    },
    async close(ctx: Ctx, body) {
      const sessionId = str(body.sessionId, 64);
      if (!sessionId) throw new HttpError(400, "Missing sessionId");
      const { orders } = await loadFloorState(ctx);
      const rounds = orders.filter(
        (o) => o.table_session_id === sessionId && o.status !== "cancelled",
      );
      const now = new Date().toISOString();
      const totalRequested = Number(body.amountPaise) || 0;
      const unpaid = rounds.filter((o) => !o.cash_collected);

      for (let i = 0; i < rounds.length; i++) {
        const o = rounds[i];
        const patch: Record<string, unknown> = {
          status: "Served",
          delivered_at: now,
          updated_at: now,
        };
        if (!o.cash_collected) {
          patch.cash_collected = true;
          // Put any adjusted/rounded total on the last unpaid round if there's only 1, otherwise keep each round's total
          patch.cash_amount_paise =
            unpaid.length === 1 && totalRequested > 0 ? totalRequested : o.total_paise;
          patch.cash_collected_at = now;
          patch.payment_taken_by = ctx.staff.name;
        }
        await updateOrderRow(o.id, patch, "Served");
      }

      if (ctx.admin) {
        try {
          await ctx.admin
            .from("table_sessions")
            .update({ status: "closed", closed_by: ctx.staff.name, closed_at: now })
            .eq("id", sessionId);
        } catch {
          /* ignore */
        }
      }

      const phone = str(body.phone, 20);
      if (body.sendInvoice && phone && rounds[0]) {
        await emitOrderEvent(ctx, rounds[0].id, "invoice_requested", {
          phone,
          sessionId,
          amountPaise: totalRequested || rounds.reduce((s, o) => s + o.total_paise, 0),
        });
      }
      return { ok: true };
    },
    async move(ctx: Ctx, body) {
      const sessionId = str(body.sessionId, 64);
      const toTableId = str(body.toTableId, 64);
      if (!sessionId || !toTableId) throw new HttpError(400, "Missing table or session");
      const [tableRows, state] = await Promise.all([loadTables(), loadFloorState(ctx)]);
      const targetMeta = state.tables.find((t) => t.id === toTableId);
      const targetRow = tableRows.find((t) => t.id === toTableId);
      if (!targetMeta || !targetRow) throw new HttpError(404, "Target table not found");

      const rounds = state.orders.filter(
        (o) =>
          o.table_session_id === sessionId &&
          o.status !== "delivered" &&
          o.status !== "cancelled",
      );
      const now = new Date().toISOString();
      for (const o of rounds) {
        await updateOrderRow(o.id, {
          table_name: targetRow.name,
          table_number: targetMeta.table_number,
          updated_at: now,
        });
      }
      if (ctx.admin) {
        try {
          await ctx.admin
            .from("table_sessions")
            .update({ table_id: toTableId, table_number: targetMeta.table_number })
            .eq("id", sessionId);
        } catch {
          /* ignore */
        }
      }
      return { ok: true };
    },
    async merge(ctx: Ctx, body) {
      const sessionId = str(body.sessionId, 64);
      const intoSessionId = str(body.intoSessionId, 64);
      if (!sessionId || !intoSessionId) throw new HttpError(400, "Missing sessions");
      const [tableRows, state] = await Promise.all([loadTables(), loadFloorState(ctx)]);
      const targetSess = state.sessions.find((s) => s.id === intoSessionId);
      if (!targetSess) throw new HttpError(404, "Target table session not found");
      const targetMeta = state.tables.find((t) => t.id === targetSess.table_id);
      const targetRow = tableRows.find((t) => t.id === targetSess.table_id);
      if (!targetMeta || !targetRow) throw new HttpError(404, "Target table not found");

      const rounds = state.orders.filter(
        (o) =>
          o.table_session_id === sessionId &&
          o.status !== "delivered" &&
          o.status !== "cancelled",
      );
      const now = new Date().toISOString();
      for (const o of rounds) {
        await updateOrderRow(o.id, {
          table_session_id: intoSessionId,
          table_name: targetRow.name,
          table_number: targetMeta.table_number,
          updated_at: now,
        });
      }
      if (ctx.admin) {
        try {
          await ctx.admin
            .from("table_sessions")
            .update({ status: "closed", closed_by: ctx.staff.name, closed_at: now })
            .eq("id", sessionId);
        } catch {
          /* ignore */
        }
      }
      return { ok: true };
    },
    async history(ctx: Ctx, body) {
      const tableId = str(body.tableId, 64);
      if (!tableId) throw new HttpError(400, "Missing tableId");
      const state = await loadFloorState(ctx);
      const tb = state.tables.find((t) => t.id === tableId);
      if (!tb) return { history: [] };

      if (ctx.admin) {
        try {
          const { data: closed } = await ctx.admin
            .from("table_sessions")
            .select("id, closed_at, closed_by")
            .eq("table_id", tableId)
            .eq("status", "closed")
            .order("closed_at", { ascending: false })
            .limit(15);
          if (closed?.length) {
            const history = closed.map((s) => {
              const ord = state.orders.filter((o) => o.table_session_id === s.id && o.status !== "cancelled");
              return {
                id: s.id,
                closed_at: s.closed_at,
                closed_by_name: s.closed_by,
                closed_total_paise: ord.reduce((sum, o) => sum + o.total_paise, 0),
                merged_into: null,
              };
            });
            return { history };
          }
        } catch {
          /* fallback below */
        }
      }

      const closedOrders = state.orders
        .filter((o) => o.table_number === tb.table_number && o.status === "delivered")
        .slice(0, 15)
        .map((o) => ({
          id: o.id,
          closed_at: o.delivered_at ?? o.updated_at ?? o.created_at,
          closed_by_name: o.payment_taken_by ?? o.taken_by ?? null,
          closed_total_paise: o.total_paise,
          merged_into: null,
        }));
      return { history: closedOrders };
    },
  },
};
