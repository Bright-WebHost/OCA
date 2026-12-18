import { login } from "../../actions";
import { cloud } from "../../../lib/store";

export const dynamic = "force-dynamic";

export default async function Login({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const { error } = await searchParams;
  return (
    <main
      style={{
        minHeight: "100dvh",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        background: "#fcf7ed",
        padding: "1.5rem",
      }}
    >
      <form
        action={login}
        style={{
          width: "100%",
          maxWidth: 360,
          background: "#ffffff",
          border: "1px solid #e4dbcd",
          borderRadius: 18,
          padding: "2rem",
          boxShadow: "0 10px 30px rgba(75, 38, 22, 0.08)",
        }}
      >
        <div style={{ marginBottom: 22, textAlign: "center" }}>
          <img
            width="72"
            src="/oca.jpeg"
            alt="One Craving Away"
            style={{ margin: "0 auto 8px", display: "block" }}
          />
          <h1
            style={{
              margin: 0,
              fontSize: 28,
              fontWeight: 800,
              textTransform: "uppercase",
              color: "#4c2819",
              letterSpacing: "0.02em",
            }}
          >
            One Craving Away
          </h1>
          <p style={{ margin: "4px 0 0", fontSize: 13.5, color: "#775848" }}>
            Staff dashboard · OCA
          </p>
        </div>
        {error && (
          <p
            role="alert"
            style={{
              marginBottom: 12,
              borderRadius: 9,
              border: "1px solid #f5c6cb",
              background: "#fef2f2",
              padding: "10px 12px",
              fontSize: 13.5,
              fontWeight: 600,
              color: "#991b1b",
            }}
          >
            {error === "auth"
              ? "Staff sign-in is unavailable. Check the server?s Supabase configuration."
              : error === "limit"
                ? "Too many sign-in attempts. Please wait a few minutes."
                : error === "staff"
                  ? "This account does not have active staff access."
                  : "Check your email and password and try again."}
          </p>
        )}
        <div style={{ display: "grid", gap: 10 }}>
          <input
            style={{
              width: "100%",
              borderRadius: 10,
              border: "1px solid #e4dbcd",
              padding: "12px 14px",
              fontSize: 14,
            }}
            type="email"
            name="email"
            placeholder="Email"
            autoComplete="username"
            required={cloud}
          />
          <input
            style={{
              width: "100%",
              borderRadius: 10,
              border: "1px solid #e4dbcd",
              padding: "12px 14px",
              fontSize: 14,
            }}
            type="password"
            name="password"
            placeholder="Password"
            autoComplete="current-password"
            required
          />
        </div>
        <button
          style={{
            marginTop: 14,
            width: "100%",
            borderRadius: 10,
            border: 0,
            background: "#4c2819",
            padding: "13px",
            fontWeight: 700,
            color: "#ffffff",
            fontSize: 15,
            cursor: "pointer",
          }}
        >
          Sign in
        </button>
        <div style={{ marginTop: 14, textAlign: "center" }}>
          <a
            href="/"
            style={{ fontSize: 13.5, color: "#775848", textDecoration: "underline" }}
          >
            Back to guest menu
          </a>
        </div>
      </form>
    </main>
  );
}
