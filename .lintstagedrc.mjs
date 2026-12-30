// lint-staged runs from repo root, but prettier/eslint plugins live in frontend/.
// Strip the "frontend/" prefix off staged paths and run the tools with cwd=frontend
// so plugin resolution works.
const toRel = (files) =>
  files
    .filter((f) => f.includes("/frontend/") || f.startsWith("frontend/"))
    .map((f) => f.replace(/^.*\/frontend\//, "").replace(/^frontend\//, ""))
    .map((f) => `'${f.replace(/'/g, "'\\''")}'`)
    .join(" ");

export default {
  "frontend/**/*.{ts,tsx,js,jsx}": (files) => {
    const rel = toRel(files);
    if (!rel) {
      return [];
    }
    return [
      `bash -c "cd frontend && npx --no-install prettier --write ${rel}"`,
      `bash -c "cd frontend && npx --no-install eslint --fix --no-warn-ignored ${rel}"`,
    ];
  },
  "frontend/**/*.{json,css,md}": (files) => {
    const rel = toRel(files);
    if (!rel) {
      return [];
    }
    return [
      `bash -c "cd frontend && npx --no-install prettier --write ${rel}"`,
    ];
  },
  "backend/**/*.py": [
    "uv run --frozen --project backend ruff check --fix",
    "uv run --frozen --project backend ruff format",
  ],
};
