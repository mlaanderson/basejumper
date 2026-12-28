import fs from "node:fs/promises";
import path from "node:path";
import { marked } from "marked";

const readmePath = path.resolve("README.md");
const outputPath = path.resolve("public", "index.html");

const markdown = await fs.readFile(readmePath, "utf8");
const content = await marked.parse(markdown);

const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>BaseJumper API</title>
  <style>
    :root {
      color-scheme: light dark;
      --background: #f7f8fa;
      --surface: #ffffff;
      --text: #20242a;
      --muted: #626a73;
      --border: #d8dee4;
      --code: #f0f2f4;
      --link: #0969da;
    }
    @media (prefers-color-scheme: dark) {
      :root {
        --background: #0d1117;
        --surface: #161b22;
        --text: #e6edf3;
        --muted: #9da7b3;
        --border: #30363d;
        --code: #21262d;
        --link: #58a6ff;
      }
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      background: var(--background);
      color: var(--text);
      font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      line-height: 1.6;
    }
    main {
      max-width: 960px;
      margin: 0 auto;
      padding: 2rem;
      background: var(--surface);
      min-height: 100vh;
    }
    h1, h2, h3 { line-height: 1.25; margin-top: 1.5em; }
    h1 { margin-top: 0; }
    a { color: var(--link); }
    code {
      padding: 0.15em 0.35em;
      background: var(--code);
      border-radius: 4px;
      font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
      font-size: 0.9em;
    }
    pre {
      overflow-x: auto;
      padding: 1rem;
      background: var(--code);
      border: 1px solid var(--border);
      border-radius: 6px;
    }
    pre code { padding: 0; background: none; }
    table {
      width: 100%;
      border-collapse: collapse;
      margin: 1rem 0;
    }
    th, td {
      border: 1px solid var(--border);
      padding: 0.55rem 0.75rem;
      text-align: left;
    }
    th { background: var(--code); }
  </style>
  <script type="module">
    import { BaseJumperClient } from '/basejumper.js';
    window.BaseJumperClient = BaseJumperClient;
  </script>
</head>
<body>
  <main>
${content}
  </main>
</body>
</html>
`;

await fs.mkdir(path.dirname(outputPath), { recursive: true });
await fs.writeFile(outputPath, html, "utf8");
