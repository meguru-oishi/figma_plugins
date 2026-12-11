import { defineConfig } from 'vite';

export default defineConfig(({ mode }) => {
  const isWebp = mode === 'webp-base64-exporter';
  const plugin = isWebp ? 'webp-base64-exporter' : 'svg-link-exporter';
  return {
    build: {
      emptyOutDir: true,
      lib: {
        entry: `${plugin}/src/plugin/main.ts`,
        formats: ['iife'],
        name: isWebp ? 'WebpBase64ExporterPlugin' : 'SvgLinkExporterPlugin',
        fileName: () => 'code.js',
      },
      minify: false,
      outDir: `${plugin}/dist`,
      target: 'es2020',
    },
  };
});
