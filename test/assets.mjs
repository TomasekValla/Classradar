// Code and styles are served from /r/<build>/..., so a proxy that forces long browser caching can never leave
// anyone with an old app after an update. Run by test/run.mjs.
const B = 'http://127.0.0.1:8099';
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) process.exitCode = 1; };
const page = await fetch(B + '/');
const html = await page.text();
const build = (html.match(/\/r\/([0-9a-f]{10})\//) || [])[1];
ok(!!build && /src="\/r\/[0-9a-f]{10}\/js\/app\.js"/.test(html) && /href="\/r\/[0-9a-f]{10}\/app\.css"/.test(html), 'the page loads code and styles from the fingerprinted folder');
ok(page.headers.get('cache-control') === 'no-cache', 'the page itself is always revalidated');
const app = await fetch(`${B}/r/${build}/js/app.js`);
ok(app.ok && /immutable/.test(app.headers.get('cache-control')), 'files of the current build may be cached for good');
const rel = await fetch(`${B}/r/${build}/js/views/beta.js`);
ok(rel.ok, 'relative module imports resolve inside the fingerprinted folder');
const old = await fetch(`${B}/r/0123456789/js/app.js`);
ok(old.ok && old.headers.get('cache-control') === 'no-cache', 'an older build number still gets the current file, not cached for good');
ok((await fetch(`${B}/r/${build}/%2e%2e/%2e%2e/server/main.js`)).status === 404, 'the fingerprinted folder cannot be left');
ok((await fetch(`${B}/r/${build}/../../package.json`)).status === 404, 'not even with plain dots');
const plain = await fetch(`${B}/js/app.js`);
ok(plain.ok && plain.headers.get('cache-control') === 'no-cache', 'plain addresses keep working (revalidated)');
