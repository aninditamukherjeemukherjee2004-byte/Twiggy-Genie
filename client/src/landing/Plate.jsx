// Each crop sets the zoom and horizontal/vertical offsets inside the circular plate.
export const meals = [
  ["dosa", "Mysore Masala Dosa", "Vegetarian", "#d84422", 1.37, -18, -4],
  ["chicken", "Butter Chicken", "Non-veg", "#e89739", 1.22, 0, 0],
  ["fish", "Fish Fry", "Non-veg", "#c3dc9e", 1.36, -3.5, 0, "50% 98%"],
  ["thali", "Veg Thali", "Vegetarian", "#bfa77d", 1.04, 0, 0, "50% 59%"],
  ["paneer", "Chilli Paneer", "Vegetarian", "#69ab64", 1.32, -4, 5],
  ["eggs", "Egg Fried Rice", "Egg", "#efaf89", 1.24, 2, 1],
  ["biryani", "Mutton Biryani", "Non-veg", "#efad60", 1.12, 3, 0],
  ["rasmalai", "Rasmalai", "Vegetarian", "#f3c2a2", 1.21, 1, 2],
  ["rice", "Schezwan Fried Rice", "Vegetarian", "#aad2a2", 1.4, 0, 3],
  ["noodles", "Veg Hakka Noodles", "Vegetarian", "#edb55f", 1.65, 0, 0],
].map(([id, name, type, color, zoom, x, y, position]) => ({
  id,
  name,
  type,
  color,
  zoom,
  x,
  y,
  position,
}));

const photos = import.meta.glob("./photos/*.{webp,png,jpg,jpeg,avif}", {
  eager: true,
  query: "?url",
  import: "default",
});
const byId = Object.fromEntries(
  Object.entries(photos).map(([path, url]) => [path.split("/").pop().split(".")[0], url])
);

export function dishPhoto(dish) {
  const name = dish.display_name
    .replace(/\s*\([^)]*\)$/, "")
    .trim()
    .toLowerCase();
  const match = meals.find((meal) => meal.name.toLowerCase() === name);
  return byId[dish.dish_id] ?? byId[match?.id];
}

export function Plate({ meal }) {
  return (
    <div className="plate" aria-hidden="true">
      <div className="plate-cutout">
        <img
          src={byId[meal.id]}
          alt=""
          draggable="false"
          style={{
            objectPosition: meal.position,
            transform: "translate(" + meal.x + "%," + meal.y + "%) scale(" + meal.zoom + ")",
          }}
        />
      </div>
    </div>
  );
}
