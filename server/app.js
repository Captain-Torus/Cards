import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { router } from './routes.js';

export const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

/** API + uploads. The client is attached on top of this by dev.js or index.js. */
export function createApp() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));
  app.use('/uploads', express.static(path.join(root, 'uploads')));
  app.use('/api', router);
  // Anything under /api that didn't match is an error, not a page. Without
  // this it falls through to the client and the browser gets HTML where it
  // expected JSON, which reports as a baffling parse error.
  app.use('/api', (_req, res) => res.status(404).json({ error: 'No such API route.' }));
  return app;
}

/** Must be registered last, after the client middleware. */
export function errorHandler(err, _req, res, _next) {
  res.status(400).json({ error: err.message || 'Bad request.' });
}
