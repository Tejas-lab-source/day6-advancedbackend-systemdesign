import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const API = "http://localhost:3000";

export default defineConfig({
  plugins: [react()],
  // Only for development: the browser talks to Vite, and Vite passes API calls on.
  server: { port: 5173, proxy: { "/v1": API, "/docs": API, "/health": API } },
});
