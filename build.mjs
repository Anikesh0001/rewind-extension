// node build.mjs          the extension, in dist/
// node build.mjs --test   the same with access to localhost, as no test can click the permission prompt
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { build } from 'esbuild';

const test = process.argv.includes('--test');
const out = test ? 'dist-test' : 'dist';
await rm(out, { recursive: true, force: true });
await mkdir(out);
await build({
	entryPoints: ['page', 'content', 'background', 'popup', 'viewer', 'scrub'].map(f => `src/${f}.ts`).concat('src/viewer.css', 'src/scrub.css', 'src/theme.css'),
	bundle: true,
	minify: true,
	format: 'iife',
	target: 'chrome130',
	outdir: out,
	legalComments: 'eof',
	logLevel: 'warning',
});
for (const file of ['popup.html', 'viewer.html', 'scrub.html', 'icons']) await cp(`src/${file}`, `${out}/${file}`, { recursive: true });
const manifest = JSON.parse(await readFile('src/manifest.json', 'utf8'));
manifest.version = JSON.parse(await readFile('package.json', 'utf8')).version;
if (test) manifest.host_permissions = ['http://localhost/*'];
await writeFile(`${out}/manifest.json`, JSON.stringify(manifest, null, '\t'));
console.log(`Built ${out}/`);
