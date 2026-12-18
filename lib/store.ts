import "server-only";
import { setDefaultResultOrder } from "node:dns";
import { getRules, readSetting } from "./delivery-settings";
import { isPincodeDeliverable } from "./ordering";
import { deliveryCharge, type Checkout } from "./ordering";
import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import seed from "../data/menu.json";
import type { Dish, DiningTable, Line, Ticket } from "./types";

try {
  setDefaultResultOrder("ipv4first");
} catch {
  // Ignore on runtimes that disallow changing DNS order.
}

// Some deployment imports keep dotenv references as literal strings.
export const publishableKey = [
  process.env.SUPABASE_PUBLISHABLE_KEY,
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
].map(value => value?.trim()).find(value =>
  value?.startsWith("sb_publishable_") || value?.startsWith("eyJ")
) ?? "";

export const cloud = Boolean(
  process.env.SUPABASE_URL &&
  process.env.SUPABASE_SERVICE_ROLE_KEY &&
  publishableKey,
);
export function client(key = process.env.SUPABASE_SERVICE_ROLE_KEY) {
  if (!process.env.SUPABASE_URL || !key)
    throw Error("Supabase configuration is incomplete.");
  return createClient(process.env.SUPABASE_URL, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}
let db: DatabaseSync | undefined;
function local() {
  if (db) return db;
  if (!process.env.LOCAL_STAFF_PASSWORD)
    throw Error("Configure a local staff password before using preview mode.");
  mkdirSync(".local", { recursive: true });
  const conn = new DatabaseSync(process.env.OCA_TEST_DB === "1" ? ".local/test-" + process.pid + ".db" : ".local/oca.db");
  conn.exec(`pragma journal_mode=WAL; pragma busy_timeout=5000;
    create table if not exists menu(id integer primary key, data text not null);
    create table if not exists dining_tables(id text primary key,name text unique not null);
    create table if not exists orders(id text primary key,data text not null);`);
  conn.exec("begin immediate");
  try {
    if (!conn.prepare("select id from menu limit 1").get()) {
      const insert = conn.prepare("insert into menu values(?,?)");
      for (const dish of seed) insert.run(dish.id, JSON.stringify(dish));
    }
    conn.exec("commit");
  } catch (e) {
    conn.exec("rollback");
    conn.close();
    throw e;
  }
  db = conn;
  return conn;
}
function unpack<T>(rows: { data: unknown }[]) {
  return rows.map((r) => JSON.parse(String(r.data)) as T);
}
// Use the original catalog identity so a reused ID never inherits an unrelated photo.
const originalNames = new Map(seed.map(item => [item.id, item.name]));
export async function menu(): Promise<Dish[]> {
  return (await loadMenu()).map(d =>
    d.image_url || originalNames.get(d.id) !== d.name
      ? d
      : { ...d, image_url: "/food/" + d.id + ".webp" }
  );
}
async function loadMenu(): Promise<Dish[]> {
  if (cloud) {
    const { data, error } = await client().from("menu").select("*").order("id");
    if (error) throw error;
    return data;
  }
  if (!process.env.LOCAL_STAFF_PASSWORD) return seed as unknown as Dish[];
  return unpack<Dish>(
    local().prepare("select data from menu order by id").all() as {
      data: string;
    }[],
  );
}
export function addLocalDish(input: Omit<Dish, "id">) {
  const conn = local();
  const { id } = conn.prepare("select coalesce(max(id),0)+1 as id from menu").get() as {id:number};
  conn.prepare("insert into menu values(?,?)").run(id, JSON.stringify({...input,id}));
}
export function removeLocalDish(id: number) {
  const conn = local();
  if (Number(conn.prepare("select count(*) as n from menu").get()?.n) <= 1)
    throw Error("Keep at least one menu item");
  conn.prepare("delete from menu where id=?").run(id);
}
export async function editDish(d: Dish) {
  if (cloud) {
    const { error } = await client()
      .from("menu")
      .update({
        name: d.name,
        notes: d.notes,
        available: d.available,
        prices: d.prices,
      })
      .eq("id", d.id);
    if (error) throw error;
  } else
    local()
      .prepare("update menu set data=? where id=?")
      .run(JSON.stringify(d), d.id);
}
export async function tables(): Promise<DiningTable[]> {
  if (cloud) {
    const { data, error } = await client()
      .from("dining_tables")
      .select("*")
      .order("name");
    if (error) throw error;
    return data;
  }
  if (!process.env.LOCAL_STAFF_PASSWORD) return [];
  return local()
    .prepare("select * from dining_tables order by name")
    .all()
    .map((row) => ({ id: String(row.id), name: String(row.name) }));
}
export async function addTable(name: string) {
  const row = { id: randomUUID(), name };
  if (cloud) {
    const { error } = await client().from("dining_tables").insert(row);
    if (error) throw error;
  } else
    local().prepare("insert into dining_tables values(?,?)").run(row.id, name);
}
type StoredTicket = Omit<Ticket, "lines"> & {
  lines:
    | Ticket["lines"]
    | { items: Ticket["lines"]; checkout: Checkout; deliveryFee: number };
};
function readTicket(row: StoredTicket): Ticket {
  if (Array.isArray(row.lines)) return { ...row, lines: row.lines };
  return {
    ...row,
    lines: row.lines.items,
    checkout: row.lines.checkout,
    deliveryFee: row.lines.deliveryFee,
  };
}
export async function orderStatus(id: string) {
  if (cloud) {
    const { data, error } = await client()
      .from("orders")
      .select("status")
      .eq("id", id)
      .maybeSingle();
    if (error) throw error;
    return data?.status ?? null;
  }
  const row = local()
    .prepare(
      "select json_extract(data,'$.status') as status from orders where id=?",
    )
    .get(id);
  return row ? String(row.status) : null;
}
export async function orders(): Promise<Ticket[]> {
  if (cloud) {
    const { data, error } = await client()
      .from("orders")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(200);
    if (error) throw error;
    return (data as StoredTicket[]).map(readTicket);
  }
  return unpack<Ticket>(
    local()
      .prepare("select data from orders order by rowid desc limit 200")
      .all() as { data: string }[],
  );
}
export async function submit(
  id: string,
  tableId: string,
  input: Line[],
  checkout?: Checkout,
  customerId?: string,
  quotedTotal?: number,
  extra?: { source: string; status: string },
) {
  const mode = checkout?.mode ?? "table";
  const table =
    mode === "table" ? (await tables()).find((t) => t.id === tableId) : null;
  if (mode === "table" && !table)
    throw Error("Scan a valid table QR to order.");
  const dishes = await menu();
  const lines = input.map((l) => {
    const d = dishes.find((d) => d.id === l.dish);
    const price = d?.prices[l.portion];
    if (!d?.available || !Number.isSafeInteger(price) || !price)
      throw Error(
        "A selected dish or portion is unavailable. Refresh the menu.",
      );
    if (l.quotedPrice !== price)
      throw Error("The price changed. Refresh the menu before ordering.");
    return {
      dish: l.dish,
      portion: l.portion,
      qty: l.qty,
      name: d.name,
      note: l.note?.trim(),
      price,
    };
  });
  const subtotal = lines.reduce((a, l) => a + l.qty * l.price, 0);
  const rules =
    mode === "delivery"
      ? await getRules()
      : { pincodes: [], fee: 0, minimum: 0, freeAt: null };
  if (
    mode === "delivery" &&
    (!isPincodeDeliverable(rules, checkout!.pincode) ||
      subtotal < rules.minimum)
  )
    throw Error("Delivery unavailable");
  const deliveryFee = mode === "delivery" ? deliveryCharge(subtotal, rules) : 0;
  if (quotedTotal !== undefined && quotedTotal !== subtotal + deliveryFee)
    throw Error("Order total changed");
  const row: Ticket = {
    id,
    table_name: table?.name ??
    (mode === "pickup" ? "Takeaway" : mode === "dinein" ? "Dine-in" : "Delivery"),
    checkout,
    deliveryFee,
    lines,
    total: subtotal + deliveryFee,
    status: extra?.status ?? "New",
    created_at: new Date().toISOString(),
  };
  if (cloud) {
    const { checkout: details, deliveryFee: fee, ...fields } = row;
    const stored = {
      ...fields,
      // POS orders are inserted already accepted so they never show up as "new" in the alert/sound.
      ...(extra ? { source: extra.source } : {}),
      lines: details
        ? {
            items: lines,
            checkout: details,
            deliveryFee: fee,
            customerId,
            tableId: table?.id,
          }
        : lines,
    };
    const { error } = await client()
      .from("orders")
      .upsert(stored, { onConflict: "id", ignoreDuplicates: true });
    if (error) throw error;
  } else
    local()
      .prepare("insert or ignore into orders values(?,?)")
      .run(id, JSON.stringify(row));
}
export async function advance(id: string, prev: string, next: string) {
  if (cloud) {
    const { error } = await client()
      .from("orders")
      .update({ status: next })
      .eq("id", id)
      .eq("status", prev);
    if (error) throw error;
  } else
    local()
      .prepare(
        "update orders set data=json_set(data,'$.status',?) where id=? and json_extract(data,'$.status')=?",
      )
      .run(next, id, prev);
}

export async function accountOrders(
  customerId: string,
): Promise<
  Pick<Ticket, "id" | "table_name" | "total" | "status" | "created_at">[]
> {
  if (!cloud) return [];
  const { data, error } = await client()
    .from("orders")
    .select("id,table_name,total,status,created_at")
    .eq("lines->>customerId", customerId)
    .order("created_at", { ascending: false })
    .limit(30);
  if (error) throw error;
  return data;
}

export async function tableRounds(id: string) {
  const table = (await tables()).find((t) => t.id === id);
  if (!table) return [];
  const since = await readSetting(
    "table-" + table.id + ".json",
    "1970-01-01T00:00:00.000Z",
  );
  let rows: Ticket[];
  if (cloud) {
    const { data, error } = await client()
      .from("orders")
      .select("*")
      .eq("table_name", table.name)
      .gt("created_at", since)
      .order("created_at");
    if (error) throw error;
    rows = (data as StoredTicket[]).map(readTicket);
  } else
    rows = unpack<Ticket>(
      local()
        .prepare(
          "select data from orders where json_extract(data,'$.table_name')=? and json_extract(data,'$.created_at')>? order by rowid",
        )
        .all(table.name, since) as { data: string }[],
    );
  return rows
    .filter((r) => !r.checkout || r.checkout.mode === "table")
    .map((r) => ({
      reference: r.id.slice(0, 8),
      status: r.status,
      total: r.total,
      lines: r.lines.map((l) => ({
        name: l.name,
        portion: l.portion,
        qty: l.qty,
      })),
    }));
}
