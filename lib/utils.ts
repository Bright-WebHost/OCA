export function formatPrice(paise: number): string {
  return `₹${Math.round((paise || 0) / 100)}`;
}

export function normalizePhone(raw: string): string | null {
  const digits = raw.replace(/\D/g, "");
  if (digits.length === 10 && /^[6-9]/.test(digits)) return `+91${digits}`;
  if (digits.length === 12 && digits.startsWith("91") && /^[6-9]/.test(digits[2]))
    return `+${digits}`;
  return null;
}

export function formatTime(time: string | null): string {
  if (!time) return "";
  const [hStr, mStr] = time.split(":");
  const h = Number(hStr);
  const m = Number(mStr ?? 0);
  if (!Number.isFinite(h)) return time;
  const suffix = h >= 12 ? "PM" : "AM";
  const h12 = h % 12 || 12;
  return `${h12}:${String(m).padStart(2, "0")} ${suffix}`;
}

export function calcTotals(
  lines: Array<{ pricePaise: number; quantity: number }>,
): { subtotalPaise: number; gstPaise: number; totalPaise: number } {
  const subtotalPaise = lines.reduce(
    (sum, l) => sum + l.pricePaise * l.quantity,
    0,
  );
  const gstPaise = Math.round(subtotalPaise * 0.05);
  const totalPaise = Math.round((subtotalPaise + gstPaise) / 100) * 100;
  return { subtotalPaise, gstPaise, totalPaise };
}
