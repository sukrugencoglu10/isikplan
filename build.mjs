// Tüm modülleri ve stilleri tek bir HTML dosyasında birleştirir: dist/isikplan.html
// Çıktı sunucu gerektirmez; çift tıklayarak açılır. Yalnızca projede kullanılan import/export biçimlerini destekler.
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(fileURLToPath(import.meta.url));
const order = [], seen = new Map();

async function visit(file) {
  if (seen.has(file)) { if (seen.get(file) === 'open') throw new Error(`Döngüsel import: ${file}`); return; }
  seen.set(file, 'open');
  let code = await readFile(file, 'utf8');
  const deps = [], exports = [];
  code = code.replace(/^import\s+(.+?)\s+from\s+'(\.[^']+)';?$/gm, (_, what, spec) => {
    const dep = resolve(dirname(file), spec);
    deps.push(dep);
    const ns = what.match(/^\*\s+as\s+(\w+)$/);
    return `const ${ns ? ns[1] : what.replace(/\s+as\s+/g, ': ')} = __m[${JSON.stringify(id(dep))}];`;
  });
  code = code.replace(/^export\s+(async\s+function|function|class|const|let)\s+(\w+)/gm, (_, kind, name) => { exports.push(name); return `${kind} ${name}`; });
  const left = code.match(/^(import|export)\s.*$/m);
  if (left) throw new Error(`${id(file)}: desteklenmeyen satır → ${left[0]}`);
  for (const d of deps) await visit(d);
  order.push(`// ${id(file)}\n__m[${JSON.stringify(id(file))}] = (() => {\n${code}\nreturn { ${exports.join(', ')} };\n})();`);
  seen.set(file, 'done');
}
const id = (f) => relative(root, f).replaceAll('\\', '/');

await visit(join(root, 'src', 'main.js'));
const js = `'use strict';\nconst __m = {};\n${order.join('\n')}`.replaceAll('</script', '<\\/script');
const css = await readFile(join(root, 'styles', 'app.css'), 'utf8');
let html = await readFile(join(root, 'index.html'), 'utf8');
html = html.replace('<link rel="stylesheet" href="styles/app.css">', () => `<style>\n${css}</style>`)
  .replace('<script type="module" src="src/main.js"></script>', () => `<script>\n${js}\n</script>`);
if (html.includes('src="src/') || html.includes('href="styles/')) throw new Error('index.html içindeki bağlantılar yerleştirilemedi.');
await mkdir(join(root, 'dist'), { recursive: true });
const out = join(root, 'dist', 'isikplan.html');
await writeFile(out, html);
console.log(`${id(out)} yazıldı (${Math.round(Buffer.byteLength(html) / 1024)} KB, ${order.length} modül)`);
