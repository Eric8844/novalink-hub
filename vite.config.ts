import { defineConfig } from "vite";

// Tauri 需要固定端口 + 相对 base（打包后走 tauri:// 协议）
export default defineConfig({
  base: "./",
  clearScreen: false,
  server: {
    port: 5173,
    strictPort: true,
    host: "127.0.0.1",
    watch: { ignored: ["**/src-tauri/**"] },
  },
  build: {
    target: "chrome110",
    assetsInlineLimit: 0,
  },
});