/** Dashboard settings (restaurant_settings key/value). Defaults apply until a value is saved. */
export const SETTING_DEFAULTS = {
  restaurant_name: "One Craving Away",
  restaurant_address: "",
  restaurant_phone: "",
  opens_at: "11:00",
  closes_at: "23:00",
  day_close_time: "00:00",
  tagline: "Crafted for your cravings",
  logo_url: "/oca.jpeg",
  gst_percent: "5",
  gstin: "",
  hours: "11:00 AM - 11:00 PM",
  order_types: "Pickup, Dine-in",
  min_order: "150",
  delivery_fee: "35",
  free_delivery_enabled: "true",
  free_delivery_above: "499",
  pincodes: "",
  deliver_all_pincodes: "false",
  shift_report_enabled: "false",
  shift_report_time: "23:45",
  shift_report_numbers: "",
  delivery_note: "",
  payment_methods: "Cash or UPI at the counter or on delivery.",
  auto_print: "false",
  undo_passcode: "0000",
  discount_passcode: "0000",
  low_stock_threshold: "5",
  expiry_warn_days: "7",
  margin_alert_pct: "20",
  unknown_policy: "Say you will check with the restaurant and ask a staff member to reply.",
  google_review_url: "",
  blast_header_image: "",
  blast_header_video: "",
  blast_name_params: "{}",
  blast_template: "oca_promo_en",
  blast_monthly_limit: "1000",
  whatsapp_number: "",
  help_phone: "",
  ai_webhook_url: "",
};

export type SettingKey = keyof typeof SETTING_DEFAULTS;
export const SETTING_KEYS = Object.keys(SETTING_DEFAULTS) as SettingKey[];
export const DEFAULT_MONTHLY_BLAST_LIMIT = 1000;

/** "03:00" -> milliseconds after midnight (0 for anything invalid). Capped at 12 hours. */
export function dayShiftMs(value: string | null | undefined): number {
  const m = /^([01]\d|2[0-3]):([0-5]\d)/.exec(String(value ?? ""));
  if (!m) return 0;
  const ms = (Number(m[1]) * 60 + Number(m[2])) * 60000;
  return ms > 12 * 3600000 ? 0 : ms;
}
