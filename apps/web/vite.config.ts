import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// Small files stay separate, because the page only loads from its own address.
export default defineConfig({ plugins: [react()], build: { assetsInlineLimit: 0 }, define: { global: "globalThis" } });
