export function VegMark({ veg }: { veg: boolean }) {
  return (
    <span
      className={`fkVegMark ${veg ? "isVeg" : "isNonVeg"}`}
      title={veg ? "Vegetarian" : "Non-vegetarian"}
      aria-label={veg ? "Vegetarian" : "Non-vegetarian"}
    >
      <span className="fkVegDot" />
    </span>
  );
}
