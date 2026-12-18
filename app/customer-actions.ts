"use server";
import { cookies } from "next/headers";
import { client, cloud, accountOrders } from "../lib/store";
const sessionKey = "tt_guest_access",
  refreshKey = "tt_guest_refresh";
function auth() {
  return client(process.env.SUPABASE_PUBLISHABLE_KEY);
}
export async function customerSession() {
  if (!cloud) return null;
  const jar = await cookies(),
    token = jar.get(sessionKey)?.value,
    refresh = jar.get(refreshKey)?.value;
  if (!token && !refresh) return null;
  if (token) {
    const { data } = await auth().auth.getUser(token);
    if (data.user?.phone_confirmed_at)
      return { id: data.user.id, phone: data.user.phone ?? "" };
  }
  if (refresh) {
    const { data } = await auth().auth.refreshSession({
      refresh_token: refresh,
    });
    if (data.session && data.user?.phone_confirmed_at) {
      await saveSession(data.session);
      return { id: data.user.id, phone: data.user.phone ?? "" };
    }
  }
  return null;
}
async function saveSession(s: {
  access_token: string;
  refresh_token: string;
  expires_in: number;
}) {
  const jar = await cookies();
  const attrs = {
    httpOnly: true,
    sameSite: "lax" as const,
    path: "/",
    secure: process.env.NODE_ENV === "production",
  };
  jar.set(sessionKey, s.access_token, { ...attrs, maxAge: s.expires_in });
  jar.set(refreshKey, s.refresh_token, { ...attrs, maxAge: 30 * 86400 });
}
export async function customerHistory() {
  const user = await customerSession();
  return user
    ? { phone: user.phone, orders: await accountOrders(user.id) }
    : null;
}
export async function startPhone(phone: string) {
  if (!cloud || !/^\d{10}$/.test(phone))
    return "Enter a 10-digit mobile number.";
  const { error } = await auth().auth.signInWithOtp({ phone: "+91" + phone });
  if (error)
    return /rate/i.test(error.message)
      ? "Please wait before requesting another code."
      : "Phone sign-in is currently unavailable. You can continue as a guest.";
  return "";
}
export async function confirmPhone(phone: string, token: string) {
  if (!/^\d{10}$/.test(phone) || !/^\d{6}$/.test(token))
    return "Enter the six-digit code.";
  const { data, error } = await auth().auth.verifyOtp({
    phone: "+91" + phone,
    token,
    type: "sms",
  });
  if (error || !data.session) return "The code is invalid or expired.";
  await saveSession(data.session);
  return "";
}
export async function customerLogout() {
  const jar = await cookies();
  jar.delete(sessionKey);
  jar.delete(refreshKey);
}

type Address = { label: string; text: string; pin: string };
export async function savedAddresses(): Promise<Address[]> {
  const user = await customerSession();
  if (!user) return [];
  const { data, error } = await client().auth.admin.getUserById(user.id);
  if (error) throw error;
  const list = data.user.user_metadata.ocaAddresses;
  return Array.isArray(list)
    ? list
        .filter(
          (a) =>
            a &&
            typeof a.label === "string" &&
            typeof a.text === "string" &&
            typeof a.pin === "string",
        )
        .slice(0, 10)
    : [];
}
export async function storeAddresses(list: Address[]) {
  const user = await customerSession();
  if (!user) throw Error("Please sign in again.");
  if (
    !Array.isArray(list) ||
    list.length > 10 ||
    list.some(
      (a) =>
        !a ||
        typeof a.label !== "string" ||
        a.label.length > 32 ||
        typeof a.text !== "string" ||
        !a.text.trim() ||
        a.text.length > 500 ||
        !/^\d{6}$/.test(a.pin),
    )
  )
    throw Error("Check the address details.");
  const { error } = await client().auth.admin.updateUserById(user.id, {
    user_metadata: { ocaAddresses: list },
  });
  if (error) throw error;
}
