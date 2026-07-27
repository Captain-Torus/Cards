// Serves the built site. Run `npm run build` first.
import express from 'express';
import path from 'node:path';
import { createApp, errorHandler, root } from './app.js';
import { startBots } from './bots.js';
import { startBackups } from './backup.js';

const PORT = Number(process.env.PORT) || 5173;
const dist = path.join(root, 'dist');

const app = createApp();
app.use(express.static(dist));
app.get(/.*/, (_req, res) => res.sendFile(path.join(dist, 'index.html')));
app.use(errorHandler);

startBackups();
startBots();

app.listen(PORT, () => console.log(`\n  💎  Faces running on http://localhost:${PORT}\n`));
