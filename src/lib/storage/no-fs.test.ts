import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";

// Na Vercel o disco é temporário e não é compartilhado: mídia mora só no S3.
const MEDIA_DIRS = ["src/lib/storage", "src/lib/media", "src/app/api/media"];
const FS_IMPORT =
  /(?:from|import|require)\s*\(?\s*["'](?:node:)?fs(?:\/promises)?["']/;

function mediaSources() {
  return MEDIA_DIRS.flatMap((dir) =>
    readdirSync(dir, { recursive: true, encoding: "utf8" })
      .filter((file) => /\.tsx?$/.test(file) && !/\.test\.tsx?$/.test(file))
      .map((file) => path.join(dir, file)),
  );
}

test("o padrão reconhece as formas de importar o fs", () => {
  for (const line of [
    'import { readFile } from "node:fs/promises";',
    "import fs from 'fs';",
    'const fs = require("node:fs");',
    'await import("fs/promises");',
    'import "node:fs";',
  ]) {
    expect(FS_IMPORT.test(line), line).toBe(true);
  }
  expect(FS_IMPORT.test('import { S3Client } from "@aws-sdk/client-s3";')).toBe(
    false,
  );
});

test("STOR-12 código de mídia não importa node:fs", () => {
  const files = mediaSources();
  // Garante que a varredura enxerga as rotas e não passa por estar vazia.
  expect(files).toContain(path.join("src/lib/storage", "s3.ts"));
  expect(files).toContain(path.join("src/app/api/media", "[...key]/route.ts"));

  const offenders = files.filter((file) =>
    FS_IMPORT.test(readFileSync(file, "utf8")),
  );
  expect(offenders).toEqual([]);
});
