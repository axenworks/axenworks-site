// Serves customers' live websites, either at <name>.axencraft.co.uk or on the
// customer's own domain. Each live site uses one of our template folders; its
// content comes from the database. Requests to axencraft.co.uk itself (and www),
// and to our vercel.app addresses, pass straight through.

const SITE_DOMAIN = 'axencraft.co.uk';
const FN = 'https://cvkgnrrskoptdtojcwvz.supabase.co/functions/v1';
const SUB_RE = /^([a-z0-9]([a-z0-9-]{0,40}[a-z0-9])?)\.axencraft\.co\.uk$/;

const folders = new Map(); // site key -> { folder, at }
const shells = new Map(); // template page -> { html, at }
const contents = new Map(); // site key -> { site, at }, only used for titles and share previews
const PAGE_NAMES = { index: '', about: 'About', services: 'Services', gallery: 'Gallery', portfolio: 'Our work', project: 'Our work', reviews: 'Reviews', faq: 'FAQ', contact: 'Contact' };
const CACHE_MS = 60 * 1000;

const pass = () => new Response(null, { headers: { 'x-middleware-next': '1' } });
const rewrite = (url) => new Response(null, { headers: { 'x-middleware-rewrite': url.toString() } });

// Which customer site (if any) a hostname belongs to, as a query string for our functions.
function siteKey(host) {
  if (host === SITE_DOMAIN || host === 'www.' + SITE_DOMAIN) return null;
  const m = host.match(SUB_RE);
  if (m) return m[1] === 'www' ? null : 'host=' + m[1];
  if (/\.vercel\.app$/.test(host) || host === 'localhost' || /^[\d.]+$/.test(host) || !host.includes('.')) return null;
  return 'domain=' + encodeURIComponent(host.replace(/^www\./, ''));
}

async function folderFor(key) {
  const hit = folders.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.folder;
  let folder = null;
  try {
    const res = await fetch(`${FN}/site-data?${key}&meta=1`);
    if (res.ok) {
      const data = await res.json();
      if (data.offline) folder = 'offline';
      else if (/^(starter|standard|pro)-[a-z]+$/.test(data.folder || '')) folder = data.folder;
    }
  } catch (_) { /* treat as not found */ }
  folders.set(key, { folder, at: Date.now() });
  return folder;
}

async function cachedFetch(map, id, url, asJson, ms) {
  const hit = map.get(id);
  if (hit && Date.now() - hit.at < ms) return hit.v;
  const res = await fetch(url, { signal: AbortSignal.timeout(2500) });
  if (!res.ok) throw new Error(String(res.status));
  const v = asJson ? await res.json() : await res.text();
  map.set(id, { v, at: Date.now() });
  return v;
}

const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Google, WhatsApp and Facebook read the page before its script runs, so the name, description and
// picture have to be in the page itself. Exported so it can be tested.
export function withHead(html, site, name, address) {
  const c = site.contact || {}, biz = site.business_name || 'Website', label = PAGE_NAMES[name] || '';
  const title = label ? `${label} | ${biz}` : biz + (site.trust_line ? ` | ${site.trust_line}` : '');
  const about = String(site.intro || site.tagline || biz).slice(0, 300);
  const pic = [site.hero_image, site.logo].find((u) => /^https:\/\//.test(u || ''));
  const facts = { '@context': 'https://schema.org', '@type': 'LocalBusiness', name: biz, url: address.origin + '/', description: about };
  if (c.phone) facts.telephone = c.phone;
  if (c.email) facts.email = c.email;
  if (c.area) facts.areaServed = c.area;
  if (c.address) facts.address = c.address;
  if (pic) facts.image = pic;
  const url = address.origin + (name === 'index' ? '/' : address.pathname);
  const head = `<title>${esc(title)}</title>\n<meta name="description" content="${esc(about)}">\n<link rel="canonical" href="${esc(url)}">\n` +
    `<meta property="og:type" content="website">\n<meta property="og:site_name" content="${esc(biz)}">\n<meta property="og:title" content="${esc(title)}">\n<meta property="og:description" content="${esc(about)}">\n<meta property="og:url" content="${esc(url)}">\n` +
    (pic ? `<meta property="og:image" content="${esc(pic)}">\n<meta name="twitter:card" content="summary_large_image">\n` : '') +
    (/^https:\/\//.test(site.logo || '') ? `<link rel="icon" href="${esc(site.logo)}">\n` : '') +
    `<script type="application/ld+json">${JSON.stringify(facts).replace(/</g, '\\u003c')}</script>`;
  return html.replace('<title>Loading</title>', () => head);
}

const PAGES = { starter: ['/'], standard: ['/', '/about.html', '/services.html', '/contact.html'], pro: ['/', '/about.html', '/services.html', '/contact.html'] };
const text = (type, body) => new Response(body, { headers: { 'content-type': type, 'cache-control': 'public, max-age=3600', 'x-content-type-options': 'nosniff' } });

const page = (status, title, body) => new Response(
  `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${title}</title>` +
  `<body style="font:18px/1.5 system-ui,sans-serif;max-width:560px;margin:15vh auto;padding:0 24px;color:#16181d">${body}`,
  { status, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } },
);

export default async function middleware(request) {
  const url = new URL(request.url);
  const host = (request.headers.get('host') || url.hostname).toLowerCase().replace(/:\d+$/, '');
  const key = siteKey(host);
  if (!key) return pass();

  // Shared template files.
  if (url.pathname.startsWith('/_shared/')) {
    url.pathname = '/templates' + url.pathname;
    return rewrite(url);
  }

  // The site's content.
  if (url.pathname === '/site.json') {
    try {
      const res = await fetch(`${FN}/site-data?${key}`);
      return new Response(res.ok ? await res.text() : '{"error":"Not found"}', {
        status: res.ok ? 200 : 404,
        headers: { 'content-type': 'application/json', 'cache-control': 'no-cache' },
      });
    } catch (_) {
      return new Response('{"error":"Unavailable"}', { status: 503, headers: { 'content-type': 'application/json' } });
    }
  }

  // Messages from the site's forms, passed on to be emailed to the business.
  if (url.pathname === '/api/contact') {
    if (request.method !== 'POST') return new Response('Method not allowed', { status: 405 });
    try {
      const res = await fetch(`${FN}/site-contact?${key}`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-axc-secret': process.env.AXC_FORM_SECRET || '',
          'x-axc-ip': request.headers.get('x-real-ip') || request.headers.get('x-forwarded-for') || '',
        },
        body: (await request.text()).slice(0, 20000),
      });
      return new Response(await res.text(), { status: res.status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
    } catch (_) {
      return new Response('{"error":"Sorry, your message couldn\'t be sent. Please try again later."}', { status: 503, headers: { 'content-type': 'application/json' } });
    }
  }

  const folder = await folderFor(key);
  if (folder === 'offline') {
    return page(503, 'Temporarily unavailable',
      `<h1 style="font-size:28px">This website is temporarily unavailable</h1><p>Please check back soon.</p>` +
      `<p style="color:#585e69;font-size:15px">If this is your website, log in to your <a href="https://${SITE_DOMAIN}/account.html">Axencraft account</a> to bring it back online.</p>`);
  }
  if (!folder) {
    return page(404, 'Website not found',
      `<h1 style="font-size:28px">This website isn’t available</h1><p>There’s no live website at ${host.replace(/[<>&"]/g, '')} right now.</p>` +
      `<p><a href="https://${SITE_DOMAIN}">Visit Axencraft</a></p>`);
  }

  const address = { origin: `https://${host}`, pathname: url.pathname };
  if (url.pathname === '/robots.txt') return text('text/plain; charset=utf-8', `User-agent: *\nAllow: /\n\nSitemap: ${address.origin}/sitemap.xml\n`);
  if (url.pathname === '/sitemap.xml') {
    return text('application/xml', `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${
      PAGES[folder.split('-')[0]].map((p) => `  <url><loc>${address.origin}${p}</loc></url>`).join('\n')}\n</urlset>\n`);
  }

  let path = url.pathname;
  if (path === '/' || path === '') path = '/index.html';
  if (!/^\/[a-z0-9-]+\.(html|css)$/.test(path)) {
    url.pathname = '/templates/' + folder + '/404-not-a-page';
    return rewrite(url);
  }
  // Fill in the page's title and share preview. If anything is slow or missing, serve the page as it always was.
  if (path.endsWith('.html') && request.method === 'GET') {
    try {
      const [html, site] = await Promise.all([
        cachedFetch(shells, folder + path, `https://${SITE_DOMAIN}/templates/${folder}${path}`, false, 5 * 60 * 1000),
        cachedFetch(contents, key, `${FN}/site-data?${key}`, true, CACHE_MS),
      ]);
      if (html.includes('<title>Loading</title>') && site && !site.error) {
        return new Response(withHead(html, site, path.slice(1, -5), address), { headers: {
          'content-type': 'text/html; charset=utf-8', 'cache-control': 'public, max-age=0, must-revalidate',
          'x-content-type-options': 'nosniff', 'x-frame-options': 'SAMEORIGIN', 'referrer-policy': 'strict-origin-when-cross-origin',
        } });
      }
    } catch (_) { /* fall through */ }
  }
  url.pathname = '/templates/' + folder + path;
  return rewrite(url);
}
