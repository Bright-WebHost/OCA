import { liveBanner, menuBanners } from "../lib/banners";
import "@fontsource/kaushan-script/latin-400.css";
import "@fontsource/barlow-condensed/latin-800.css";
import "@fontsource-variable/inter/index.css";
import "./guest.css";
import "./storefront.css";
import { categoryImages } from "../lib/dashboard/media";
import { client, cloud, menu, tables } from "../lib/store";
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
  const db = cloud ? client() : null;
  const [branding,promos,images,dishes] = await Promise.all([
    db?.from("restaurant_settings").select("key,value").in("key",["restaurant_name","tagline","logo_url"]),
    db?.from("promotions").select("*").order("sort_order"),
    categoryImages({admin:db}), menu()
  ]);
  const today = new Date(Date.now()+19800000).toISOString().slice(0,10);
  const brand = Object.fromEntries((branding?.data ?? []).map(r=>[r.key,r.value]));
  const banners = menuBanners(promos?.data ?? [], dishes).filter(b => liveBanner(b, today));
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
      <Guest brand={brand} banners={banners} images={images}
        phoneEnabled={await phoneEnabled()}
        rules={await getRules()}
        dishes={dishes}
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
