import { defineConfig } from 'vite';
import fs from 'fs';
import path from 'path';

export default defineConfig({
  plugins: [
    {
      name: 'serve-dynamic-glb-models',
      configureServer(server) {
        server.middlewares.use('/models', (req, res, next) => {
          const cleanUrl = (req.url || '').split('?')[0];
          if (cleanUrl === '/manifest.json') {
            const charsDir = path.resolve(process.cwd(), 'public', 'models', 'characters');
            const chars = fs.existsSync(charsDir)
              ? fs.readdirSync(charsDir).filter((f) => f.endsWith('.glb'))
              : [];
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ characters: chars }));
            return;
          }
          if (cleanUrl.includes('..')) {
            next();
            return;
          }
          const filePath = path.resolve(process.cwd(), 'public', 'models', '.' + cleanUrl);
          const isGlb = cleanUrl.endsWith('.glb');
          const isJson = cleanUrl.endsWith('.json');
          if ((isGlb || isJson) && fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
            const stat = fs.statSync(filePath);
            res.setHeader('Content-Type', isGlb ? 'model/gltf-binary' : 'application/json; charset=utf-8');
            res.setHeader('Content-Length', String(stat.size));
            res.setHeader('Cache-Control', 'no-cache');
            if (req.method === 'HEAD') {
              res.statusCode = 200;
              res.end();
              return;
            }
            fs.createReadStream(filePath).pipe(res);
            return;
          }
          next();
        });

        server.middlewares.use('/sounds', (req, res, next) => {
          const cleanUrl = decodeURIComponent((req.url || '').split('?')[0]);
          if (cleanUrl.includes('..')) {
            next();
            return;
          }
          const filePath = path.resolve(process.cwd(), 'public', 'sounds', '.' + cleanUrl);
          if (/\.(mp3|wav|ogg)$/i.test(cleanUrl) && fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
            const stat = fs.statSync(filePath);
            const mime = cleanUrl.endsWith('.wav') ? 'audio/wav' : cleanUrl.endsWith('.ogg') ? 'audio/ogg' : 'audio/mpeg';
            res.setHeader('Content-Type', mime);
            res.setHeader('Content-Length', String(stat.size));
            res.setHeader('Accept-Ranges', 'bytes');
            res.setHeader('Cache-Control', 'no-cache');
            if (req.method === 'HEAD') {
              res.statusCode = 200;
              res.end();
              return;
            }
            fs.createReadStream(filePath).pipe(res);
            return;
          }
          next();
        });
      }
    }
  ],
  build: {
    rollupOptions: {
      input: {
        main: path.resolve(process.cwd(), 'index.html'),
        models: path.resolve(process.cwd(), 'models.html')
      }
    }
  },
  server: {
    port: 3000,
    open: false,
    watch: {
      // Ignore large binary .glb / audio assets during user copy/drop operations to prevent Windows EBUSY lock crashes
      ignored: ['**/public/models/**', '**/public/sounds/**']
    }
  }
});
