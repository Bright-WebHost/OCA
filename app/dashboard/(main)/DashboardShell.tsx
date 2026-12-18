"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { StaffContext } from "@/lib/auth";
import { canSee, ROLE_LABEL, SECTIONS } from "@/lib/dashboard/access";
import type { DMeta, DOrder } from "@/lib/dashboard/types";
import { logout } from "@/app/actions";
import { DashContext, istTime, makeApi, setDayClose, Toaster, type Dash } from "./kit";
import NewOrderAlert from "./NewOrderAlert";

let audio: AudioContext | null = null;
function beep(
  freqs: number[],
  type: OscillatorType,
  gap: number,
  len: number,
  vol: number,
) {
  if (!audio) return;
  freqs.forEach((f, i) => {
    const o = audio!.createOscillator(),
      g = audio!.createGain(),
      t = audio!.currentTime + i * gap;
    o.connect(g);
    g.connect(audio!.destination);
    o.type = type;
    o.frequency.value = f;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t + len);
    o.start(t);
    o.stop(t + len + 0.04);
  });
}
const chime = () => beep([784, 1046, 1318], "sine", 0.18, 0.26, 0.32);
const sirenBeat = () => {
  beep([988, 1318, 988], "square", 0.22, 0.2, 0.34);
  navigator.vibrate?.([220, 110, 220]);
};
const soundConsented = () => {
  try {
    return localStorage.getItem("tt_sound_ok") === "1";
  } catch {
    return false;
  }
};

export default function DashboardShell({
  staff,
  children,
}: {
  staff: StaffContext;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const parts = pathname.split("/").filter(Boolean);
  const sectionFromUrl = parts[1] ?? "orders";

  const [meta, setMeta] = useState<DMeta | null>(null);
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);
  const api = useMemo(() => makeApi(() => setUpdatedAt(new Date())), []);
  const [metaError, setMetaError] = useState("");
  const [navOpen, setNavOpen] = useState(false);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [soundOn, setSoundOn] = useState(false);
  const [gate, setGate] = useState(false);
  const busy = useRef(0);
  const handoff = useRef<Record<string, unknown> | null>(null);
  const toastTimer = useRef<number | undefined>(undefined);

  const toast = useCallback((msg: string) => {
    setToastMsg(msg);
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToastMsg(null), 3400);
  }, []);

  const reloadMeta = useCallback(async () => {
    try {
      const fresh = await api.get<DMeta>("meta");
      setMeta(fresh);
      setMetaError("");
      try {
        sessionStorage.setItem("tt_meta", JSON.stringify(fresh));
      } catch {
        /* ignore */
      }
    } catch (e) {
      setMetaError(
        e instanceof Error ? e.message : "Could not load the dashboard",
      );
    }
  }, [api]);

  useEffect(() => {
    let cached: DMeta | null = null;
    try {
      const raw = sessionStorage.getItem("tt_meta");
      cached = raw ? JSON.parse(raw) : null;
    } catch {
      /* ignore */
    }
    if (cached) setMeta(cached);
    void reloadMeta();
  }, [reloadMeta]);

  const enableSound = useCallback(() => {
    try {
      audio =
        audio ??
        new (
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext })
            .webkitAudioContext
        )();
      void audio.resume();
    } catch {
      /* no audio */
    }
    setSoundOn(true);
    try {
      localStorage.setItem("tt_sound_ok", "1");
    } catch {
      /* ignore */
    }
    try {
      if ("Notification" in window && Notification.permission === "default")
        void Notification.requestPermission();
    } catch {
      /* unsupported */
    }
  }, []);

  const keepAwake = useCallback(async () => {
    try {
      await (
        navigator as Navigator & {
          wakeLock?: { request: (t: "screen") => Promise<unknown> };
        }
      ).wakeLock?.request("screen");
    } catch {
      /* not allowed */
    }
  }, []);

  useEffect(() => {
    if (soundConsented()) {
      const unlock = () => enableSound();
      document.addEventListener("pointerdown", unlock, { once: true });
      setSoundOn(true);
      return () => document.removeEventListener("pointerdown", unlock);
    }
    if (window.innerWidth <= 860) setGate(true);
  }, [enableSound]);

  useEffect(() => {
    void keepAwake();
    const vis = () => {
      if (!document.hidden) void keepAwake();
    };
    document.addEventListener("visibilitychange", vis);
    return () => document.removeEventListener("visibilitychange", vis);
  }, [keepAwake]);

  const ping = useCallback(() => {
    if (soundOn) chime();
  }, [soundOn]);

  setDayClose(meta?.settings?.day_close_time);
  const dash = useMemo<Dash | null>(
    () =>
      meta
        ? {
            slug: "oca",
            api,
            branch: meta.branch,
            settings: meta.settings,
            riders: meta.riders,
            staff: meta.staff,
            toast,
            reloadMeta,
            busy,
            handoff,
            sound: { on: soundOn, enable: enableSound, ping },
            go: (section, state) => {
              handoff.current = state ?? null;
              router.push(`/dashboard/${section}`);
            },
            updated: (when) => setUpdatedAt(when ?? new Date()),
          }
        : null,
    [meta, api, toast, reloadMeta, soundOn, enableSound, ping, router],
  );

  const nav = SECTIONS.filter((s) => canSee(staff.role, s.key));
  const active = SECTIONS.find((s) => s.key === sectionFromUrl) ?? nav[0];

  const notify = useCallback((o: DOrder) => {
    try {
      if (!("Notification" in window) || Notification.permission !== "granted")
        return;
      const n = new Notification(
        `🔔 New ${o.order_type === "pickup" ? "takeaway" : o.order_type} order`,
        {
          body: `${o.customer?.name || "Guest"} · ₹${(o.total_paise / 100).toFixed(0)}`,
          tag: `oca-${o.order_number}`,
          requireInteraction: true,
        },
      );
      n.onclick = () => {
        window.focus();
        n.close();
      };
    } catch {
      /* unsupported */
    }
  }, []);

  const helpPhone = (meta?.settings?.help_phone ?? "").replace(/\D/g, "");
  useEffect(() => {
    document.title = `${meta?.branch.name ?? "One Craving Away"} · Dashboard`;
  }, [meta?.branch.name]);

  return (
    <div className="fkd">
      {gate && (
        <div id="shiftgate">
          <div>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/oca.jpeg" alt="One Craving Away" />
            <h1>Start your shift</h1>
            <p>
              This device will stay awake and ring on every new order for the
              rest of the shift. Tap once to begin.
            </p>
            <button
              className="btn"
              onClick={() => {
                enableSound();
                chime();
                void keepAwake();
                setGate(false);
              }}
            >
              🔔 Start shift · enable sound
            </button>
            <button className="ghostbtn" onClick={() => setGate(false)}>
              Skip for now
            </button>
          </div>
        </div>
      )}
      <div className={`shell ${active?.key === "pos" ? "poswide" : ""}`}>
        <aside className={navOpen ? "open" : ""}>
          <button
            className="navdrawer-close"
            aria-label="Close menu"
            onClick={() => setNavOpen(false)}
          >
            ✕
          </button>
          <div className="brandwrap">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/oca.jpeg" alt="One Craving Away" />
            <div className="kicker">OCA</div>
          </div>
          <div className="checker" />
          <nav aria-label="Dashboard">
            {nav.map((s) => (
              <Link
                key={s.key}
                className={s.mobileOnly ? "mobnav" : undefined}
                href={`/dashboard/${s.key}`}
                aria-current={active?.key === s.key ? "page" : undefined}
                onClick={() => setNavOpen(false)}
              >
                <span aria-hidden style={{ width: 20, textAlign: "center" }}>
                  {s.icon}
                </span>
                {s.label}
              </Link>
            ))}
          </nav>
          <div className="side-foot">
            <span className="roletag">
              {meta?.staff.name ?? staff.name} · {ROLE_LABEL[staff.role]}
            </span>
            <Link
              href="/"
              style={{
                background: "var(--navy2)",
                color: "#dccfcf",
                padding: "10px 11px",
                borderRadius: 11,
                fontSize: 13,
                fontWeight: 600,
                textDecoration: "none",
              }}
            >
              ↗ Guest Menu
            </Link>
            <button
              onClick={() => {
                router.refresh();
                window.dispatchEvent(new Event("fk-refresh"));
                toast("Refreshed");
              }}
            >
              ↻ Refresh now
            </button>
            <button
              onClick={() => {
                enableSound();
                chime();
              }}
              disabled={soundOn}
            >
              {soundOn ? "🔔 Sound on" : "🔔 Enable sound"}
            </button>
            <form action={logout}>
              <button style={{ width: "100%" }}>Sign out</button>
            </form>
          </div>
        </aside>
        {navOpen && (
          <div className="navbackdrop" onClick={() => setNavOpen(false)} />
        )}
        <main className={helpPhone ? "hashelp" : undefined}>
          {helpPhone && (
            <div className="helpbar" role="note">
              <span>Need help?</span>
              <a href={`tel:+91${helpPhone}`}>
                📞 Call +91 {helpPhone.slice(0, 5)} {helpPhone.slice(5)}
              </a>
              <a
                href={`https://wa.me/91${helpPhone}`}
                target="_blank"
                rel="noopener noreferrer"
              >
                💬 WhatsApp
              </a>
            </div>
          )}
          <div className="head">
            <button
              id="mmenu"
              aria-label="Open menu"
              onClick={() => setNavOpen(true)}
            >
              ☰
            </button>
            <h1>
              {active ? `${active.icon} ${active.label}` : "Dashboard"}
            </h1>
            <div className="pills">
              <span
                className="pilb branch"
                style={{ "--bc": "#4c2819" } as React.CSSProperties}
              >
                📍 OCA
              </span>
              <span className="pilb ok">● Live</span>
              <span className="pilb upd" title="Last time data was fetched">
                ⟳ Updated {updatedAt ? istTime(updatedAt) : "…"}
              </span>
              {!soundOn && (
                <button
                  className="pilb warn"
                  onClick={() => {
                    enableSound();
                    chime();
                  }}
                >
                  🔕 Tap to enable sound
                </button>
              )}
            </div>
            {active?.key === "pos" ? (
              <Link className="hdrlink" href="/dashboard/orders">
                📋 Tables &amp; Orders
              </Link>
            ) : canSee(staff.role, "pos") ? (
              <Link className="hdrlink" href="/dashboard/pos">
                🧾 POS
              </Link>
            ) : null}
            <div className="mobonly">
              <button
                className="btn sm ghost"
                title={soundOn ? "Sound on" : "Enable sound"}
                onClick={() => {
                  enableSound();
                  chime();
                }}
              >
                {soundOn ? "🔔" : "🔕"}
              </button>
              <button
                className="btn sm ghost"
                title="Refresh"
                onClick={() => {
                  router.refresh();
                  window.dispatchEvent(new Event("fk-refresh"));
                  toast("Refreshed");
                }}
              >
                ↻
              </button>
              <form action={logout} style={{ display: "inline" }}>
                <button className="btn sm ghost" title="Sign out">
                  ⏻
                </button>
              </form>
            </div>
          </div>
          {metaError ? (
            <div className="none">{metaError}</div>
          ) : !dash ? (
            <div className="none">Loading…</div>
          ) : (
            <DashContext.Provider value={dash}>
              {children}
              <footer className="dash-foot">One Craving Away</footer>
              <NewOrderAlert
                onNew={(o) => {
                  notify(o);
                  if (soundOn) chime();
                }}
                sirenBeat={() => {
                  if (soundOn) sirenBeat();
                }}
              />
              <Toaster msg={toastMsg} />
            </DashContext.Provider>
          )}
        </main>
      </div>
    </div>
  );
}
