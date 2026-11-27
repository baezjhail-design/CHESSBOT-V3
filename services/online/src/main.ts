import { loadConfig } from './config.js';
import { buildServer } from './server.js';

const config = loadConfig();
const server = await buildServer(config);
await server.app.listen({ host: config.host, port: config.port });
console.error(`[online] escuchando en http://${config.host}:${config.port} · datos en ${config.dataDir}`);
for (const sig of ['SIGINT', 'SIGTERM'] as const) process.on(sig, () => void server.close().finally(() => process.exit(0)));
