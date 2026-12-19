"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import type { DBranch, DMeta, DOrder, DRider } from "@/lib/dashboard/types";
import { dayShiftMs, type SettingKey } from "@/lib/dashboard/settings";
import type { StaffRole } from "@/lib/dashboard/access";
import { normalizePhone } from "@/lib/utils";

export class ApiError extends Error {
  constructor(
    message: string,
    public status = 0,
  ) {
    super(message);
  }
}
/** The request never got an answer (offline, time-out). Different from ApiError, where the server answered with a refusal. */
export class NetworkError extends Error {
  constructor() {
    super("No connection. Check the internet and try again.");
  }
}

async function readBody(res: Response) {
  const data = await res.json().catch(() => ({}));
  if (!res.ok)
    throw new ApiError(
      data.message ?? "Something went wrong. Try again.",
      res.status,
    );
  return data;
}

export function makeApi(onRead?: () => void) {
  const base = `/api/dashboard`;
  return {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    get: async <T = any>(
      domain: string,
      params?: Record<string, string | number | null | undefined>,
    ): Promise<T> => {
      const q = new URLSearchParams();
      for (const [k, v] of Object.entries(params ?? {}))
        if (v !== null && v !== undefined && v !== "") q.set(k, String(v));
      const data = await readBody(
        await fetch(`${base}/${domain}${q.size ? `?${q}` : ""}`, {
          cache: "no-store",
          signal: AbortSignal.timeout(20000),
        }).catch((e) => {
          throw e instanceof DOMException &&
            (e.name === "TimeoutError" || e.name === "AbortError")
            ? new ApiError("The server is slow to respond. Retrying…")
            : e;
        }),
      );
      onRead?.();
      return data;
    },
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    post: async <T = any>(
      domain: string,
      action: string,
      body: Record<string, unknown> = {},
      opts?: { timeoutMs?: number },
    ): Promise<T> =>
      readBody(
        await fetch(`${base}/${domain}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ...body, action }),
          ...(opts?.timeoutMs
            ? { signal: AbortSignal.timeout(opts.timeoutMs) }
            : {}),
        }).catch(() => {
          throw new NetworkError();
        }),
      ),
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    form: async <T = any>(
      domain: string,
      action: string,
      form: FormData,
    ): Promise<T> => {
      form.set("action", action);
      return readBody(
        await fetch(`${base}/${domain}`, { method: "POST", body: form }),
      );
    },
  };
}
export type Api = ReturnType<typeof makeApi>;

export interface Dash {
  slug: string;
  api: Api;
  branch: DBranch;
  settings: Record<SettingKey, string>;
  riders: DRider[];
  staff: {
    name: string;
    email: string;
    role: StaffRole;
    branchId: string | null;
  };
  toast: (msg: string) => void;
  reloadMeta: () => Promise<void>;
  busy: React.MutableRefObject<number>;
  sound: { on: boolean; enable: () => void; ping: () => void };
  go: (section: string, state?: Record<string, unknown>) => void;
  handoff: React.MutableRefObject<Record<string, unknown> | null>;
  updated: (when?: Date) => void;
}

export const DashContext = createContext<Dash | null>(null);
export function useDash(): Dash {
  const d = useContext(DashContext);
  if (!d) throw new Error("useDash outside dashboard");
  return d;
}
export type { DMeta };

const INR = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 });
export const rs = (paise: number | null | undefined) =>
  `₹${INR.format(Number(paise || 0) / 100)}`;
export function useHideSales() {
  const [hidden, setHidden] = useState(false);
  useEffect(() => {
    try {
      setHidden(localStorage.getItem("tt_hide_sales") === "1");
    } catch {
      /* storage blocked */
    }
  }, []);
  const toggle = useCallback(() => {
    setHidden((h) => {
      try {
        localStorage.setItem("tt_hide_sales", h ? "0" : "1");
      } catch {
        /* storage blocked */
      }
      return !h;
    });
  }, []);
  return {
    hidden,
    toggle,
    money: (paise: number | null | undefined) =>
      hidden ? "₹ ••••" : rs(paise),
  };
}
export const pct = (n: number) =>
  `${n >= 0 ? "" : "−"}${Math.abs(n || 0).toFixed(1)}%`;
const istFmt = new Intl.DateTimeFormat("en-IN", {
  timeZone: "Asia/Kolkata",
  day: "2-digit",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
});
export const ist = (t: string | number | Date | null | undefined) =>
  t ? istFmt.format(new Date(t)) : "—";
const timeFmt = new Intl.DateTimeFormat("en-IN", {
  timeZone: "Asia/Kolkata",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});
export const istTime = (t: Date) => timeFmt.format(t);
export const fmtMins = (m: number) =>
  m < 60 ? `${m}m` : `${Math.floor(m / 60)}h ${m % 60}m`;
export const minsSince = (t: string) =>
  Math.max(0, Math.floor((Date.now() - new Date(t).getTime()) / 60000));
let dayShift = 0;
export const setDayClose = (value: string | null | undefined) => {
  dayShift = dayShiftMs(value);
};
export const dayKeyIST = (t: string | number | Date) =>
  new Date(new Date(t).getTime() + 19800000 - dayShift)
    .toISOString()
    .slice(0, 10);
export const todayIST = () => dayKeyIST(Date.now());
export const phoneShort = (p: string | null | undefined) =>
  (p ?? "").replace(/^\+91/, "");
export const statusLabel = (o: Pick<DOrder, "status" | "order_type">) =>
  o.status === "ready"
    ? o.order_type === "delivery"
      ? "out for delivery"
      : o.order_type === "dine-in"
        ? "served"
        : "ready for pickup"
    : o.status === "pending"
      ? "new"
      : o.status;
export const typeLabel = (t: string) => (t === "pickup" ? "takeaway" : t);
export const customerName = (o: DOrder) => o.customer?.name || "Guest";

export type Range =
  | "today"
  | "yesterday"
  | "week"
  | "month"
  | "all"
  | "custom";
export const RANGES: Array<[Range, string]> = [
  ["today", "Today"],
  ["yesterday", "Yesterday"],
  ["week", "This Week"],
  ["month", "This Month"],
  ["all", "All Time"],
];

const istMidnight = (day: string) =>
  new Date(`${day}T00:00:00+05:30`).getTime() + dayShift;
export function rangeBounds(
  range: Range,
  from = "",
  to = "",
): { start: number; end: number } {
  const today = istMidnight(todayIST());
  const now = Date.now();
  switch (range) {
    case "today":
      return { start: today, end: now + 60000 };
    case "yesterday":
      return { start: today - 86400000, end: today };
    case "week":
      return { start: today - 6 * 86400000, end: now + 60000 };
    case "month":
      return { start: today - 29 * 86400000, end: now + 60000 };
    case "custom":
      return from
        ? {
            start: istMidnight(from),
            end: to ? istMidnight(to) + 86400000 : now + 60000,
          }
        : { start: 0, end: now + 60000 };
    default:
      return { start: 0, end: now + 60000 };
  }
}
export function previousBounds(
  range: Range,
): { start: number; end: number } | null {
  if (range === "all" || range === "custom") return null;
  const b = rangeBounds(range);
  const today = istMidnight(todayIST());
  if (range === "today") return { start: today - 86400000, end: today };
  if (range === "yesterday")
    return { start: today - 2 * 86400000, end: today - 86400000 };
  const len = b.end - b.start;
  return { start: b.start - len, end: b.start };
}
export const inBounds = (t: string, b: { start: number; end: number }) => {
  const x = new Date(t).getTime();
  return x >= b.start && x < b.end;
};
export const compareLabel = (range: Range) =>
  (
    ({
      today: "yesterday",
      yesterday: "the day before",
      week: "last week",
      month: "last month",
    }) as Record<string, string>
  )[range] ?? "the previous period";

export function RangeChips({
  range,
  setRange,
  custom,
  from,
  to,
  setCustom,
}: {
  range: Range;
  setRange: (r: Range) => void;
  custom?: boolean;
  from?: string;
  to?: string;
  setCustom?: (from: string, to: string) => void;
}) {
  const [f, setF] = useState(from ?? "");
  const [t, setT] = useState(to ?? "");
  return (
    <>
      <div className="filterrow">
        <span className="flabel">Filter:</span>
        <div className="chips">
          {[
            ...RANGES,
            ...(custom ? [["custom", "Custom Date"] as [Range, string]] : []),
          ].map(([k, l]) => (
            <button
              key={k}
              className="chip"
              aria-pressed={range === k}
              onClick={() => setRange(k)}
            >
              {l}
            </button>
          ))}
        </div>
      </div>
      {custom && range === "custom" && setCustom && (
        <div className="customrow">
          <input
            type="date"
            className="f2"
            value={f}
            onChange={(e) => setF(e.target.value)}
          />
          <span>to</span>
          <input
            type="date"
            className="f2"
            value={t}
            onChange={(e) => setT(e.target.value)}
          />
          <button className="btn sm" onClick={() => setCustom(f, t)}>
            Apply
          </button>
        </div>
      )}
    </>
  );
}

export function Modal({
  children,
  onClose,
  className = "",
  closeOnBackdrop = true,
}: {
  children: React.ReactNode;
  onClose: () => void;
  className?: string;
  closeOnBackdrop?: boolean;
}) {
  const { busy } = useDash();
  useEffect(() => {
    busy.current += 1;
    const esc = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", esc);
    return () => {
      busy.current -= 1;
      window.removeEventListener("keydown", esc);
    };
  }, [busy, onClose]);
  return (
    <div
      className="modal"
      onClick={(e) => {
        if (closeOnBackdrop && e.target === e.currentTarget) onClose();
      }}
    >
      <div className={`mcard ${className}`} role="dialog" aria-modal="true">
        {children}
      </div>
    </div>
  );
}

export function Switch({
  on,
  onClick,
  label,
}: {
  on: boolean;
  onClick: () => void;
  label?: string;
}) {
  return (
    <button
      className="sw"
      aria-pressed={on}
      aria-label={label}
      title={label}
      onClick={onClick}
    >
      <i />
    </button>
  );
}

export function VegMark({ veg }: { veg: boolean }) {
  return (
    <span
      role="img"
      aria-label={veg ? "Vegetarian" : "Non-vegetarian"}
      style={{
        display: "inline-flex",
        width: 14,
        height: 14,
        border: `1.5px solid ${veg ? "#1f8a3b" : "#a8261d"}`,
        borderRadius: 2,
        alignItems: "center",
        justifyContent: "center",
        background: "#fff",
        flex: "none",
      }}
    >
      <span
        style={{
          width: 6,
          height: 6,
          borderRadius: 99,
          background: veg ? "#1f8a3b" : "#a8261d",
        }}
      />
    </span>
  );
}

export function Empty({ icon, text }: { icon: string; text: string }) {
  return (
    <div className="aempty">
      <div className="aei">{icon}</div>
      <div>{text}</div>
    </div>
  );
}

export function Img({
  src,
  alt = "",
  className = "",
}: {
  src: string | null | undefined;
  alt?: string;
  className?: string;
}) {
  const small =
    src && /^https:\/\/[^/]+\.supabase\.(co|in)\//.test(src)
      ? `/_next/image?url=${encodeURIComponent(src)}&w=384&q=75`
      : src;
  // eslint-disable-next-line @next/next/no-img-element
  return src ? (
    <img
      src={small ?? src}
      alt={alt}
      loading="lazy"
      decoding="async"
      className={className}
      onError={(e) => {
        if (small && e.currentTarget.src !== src) e.currentTarget.src = src;
      }}
    />
  ) : (
    <img src="/oca.jpeg" alt="" className={`${className} ph`} />
  );
}

export function Slide({
  label,
  color,
  onDone,
  big = false,
  pulse = false,
  confirm = false,
}: {
  label: string;
  color: string;
  onDone: () => unknown;
  big?: boolean;
  pulse?: boolean;
  confirm?: boolean;
}) {
  const { busy } = useDash();
  const [working, setWorking] = useState(false);
  const [armed, setArmed] = useState(false);
  const armTimer = useRef<number | undefined>(undefined);
  const pending = useRef(false);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      window.clearTimeout(armTimer.current);
    };
  }, []);

  const tap = async (e: React.MouseEvent) => {
    e.stopPropagation();
    if (pending.current) return;
    if (confirm && !armed) {
      setArmed(true);
      window.clearTimeout(armTimer.current);
      armTimer.current = window.setTimeout(() => setArmed(false), 3000);
      return;
    }
    window.clearTimeout(armTimer.current);
    setArmed(false);
    pending.current = true;
    busy.current += 1;
    setWorking(true);
    try {
      await onDone();
    } catch {
      /* caller handles */
    } finally {
      pending.current = false;
      busy.current = Math.max(0, busy.current - 1);
      if (mounted.current) setWorking(false);
    }
  };
  return (
    <button
      type="button"
      className={`tapbtn ${big ? "big" : ""} ${pulse ? "pulsering" : ""}`}
      style={{ background: armed ? "#d97706" : color }}
      disabled={working}
      aria-busy={working}
      onClick={tap}
    >
      {working ? "Working…" : armed ? "Tap again to confirm" : label}
    </button>
  );
}

export function PasscodeModal({
  title,
  detail,
  onOk,
  onClose,
}: {
  title: string;
  detail: string;
  onOk: (code: string) => Promise<boolean | void>;
  onClose: () => void;
}) {
  const [code, setCode] = useState("");
  const [bad, setBad] = useState(false);
  const tryIt = async (v: string) => {
    const ok = await onOk(v).catch(() => false);
    if (ok === false) {
      setBad(true);
      setCode("");
      setTimeout(() => setBad(false), 320);
    } else onClose();
  };
  return (
    <Modal onClose={onClose}>
      <div className="pinwrap">
        <h3>{title}</h3>
        <p
          style={{
            margin: "0 0 14px",
            fontSize: 13,
            color: "var(--muted)",
            lineHeight: 1.5,
          }}
        >
          {detail}
        </p>
        <input
          className={`pinbox ${bad ? "bad" : ""}`}
          inputMode="numeric"
          maxLength={6}
          placeholder="••••"
          autoFocus
          autoComplete="off"
          value={code}
          onChange={(e) => {
            const v = e.target.value.replace(/\D/g, "");
            setCode(v);
            if (v.length === 4) void tryIt(v);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") void tryIt(code);
          }}
        />
        <div className="mrow">
          <button onClick={onClose}>Cancel</button>
          <button className="go" onClick={() => void tryIt(code)}>
            Confirm
          </button>
        </div>
      </div>
    </Modal>
  );
}

export function Toaster({ msg }: { msg: string | null }) {
  const [el, setEl] = useState<HTMLElement | null>(null);
  useEffect(() => setEl(document.querySelector<HTMLElement>(".fkd")), []);
  if (!msg || !el) return null;
  return createPortal(
    <div className="toast" role="status">
      {msg}
    </div>,
    el,
  );
}

export function useLoad<T>(fn: () => Promise<T>, deps: unknown[]) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const fnRef = useRef(fn);
  fnRef.current = fn;
  const reload = useCallback(async () => {
    try {
      const d = await fnRef.current();
      setData(d);
      setError("");
      return d;
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load");
      return null;
    } finally {
      setLoading(false);
    }
  }, []);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => {
    setLoading(true);
    void reload();
  }, deps);
  return { data, setData, error, loading, reload };
}

export function Loading({
  error,
  onRetry,
}: {
  error?: string;
  onRetry?: () => void;
}) {
  if (error)
    return (
      <div className="none">
        <p style={{ margin: "0 0 10px" }}>{error}</p>
        {onRetry && (
          <button className="btn sm" onClick={onRetry}>
            Try again
          </button>
        )}
      </div>
    );
  return <div className="none">Loading…</div>;
}

export function useIsMobile() {
  const [m, setM] = useState(false);
  useEffect(() => {
    const q = window.matchMedia("(max-width: 860px)");
    const f = () => setM(q.matches);
    f();
    q.addEventListener("change", f);
    return () => q.removeEventListener("change", f);
  }, []);
  return m;
}

export function useTick(ms = 20000) {
  const [, set] = useState(0);
  useEffect(() => {
    const t = window.setInterval(() => set((x) => x + 1), ms);
    return () => window.clearInterval(t);
  }, [ms]);
}

export function usePoll(fn: () => unknown, ms = 10000) {
  const { busy } = useDash();
  const ref = useRef(fn);
  ref.current = fn;
  const inflight = useRef(false);
  useEffect(() => {
    const run = async () => {
      if (inflight.current) return;
      inflight.current = true;
      try {
        await ref.current();
      } finally {
        inflight.current = false;
      }
    };
    const t = window.setInterval(() => {
      if (!document.hidden && busy.current === 0) void run();
    }, ms);
    const now = () => void run();
    const wake = () => {
      if (!document.hidden) void run();
    };
    window.addEventListener("fk-refresh", now);
    window.addEventListener("fk-orders-changed", now);
    document.addEventListener("visibilitychange", wake);
    window.addEventListener("online", wake);
    return () => {
      window.clearInterval(t);
      window.removeEventListener("fk-refresh", now);
      window.removeEventListener("fk-orders-changed", now);
      document.removeEventListener("visibilitychange", wake);
      window.removeEventListener("online", wake);
    };
  }, [busy, ms]);
}

export function downloadCsv(
  name: string,
  rows: Array<Array<string | number | null | undefined>>,
) {
  const csv = rows
    .map((r) =>
      r.map((v) => `"${String(v ?? "").replace(/"/g, '""')}"`).join(","),
    )
    .join("\n");
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

const esc = (s: unknown) =>
  String(s ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ]!,
  );
const RECEIPT_CSS = `@page{size:80mm auto;margin:0}
body{font-family:Arial,sans-serif;padding:3mm 4mm;font-size:13px;width:72mm;max-width:72mm;margin:0 auto;color:#111}
.bill,.kot{width:100%}.logo{display:block;width:34mm;height:auto;max-height:20mm;object-fit:contain;margin:0 auto 2mm}.logoDefault{width:24mm;height:24mm;max-height:none;object-fit:cover;clip-path:circle(44%)}
.brand{text-align:center;font-size:16px;font-weight:700}.phone{text-align:center;font-size:13px;margin-top:2px}
.line{border:0;border-top:1px solid #111;margin:7px 0}.dots{border:0;border-top:2px dotted #111;margin:8px 0}
.r{display:flex;justify-content:space-between;gap:8px}.c{text-align:center}.b{font-weight:700}.t{font-weight:bold;font-size:15px}
.meta{display:grid;grid-template-columns:1fr 1fr;gap:2px 8px}.meta .right{text-align:right}
.items{width:100%;border-collapse:collapse;font-size:12px}.items td,.items th{padding:3px 0;text-align:left;vertical-align:top}.items td:nth-child(2),.items th:nth-child(2){text-align:center;width:10mm}.items td:nth-child(3),.items th:nth-child(3),.items td:last-child,.items th:last-child{text-align:right;white-space:nowrap}
.desc{font-size:11px;font-style:italic;padding:0 0 3px 4mm!important}.note{font-size:11px;padding:0 0 3px 4mm!important}
.totals{margin-left:auto;width:48mm}.grand{font-weight:700;font-size:16px;margin-top:5px}.thanks{text-align:center;margin-top:9px;font-weight:700}
.bill{break-after:page;page-break-after:always}.kot{display:block;break-before:page;page-break-before:always;padding-top:5mm}.kot h2{font-size:17px;text-align:center;margin:0 0 4px}.kot .items td:first-child{font-weight:700;font-size:14px}.kot .items td:nth-child(2){font-weight:700;font-size:14px}
@media print{.bill{break-after:page;page-break-after:always}.kot{break-before:page;page-break-before:always}}`;

export function openPrintWindow() {
  const w = window.open("", "_blank", "width=380,height=640");
  if (w) {
    w.document.title = "Preparing bill";
    w.document.body.textContent = "Preparing your bill…";
  }
  return w;
}

function printHtml(title: string, body: string, printWindow?: Window | null) {
  const w = printWindow === undefined ? openPrintWindow() : printWindow;
  if (w?.closed) return false;
  if (!w) return false;
  w.document.open();
  w.document.write(
    `<html><head><title>${esc(title)}</title><style>${RECEIPT_CSS}</style></head><body>${body}</body></html>`,
  );
  w.document.close();
  const images = Array.from(w.document.images).map((img) =>
    img.complete
      ? Promise.resolve()
      : new Promise<void>((resolve) => {
          img.onload = () => resolve();
          img.onerror = () => resolve();
        }),
  );
  void Promise.all(images).then(() => {
    if (w.closed) return;
    w.addEventListener("afterprint", () => w.close(), { once: true });
    w.setTimeout(() => {
      if (w.closed) return;
      w.focus();
      w.print();
    }, 150);
  });
  return true;
}

const plainRs = (paise: number) =>
  (paise / 100).toLocaleString("en-IN");
const printType = (type: DOrder["order_type"]) =>
  type === "delivery" ? "Delivery" : type === "dine-in" ? "Dine In" : "Pick Up";
function printDate(iso: string) {
  const date = new Date(iso);
  return {
    day: date.toLocaleDateString("en-GB", {
      timeZone: "Asia/Kolkata",
      day: "2-digit",
      month: "2-digit",
      year: "2-digit",
    }),
    time: date.toLocaleTimeString("en-GB", {
      timeZone: "Asia/Kolkata",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }),
  };
}

function billMarkup(
  o: DOrder,
  branch: DBranch,
  settings: Record<SettingKey, string>,
) {
  const gstPct = Number(settings.gst_percent) || 5;
  const halfGst = Math.floor(o.gst_paise / 2);
  const date = printDate(o.created_at);
  const phone = settings.whatsapp_number || branch.phone || "";
  const fee =
    o.total_paise -
    (o.subtotal_paise -
      o.discount_paise -
      o.loyalty_discount_paise +
      o.gst_paise);
  const rows = o.items
    .map(
      (l) =>
        `<tr><td>${esc(l.name_snapshot)}</td><td>${l.quantity}</td><td>${plainRs(l.unit_price_paise)}</td><td>${plainRs(l.line_total_paise)}</td></tr>${l.notes ? `<tr><td colspan="4" class="note">Note: ${esc(l.notes)}</td></tr>` : ""}`,
    )
    .join("");
  const totalQty = o.items.reduce((sum, l) => sum + l.quantity, 0);
  const logo = settings.logo_url || "/oca.jpeg";
  return `<section class="bill">
    <img class="logo${logo === "/oca.jpeg" ? " logoDefault" : ""}" src="${esc(logo)}" alt="One Craving Away">
    <div class="brand">${esc(branch.name || "One Craving Away")}</div><div class="phone">Mob no: ${esc(phone)}</div>
    <hr class="line"><div>Name: ${esc(customerName(o))}</div><hr class="line">
    <div class="meta"><div>Date: ${date.day}<br>${date.time}</div><div class="right b">${esc(printType(o.order_type))}<br>Bill No.: ${o.order_number}</div>
      <div>Cashier: ${esc(o.taken_by || "biller")}<br><span class="b">Token No.: ${o.token_number ?? "—"}</span></div>
      ${o.table_number ? `<div class="right">Table: ${o.table_number}</div>` : "<div></div>"}</div>
    <hr class="line"><table class="items"><thead><tr><th>Item</th><th>Qty.</th><th>Price</th><th>Amount</th></tr></thead><tbody>${rows}</tbody></table>
    <hr class="line"><div class="totals"><div class="r"><span>Total Qty: ${totalQty}</span><span>Sub Total&nbsp; ${plainRs(o.subtotal_paise)}</span></div>
      <div class="r"><span></span><span>Total&nbsp; ${plainRs(o.subtotal_paise)}</span></div>
      ${o.gst_paise > 0 ? `<div class="r"><span>CGST@${gstPct / 2}%</span><span>${plainRs(halfGst)}</span></div><div class="r"><span>SGST@${gstPct / 2}%</span><span>${plainRs(o.gst_paise - halfGst)}</span></div>` : ""}
      ${fee > 0 ? `<div class="r"><span>Delivery fee</span><span>${plainRs(fee)}</span></div>` : ""}
      ${o.discount_paise ? `<div class="r"><span>Discount</span><span>-${plainRs(o.discount_paise)}</span></div>` : ""}
      ${o.loyalty_discount_paise ? `<div class="r"><span>Points</span><span>-${plainRs(o.loyalty_discount_paise)}</span></div>` : ""}
      <div class="r grand"><span>Grand Total</span><span>₹ ${plainRs(o.total_paise)}</span></div></div>
    <div style="margin-top:3px">${o.cash_collected ? "Paid" : "Not Paid"}</div>
    <div class="thanks">*****Thank You Visit Again*****</div>
  </section>`;
}

function kotMarkup(o: DOrder) {
  const date = printDate(o.created_at);
  const rows = o.items
    .map(
      (l) =>
        `<tr><td>${esc(l.name_snapshot)}${l.menu_item?.description ? `<div class="desc">Description: ${esc(l.menu_item.description)}</div>` : ""}${l.notes ? `<div class="note">Special note: ${esc(l.notes)}</div>` : ""}</td><td>${l.quantity}</td></tr>`,
    )
    .join("");
  return `<section class="kot"><div class="c">${date.day} ${date.time}</div><h2>KOT - ${o.token_number ?? "—"}<br>${esc(printType(o.order_type))}</h2>
    <hr class="dots"><table class="items"><thead><tr><th>Item</th><th>Qty.</th></tr></thead><tbody>${rows}</tbody></table>
    ${o.special_instructions ? `<hr class="dots"><div><b>Order note:</b> ${esc(o.special_instructions)}</div>` : ""}</section>`;
}

export function printReceipt(
  o: DOrder,
  branch: DBranch,
  settings: Record<SettingKey, string>,
  printWindow?: Window | null,
) {
  return printHtml(
    `Bill ${o.order_number}`,
    `${billMarkup(o, branch, settings)}${kotMarkup(o)}`,
    printWindow,
  );
}

export function printKOT(o: DOrder, _branch: DBranch): boolean {
  return printHtml(`KOT ${o.token_number ?? o.order_number}`, kotMarkup(o));
}

export function printTableQR(tableNumber: number, _whatsapp?: string): boolean {
  // The QR opens the menu page directly with this table preselected.
  const url = `${window.location.origin}/?table=${tableNumber}`;
  const img = `https://api.qrserver.com/v1/create-qr-code/?size=600x600&margin=10&data=${encodeURIComponent(url)}`;
  const w = window.open("", "_blank", "width=420,height=640");
  if (!w) return false;
  w.document
    .write(`<html><head><title>Table ${tableNumber} QR</title><style>body{font-family:system-ui,sans-serif;text-align:center;padding:26px}
    h1{font-size:36px;margin:0;color:#4c2819}.s{letter-spacing:3px;color:#995c37;font-size:12px;font-weight:700}h2{font-size:34px;margin:14px 0}img{width:300px;height:300px}p{color:#775848;font-size:13px;margin:6px 0}</style></head><body>
    <h1>OCA</h1><div class="s">ONE CRAVING AWAY</div><h2>TABLE ${tableNumber}</h2><img src="${img}" alt="QR">
    <p><b>Scan to view menu & order</b></p></body></html>`);
  w.document.close();
  setTimeout(() => {
    w.focus();
    w.print();
  }, 900);
  return true;
}

export { esc, printHtml };
