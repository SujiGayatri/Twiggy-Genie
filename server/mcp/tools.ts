import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { AppError } from '../errors.js';
import { checkout, edit, id, preview, profile, search } from '../validators/input.js';
import { findMenu } from '../services/catalog.js';
import { cancelOrder, editCart, loadAccount, placeOrder, previewOrder, trackOrder, viewCart } from '../services/commerce.js';

const item = z.object({
  dishId: z.string(), name: z.string(), cuisine: z.string(), kind: z.string(),
  jainVerified: z.boolean(), allergens: z.array(z.string()), spice: z.string(),
  spiceLevel: z.number().nullable(), dishRating: z.number().nullable(),
  pricePaise: z.number(), etaMinutes: z.number().nullable(), restaurantId: z.string(),
  restaurantName: z.string(), rating: z.number(), city: z.string(), distanceKm: z.number().nullable(),
});
export const menuResult = z.object({ items: z.array(item) });
export const cartSummary = z.object({
  lines: z.array(z.object({
    dishId: z.string(), quantity: z.number(), name: z.string(), restaurantId: z.string(), unitPaise: z.number(),
  })),
  totalPaise: z.number(), budgetPaise: z.number(), requiresAdditionalApproval: z.boolean(),
  orderBudget: z.object({ limitPaise: z.number(), approvedAt: z.number(), dishId: id.optional() }).optional(),
});
export const cartResult = cartSummary.extend({ restaurantNames: z.record(z.string()), cartVersion: z.number().int() });
export const previewResult = z.object({
  id, expiresAt: z.number(), cartVersion: z.number().int(), quote: cartSummary,
  delivery: z.object({ address: z.string(), city: z.string(), etaMinutes: z.number().nullable() }),
  validation: z.object({ diets: z.array(profile.shape.diet), allergens: z.array(z.string()) }),
});
const order = z.object({
  id: z.string(), quote: cartSummary, createdAt: z.number(), status: z.string(),
  timeline: z.array(z.object({ at: z.number(), status: z.string() })),
});
const noArgs = z.object({}).strict();
const orderArgs = z.object({ orderId: id.optional() }).strict();

export const toolLabels: Record<string, string> = {
  search_restaurants: 'Searched restaurants', get_menu: 'Checked the menu',
  add_to_cart: 'Edited the cart', view_cart: 'Checked the cart',
  preview_order: 'Prepared an order preview', place_order: 'Submitted the order',
  track_order: 'Checked order status', cancel_order: 'Requested cancellation',
};
export function makeServer(userId: string) {
  const server = new McpServer({ name: 'twiggy-genie', version: '1.0.0' });

  function register<I extends z.AnyZodObject, O extends z.AnyZodObject>(
    name: string, description: string, input: I, output: O,
    run: (args: z.output<I>, user: Awaited<ReturnType<typeof loadAccount>>) => Promise<z.input<O>> | z.input<O>,
  ) {
    const inputSchema: z.AnyZodObject = input;
    const outputSchema: z.AnyZodObject = output;
    server.registerTool(name, { description, inputSchema, outputSchema }, async raw => {
      try {
        const result = output.parse(await run(input.parse(raw), await loadAccount(userId)));
        return { structuredContent: result, content: [{ type: 'text' as const, text: JSON.stringify(result) }] };
      } catch (error) {
        const details = error instanceof AppError
          ? { code: error.code, message: error.message }
          : { code: 'TOOL_ERROR', message: 'The tool could not process the request.' };
        return { isError: true, content: [{ type: 'text' as const, text: JSON.stringify(details) }] };
      }
    });
  }

  register('search_restaurants', 'Find eligible dishes with restaurant information. Monetary input is INR and returned prices are paise.', search, menuResult,
    async (args, user) => ({ items: await findMenu(user, args) }));
  register('get_menu', 'List eligible menu items for a restaurant ID. Optional filters match restaurant search.', search.extend({ restaurantId: id }), menuResult,
    async ({ restaurantId, ...args }, user) => ({ items: await findMenu(user, args, restaurantId) }));
  register('add_to_cart', 'Edit an authenticated cart. Use add only for extra servings, set for the new total, and remove for deleting the line. expectedQuantity guards edits based on a cart read. Optional diet, allergens and maxBudget only narrow eligibility.', edit, cartSummary,
    (args, user) => editCart(user, args));
  register('view_cart', 'Return current cart, exact dish and restaurant identities, and server-calculated prices in paise.', noArgs, cartResult,
    (_args, user) => viewCart(user));
  register('preview_order', 'Validate cart and issue one expiring confirmation for the exact quoted prices and quantities. Display the quote before placing.', preview,
    previewResult, (args, user) => previewOrder(user, args));
  register('place_order', 'Place only after approval of a displayed preview. Provide its confirmation ID and, for totals above ₹2,000, explicit additional approval.', checkout, order,
    (args, user) => placeOrder(user, args));
  register('track_order', 'Track your order by ID or omit the ID for your latest order.', orderArgs, order,
    (args, user) => trackOrder(user, args.orderId));
  register('cancel_order', 'Cancel your order by ID or omit the ID for your latest order. Allowed through preparation.', orderArgs, order,
    (args, user) => cancelOrder(user, args.orderId));

  return server;
}
