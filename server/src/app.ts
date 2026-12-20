// Builds the Express app. Kept separate from index.ts so tests can use it
// without opening a real network port.
import express from 'express';
import { findMissingKeys } from './config.js';

export function createApp() {
  const app = express();
  app.use(express.json());

  // Health check: is the server up, and which settings still need filling in?
  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', missingConfig: findMissingKeys() });
  });

  return app;
}
