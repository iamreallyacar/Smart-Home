import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUTPUT_PATH = path.join(ROOT_DIR, 'docs', 'diagrams.md');
const SOURCE_ROOTS = ['shared/src', 'server/src', 'web/src'];

function toPosix(p) {
  return p.split(path.sep).join('/');
}

function collectSourceFiles(relDir) {
  const absDir = path.join(ROOT_DIR, relDir);
  if (!fs.existsSync(absDir)) return [];
  const results = [];
  for (const entry of fs.readdirSync(absDir, { withFileTypes: true })) {
    const absPath = path.join(absDir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectSourceFiles(path.join(relDir, entry.name)));
    } else if (
      /\.(ts|tsx)$/.test(entry.name) &&
      !/\.test\.(ts|tsx)$/.test(entry.name) &&
      !entry.name.endsWith('.d.ts')
    ) {
      results.push(toPosix(path.relative(ROOT_DIR, absPath)));
    }
  }
  return results.sort();
}

function areaOf(relFile) {
  if (relFile.startsWith('shared/')) return 'shared';
  if (relFile.startsWith('server/')) return 'server';
  if (relFile.startsWith('web/src/api/')) return 'web_api';
  if (relFile.startsWith('web/src/panel/')) return 'web_panel';
  if (relFile.startsWith('web/src/scene/')) return 'web_scene';
  return 'web_app';
}

function nodeId(relFile) {
  return relFile.replace(/[^a-zA-Z0-9]/g, '_');
}

function extractImports(relFile, content, knownFiles) {
  const imports = new Set();
  const patterns = [
    /(?:import|export)\s+(?:type\s+)?(?:[\s\S]*?\s+from\s+)?['"]([^'"]+)['"]/g,
    /import\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
  ];
  for (const re of patterns) {
    for (const match of content.matchAll(re)) {
      const spec = match[1];
      if (spec === '@smart-home/shared') {
        if (knownFiles.has('shared/src/index.ts')) {
          imports.add('shared/src/index.ts');
        }
        continue;
      }
      if (!spec.startsWith('.')) continue;
      const base = path.resolve(ROOT_DIR, path.dirname(relFile), spec.replace(/\.js$/, ''));
      const candidates = [
        base,
        `${base}.ts`,
        `${base}.tsx`,
        path.join(base, 'index.ts'),
        path.join(base, 'index.tsx'),
      ];
      for (const cand of candidates) {
        const rel = toPosix(path.relative(ROOT_DIR, cand));
        if (knownFiles.has(rel)) {
          imports.add(rel);
          break;
        }
      }
    }
  }
  imports.delete(relFile);
  return [...imports].sort();
}

function extractRoutes(relFile) {
  const absPath = path.join(ROOT_DIR, relFile);
  if (!fs.existsSync(absPath)) return [];
  const content = fs.readFileSync(absPath, 'utf8');
  const routes = [];
  const seen = new Set();
  for (const match of content.matchAll(/app\.(get|post|patch|put|delete)\(\s*['"]([^'"]+)['"]/g)) {
    const method = match[1].toUpperCase();
    const route = match[2];
    if (!route.startsWith('/api/')) continue;
    const key = `${method} ${route}`;
    if (!seen.has(key)) {
      seen.add(key);
      routes.push({ method, route });
    }
  }
  return routes.sort((a, b) => a.route.localeCompare(b.route) || a.method.localeCompare(b.method));
}

function extractTables(relFile) {
  const absPath = path.join(ROOT_DIR, relFile);
  if (!fs.existsSync(absPath)) return [];
  const content = fs.readFileSync(absPath, 'utf8');
  const tables = [];
  const tableRe = /CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(\w+)\s*\(([\s\S]*?)\);/gi;
  for (const match of content.matchAll(tableRe)) {
    const name = match[1];
    const body = match[2];
    const columns = [];
    const compositePk = new Set();
    for (const rawLine of body.split('\n')) {
      const line = rawLine.trim().replace(/,$/, '');
      if (!line) continue;
      const pkMatch = line.match(/^PRIMARY\s+KEY\s*\(([^)]+)\)/i);
      if (pkMatch) {
        for (const col of pkMatch[1].split(',')) {
          compositePk.add(col.trim());
        }
        continue;
      }
      if (/^(UNIQUE|FOREIGN|CHECK|CONSTRAINT)\b/i.test(line)) continue;
      const parts = line.split(/\s+/);
      if (parts.length < 2) continue;
      const colName = parts[0];
      const colType = parts[1];
      const isPk = /\bPRIMARY\s+KEY\b/i.test(line);
      columns.push({ name: colName, type: colType, isPk });
    }
    for (const col of columns) {
      if (compositePk.has(col.name)) col.isPk = true;
    }
    tables.push({ name, columns });
  }
  return tables.sort((a, b) => a.name.localeCompare(b.name));
}

function buildModuleDiagram(files, edges) {
  const groups = [
    { key: 'shared', title: 'shared/' },
    { key: 'server', title: 'server/' },
    { key: 'web_api', title: 'web/src/api/' },
    { key: 'web_panel', title: 'web/src/panel/' },
    { key: 'web_scene', title: 'web/src/scene/' },
    { key: 'web_app', title: 'web/src/' },
  ];

  const lines = ['flowchart LR'];
  for (const group of groups) {
    const members = files.filter((f) => areaOf(f) === group.key);
    if (members.length === 0) continue;
    lines.push(`  subgraph ${group.key}["${group.title}"]`);
    for (const f of members) {
      const label = path.posix.basename(f);
      lines.push(`    ${nodeId(f)}["${label}"]`);
    }
    lines.push('  end');
  }
  lines.push('');
  for (const [from, to] of edges) {
    lines.push(`  ${nodeId(from)} --> ${nodeId(to)}`);
  }
  return lines.join('\n');
}

function buildApiDiagram(routes) {
  const lines = ['flowchart LR', '  Client["Web Client / API Caller"]'];
  routes.forEach((r, idx) => {
    const id = `R${idx + 1}`;
    const label = `${r.method} ${r.route}`;
    lines.push(`  ${id}["${label}"]`);
    lines.push(`  Client --> ${id}`);
  });
  return lines.join('\n');
}

function buildSchemaDiagram(tables) {
  const lines = ['erDiagram'];
  for (const table of tables) {
    lines.push(`  ${table.name} {`);
    for (const col of table.columns) {
      const suffix = col.isPk ? ' PK' : '';
      lines.push(`    ${col.type} ${col.name}${suffix}`);
    }
    lines.push('  }');
  }
  const tableNames = new Set(tables.map((t) => t.name));
  if (tableNames.has('home_sessions') && tableNames.has('telemetry_samples')) {
    lines.push('  home_sessions ||--o{ telemetry_samples : "session_id"');
  }
  return lines.join('\n');
}

const files = SOURCE_ROOTS.flatMap(collectSourceFiles).sort();
const knownFiles = new Set(files);
const edges = [];

for (const file of files) {
  const content = fs.readFileSync(path.join(ROOT_DIR, file), 'utf8');
  for (const target of extractImports(file, content, knownFiles)) {
    const fromArea = areaOf(file);
    const toArea = areaOf(target);
    if (
      (fromArea === 'web_panel' && toArea === 'web_scene') ||
      (fromArea === 'web_scene' && toArea === 'web_panel')
    ) {
      console.error(`FAIL: boundary violation ${file} -> ${target}`);
      process.exit(1);
    }
    edges.push([file, target]);
  }
}

const routes = extractRoutes('server/src/app.ts');
const tables = extractTables('server/src/store.ts');

const markdown = [
  '# Project Diagrams',
  '',
  '> Generated automatically by `./diagrams` (`scripts/generate-diagrams.mjs`). Do not edit by hand.',
  '',
  '## Module Dependencies',
  '',
  '```mermaid',
  buildModuleDiagram(files, edges),
  '```',
  '',
  '## HTTP API Surface',
  '',
  '```mermaid',
  buildApiDiagram(routes),
  '```',
  '',
  '## SQLite Schema',
  '',
  '```mermaid',
  buildSchemaDiagram(tables),
  '```',
  '',
].join('\n');

fs.mkdirSync(path.dirname(OUTPUT_PATH), { recursive: true });
fs.writeFileSync(OUTPUT_PATH, markdown, 'utf8');

console.log(
  `diagrams: wrote ${toPosix(path.relative(ROOT_DIR, OUTPUT_PATH))} (${files.length} modules, ${edges.length} imports, ${routes.length} routes, ${tables.length} tables)`,
);
