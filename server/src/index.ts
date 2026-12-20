// Entry point: check settings, then start listening.
import { PORT, findMissingKeys } from './config.js';
import { createApp } from './app.js';

const missing = findMissingKeys();
if (missing.length > 0) {
  // Names only. Values are never printed.
  console.warn(`Missing settings in .env: ${missing.join(', ')}`);
  console.warn('The server will start, but features needing these will return an error.');
}

createApp().listen(PORT, () => {
  console.log(`Server listening on http://localhost:${PORT}`);
});
