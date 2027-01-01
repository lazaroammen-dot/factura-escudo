import { fileURLToPath } from 'node:url';
import { createApp } from './server/app.js';

const { app } = await createApp();

const isDirectExecution =
  typeof process.argv[1] === 'string' &&
  fileURLToPath(import.meta.url) === process.argv[1];

if (!process.env.VERCEL && isDirectExecution) {
  const port = Number(process.env.PORT || 8080);
  const host = process.env.K_SERVICE ? '0.0.0.0' : '127.0.0.1';
  app.listen(port, host, () => {
    console.log(`FacturaEscudo activo en http://localhost:${port}`);
  });
}

export default app;
