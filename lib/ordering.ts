export type Mode = "table" | "pickup" | "delivery" | "dinein";
export type Checkout = {
  mode: Mode;
  name: string;
  phone: string;
  address: string;
  pincode: string;
  instructions: string;
};
export type DeliveryRules = {
  pincodes: string[];
  allPincodes?: boolean;
  fee: number;
  minimum: number;
  freeAt: number | null;
};
export function hasDeliveryArea(rules: DeliveryRules) {
  return Boolean(rules.allPincodes) || rules.pincodes.length > 0;
}
export function isPincodeDeliverable(rules: DeliveryRules, pincode: string) {
  return Boolean(rules.allPincodes) || rules.pincodes.includes(pincode);
}
export function deliveryCharge(subtotal: number, rules: DeliveryRules) {
  return rules.freeAt !== null && subtotal >= rules.freeAt ? 0 : rules.fee;
}
export function dietOf(category: string, name: string) {
  if (/chicken|mutton|egg\b|non.?veg|fish|prawn/i.test(category + " " + name))
    return "Non-veg";
  if (/^(freshness unleashed|one scoop away)$/i.test(category.trim()))
    return "Veg";
  if (
    /\bveg\b|paneer|green salad|masala papad|fried papad/i.test(
      category + " " + name,
    )
  )
    return "Veg";
  return "";
}
export function dietForDish(
  category: string,
  name: string,
  isVeg?: boolean | null,
) {
  if (/^(freshness unleashed|one scoop away)$/i.test(category.trim()))
    return "Veg";
  return typeof isVeg === "boolean"
    ? isVeg
      ? "Veg"
      : "Non-veg"
    : dietOf(category, name);
}
