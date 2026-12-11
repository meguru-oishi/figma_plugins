import { resolve } from 'node:path';
import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

export default defineConfig(({ mode }) => {
  const plugin = mode === 'webp-base64-exporter' ? 'webp-base64-exporter' : 'svg-link-exporter';
  return {
    root: `${plugin}/src/ui`,
    plugins: [viteSingleFile()],
    build: {
      emptyOutDir: false,
      outDir: resolve(__dirname, `../${plugin}/dist`),
      rollupOptions: {
        input: resolve(__dirname, `../${plugin}/src/ui/ui.html`),
      },
    },
  };
});
