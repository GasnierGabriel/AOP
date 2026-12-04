import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  // Sortie dans build/static/ comme avec CRA : Dockerfile.prod et cache long de Caddy (/static/*) inchangés
  build: { outDir: 'build', assetsDir: 'static' },
  // Dev (docker-compose.yml) : port 3001 ; scrutation des fichiers pour un volume monté depuis Windows
  server: { host: true, port: 3001, strictPort: true, watch: { usePolling: Boolean(process.env.CHOKIDAR_USEPOLLING) } },
});
