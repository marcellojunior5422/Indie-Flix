import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      // Mesmo alias do tsconfig.json. fileURLToPath decodifica o caminho
      // ("Área de trabalho" viraria "%C3%81rea%20de%20trabalho" com .pathname).
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
  test: {
    // Regras, rotas e cliente S3 rodam no servidor; nada aqui precisa de DOM.
    environment: "node",
  },
});
