// One process, one port. The API and the site are the same origin, so there's
// no proxy to misconfigure and no second server to forget to start.
import { createServer } from 'vite';
import { createApp, errorHandler } from './app.js';
import { startBots } from './bots.js';
import { startBackups } from './backup.js';

const PORT = Number(process.env.PORT) || 5173;

const app = createApp();

const vite = await createServer({ server: { middlewareMode: true }, appType: 'spa' });
app.use(vite.middlewares);
app.use(errorHandler);

startBackups();
startBots();

app.listen(PORT, () => {
  console.log(`\n  💎  Faces running on http://localhost:${PORT}\n`);
});
