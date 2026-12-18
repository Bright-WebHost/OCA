import "./guest.css";
import { menu, tables } from "../lib/store";
import { getRules } from "../lib/delivery-settings";
import { phoneEnabled } from "../lib/phone-provider";
import Guest from "./guest";
export const dynamic = "force-dynamic";
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ table?: string }>;
}) {
  const { table } = await searchParams;
  const current = table
    ? (await tables()).find((t) => {
        if (t.id === table) return true;
        // QR links carry the table number: match the stored number or the digits in the name.
        const n = (t as { table_number?: number | null }).table_number;
        return /^\d{1,4}$/.test(table) && Number(table) === (n ?? (Number(t.name.replace(/\D/g, "")) || NaN));
      })
    : undefined;
  return (
    <>
      {table && !current && (
        <p role="alert" className="wrap">
          This table link is unavailable. Ask staff for the table QR code.
        </p>
      )}
      <Guest
        phoneEnabled={await phoneEnabled()}
        rules={await getRules()}
        dishes={await menu()}
        table={current ?? null}
      />
      <footer>
        <div className="wrap">
          <b>One Craving Away</b>
          <p>@oca_diaries</p>
          
          <a href="/dashboard">Staff dashboard</a>
        </div>
      </footer>
    </>
  );
}
