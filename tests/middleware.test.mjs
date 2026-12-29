import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const src = readFileSync(new URL('../middleware.js', import.meta.url), 'utf8');
const load = () => import('data:text/javascript;base64,' + Buffer.from(src + '\n//' + Math.random()).toString('base64'));
const SHELL = '<html><head><title>Loading</title></head><body>x</body></html>';
const SITE = { business_name: 'Joe "Sparks" <b>', intro: 'Hi </script><script>alert(1)</script>', trust_line: 'Exeter', logo: 'https://x.co/l.png', contact: { phone: '01' } };
function fake(over = {}) {
  globalThis.fetch = async (u) => {
    u = String(u);
    if (u.includes('meta=1')) return Response.json(over.meta ?? { folder: 'standard-bold' });
    if (u.includes('/templates/')) return over.shellFail ? new Response('', { status: 500 }) : new Response(SHELL);
    return Response.json(SITE);
  };
}
const go = (m, u) => m.default(new Request(u, { headers: { host: new URL(u).host } }));
test('our own address passes straight through', async () => {
  fake(); const m = await load();
  for (const h of ['axencraft.co.uk', 'www.axencraft.co.uk', 'axenworks-site.vercel.app']) assert.equal((await go(m, `https://${h}/print.html`)).headers.get('x-middleware-next'), '1');
});
test("a customer's page has a real title and share preview, and can't be injected", async () => {
  fake(); const m = await load(); const h = await (await go(m, 'https://joe.axencraft.co.uk/')).text();
  assert.match(h, /<title>Joe &quot;Sparks&quot; &lt;b&gt; \| Exeter<\/title>/); assert.match(h, /og:image" content="https:\/\/x.co\/l.png"/);
  assert.ok(!h.includes('<script>alert')); assert.ok(!h.includes('Loading'));
  const about = await (await go(m, 'https://joe.axencraft.co.uk/about.html')).text(); assert.match(about, /<title>About \| Joe/);
});
test('if the shell is missing, the page is served as before', async () => {
  fake({ shellFail: true }); const m = await load(); const r = await go(m, 'https://joe.axencraft.co.uk/about.html');
  assert.match(r.headers.get('x-middleware-rewrite'), /\/templates\/standard-bold\/about.html$/);
});
test('robots and sitemap', async () => {
  fake(); const m = await load(); assert.match(await (await go(m, 'https://joe.co.uk/robots.txt')).text(), /Sitemap: https:\/\/joe.co.uk\/sitemap.xml/);
  assert.equal(((await (await go(m, 'https://joe.co.uk/sitemap.xml')).text()).match(/<loc>/g)).length, 4);
});
test('offline sites and odd paths', async () => {
  fake({ meta: { offline: true } }); let m = await load(); assert.equal((await go(m, 'https://joe.axencraft.co.uk/')).status, 503);
  fake(); m = await load(); assert.match((await go(m, 'https://joe.axencraft.co.uk/../admin')).headers.get('x-middleware-rewrite'), /404-not-a-page/);
});
