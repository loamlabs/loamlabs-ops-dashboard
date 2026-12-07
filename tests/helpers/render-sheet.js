// Test helper: render the whole Order Sheet tab to static HTML with its state already filled (no network, no effects). Compiles the JSX under <root>/components with sucrase.
const fs = require('fs');
const path = require('path');
const Module = require('module');
const { transform } = require('sucrase');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

const STATE = ['sheet', 'images', 'listStatus', 'source', 'freshGuide', 'fresh', 'input'];
const compile = (code) => transform(code, { transforms: ['jsx', 'imports'], production: true }).code;

function renderSheet(rootDir, state = {}) {
  const root = path.resolve(rootDir);
  const comp = path.join(root, 'components') + path.sep;
  const prev = Module._extensions['.js'];
  Module._extensions['.js'] = function (m, filename) {
    if (!filename.startsWith(comp)) return prev(m, filename);
    return m._compile(compile(fs.readFileSync(filename, 'utf8')), filename);
  };
  try {
    const file = path.join(root, 'components', 'tabs', 'OrderSheet.js');
    let src = fs.readFileSync(file, 'utf8');
    for (const name of STATE) {
      const setter = 'set' + name[0].toUpperCase() + name.slice(1);
      src = src.replace(new RegExp(`const \\[${name}, ${setter}\\] = useState\\(([^;]*)\\);`), (all, init) => `const [${name}, ${setter}] = useState(globalThis.__os && ${JSON.stringify(name)} in globalThis.__os ? globalThis.__os[${JSON.stringify(name)}] : ${init});`);
    }
    for (const k of Object.keys(require.cache)) if (k.startsWith(comp)) delete require.cache[k];
    const m = new Module(file, module); m.filename = file; m.paths = Module._nodeModulePaths(path.dirname(file));
    m._compile(compile(src), file);
    globalThis.__os = state;
    return renderToStaticMarkup(React.createElement(m.exports.default, { getAuth: () => '' }));
  } finally { Module._extensions['.js'] = prev; delete globalThis.__os; }
}

module.exports = { renderSheet };
