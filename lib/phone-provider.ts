import "server-only";
import { cloud, publishableKey } from "./store";

export async function phoneEnabled() {
  if (!cloud) return false;
  try {
    const response = await fetch(
      process.env.SUPABASE_URL + "/auth/v1/settings",
      {
        headers: { apikey: publishableKey },
        next: { revalidate: 300 },
      },
    );
    if (!response.ok) return false;
    return (await response.json()).external?.phone === true;
  } catch {
    return false;
  }
}
