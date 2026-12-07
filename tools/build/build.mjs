import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';

const here = path.dirname(new URL(import.meta.url).pathname.replace(/^\/(\w:)/, '$1'));
const out = path.resolve(here, '../../viewer/index.html');
const res = await build({ entryPoints: [path.join(here, 'src/main.js')], bundle: true, minify: true, format: 'iife', write: false, target: 'es2020' });
const js = res.outputFiles[0].text;
const font = fs.readFileSync(path.join(here, 'node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2')).toString('base64');
const css = fs.readFileSync(path.join(here, 'src/style.css'), 'utf8').replace('/*FONT*/', font);
const data = fs.readFileSync(path.resolve(here, '../../viewer/data.js'), 'utf8');
let html = fs.readFileSync(path.join(here, 'src/template.html'), 'utf8');
html = html.replace('/*CSS*/', () => css).replace('/*DATA*/', () => data).replace('/*JS*/', () => js.replace(/<\/script/g, '<\\/script'));
fs.writeFileSync(out, html);
console.log('wrote', out, (html.length / 1e6).toFixed(2), 'MB');
