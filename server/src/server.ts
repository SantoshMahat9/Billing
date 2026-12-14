import { createApp } from './app.js';
import { connectDb, disconnectDb, ensureIndexes } from './config/db.js';
import { loadEnv } from './config/env.js';

const env = loadEnv();

if (env.NODE_ENV === 'production' && env.JWT_SECRET.includes('change-me')) {
  throw new Error('Set a real JWT_SECRET before running in production');
}

await connectDb(env.MONGODB_URI);
await ensureIndexes();

const server = createApp(env).listen(env.PORT, (error) => {
  if (error) throw error;
  console.log(`API listening on http://localhost:${env.PORT}`);
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    server.close(() => void disconnectDb().then(() => process.exit(0)));
  });
}
