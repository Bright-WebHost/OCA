"use server";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { authorized, cookieName, signIn } from "../lib/auth";
import { customerSession } from "./customer-actions";
import { setRules, writeSetting } from "../lib/delivery-settings";
import { phoneEnabled } from "../lib/phone-provider";
import type { Checkout } from "../lib/ordering";
import {
  tables,
  tableRounds,
  orderStatus,
  cloud,
  menu,
  editDish,
  addTable,
  advance,
  submit,
} from "../lib/store";
import { statuses, type Line } from "../lib/types";
const val = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
async function staff() {
  if (!(await authorized())) redirect("/dashboard/login");
}
export async function login(f: FormData) {
  const s = await signIn(val(f, "email"), String(f.get("password") ?? ""));
  if (!s) redirect("/dashboard/login?error=1");
  if (s.error) redirect("/dashboard/login?error=" + s.error);
  (await cookies()).set(cookieName, s.token, {
    httpOnly: true,
    secure:
      process.env.COOKIE_SECURE === "true" ||
      (cloud && process.env.NODE_ENV === "production"),
    sameSite: "lax",
    path: "/",
    maxAge: s.age,
  });
  redirect("/dashboard");
}
export async function logout() {
  (await cookies()).delete(cookieName);
  redirect("/dashboard/login");
}
export async function saveDish(f: FormData) {
  await staff();
  const d = (await menu()).find((x) => x.id === Number(val(f, "id")));
  if (!d) throw Error("Dish missing");
  const name = val(f, "name"),
    notes = val(f, "notes");
  if (!name || name.length > 120 || notes.length > 250)
    throw Error("Check the name and notes");
  const prices: Record<string, number> = {};
  for (const k of Object.keys(d.prices)) {
    const p = Number(val(f, k));
    if (!Number.isSafeInteger(p) || p <= 0 || p > 100000)
      throw Error("Invalid price");
    prices[k] = p;
  }
  await editDish({ ...d, name, notes, prices, available: f.has("available") });
  revalidatePath("/");
  revalidatePath("/dashboard");
}
export async function newTable(f: FormData) {
  await staff();
  const n = val(f, "name");
  if (!n || n.length > 60) throw Error("Enter a table name");
  try {
    await addTable(n);
  } catch {
    redirect("/dashboard?tab=tables&error=1");
  }
  revalidatePath("/dashboard");
}
export async function nextStatus(f: FormData) {
  await staff();
  const prev = val(f, "status");
  const next =
    prev === "New" ? statuses[1] : prev === "Preparing" ? statuses[2] : null;
  if (next) await advance(val(f, "id"), prev, next);
  revalidatePath("/dashboard");
}
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
export async function receiptStatuses(ids: string[]) {
  if (
    !Array.isArray(ids) ||
    ids.length > 20 ||
    ids.some((id) => !uuid.test(id))
  )
    return {};
  return Object.fromEntries(
    await Promise.all(ids.map(async (id) => [id, await orderStatus(id)])),
  );
}
export async function placeOrder(
  id: string,
  table: string,
  lines: Line[],
  checkout?: Checkout,
  quotedTotal?: number,
) {
  if (checkout) {
    if (
      !["table", "pickup", "delivery", "dinein"].includes(checkout.mode) ||
      ["name", "phone", "address", "pincode", "instructions"].some(
        (k) => typeof checkout[k as keyof Checkout] !== "string",
      )
    )
      return "Check your order details.";
    if (
      checkout.name.length > 100 ||
      checkout.instructions.length > 500 ||
      checkout.address.length > 500
    )
      return "Please shorten your order details.";
    if (
      checkout.mode !== "table" &&
      (!checkout.name.trim() || !/^\d{10}$/.test(checkout.phone))
    )
      return "Enter your name and 10-digit mobile number.";
    if (checkout.mode === "delivery" && !checkout.address.trim())
      return "Enter the delivery address.";
  }
  if (
    !uuid.test(id) ||
    !Array.isArray(lines) ||
    !lines.length ||
    lines.length > 100 ||
    lines.some(
      (l) =>
        !l ||
        !Number.isInteger(l.qty) ||
        l.qty < 1 ||
        l.qty > 50 ||
        !Number.isInteger(l.dish) ||
        typeof l.portion !== "string" ||
        (l.note !== undefined &&
          (typeof l.note !== "string" || l.note.length > 200)),
    )
  )
    return "Check your order quantities.";
  try {
    const user = await customerSession();
    if (
      checkout &&
      checkout.mode !== "table" &&
      (await phoneEnabled()) &&
      (!user || user.phone.slice(-10) !== checkout.phone)
    )
      return "Verify your mobile number in Account before placing your order.";
    await submit(id, table, lines, checkout, user?.id, quotedTotal);
    revalidatePath("/dashboard");
    return "";
  } catch {
    return "The order could not be confirmed. Refresh the menu to check current prices and availability.";
  }
}

export async function saveDelivery(f: FormData) {
  await staff();
  const codes = Array.from(
    new Set(val(f, "codes").split(/[ ,]+/).filter(Boolean)),
  );
  const fee = Number(val(f, "fee")),
    minimum = Number(val(f, "minimum")),
    freeAt = val(f, "freeAt") ? Number(val(f, "freeAt")) : null;
  if (
    codes.some((p) => !/^\d{6}$/.test(p)) ||
    [fee, minimum, freeAt ?? 0].some(
      (n) => !Number.isSafeInteger(n) || n < 0 || n > 100000,
    )
  )
    throw Error("Check the delivery rules.");
  await setRules({ pincodes: codes, fee, minimum, freeAt });
  revalidatePath("/");
  revalidatePath("/dashboard");
  redirect("/dashboard?tab=delivery&saved=1");
}

export async function getTableBill(id: string) {
  return uuid.test(id) ? await tableRounds(id) : [];
}
export async function closeTab(f: FormData) {
  await staff();
  const id = val(f, "id");
  if (!uuid.test(id) || !(await tables()).some((t) => t.id === id))
    throw Error("Unknown table");
  await writeSetting("table-" + id + ".json", new Date().toISOString());
  revalidatePath("/dashboard");
}
