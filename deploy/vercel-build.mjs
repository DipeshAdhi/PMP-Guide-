// Vercel build step (temporary hosting): copy the public website into ./public
// so Vercel serves it as static files, without the backend source, deploy scripts or docs.
// Docker does not use this file.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'public');
const SKIP = new Set(['api', 'backend', 'deploy', 'docs', 'public', 'node_modules', 'Dockerfile', 'README.md', 'vercel.json']);

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out);
for (const name of fs.readdirSync(root)) {
    if (name.startsWith('.') || SKIP.has(name)) continue;
    fs.cpSync(path.join(root, name), path.join(out, name), {
        recursive: true,
        filter: src => !path.basename(src).startsWith('.') && path.basename(src) !== 'node_modules'
    });
}
console.log('Static site copied to public/:', fs.readdirSync(out).join(', '));
