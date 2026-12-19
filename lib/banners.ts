import type { Dish } from "./types";

export interface Banner {
  id: string;
  title: string;
  description: string | null;
  image_url: string | null;
  is_active: boolean;
  starts_at: string | null;
  ends_at: string | null;
  dishId?: number;
  unavailable?: boolean;
}

// Stable IDs let owners save overrides without inserting rows on a page visit.
const defaults = [
  { id: "9a760dc8-3380-4a3e-960c-560a28d5e018", dishId: 18, image: "/oca-special-burger-banner.webp" },
  { id: "9a760dc8-3380-4a3e-960c-560a28d5e053", dishId: 53 },
  { id: "9a760dc8-3380-4a3e-960c-560a28d5e137", dishId: 137 },
];

export function defaultBanner(id: string) {
  return defaults.find(item => item.id === id);
}

export function menuBanners(rows: Banner[], dishes: Dish[]): Banner[] {
  const result = rows.filter(row => !defaultBanner(row.id));
  for (const { id, dishId, image } of defaults) {
    const dish = dishes.find(item => item.id === dishId);
    if (!dish) continue;
    const saved = rows.find(row => row.id === id);
    result.push({
      id, dishId, unavailable: !dish.available,
      title: saved?.title ?? dish.name,
      image_url: saved?.image_url || image || dish.image_url || null,
      description: saved?.description ?? null,
      starts_at: saved?.starts_at ?? null,
      ends_at: saved?.ends_at ?? null,
      is_active: saved?.is_active ?? true,
    });
  }
  return result;
}

export function liveBanner(b: Banner, today: string) {
  return b.is_active && !b.unavailable && (!b.starts_at || b.starts_at <= today) && (!b.ends_at || b.ends_at >= today);
}
