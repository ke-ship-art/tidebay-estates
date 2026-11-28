import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const output = path.join(root, 'dist');
const scopes = ['index.html', 'assets', 'src'];
const check = process.argv.includes('--check');

function files(base, relative) {
  const absolute = path.join(base, relative);
  const info = fs.lstatSync(absolute);
  if (info.isSymbolicLink()) throw Error('Static resources must be regular files or directories: ' + relative);
  if (info.isFile()) return [relative];
  return fs.readdirSync(absolute).flatMap(name => files(base, path.join(relative, name)));
}

const manifest = scopes.flatMap(relative => files(root, relative));
if (!check) {
  if (fs.existsSync(output)) files(root, "dist");
  for (const relative of manifest) {
    const target = path.join(output, relative);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(path.join(root, relative), target);
  }
}
const published = files(root, 'dist').map(file => path.relative(output, path.join(root, file)));
if (published.length !== manifest.length || published.some(file => !manifest.includes(file))) throw Error('dist contains unexpected files');
for (const file of manifest) {
  if (!fs.readFileSync(path.join(root, file)).equals(fs.readFileSync(path.join(output, file)))) throw Error('dist differs: ' + file);
}
console.log(manifest.length + ' static files match the project root');
