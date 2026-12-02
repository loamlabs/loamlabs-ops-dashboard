// Test helper: compile a JSX component file with sucrase (already in node_modules via Next's tooling) and render it to static HTML with react-dom/server.
const fs = require('fs');
const path = require('path');
const Module = require('module');
const { transform } = require('sucrase');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

function loadComponent(file, source) {
  const code = transform(source === undefined ? fs.readFileSync(file, 'utf8') : source, { transforms: ['jsx', 'imports'], production: true }).code;
  const m = new Module(file, module); m.filename = file; m.paths = Module._nodeModulePaths(path.dirname(file));
  m._compile(code, file);
  return m.exports;
}

function renderCard(file, props, source) {
  const C = loadComponent(file, source).default;
  return renderToStaticMarkup(React.createElement(C, props));
}

module.exports = { loadComponent, renderCard };
