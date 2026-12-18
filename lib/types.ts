export type Dish = {
  id: number;
  category: string;
  name: string;
  notes: string;
  prices: Record<string, number>;
  available: boolean;
  image_url?: string | null;
  is_veg?: boolean | null;
  featured?: boolean;
};
export type DiningTable = { id: string; name: string };
export type Line = {
  dish: number;
  portion: string;
  qty: number;
  quotedPrice?: number;
  note?: string;
};
export type ReceiptLine = Line & { name: string; price: number };
export type Ticket = {
  id: string;
  table_name: string;
  checkout?: import("./ordering").Checkout;
  deliveryFee?: number;
  lines: ReceiptLine[];
  total: number;
  status: string;
  created_at: string;
};
export const statuses = ["New", "Preparing", "Served"] as const;
