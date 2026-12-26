const fs = require('node:fs');
const path = require('node:path');

const manifest = require.resolve('monaco-runtime/package.json');
const root = path.dirname(manifest);
const { version } = require(manifest);
const destination = path.resolve(__dirname, '../../public/static/monaco', version);

const files = [
  'loader.js',
  'editor/editor.main.js',
  'editor/editor.main.css',
  'base/browser/ui/codicons/codicon/codicon.ttf',
  'base/worker/workerMain.js',
  ...[ 'solidity', 'elixir', 'javascript', 'typescript', 'rust' ].map((name) => `basic-languages/${ name }/${ name }.js`),
  'language/json/jsonMode.js',
  'language/json/jsonWorker.js',
  'language/typescript/tsMode.js',
  'language/typescript/tsWorker.js',
];

for (const file of files) {
  const target = path.join(destination, 'vs', file);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.copyFileSync(path.join(root, 'min/vs', file), target);
}
fs.copyFileSync(path.join(root, 'LICENSE'), path.join(destination, 'LICENSE'));
