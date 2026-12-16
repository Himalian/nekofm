import { Hono } from 'hono';
import { clearHistory, deleteHistoryItem, getHistory } from '../services/history';

const historyRouter = new Hono<{ Bindings: CloudflareBindings }>();

/**
 * GET /api/history
 * Returns recent scrobble history.
 */
historyRouter.get('/', async (c) => {
  const history = await getHistory(c.env);
  return c.json({ history });
});

/**
 * DELETE /api/history/:id
 * Deletes a single scrobble history entry by ID.
 */
historyRouter.delete('/:id', async (c) => {
  const id = c.req.param('id')?.trim();
  if (!id) {
    return c.json({ error: 'History item ID is required' }, 400);
  }

  const deleted = await deleteHistoryItem(c.env, id);
  if (!deleted) {
    return c.json({ error: 'History item not found' }, 404);
  }

  return c.json({ success: true, id });
});

/**
 * DELETE /api/history
 * Clears all scrobble history entries.
 */
historyRouter.delete('/', async (c) => {
  await clearHistory(c.env);
  return c.json({ success: true });
});

export default historyRouter;
