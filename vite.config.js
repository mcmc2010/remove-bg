import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    // Transformers.js ships its own onnxruntime-web build. Force a single copy
    // so the JS bundle always matches the runtime files self-hosted in public/ort.
    dedupe: ['onnxruntime-web'],
  },
  build: {
    target: 'es2020', // Updated to ES2020 which supports BigInt
    sourcemap: true,  // Enable source maps for debugging
    rollupOptions: {
      output: {
        manualChunks: {
          // Split vendor chunks for better caching
          vendor: ['react', 'react-dom'],
          transformers: ['@huggingface/transformers']
        }
      }
    },
    chunkSizeWarningLimit: 2000, // Increase chunk size limit for ML models
  },
  optimizeDeps: {
    exclude: ['@huggingface/transformers'] // Prevent optimization of transformers.js
  }
});
