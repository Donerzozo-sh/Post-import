
import {mkdir, readFile, writeFile} from 'node:fs/promises';

const routes = {};
for (const [path, type] of [['index.html','text/html'], ['favicon.svg','image/svg+xml'], ['import-v4.js','text/javascript'],
                             ['import-v3.css','text/css'], ['misans.css','text/css'], ['import-v2.css','text/css']]) {
  routes[path === 'index.html' ? '/' : '/' + path] = [type, await readFile('dist/' + path, 'utf8')];
}
await mkdir('dist/server', {recursive:true});
const code = await readFile('worker.js','utf8');
await writeFile('dist/server/index.js', 'const assets = ' + JSON.stringify(routes) + ';\n' + code);
