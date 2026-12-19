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
  track_stock?: boolean;
  stock_qty?: number;
  low_stock_threshold?: number | null;
  par_level?: number | null;
};
export type DiningTable = { id: string; name: string; seats?: number; section?: string | null; table_number?: number | null };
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
