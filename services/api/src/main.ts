import { loadConfig } from './config.js';
import { buildServer } from './server.js';

const config = loadConfig();
const { app, close } = await buildServer(config);
await app.listen({ host: config.host, port: config.port });
console.error(`[api] escuchando en http://${config.host}:${config.port} · núcleo: ${config.coreSocket}${config.staticDir ? ` · interfaz: ${config.staticDir}` : ''}`);

for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, () => {
    void close().finally(() => process.exit(0));
  });
}
