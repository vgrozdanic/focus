import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  root: "web",
  plugins: [react(), tailwindcss()],
  build: { outDir: "../dist", emptyOutDir: true },
  server: {
    host: "127.0.0.1",
    port: Number(process.env.FOCUS_WEB_PORT ?? 5173),
    proxy: { "/api": `http://127.0.0.1:${process.env.FOCUS_PORT ?? 4848}` },
  },
});
