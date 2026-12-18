import "server-only";
import { cookies } from "next/headers";
import { createHmac, timingSafeEqual } from "node:crypto";
import { client, cloud, publishableKey } from "./store";
import type { StaffRole } from "./dashboard/access";

export const cookieName = "oca_staff";

export interface StaffContext {
  userId: string;
  email: string;
  name: string;
  role: StaffRole;
  branchId: string | null;
}

const SESSION_AGE_SEC = 30 * 24 * 3600; // 30 days so restaurant tablets stay signed in all day

function sessionSecret() {
  return (
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.LOCAL_STAFF_PASSWORD ||
    ""
  );
}

const digest = (s: string, secret = sessionSecret()) =>
  createHmac("sha256", secret).update(s).digest("hex");

const equal = (a: string, b: string) =>
  a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

function signSessionToken(userId: string, email: string) {
  const payload = Buffer.from(
    JSON.stringify({
      uid: userId,
      email,
      exp: Date.now() + SESSION_AGE_SEC * 1000,
    }),
  ).toString("base64url");
  return `${payload}.${digest(payload)}`;
}

function verifySessionToken(
  token: string,
): { uid: string; email: string } | null {
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  if (!sessionSecret() || !/^[a-f0-9]{64}$/.test(sig ?? "")) return null;
  if (!equal(digest(payload), sig)) return null;
  try {
    const parsed = JSON.parse(
      Buffer.from(payload, "base64url").toString("utf8"),
    ) as { uid?: string; email?: string; exp?: number };
    if (!parsed.uid || !parsed.exp || parsed.exp <= Date.now()) return null;
    return { uid: parsed.uid, email: parsed.email ?? "" };
  } catch {
    return null;
  }
}

export async function signIn(email: string, password: string) {
  if (cloud) {
    const { data, error } = await client(publishableKey).auth.signInWithPassword({
      email, password,
    });
    if (error) {
      if (error.code === "invalid_credentials") return null;
      if (error.status === 429) return { error: "limit" } as const;
      return { error: "auth" } as const;
    }
    if (!data.user) return null;
    const { data: staff, error: staffError } = await client()
      .from("staff")
      .select("is_active")
      .eq("id", data.user.id)
      .maybeSingle();
    if (staffError) return { error: "auth" } as const;
    if (!staff?.is_active) return { error: "staff" } as const;
    return {
      token: signSessionToken(data.user.id, data.user.email ?? email),
      age: SESSION_AGE_SEC,
    };
  }
  if (process.env.VERCEL || !process.env.LOCAL_STAFF_PASSWORD) return { error: "auth" } as const;
  const secret = process.env.LOCAL_STAFF_PASSWORD;
  if (!secret || !equal(digest(password, secret), digest(secret, secret)))
    return null;
  const exp = String(Date.now() + SESSION_AGE_SEC * 1000);
  return { token: exp + "." + digest(exp, secret), age: SESSION_AGE_SEC };
}

const staffCache = new Map<string, { at: number; staff: StaffContext }>();

export async function getStaffContext(): Promise<StaffContext | null> {
  const token = (await cookies()).get(cookieName)?.value;
  if (!token) return null;

  const hit = staffCache.get(token);
  if (hit && Date.now() - hit.at < 45_000) return hit.staff;

  if (cloud) {
    let userId = "";
    let userEmail = "";
    const signed = verifySessionToken(token);
    if (signed) {
      userId = signed.uid;
      userEmail = signed.email;
    } else {
      const { data, error } = await client().auth.getUser(token);
      if (error || !data.user) return null;
      userId = data.user.id;
      userEmail = data.user.email ?? "";
    }
    const { data: row, error: staffErr } = await client()
      .from("staff")
      .select("*")
      .eq("id", userId)
      .maybeSingle();
    if (staffErr || !row) return null;
    const r = row as Record<string, unknown>;
    if (r.is_active === false) return null;
    const staff: StaffContext = {
      userId,
      email: userEmail || String(r.email ?? ""),
      name: String(r.name ?? (userEmail ? userEmail.split("@")[0] : "Staff")),
      role: (["owner", "manager", "staff"].includes(String(r.role))
        ? String(r.role)
        : "owner") as StaffRole,
      branchId: null,
    };
    staffCache.set(token, { at: Date.now(), staff });
    if (staffCache.size > 100) staffCache.clear();
    return staff;
  }

  if (process.env.VERCEL) return null;
  const [exp, signature] = token.split(".");
  const secret = process.env.LOCAL_STAFF_PASSWORD || "";
  const valid =
    !!secret &&
    /^\d+$/.test(exp) &&
    Number(exp) > Date.now() &&
    /^[a-f0-9]{64}$/.test(signature ?? "") &&
    equal(digest(exp, secret), signature);
  if (!valid) return null;
  return {
    userId: "local-owner",
    email: "owner@oca.local",
    name: "Owner",
    role: "owner",
    branchId: null,
  };
}

export async function authorized() {
  return Boolean(await getStaffContext());
}
