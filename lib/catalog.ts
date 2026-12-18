export const menuGroups: Record<string,string> = {
  "Crunch Into Happiness": "Snacks",
  "Burger Cravings": "Burgers",
  "Little Bites, Big Cravings": "Momos",
  "Sip Your Happiness": "Mojitos",
  "Wrapped With Love": "Rolls",
  "Between Two Slices": "Sandwiches",
  "Street Food Stories": "Chaat",
  "A Slice of Craving": "Pizza",
  "The Broasted Affair": "Broasted chicken",
  "Craving Combos": "Combos",
  "Share the Craving": "Family combos",
  "Sweet Craving Diaries": "Desserts",
  "One Scoop Away": "Ice cream",
  "The Daily Brew": "Coffee",
  "Sip the Bliss": "Smoothies",
  "Shake It Up": "Shakes",
  "The Cocktail Corner": "Kannur specials",
  "Kerala in a Glass": "Avil milk",
  "Freshness Unleashed": "Juices",
  "The OCA Signatures": "Signatures"
};
export function categoryArt(category: string) {
  const index = Object.keys(menuGroups).indexOf(category);
  return index < 0 ? "/oca.jpeg" : "/art/" + index + ".svg";
}
