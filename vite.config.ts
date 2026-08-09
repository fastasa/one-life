import vue from "@vitejs/plugin-vue";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [vue()],
  build: {
    outDir: "dist/web",
    emptyOutDir: true,
  },
  server: {
    host: "127.0.0.1",
    port: 4311,
    strictPort: true,
    // 数据库、Godot 缓存/构建和验证产物都不是 Web 源码。监听这些目录会让
    // Chokidar 建立数万句柄并持续扫描，严重时同进程 API 也无法及时响应。
    watch: {
      ignored: [
        "**/var/**",
        "**/tools/**",
        "**/dist/**",
        "**/docs/tmp/**",
        "**/clients/godot/.godot/**",
        "**/clients/godot/builds/**",
        "**/clients/godot/test-output/**",
      ],
    },
    proxy: {
      "/api": "http://127.0.0.1:4310",
    },
  },
});
