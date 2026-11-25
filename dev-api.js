import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const projectDirectory = dirname(fileURLToPath(import.meta.url));

for (const fileName of ['.env.local', '.env']) {
  const filePath = resolve(projectDirectory, fileName);
  if (existsSync(filePath)) {
    process.loadEnvFile(filePath);
  }
}

const { default: app } = await import('./api/index.js');

const port = Number(process.env.API_PORT || 5005);

app.listen(port, () => {
  console.log(`API local ouvindo na porta ${port}.`);
});