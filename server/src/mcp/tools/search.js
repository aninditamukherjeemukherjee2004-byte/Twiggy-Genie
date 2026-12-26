import { z } from "zod";
import { Cart } from "../../models/index.js";
import { resolveAllergens } from "../../services/commerce/allergens.js";
import {
  effectiveRestrictions,
  evaluateCart,
  intersectDiet,
  serializeLimits,
} from "../../services/commerce/pricing.js";
import { findAllergenExclusions, search } from "../../services/commerce/search.js";
import { registerSearchContext } from "../../services/search/contexts.js";
import { buildDishEvidence } from "../../services/search/evidence.js";
import { createQdrantClient } from "../../services/search/index.js";
import { createHttpEmbedder, hybridSearch } from "../../services/search/retrieve.js";
import { menuShape, searchShape } from "../schemas/search.js";

/**
 * Register catalogue discovery and menu MCP tools.
 * @param {import("@modelcontextprotocol/sdk/server/mcp.js").McpServer} server
 * @param {{ user: object, settings: object, wrap: Function }} ctx
 */
export function registerSearchTools(server, { user, settings, wrap }) {
  server.registerTool(
    "search_restaurants",
    {
      description: "Search open restaurants and eligible dishes in the user's city.",
      inputSchema: searchShape,
    },
    wrap(z.strictObject(searchShape), async (args) => {
      let cart = await Cart.findOne({ userId: user._id });
      if (!cart) {
        cart = await Cart.create({ userId: user._id });
      }
      const effective = effectiveRestrictions(user, cart.constraints);
      const requestedDiet = args.veg_only ? intersectDiet(args.diet ?? "veg", "veg") : args.diet;
      const mergedDiet = intersectDiet(effective.diet, requestedDiet);
      const aiEmbedFn = settings.AI_SERVICE_URL
        ? createHttpEmbedder(
            settings.AI_SERVICE_URL,
            settings.operations.retry.read.dependency_timeout_ms
          )
        : null;
      const mergedAllergens = await resolveAllergens(
        [
          ...effective.allergens,
          ...(args.excluded_allergens ?? []).map((a) => a.toLowerCase().trim()),
        ],
        { embedFn: aiEmbedFn }
      );
      const mergedLimits = cart.items.length > 0 ? [...effective.limits] : [];
      if (args.order_limit) {
        mergedLimits.push({
          amountPaise: Math.round(args.order_limit.amount * 100),
          comparison: args.order_limit.comparison,
          scope: args.order_limit.scope,
          ...(args.order_limit.diners !== undefined ? { diners: args.order_limit.diners } : {}),
        });
      }

      let cartSubtotalPaise = 0;
      if (args.purpose !== "browse" && cart.items.length > 0) {
        const evaluated = await evaluateCart(user, cart, settings.operations.eta);
        cartSubtotalPaise = evaluated.totalPaise;
      }

      const filters = {
        restaurantName: args.restaurant_name,
        q: args.query,
        cuisine: args.cuisine,
        diet: mergedDiet,
        allergens: mergedAllergens,
        minRating: args.min_rating,
        maxPrice: args.max_price,
        maxTotal: args.max_total,
        quantity: args.quantity,
        maxEta: args.max_eta,
        minSpice: args.min_spice,
        limits: mergedLimits,
        cartRestaurantId: args.purpose !== "browse" ? cart.restaurantId : undefined,
        cartSubtotalPaise,
      };

      const limit = args.limit ?? settings.operations.limits.page_size;
      const qdrantClient = createQdrantClient(settings);

      const raw = await hybridSearch({
        user,
        filters,
        limit,
        settings,
        qdrantClient,
        aiEmbedFn,
      });

      const grouped = new Map();
      for (const dish of raw.dishes.slice(0, limit)) {
        let group = grouped.get(dish.restaurant_id);
        if (!group) {
          group = {
            restaurant_id: dish.restaurant_id,
            name: dish.restaurantName,
            dishes: [],
          };
          grouped.set(dish.restaurant_id, group);
        }
        group.dishes.push(buildDishEvidence(dish, raw.revision, dish.travelMinutes));
      }

      const priceWasRelaxed = raw.relaxed_filters?.includes("price") ?? false;
      const contextLimits = priceWasRelaxed ? [] : mergedLimits;
      const hasRestrictions = Boolean(
        requestedDiet || args.excluded_allergens?.length || contextLimits.length
      );
      let contextId;
      if (args.purpose === "order" || (args.purpose !== "browse" && hasRestrictions)) {
        const ctx = await registerSearchContext({
          user,
          draftId: cart.draftId,
          catalogueRevision: raw.revision,
          purpose: "order",
          restrictions: {
            diet: mergedDiet,
            allergens: mergedAllergens,
            limits: contextLimits,
          },
          ttlSeconds: settings.operations.auth.preview_ttl_seconds,
        });
        contextId = ctx.contextId;
      }

      const needle = (args.query || args.cuisine)?.trim().toLowerCase();
      const hasLexicalMatch = needle
        ? raw.dishes.some((dish) =>
            [dish.name, dish.restaurantName, dish.cuisine].some((value) =>
              value?.toLowerCase().includes(needle)
            )
          )
        : true;
      const allergenExclusions =
        needle && !hasLexicalMatch && mergedAllergens.length
          ? await findAllergenExclusions(user, {
              ...filters,
              q: needle,
              allergens: mergedAllergens,
            })
          : null;

      const suggestionMode = raw.suggestion_mode ?? "direct";
      const suggestionContext =
        suggestionMode !== "direct"
          ? {
              mode: suggestionMode,
              relaxed_filters: raw.relaxed_filters ?? [],
              ...(args.query ? { requested_query: args.query } : {}),
            }
          : undefined;

      return {
        restaurants: [...grouped.values()],
        ...(contextId ? { context_id: contextId } : {}),
        ...(allergenExclusions ? { allergen_exclusions: allergenExclusions } : {}),
        ...(suggestionContext ? { suggestion_context: suggestionContext } : {}),
        applied_constraints: {
          diet: mergedDiet,
          allergens: mergedAllergens,
          limits: serializeLimits(mergedLimits),
        },
        retrieval_mode: raw.retrieval_mode,
        catalogue_revision: raw.revision,
      };
    })
  );

  server.registerTool(
    "get_menu",
    {
      description: "Get a restaurant's menu with live dish eligibility and pricing.",
      inputSchema: menuShape,
    },
    wrap(z.strictObject(menuShape), async (args) => {
      const cart = await Cart.findOne({ userId: user._id });
      const effective = effectiveRestrictions(user, cart?.constraints);
      const requestedDiet = args.veg_only ? intersectDiet(args.diet ?? "veg", "veg") : args.diet;
      const mergedDiet = intersectDiet(effective.diet, requestedDiet);
      const mergedLimits = cart.items.length > 0 ? [...effective.limits] : [];
      if (args.order_limit) {
        mergedLimits.push({
          amountPaise: Math.round(args.order_limit.amount * 100),
          comparison: args.order_limit.comparison,
          scope: args.order_limit.scope,
          ...(args.order_limit.diners !== undefined ? { diners: args.order_limit.diners } : {}),
        });
      }
      let cartSubtotalPaise = 0;
      if (args.purpose !== "browse" && cart?.items?.length) {
        const evaluated = await evaluateCart(user, cart, settings.operations.eta);
        cartSubtotalPaise = evaluated.totalPaise;
      }
      const aiEmbedFn = settings.AI_SERVICE_URL
        ? createHttpEmbedder(
            settings.AI_SERVICE_URL,
            settings.operations.retry.read.dependency_timeout_ms
          )
        : null;
      const res = await search(
        user,
        {
          restaurantId: args.restaurant_id,
          restaurantName: args.restaurant_name,
          q: args.query,
          cuisine: args.cuisine,
          minRating: args.min_rating,
          diet: mergedDiet,
          allergens: await resolveAllergens(
            [...effective.allergens, ...(args.excluded_allergens ?? [])],
            { embedFn: aiEmbedFn }
          ),
          maxPrice: args.max_price,
          maxTotal: args.max_total,
          quantity: args.quantity,
          maxEta: args.max_eta,
          minSpice: args.min_spice,
          limits: mergedLimits,
          cartRestaurantId: args.purpose !== "browse" ? cart?.restaurantId : undefined,
          cartSubtotalPaise,
        },
        "menu",
        settings.operations.eta
      );

      if (!res) {
        throw Object.assign(new Error("Restaurant unavailable"), {
          status: 404,
          code: "RESTAURANT_UNAVAILABLE",
          recoveryAction: "Choose an open restaurant in your city.",
        });
      }

      const items = args.limit ? res.items.slice(0, args.limit) : res.items;
      return {
        restaurant_id: res.restaurant.id,
        name: res.restaurant.name,
        open_status: res.restaurant.is_open ? "open" : "closed",
        dishes: items.map((dish) => buildDishEvidence(dish, res.revision, dish.travelMinutes)),
        catalogue_revision: res.revision,
      };
    })
  );
}
