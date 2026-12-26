import { Order } from "../models/order.js";
import { catalogueCollections } from "../db/indexes.js";
import { activeCatalogue } from "../services/catalogue/publish.js";

function normalize(value) {
  return value
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

export function memoryIntent(message) {
  const text = normalize(message)
    .replace(/^(?:please |can you |could you )+/, "")
    .replace(/ please$/, "");
  if (/\b(?:clear|remove|delete|replace|cancel|track|preview|checkout|change|swap)\b/.test(text))
    return null;
  if (
    /^(?:(?:show me|show|view|check|open|whats in|what is in|what do i have in|what have i added to|anything in|is there anything in|do i have anything in|do i have|is|is there|is there already|check if) )?(?:(?:my|the|a|any|saved|current|existing) )*cart(?: already)?(?: available| empty| saved| total| there| exists)?$/.test(
      text
    )
  )
    return { kind: "cart" };
  const command = /^(order|reorder|add|get|repeat) (?:me )?(?:(?:the|my) )?(.+)$/.exec(text);
  if (command) {
    const [, verb, request] = command;
    const subject = request
      .replace(/ to (?:my |the )?cart$/, "")
      .replace(/ again$/, "")
      .replace(/ from last time$/, " last time");
    const [, description, restaurant] = /^(.+?)(?: (?:from|at) (.+))?$/.exec(subject);
    const dish = description
      .replace(/^(?:last|previous|same) /, "")
      .replace(/ (?:that )?i (?:last )?(?:ordered|had|got)(?: last time)?$/, "")
      .replace(/ last time$/, "");
    if (
      dish !== "order" &&
      (verb === "reorder" ||
        verb === "repeat" ||
        description !== dish ||
        request.endsWith(" again"))
    ) {
      return { kind: "reorder", dish, restaurant };
    }
  }
  const last =
    /\b(?:last|previous|recent) order\b|\bwhat did i (?:last order|order last(?: time)?)\b/.test(
      text
    );
  const usual =
    /\b(?:my usual|the usual|your usual|i usually (?:get|order|eat|have)|my favou?rite (?:dish|food|order)|i order most(?: often)?|i frequently order)\b/.test(
      text
    );
  if (!last && !usual && !/^usual\b/.test(text)) return null;
  const restaurant = text.match(/\b(?:from|at) (.+)$/)?.[1]?.replace(/ last(?: time)?$/, "");
  return { kind: last ? "last" : "usual", restaurant };
}

export function recall(intent, orders, names) {
  let history = orders;
  if (intent.restaurant) {
    const ids = [...names]
      .filter(
        ([id, name]) =>
          normalize(id) === intent.restaurant ||
          (" " + normalize(name) + " ").includes(" " + intent.restaurant + " ")
      )
      .map(([id]) => id);
    const exact = ids.filter((id) => normalize(names.get(id)) === intent.restaurant);
    const matches = exact.length ? exact : ids;
    if (matches.length > 1)
      return (
        "Which restaurant did you mean? " +
        matches.map((id) => names.get(id) + " (" + id + ")").join(", ")
      );
    history = orders.filter((order) => order.restaurantId === matches[0]);
  }
  const source = (id) => names.get(id) ?? id;
  if (intent.kind === "reorder") {
    for (const { restaurantId, items } of history) {
      const matches = items.filter((item) =>
        (" " + normalize(item.name) + " ").includes(" " + intent.dish + " ")
      );
      if (!matches.length) continue;
      if (matches.length > 1) {
        return `Your last matching order from ${source(restaurantId)} included ${matches.map((i) => i.name).join(" and ")}. Which one should I add?`;
      }
      return { item: matches[0], restaurantId, restaurant: source(restaurantId) };
    }
    return `I couldn’t find “${intent.dish}” in your last 50 non-cancelled orders${intent.restaurant ? " from " + intent.restaurant : ""}. Your cart is unchanged.`;
  }
  if (!history.length) return "I couldn’t find a matching order in your recent order history.";
  const latest = history[0];
  if (intent.kind === "usual") {
    const counts = new Map();
    for (const order of history) {
      for (const item of order.items) {
        const key = order.restaurantId + ":" + item.dishId;
        if (!counts.has(key))
          counts.set(key, { name: item.name, restaurant: source(order.restaurantId), count: 0 });
        counts.get(key).count++;
      }
    }
    const [top] = [...counts.values()].sort((a, b) => b.count - a.count);
    if (top.count > 1)
      return (
        "You’ve ordered " +
        top.name +
        " from " +
        top.restaurant +
        " in " +
        top.count +
        " of your last " +
        history.length +
        " matching orders."
      );
  }
  const prefix = intent.kind === "usual" ? "I haven’t seen a repeat yet. " : "";
  return (
    prefix +
    "Your last order from " +
    source(latest.restaurantId) +
    " was " +
    latest.items.map((i) => i.quantity + " × " + i.name).join(", ") +
    "."
  );
}

export async function answerFromOrders(user, intent) {
  const orders = await Order.find({ userId: user._id, status: { $ne: "CANCELLED" } })
    .sort({ createdAt: -1, _id: -1 })
    .limit(50)
    .select("restaurantId items.name items.quantity items.dishId")
    .lean();
  const head = orders.length && (await activeCatalogue());
  const restaurants = head
    ? await catalogueCollections()
        .restaurants.find(
          {
            revision: head.revision,
            id: { $in: [...new Set(orders.map((o) => o.restaurantId))] },
          },
          { projection: { id: 1, name: 1 } }
        )
        .toArray()
    : [];
  const result = recall(intent, orders, new Map(restaurants.map((r) => [r.id, r.name])));
  if (typeof result === "string") return result;
  const current =
    head &&
    (await catalogueCollections().dishes.findOne({
      revision: head.revision,
      restaurant_id: result.restaurantId,
      id: result.item.dishId,
    }));
  if (!current || normalize(current.name) !== normalize(result.item.name)) {
    return `I couldn’t verify ${result.item.name} on the current menu at ${result.restaurant}. Your cart is unchanged.`;
  }
  return result;
}
