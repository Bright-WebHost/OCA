"use client";
import { useEffect, useState } from "react";
import {
  customerHistory,
  customerLogout,
  startPhone,
  confirmPhone,
} from "./customer-actions";
export function CustomerAccount({
  onPhone,
  onHistory,
}: {
  onPhone: (phone: string) => void;
  onHistory: () => void;
}) {
  const [profile, profileSet] =
      useState<Awaited<ReturnType<typeof customerHistory>>>(null),
    [phone, setPhone] = useState(""),
    [code, setCode] = useState(""),
    [sent, setSent] = useState(false),
    [busy, setBusy] = useState(false),
    [message, say] = useState(""),
    [seconds, count] = useState(0);
  async function load() {
    const p = await customerHistory();
    profileSet(p);
    onPhone(p?.phone ?? "");
  }
  useEffect(() => {
    load().catch(() => say("Account details could not be loaded."));
  }, []);
  useEffect(() => {
    if (!seconds) return;
    const t = setTimeout(() => count(seconds - 1), 1000);
    return () => clearTimeout(t);
  }, [seconds]);
  async function request() {
    const e = await startPhone(phone);
    say(e || "Check your phone for the sign-in code.");
    if (!e) {
      setSent(true);
      count(30);
    }
  }
  return profile ? (
    <>
      <p>Signed in · {profile.phone}</p>
      {profile.orders.map((o) => (
        <div className="receipt" key={o.id}>
          <b>
            {o.table_name} · ₹{o.total}
          </b>
          <p>
            {o.status} · {new Date(o.created_at).toLocaleDateString("en-IN")}
          </p>
        </div>
      ))}
      <button onClick={onHistory}>Orders on this device</button>
      <button
        onClick={async () => {
          await customerLogout();
          profileSet(null);
          onPhone("");
        }}
      >
        Sign out
      </button>
    </>
  ) : (
    <form
      className="checkout"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        try {
          if (sent) {
            const err = await confirmPhone(phone, code);
            say(err);
            if (!err) await load();
          } else await request();
        } catch {
          say("Could not connect. Try again.");
        } finally {
          setBusy(false);
        }
      }}
    >
      <label>
        Mobile number
        <input
          type="tel"
          required
          pattern="[0-9]{10}"
          maxLength={10}
          value={phone}
          readOnly={sent}
          onChange={(e) => setPhone(e.target.value)}
        />
      </label>
      {sent && (
        <label>
          Verification code
          <input
            inputMode="numeric"
            autoComplete="one-time-code"
            required
            pattern="[0-9]{6}"
            maxLength={6}
            value={code}
            onChange={(e) => setCode(e.target.value)}
          />
        </label>
      )}
      <button className="primary" disabled={busy}>
        {sent ? "Verify code" : "Send sign-in code"}
      </button>
      {sent && (
        <button type="button" disabled={seconds > 0 || busy} onClick={request}>
          {seconds ? "Resend in " + seconds + "s" : "Resend code"}
        </button>
      )}
      <p role="status">{message}</p>
      <button type="button" onClick={onHistory}>
        View orders on this device
      </button>
    </form>
  );
}
