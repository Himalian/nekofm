import { Hono } from 'hono';
import { getHistory } from '../services/history';

const userProfileRouter = new Hono();

/**
 * GET /api/history
 * Returns recent scrobble history.
 */
userProfileRouter.get('/', async (c) => {
  const history = await getHistory(c.env);
  return c.json({ history });
});

export default userProfileRouter;
