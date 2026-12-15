import { cloudflare } from '@cloudflare/vite-plugin';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const isStandalone = process.env.NEKOFM_STANDALONE === 'true';

export default defineConfig({
	plugins: [
		...(!isStandalone ? [cloudflare()] : []),
		react(),
		tailwindcss(),
	],
	...(isStandalone ? { build: { outDir: 'dist/client', emptyOutDir: true } } : {}),
	resolve: {
		tsconfigPaths: true,
	},
});
