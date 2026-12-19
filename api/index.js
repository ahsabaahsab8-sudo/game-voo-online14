const crypto = require('crypto');
const fs = require('fs');
const https = require('https');
const path = require('path');
const querystring = require('querystring');

const ROOT = process.cwd();
const TMP_STATE = '/tmp/gamevoo_state_v5.json';
const ADMIN_SECRET_SHA256 = '53a4d21305df2f42acf717df5aa5a2f51fe7105497db3a3dfcfda0067a5e13a8';
const APP_VERSION = '1.6.0';
const VIP_SRC_CACHE = new Map();

function e(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function slugify(s) {
  const out = String(s || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
  return out || 'item';
}

function normUrl(u) {
  return String(u || '').trim().replace(/[?#].*$/, '').replace(/\/+$/, '').toLowerCase();
}

function urlHash(u) {
  return crypto.createHash('md5').update(normUrl(u)).digest('hex');
}

function cleanText(s, maxLen = 2000) {
  let t = String(s || '')
    .replace(/<[^>]+>/g, '')
    .replace(/[ \t]+/g, ' ')
    .trim();
  if (t.length > maxLen) t = t.slice(0, maxLen).trim() + '…';
  return t;
}

function excerpt(s, n = 150) {
  const t = String(s || '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
  return t.length > n ? t.slice(0, n).trim() + '…' : t;
}

function fmtNum(n) {
  const v = Number(n || 0);
  if (v >= 1_000_000) return `${(v / 1_000_000).toFixed(1)}M`;
  if (v >= 1_000) return `${(v / 1_000).toFixed(1)}K`;
  return String(v);
}

function fmtDate(d) {
  const dt = new Date(d);
  if (Number.isNaN(dt.getTime())) return String(d || '').slice(0, 10);
  return dt.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

function assetUrl(p) {
  const s = String(p || '');
  if (/^(https?:)?\/\//i.test(s)) return s;
  return '/' + s.replace(/^\/+/, '');
}

let RAW_CATALOG_CACHE = null;
function loadCatalog() {
  if (RAW_CATALOG_CACHE) return RAW_CATALOG_CACHE;
  const raw = fs.readFileSync(path.join(ROOT, 'data', 'catalog.json'), 'utf8');
  RAW_CATALOG_CACHE = JSON.parse(raw);
  return RAW_CATALOG_CACHE;
}

let RAW_PREMIUM_CACHE = null;
function loadPremium() {
  if (RAW_PREMIUM_CACHE) return RAW_PREMIUM_CACHE;
  try {
    const raw = fs.readFileSync(path.join(ROOT, 'data', 'premium_games.json'), 'utf8');
    const parsed = JSON.parse(raw);
    RAW_PREMIUM_CACHE = {
      sections: Array.isArray(parsed.sections) ? parsed.sections : [],
      games: Array.isArray(parsed.games) ? parsed.games : [],
    };
  } catch (_) {
    RAW_PREMIUM_CACHE = { sections: [], games: [] };
  }
  return RAW_PREMIUM_CACHE;
}

function parseSeedContent() {
  const sc = fs.readFileSync(path.join(ROOT, 'includes', 'seed_content.php'), 'utf8');
  const pages = [];
  const pagePat = /\$pages\['([^']+)'\]\s*=\s*\['([^']+)',\s*<<<'HTML'\r?\n([\s\S]*?)\r?\nHTML,\s*1\];/g;
  let m;
  while ((m = pagePat.exec(sc)) !== null) {
    pages.push({ slug: m[1], title: m[2], content: m[3], footer: 1, sort: pages.length + 1, is_system: 1 });
  }
  const posts = [];
  const postPat = /\$posts\[\]\s*=\s*\[\s*'title'\s*=>\s*'((?:\\'|[^'])*)',\s*'excerpt'\s*=>\s*'((?:\\'|[^'])*)',\s*'image'\s*=>\s*'((?:\\'|[^'])*)',\s*'content'\s*=>\s*<<<'HTML'\r?\n([\s\S]*?)\r?\nHTML,\s*\];/g;
  while ((m = postPat.exec(sc)) !== null) {
    posts.push({
      title: m[1].replace(/\\'/g, "'"),
      excerpt: m[2].replace(/\\'/g, "'"),
      image: m[3].replace(/\\'/g, "'"),
      content: m[4],
    });
  }
  return { pages, posts };
}

function uniqueSlug(list, base, exceptId = 0) {
  const b = slugify(base);
  let s = b;
  let i = 2;
  const exists = (cand) => list.some((x) => x.slug === cand && Number(x.id) !== Number(exceptId));
  while (exists(s)) {
    s = `${b}-${i++}`;
  }
  return s;
}

function buildInitialState() {
  const adFrame = (k, w, h) => `<iframe src="/adframe?k=${k}&w=${w}&h=${h}" width="${w}" height="${h}" frameborder="0" scrolling="no" style="border:0;max-width:100%;display:block;margin:0 auto"></iframe>`;
  const AD_POP = '<script data-cfasync="false" src="https://afders.org/1/b6797cd89084df64b5fb5624be0a3069"></script>';
  const AD_SB = '<script data-cfasync="false" src="https://bicea.org/14/a69393b45389b9e4c41008fd7572fada"></script>';
  const AD_NAT = '<script async fetchpriority="high" data-cfasync="false" src="https://bicea.org/21/a011aef61ee352de5fb1e192e900e579"></script><div id="container-a011aef61ee352de5fb1e192e900e579"></div>';
  const AD_468 = adFrame('83ed6dcf2a5d4862894a1bfeea1aaee6', 468, 60);
  const AD_160_300 = adFrame('2f7f463b4a7c33f746d8ee23636b392f', 160, 300);
  const AD_320 = adFrame('7d4f467ffae40b52f39e8d0f38d22e03', 320, 50);
  const AD_728 = adFrame('8e9fa9591112c08622ff9c9f02c51bf5', 728, 90);
  const AD_160_600 = adFrame('67761f7d5913176ed7966b15ed470402', 160, 600);
  const AD_300 = adFrame('5b20850b69b8986bca22bd7f567bdfce', 300, 250);

  const settings = {
    site_name: 'Gamevoo Online',
    tagline: 'Play 41,600+ free online & mobile games instantly in your browser',
    contact_email: 'contact@example.com',
    accent: '#6842ff',
    accent2: '#8668ff',
    default_theme: 'dark',
    theme_toggle: '1',
    meta_title: 'Gamevoo Online — Play 41,600+ Free Online & Mobile HTML5 Games',
    meta_description: 'Play 41,600+ free online games, mobile games, and browser games instantly on Gamevoo Online (gamevoo.online). Action, Racing, Puzzle, 2 Player, 3D & Premium VIP games—no downloads required!',
    meta_keywords: 'gamevoo online, gamevoo, gamevoo games, gamevo online, online games, free online games, mobile games, browser games, html5 games, instant play games, no download games, free web games, unblocked browser games, car racing games, action games, shooting games, puzzle games, arcade games, 2 player games, multiplayer online games, 3d webgl games, casual games, girl games, boys games, simulator games, rpg games, horror games',
    footer_text: '',
    home_about: '<h2>Welcome to {site_name} — 41,600+ Free Online &amp; Mobile Games</h2><p>{site_name} (<strong>gamevoo.online</strong>) is your instant-play arcade where you can jump straight into <strong>41,600+ free online games</strong> and mobile HTML5 games right in your browser—no downloads, no installs, and smooth play across desktop, tablet, and mobile.</p><p>Explore 20 classic categories plus <strong>28 Premium VIP collections</strong> featuring Action, Car Racing, Puzzles, Shooting, Simulators, RPG, Horror, Strategy, 2 Player, and .io games—updated and rotated every 15 minutes so there is always something fresh to play.</p>',
    per_page: '48',
    blog_per_page: '10',
    home_posts: '6',
    gm_publisher: '',
    gp_sid: '',
    logo: '',
    favicon: '',
    ads_enabled: process.env.ADS_ENABLED || '1',
    ad_mode: process.env.AD_MODE || 'adsterra_first',
    ad_show_label: '1',
    no_ads_on_game: process.env.NO_ADS_ON_GAME || '0',
    adsterra_enabled: process.env.ADSTERRA_ENABLED || '1',
    adsterra_popunder: process.env.ADSTERRA_POPUNDER || AD_POP,
    adsterra_popunder_pos: 'body',
    adsterra_socialbar: process.env.ADSTERRA_SOCIALBAR || AD_SB,
    adsterra_smartlink: process.env.ADSTERRA_SMARTLINK || 'https://arwf.org/4/02b18dadd3fbe9c9b7874ade12338e59',
    adsterra_smartlink_2: process.env.ADSTERRA_SMARTLINK_2 || '',
    adsterra_smartlink_3: process.env.ADSTERRA_SMARTLINK_3 || '',
    adsterra_smartlink_interval: process.env.ADSTERRA_SMARTLINK_INTERVAL || '30',
    adsterra_default_wide: process.env.ADSTERRA_DEFAULT_WIDE || AD_468,
    adsterra_default_side: process.env.ADSTERRA_DEFAULT_SIDE || AD_160_300,
    adsterra_sticky_bottom: process.env.ADSTERRA_STICKY_BOTTOM || AD_320,
    adsterra_home: AD_468,
    adsterra_home_mid: AD_320,
    adsterra_home_cat: AD_468,
    adsterra_home_cat_1: AD_468,
    adsterra_home_cat_2: AD_320,
    adsterra_home_cat_3: AD_468,
    adsterra_home_cat_4: AD_320,
    adsterra_home_bottom: `<div style="display:flex;gap:12px;justify-content:center;flex-wrap:wrap;align-items:center"><div>${AD_300}</div><div>${AD_728}</div></div>`,
    adsterra_rail_top: AD_160_600,
    adsterra_rail_bottom: AD_160_300,
    adsterra_game_below: AD_NAT,
    adsterra_game_related: AD_468,
    adsterra_game_side: AD_300,
    adsterra_game_side_bottom: `<div style="display:flex;gap:8px;justify-content:center;flex-wrap:wrap"><div>${AD_160_600}</div><div>${AD_160_300}</div></div>`,
    adsterra_article: AD_NAT,
    adsterra_blog_list: AD_NAT,
    adsterra_page_top: AD_NAT,
    adsterra_page_bottom: AD_468,
    adsense_enabled: '0',
    adsense_pub_id: '',
    adsense_auto_ads: '0',
    body_end_code: '',
  };

  const catalog = loadCatalog();
  const seeded = catalog;
  const categories = [];
  const games = [];
  const usedSlugs = new Set();
  const usedHashes = new Set();
  const now = Date.now();

  function fastSlug(base) {
    const b = slugify(base);
    let s = b;
    let i = 2;
    while (usedSlugs.has(s)) {
      s = `${b}-${i++}`;
    }
    usedSlugs.add(s);
    return s;
  }

  function getOrCreateCat(name) {
    const clean = String(name || '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim().slice(0, 60) || 'Arcade';
    let found = categories.find((c) => c.name === clean);
    if (found) return found;
    found = {
      id: categories.length + 1,
      name: clean,
      slug: uniqueSlug(categories, clean),
      description: '',
    };
    categories.push(found);
    return found;
  }

  seeded.forEach((g, idx) => {
    const title = cleanText(g.t, 120);
    const u = String(g.u || '').trim();
    const thumb = String(g.i || '').trim();
    if (!title || !u || !thumb) return;
    const h = urlHash(u);
    if (usedHashes.has(h)) return;
    usedHashes.add(h);
    const cat = getOrCreateCat(g.c || 'Arcade');
    games.push({
      id: games.length + 1,
      title,
      slug: fastSlug(title),
      description: cleanText(g.d || '', 4000),
      thumb,
      banner: '',
      url: u,
      url_hash: h,
      category_id: cat.id,
      plays: ((idx * 137 + 42) % 980) + 25,
      featured: idx < 12 ? 1 : 0,
      status: 1,
      is_premium: 0,
      premium_sections: [],
      created_at: new Date(now - ((idx % 14) * 86400 + idx * 1020) * 1000).toISOString(),
    });
  });

  const premData = loadPremium();
  const premSectionMap = new Map();
  const premiumSections = premData.sections.map((s) => {
    const item = {
      slug: String(s.slug || slugify(s.title)),
      title: String(s.title || 'Premium'),
      appCategory: String(s.appCategory || 'Arcade'),
      count: 0,
    };
    premSectionMap.set(item.title, item);
    return item;
  });

  premData.games.forEach((g, idx) => {
    const title = cleanText(g.title, 120);
    const u = String(g.url || '').trim();
    const thumb = String(g.thumb || '').trim();
    if (!title || !u || !thumb) return;
    const h = urlHash(u);
    if (usedHashes.has(h)) return;
    usedHashes.add(h);
    const cat = getOrCreateCat(g.category || 'Arcade');
    const secTitles = Array.isArray(g.sections) && g.sections.length
      ? g.sections.map((s) => String(s))
      : ['Casual'];
    secTitles.forEach((stTitle) => {
      const targetSec = premSectionMap.get(stTitle);
      if (targetSec) targetSec.count += 1;
    });
    games.push({
      id: games.length + 1,
      title,
      slug: fastSlug(g.slug ? String(g.slug).replace(/^playhop-/, '') : title),
      description: cleanText(g.description || '', 4000),
      thumb,
      banner: '',
      url: u,
      url_hash: h,
      category_id: cat.id,
      plays: Number(g.plays || ((idx * 137 + 120) % 9500) + 120),
      featured: idx < 8 ? 1 : 0,
      status: 1,
      is_premium: 1,
      premium_sections: secTitles,
      created_at: new Date(now - ((idx % 10) * 86400 + idx * 60) * 1000).toISOString(),
    });
  });

  const { pages: rawPages, posts: rawPosts } = parseSeedContent();
  const pages = rawPages.map((p, i) => ({ id: i + 1, ...p }));
  const posts = [];
  rawPosts.forEach((p, idx) => {
    posts.push({
      id: idx + 1,
      title: p.title,
      slug: uniqueSlug(posts, p.title),
      excerpt: p.excerpt,
      content: p.content,
      image: p.image,
      status: 1,
      created_at: new Date(now - (idx + 1) * 2 * 86400 * 1000).toISOString(),
    });
  });

  let headTxt = '';
  let adsTxt = '';
  try { headTxt = fs.readFileSync(path.join(ROOT, 'head.txt'), 'utf8'); } catch (_) { }
  try { adsTxt = fs.readFileSync(path.join(ROOT, 'ads.txt'), 'utf8'); } catch (_) { }

  return {
    settings,
    categories,
    premiumSections,
    games,
    posts,
    pages,
    messages: [],
    fetched: [],
    headTxt,
    adsTxt,
    nextIds: {
      cat: categories.length + 1,
      game: games.length + 1,
      post: posts.length + 1,
      page: pages.length + 1,
      msg: 1,
    },
  };
}

let MEM_STATE = null;
function getState() {
  if (MEM_STATE && Array.isArray(MEM_STATE.premiumSections)) return MEM_STATE;
  try {
    if (fs.existsSync(TMP_STATE)) {
      const parsed = JSON.parse(fs.readFileSync(TMP_STATE, 'utf8'));
      if (parsed && Array.isArray(parsed.premiumSections)) {
        MEM_STATE = parsed;
        return MEM_STATE;
      }
    }
  } catch (_) { }
  MEM_STATE = buildInitialState();
  saveState(MEM_STATE);
  return MEM_STATE;
}

function saveState(st) {
  MEM_STATE = st;
  try {
    fs.writeFileSync(TMP_STATE, JSON.stringify(st));
  } catch (_) { }
}

function getSet(st, k, d = '') {
  const v = st.settings[k];
  if (v !== undefined && v !== '') return String(v);
  if (/^adsterra_/i.test(k)) {
    const ev = process.env[k.toUpperCase()];
    if (ev !== undefined && ev !== '') return String(ev);
  }
  return String(d);
}

function fillTokens(htmlStr, st, baseUrl) {
  return String(htmlStr || '')
    .replace(/\{site_name\}/g, e(getSet(st, 'site_name', 'Gamevoo Online')))
    .replace(/\{site_url\}/g, e(baseUrl))
    .replace(/\{email\}/g, e(getSet(st, 'contact_email', 'contact@example.com')))
    .replace(/\{year\}/g, String(new Date().getFullYear()));
}

function frameSrc(g, st) {
  let u = g.url;
  const pub = getSet(st, 'gm_publisher').trim();
  if (pub && /gamemonetize\.com/i.test(u) && !/publisherid=/i.test(u)) {
    u += (u.includes('?') ? '&' : '?') + 'publisherid=' + encodeURIComponent(pub);
  }
  const sid = getSet(st, 'gp_sid').trim();
  if (sid && /gamepix\.com/i.test(u)) {
    if (/[?&]sid=/.test(u)) {
      u = u.replace(/([?&]sid=)[^&]*/i, '$1' + encodeURIComponent(sid));
    } else {
      u += (u.includes('?') ? '&' : '?') + 'sid=' + encodeURIComponent(sid);
    }
  }
  return u;
}

function vipAppId(g) {
  if (!g || !g.is_premium) return 0;
  if (g.vip_id) return Number(g.vip_id) || 0;
  const m = /-(\d+)$/.exec(String(g.url || '').trim());
  return m ? parseInt(m[1], 10) || 0 : 0;
}

function buildVipIframeUrl(rawUrl, appId, originUrl = 'https://www.gamevoo.online', deviceType = 'desktop') {
  const cleanOrigin = String(originUrl || 'https://www.gamevoo.online').replace(/\/+$/, '');
  const sep = rawUrl.includes('?') ? '&' : '?';
  return `${rawUrl}${sep}sdk=${encodeURIComponent('/sdk/_/v2.js')}#origin=${encodeURIComponent(cleanOrigin)}&app-id=${appId}&device-type=${deviceType}`;
}

function resolveVipFrameUrl(appId) {
  const idNum = Number(appId) || 0;
  if (!idNum) return Promise.resolve('');
  if (VIP_SRC_CACHE.has(idNum)) return Promise.resolve(VIP_SRC_CACHE.get(idNum));
  return new Promise((resolve) => {
    const payload = JSON.stringify({ appID: idNum, format: 'app' });
    const req = https.request(
      {
        hostname: 'playhop.com',
        port: 443,
        path: '/api/catalogue/v2/get_game?lang=en',
        method: 'POST',
        family: 4,
        timeout: 2600,
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(payload),
          Origin: 'https://playhop.com',
          Referer: 'https://playhop.com/',
        },
      },
      (r) => {
        let raw = '';
        r.on('data', (c) => {
          raw += c;
          if (raw.length > 500000) req.destroy();
        });
        r.on('end', () => {
          try {
            const j = JSON.parse(raw);
            const u = j && j.game && typeof j.game.url === 'string' ? j.game.url.trim() : '';
            if (/^https:\/\//i.test(u)) {
              if (VIP_SRC_CACHE.size > 4000) VIP_SRC_CACHE.clear();
              VIP_SRC_CACHE.set(idNum, u);
              return resolve(u);
            }
          } catch (_) { }
          resolve('');
        });
      }
    );
    req.on('timeout', () => {
      req.destroy();
      resolve('');
    });
    req.on('error', () => resolve(''));
    req.write(payload);
    req.end();
  });
}

function catIcon(name) {
  const map = {
    Action: '⚔️', Puzzles: '🧩', Adventure: '🗺️', Sports: '🏅', Hypercasual: '🎯',
    Shooting: '🔫', Racing: '🏎️', Girls: '👑', Fighting: '🥊', Cooking: '🍳',
    Soccer: '⚽', Clicker: '👆', Boys: '🚀', Arcade: '🕹️', Multiplayer: '👥',
    Strategy: '♟️', '.IO': '🌐', '2 Player': '🎮', '3D': '🧊', Bejeweled: '💎',
  };
  return map[name] || '🎮';
}

const ROTATE_MS = 15 * 60 * 1000;
const SITEMAP_CHUNK = 10000;

function currentRotationBucket(now = Date.now()) {
  return Math.floor(now / ROTATE_MS);
}

function gcd(a, b) {
  while (b) {
    const t = a % b;
    a = b;
    b = t;
  }
  return a;
}

function pickStride(n, bucket, salt = 0) {
  if (n <= 2) return 1;
  const primes = [1031, 1601, 2311, 3571, 4999, 6133, 7919, 9733, 11927, 13499];
  let step = primes[((bucket >>> 0) + salt) % primes.length] % n;
  if (step < 1) step = 1;
  while (gcd(step, n) !== 1) step = (step + 1) % n || 1;
  return step;
}

function rotationStart(n, bucket, salt = 0) {
  if (n <= 1) return 0;
  return (Math.imul((bucket >>> 0) + 1, 2654435761 ^ (salt * 1597334677)) >>> 0) % n;
}

function rotatingSlice(arr, count, bucket, salt = 0) {
  const n = arr.length;
  if (!n || count <= 0) return [];
  const take = Math.min(count, n);
  const step = pickStride(n, bucket, salt);
  const start = rotationStart(n, bucket, salt);
  const out = new Array(take);
  for (let i = 0; i < take; i++) {
    out[i] = arr[(start + i * step) % n];
  }
  return out;
}

function mixedRotatingSlice(baseArr, premArr, count, bucket, salt = 0) {
  const premTarget = premArr.length ? Math.min(premArr.length, Math.floor(count / 2)) : 0;
  const baseTarget = Math.min(baseArr.length, count - premTarget);
  const pSlice = rotatingSlice(premArr, premTarget, bucket, salt + 101);
  const bSlice = rotatingSlice(baseArr, baseTarget, bucket, salt + 211);
  const out = [];
  const maxL = Math.max(bSlice.length, pSlice.length);
  for (let i = 0; i < maxL; i++) {
    if (i < bSlice.length) out.push(bSlice[i]);
    if (i < pSlice.length) out.push(pSlice[i]);
  }
  if (out.length < count) {
    const need = count - out.length;
    const extraSource = baseArr.length >= premArr.length ? baseArr : premArr;
    const extra = rotatingSlice(extraSource, need + out.length, bucket, salt + 307);
    const seen = new Set(out.map((x) => x.id));
    for (let i = 0; i < extra.length && out.length < count; i++) {
      if (!seen.has(extra[i].id)) {
        seen.add(extra[i].id);
        out.push(extra[i]);
      }
    }
  }
  return out.slice(0, count);
}

function premSecIcon(title) {
  const map = {
    'For boys': '🚀', Simulators: '🎛️', Action: '⚔️', Puzzles: '🧩',
    Sports: '🏅', Racing: '🏎️', Economy: '💼', 'Two players': '👥',
    Horror: '👻', Quiz: '❓', Casual: '🎯', RPG: '🛡️',
    Arcade: '🕹️', Midcore: '🔥', Adventure: '🗺️', 'For kids': '🧸',
    'For girls': '👑', Strategy: '♟️', Card: '🃏', Board: '🎲',
    '.io Games': '🌐', Novels: '📖', 'Match 3': '💎', 'Bubble shooters': '🫧',
    Educational: '🎓', New: '✨', Popular: '🌟', 'For babies': '🍼',
  };
  return map[title] || '⭐';
}

function gameCard(g, badge = '') {
  let bStr = typeof badge === 'string' ? badge : '';
  if (!bStr && g.is_premium) bStr = 'VIP';
  const bCls = bStr === 'Top rated' ? 'top' : bStr === 'VIP' ? 'vip' : bStr.toLowerCase();
  const bHtml = bStr
    ? `<span class="eg-badge eg-badge-${bCls}">${e(bStr)}</span>`
    : '';
  return (
    `<a class="card" href="/game/${e(g.slug)}" data-slug="${e(g.slug)}" data-title="${e(g.title)}" data-thumb="${e(assetUrl(g.thumb))}">` +
    `<span class="card-img"><img loading="lazy" decoding="async" width="512" height="288" src="${e(assetUrl(g.thumb))}" alt="${e(g.title)}">${bHtml}<span class="card-shade"></span><span class="card-title">${e(g.title)}</span><span class="card-play">&#9654;</span></span>` +
    `</a>`
  );
}

function gameGrid(games, cls = '', badge = '') {
  return `<div class="grid ${cls}">${games.map((g, i) => gameCard(g, typeof badge === 'function' ? badge(g, i) : badge)).join('')}</div>`;
}

function pagination(page, pages, base) {
  if (pages <= 1) return '';
  const sep = base.includes('?') ? '&' : '?';
  const purl = (n) => (n <= 1 ? base : `${base}${sep}page=${n}`);
  const out = ['<nav class="pager" aria-label="Pagination">'];
  if (page > 1) out.push(`<a href="${e(purl(page - 1))}" rel="prev">&laquo; Prev</a>`);
  const frm = Math.max(1, page - 2);
  const to = Math.min(pages, page + 2);
  if (frm > 1) out.push(`<a href="${e(purl(1))}">1</a>${frm > 2 ? '<span>…</span>' : ''}`);
  for (let i = frm; i <= to; i++) {
    out.push(i === page ? `<b>${i}</b>` : `<a href="${e(purl(i))}">${i}</a>`);
  }
  if (to < pages) out.push(`${to < pages - 1 ? '<span>…</span>' : ''}<a href="${e(purl(pages))}">${pages}</a>`);
  if (page < pages) out.push(`<a href="${e(purl(page + 1))}" rel="next">Next &raquo;</a>`);
  out.push('</nav>');
  return out.join('');
}

function renderAd(st, slot, isGame = false) {
  if (getSet(st, 'ads_enabled', '0') !== '1') return '';
  if (isGame && getSet(st, 'no_ads_on_game', '0') === '1') return '';
  const mode = getSet(st, 'ad_mode', 'adsterra_first');
  const asOn = getSet(st, 'adsterra_enabled', '0') === '1' && mode !== 'adsense_only';
  const gaOn = getSet(st, 'adsense_enabled', '0') === '1' && mode !== 'adsterra_only';
  let asCode = asOn ? getSet(st, `adsterra_${slot}`).trim() : '';
  if (asOn && !asCode) {
    const isSide = slot === 'game_side' || slot === 'game_side_bottom';
    asCode = getSet(st, isSide ? 'adsterra_default_side' : 'adsterra_default_wide').trim();
  }
  const gaCode = gaOn ? getSet(st, `adsense_${slot}`).trim() : '';
  const custom = getSet(st, `ad_${slot}`).trim();
  const parts = [];
  if (mode === 'adsterra_only') { if (asCode) parts.push(asCode); }
  else if (mode === 'adsense_only') { if (gaCode) parts.push(gaCode); }
  else if (mode === 'both_adsterra_first') { if (asCode) parts.push(asCode); if (gaCode) parts.push(gaCode); }
  else if (mode === 'both_adsense_first') { if (gaCode) parts.push(gaCode); if (asCode) parts.push(asCode); }
  else if (mode === 'adsense_first') { if (gaCode) parts.push(gaCode); else if (asCode) parts.push(asCode); }
  else { if (asCode) parts.push(asCode); else if (gaCode) parts.push(gaCode); }
  if (custom) parts.push(custom);
  const c = parts.join('\n').trim();
  if (!c) return '';
  const lbl = getSet(st, 'ad_show_label', '1') === '1' ? '<span class="gv-spot-lbl">Sponsored</span>' : '';
  return `<div class="gv-spot gv-spot-${e(slot)}">${lbl}${c}</div>`;
}

function navCategories(st) {
  const counts = new Map();
  for (let i = 0; i < st.games.length; i++) {
    const g = st.games[i];
    if (g.status === 1) counts.set(g.category_id, (counts.get(g.category_id) || 0) + 1);
  }
  return st.categories
    .map((c) => ({ ...c, n: counts.get(c.id) || 0 }))
    .filter((c) => c.n > 0)
    .sort((a, b) => a.name.localeCompare(b.name));
}

function renderLayout(st, content, title = '', query = '', baseUrl = '/', isGame = false, seo = {}) {
  const site = getSet(st, 'site_name', 'Gamevoo Online');
  const accent = getSet(st, 'accent', '#6842ff');
  const accent2 = getSet(st, 'accent2', '#8668ff');
  const defTheme = getSet(st, 'default_theme', 'dark') === 'light' ? 'light' : 'dark';
  const showToggle = getSet(st, 'theme_toggle', '1') !== '0';
  const logo = getSet(st, 'logo');
  const fav = getSet(st, 'favicon') || 'assets/img/favicon.svg';
  const cats = navCategories(st);
  const fpages = st.pages.filter((p) => p.footer).sort((a, b) => (a.sort - b.sort) || (a.id - b.id));
  const t = title || getSet(st, 'meta_title', site);
  const metaDesc = seo.description || getSet(st, 'meta_description');
  const metaKw = getSet(st, 'meta_keywords');
  const canonicalUrl = seo.canonical || baseUrl;
  const ogImg = seo.image || (baseUrl.replace(/\/$/, '') + '/assets/img/post-1.jpg');
  const ogType = seo.type || 'website';
  const robotsMeta = seo.noindex ? 'noindex, follow' : 'index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1';
  const ldScripts = Array.isArray(seo.jsonLd)
    ? seo.jsonLd.map((obj) => `<script type="application/ld+json">${JSON.stringify(obj).replace(/<\//g, '<\\/')}</script>`).join('\n')
    : '';
  let totalGames = 0;
  let premGamesCount = 0;
  for (let i = 0; i < st.games.length; i++) {
    const g = st.games[i];
    if (g.status === 1) {
      totalGames++;
      if (g.is_premium) premGamesCount++;
    }
  }

  const sideCats = cats
    .map(
      (c) =>
        `<a class="side-link" href="/category/${e(c.slug)}" title="${e(c.name)} Games">` +
        `<span class="side-ico">${catIcon(c.name)}</span>` +
        `<span class="side-lbl">${e(c.name)}</span>` +
        `<span class="side-cnt">${c.n}</span></a>`
    )
    .join('');
  const footCats = cats.slice(0, 10).map((c) => `<a href="/category/${e(c.slug)}">${e(c.name)}</a>`).join('');
  const footPages = fpages.map((p) => `<a href="/${e(p.slug)}">${e(p.title)}</a>`).join('');

  const brandHtml = logo
    ? `<img src="${e(assetUrl(logo))}" alt="${e(site)}" class="logo-img">`
    : `<img src="${e(assetUrl(fav))}" alt="" width="34" height="34" class="brand-icon"><span class="brand-text">${e(site)}</span>`;
  const footBrand = logo
    ? `<img src="${e(assetUrl(logo))}" alt="${e(site)}" class="logo-img">`
    : `<span class="brand-foot-wrap"><img src="${e(assetUrl(fav))}" alt="" width="28" height="28" class="brand-icon"><b>${e(site)}</b></span>`;
  const toggleScript = showToggle
    ? `<script>try{var t=localStorage.getItem('gv_theme_v2');if(t==='light'||t==='dark')document.documentElement.setAttribute('data-theme',t)}catch(e){}</script>`
    : '';
  const toggleBtn = showToggle
    ? `<button class="icon-btn" id="themeBtn" type="button" aria-label="Toggle light/dark theme" title="Toggle theme">&#9728;</button>`
    : '';
  const adHdr = renderAd(st, 'header', isGame);
  const adFtr = renderAd(st, 'footer', isGame);

  let headExtra = st.headTxt || '';
  let bodyEnd = '';
  if (getSet(st, 'ads_enabled', '0') === '1' && !(isGame && getSet(st, 'no_ads_on_game', '0') === '1')) {
    if (getSet(st, 'adsterra_enabled', '0') === '1' && getSet(st, 'ad_mode', 'adsterra_first') !== 'adsense_only') {
      if (getSet(st, 'adsterra_popunder_pos', 'body') === 'head') headExtra += '\n' + getSet(st, 'adsterra_popunder');
      else bodyEnd += getSet(st, 'adsterra_popunder') + '\n';
      bodyEnd += getSet(st, 'adsterra_socialbar') + '\n';
      const slList = [
        getSet(st, 'adsterra_smartlink').trim(),
        getSet(st, 'adsterra_smartlink_2').trim(),
        getSet(st, 'adsterra_smartlink_3').trim(),
      ].filter((u) => u && /^https?:\/\//i.test(u));
      if (slList.length) {
        const sec = Math.max(5, Math.min(600, parseInt(getSet(st, 'adsterra_smartlink_interval', '30'), 10) || 30));
        bodyEnd += `<script>(function(){var urls=${JSON.stringify(slList)},ms=${sec * 1000},k="gvo_sl_ts",ki="gvo_sl_i";function go(e){if(e&&e.target&&e.target.closest&&e.target.closest(".no-pop,input,textarea,select"))return;var now=Date.now(),last=0,idx=0;try{last=parseInt(sessionStorage.getItem(k)||"0",10)||0;idx=parseInt(sessionStorage.getItem(ki)||"0",10)||0}catch(_){}if(now-last>=ms){var u=urls[idx%urls.length];try{sessionStorage.setItem(k,String(now));sessionStorage.setItem(ki,String(idx+1))}catch(_){}window.open(u,"_blank","noopener,noreferrer")}}document.addEventListener("click",go,true);})();</script>\n`;
        bodyEnd += `<div class="sb-backdrop no-pop" id="sbModal" hidden><div class="sb-modal" role="dialog" aria-modal="true" aria-labelledby="sbTitle"><div class="sb-head"><div class="sb-title-row"><span class="sb-ico">&#10003;</span><div><h3 id="sbTitle">Sponsored Break</h3><p>${e(site)} stays 100% free with non-intrusive ads.</p></div></div><button type="button" class="sb-close" id="sbClose" aria-label="Close">&times;</button></div><div class="sb-body"><span class="sb-lbl">Advertisement</span><div class="sb-slot" id="sbSlot"></div></div><div class="sb-foot"><a class="sb-btn-offer" id="sbOfferBtn" href="${e(slList[0])}" target="_blank" rel="noopener noreferrer">Sponsored Offer &#8599;</a><button type="button" class="sb-btn-continue" id="sbContinue">Continue Playing</button></div></div></div>\n`;
        bodyEnd += `<script>(function(){var m=document.getElementById("sbModal"),slot=document.getElementById("sbSlot"),offer=document.getElementById("sbOfferBtn"),c1=document.getElementById("sbClose"),c2=document.getElementById("sbContinue"),urls=${JSON.stringify(slList)},ms=${sec * 1000},idx=0,autoT=null,cdT=null;if(!m||!slot)return;function hide(){if(autoT){clearTimeout(autoT);autoT=null}if(cdT){clearInterval(cdT);cdT=null}m.hidden=true;slot.innerHTML=""}function show(){if(document.getElementById("gameFrame"))return;if(!m.hidden)return;if(offer&&urls.length){offer.href=urls[idx%urls.length];idx++}slot.innerHTML='<iframe src="/adframe?k=5b20850b69b8986bca22bd7f567bdfce&w=300&h=250" width="300" height="250" frameborder="0" scrolling="no" style="border:0;max-width:100%;display:block;margin:0 auto"></iframe>';m.hidden=false;var left=5;if(c2)c2.textContent="Continue Playing ("+left+"s)";cdT=setInterval(function(){left--;if(left>0&&c2)c2.textContent="Continue Playing ("+left+"s)";else if(cdT){clearInterval(cdT);cdT=null}},1000);autoT=setTimeout(hide,5000)}if(c1)c1.addEventListener("click",hide);if(c2)c2.addEventListener("click",hide);m.addEventListener("click",function(e){if(e.target===m)hide()});setInterval(show,ms);})();</script>\n`;
      }
      const sticky = getSet(st, 'adsterra_sticky_bottom').trim();
      if (sticky) {
        bodyEnd += `<div class="ad-sticky" id="adSticky" style="position:fixed;bottom:0;left:0;right:0;z-index:90;background:var(--bg2);border-top:1px solid var(--line);padding:6px 36px 6px 8px;text-align:center"><button type="button" onclick="this.parentNode.remove()" style="position:absolute;right:8px;top:6px;border:0;background:transparent;color:var(--muted);font-size:18px;cursor:pointer" aria-label="Close ad">&times;</button>${sticky}</div>\n`;
      }
    }
    bodyEnd += getSet(st, 'body_end_code');
  }

  const rightRailAds = !isGame
    ? `<aside class="eg-right-ads" aria-label="Sponsored">` +
      renderAd(st, 'rail_top', false) +
      renderAd(st, 'rail_bottom', false) +
      `</aside>`
    : '';

  return `<!DOCTYPE html>
<html lang="en" data-theme="${e(defTheme)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${e(t)}</title>
<meta name="description" content="${e(metaDesc)}">
${metaKw ? `<meta name="keywords" content="${e(metaKw)}">` : ''}
<meta name="robots" content="${robotsMeta}">
<meta name="msvalidate.01" content="C2946348E208329769E9836E6B15E6AD">
<link rel="canonical" href="${e(canonicalUrl)}">
<meta property="og:type" content="${e(ogType)}">
<meta property="og:site_name" content="${e(site)}">
<meta property="og:title" content="${e(t)}">
<meta property="og:description" content="${e(metaDesc)}">
<meta property="og:url" content="${e(canonicalUrl)}">
<meta property="og:image" content="${e(ogImg)}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${e(t)}">
<meta name="twitter:description" content="${e(metaDesc)}">
<meta name="twitter:image" content="${e(ogImg)}">
<link rel="icon" href="${e(assetUrl(fav))}">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Nunito:wght@600;700;800;900&display=swap" rel="stylesheet">
${toggleScript}
<style>:root{--accent:${e(accent)};--accent2:${e(accent2)}}</style>
<link rel="stylesheet" href="/assets/css/style.css?v=${APP_VERSION}">
${ldScripts}
${headExtra}
</head>
<body class="eg-body">
<header class="site-header">
  <div class="bar">
    <div class="bar-left">
      <button class="icon-btn menu-btn" id="menuBtn" type="button" aria-label="Toggle Sidebar" aria-expanded="true">&#9776;</button>
      <a class="brand" href="/" aria-label="${e(site)}">${brandHtml}</a>
    </div>
    <form class="search" action="/search" method="get" role="search">
      <input type="search" name="q" value="${e(query)}" placeholder="Search ${totalGames.toLocaleString()} games..." aria-label="Search games" autocomplete="off" maxlength="60">
      <button type="submit" aria-label="Search">&#128269;</button>
    </form>
    <div class="bar-right">
      <button class="icon-btn" id="randomGameBtn" type="button" aria-label="Random Game" title="Play a Random Game">&#127922;</button>
      <button class="icon-btn fav-btn" id="button-favorites" type="button" aria-label="Favorites and Recently Played" title="Favorites &amp; Recent">
        <span>&#10084;</span><span class="fav-badge" id="favCountBadge" hidden>0</span>
      </button>
      ${toggleBtn}
    </div>
  </div>
</header>
<aside class="eg-sidebar" id="mainNav" aria-label="Primary Navigation">
  <div class="eg-sidebar-inner">
    <div class="side-group">
      <a class="side-link" href="/"><span class="side-ico">&#127968;</span><span class="side-lbl">Home</span></a>
      <a class="side-link" href="/premium"><span class="side-ico">&#11088;</span><span class="side-lbl">Premium</span><span class="side-cnt">${premGamesCount}</span></a>
      <button class="side-link side-btn" type="button" id="sideRecentBtn"><span class="side-ico">&#128337;</span><span class="side-lbl">Recently played</span></button>
      <a class="side-link" href="/new"><span class="side-ico">&#10024;</span><span class="side-lbl">New</span></a>
      <a class="side-link" href="/popular"><span class="side-ico">&#128293;</span><span class="side-lbl">Hot</span></a>
      <a class="side-link" href="/games"><span class="side-ico">&#128200;</span><span class="side-lbl">Trending</span><span class="side-cnt">${totalGames}</span></a>
    </div>
    <div class="side-sep"></div>
    <div class="side-group side-cats">
      ${sideCats}
    </div>
    <div class="side-sep"></div>
    <div class="side-group side-bottom">
      <a class="side-contact-btn" href="/contact-us"><span>&#9993;</span><span class="side-lbl">Contact us</span></a>
      <a class="side-mini-link" href="/blog"><span class="side-lbl">Blog &amp; Guides</span></a>
      <a class="side-mini-link" href="/privacy-policy"><span class="side-lbl">Privacy policy</span></a>
      <div class="side-copy side-lbl">&copy; ${new Date().getFullYear()} ${e(site)}</div>
    </div>
  </div>
</aside>
<div class="eg-shell" id="layoutMain">
  ${adHdr ? `<div class="wrap top-ad">${adHdr}</div>` : ''}
  <div class="wrap ${rightRailAds ? 'eg-with-rail' : ''}">
    <main class="main">${content}</main>
    ${rightRailAds}
  </div>
  ${adFtr ? `<div class="wrap bot-ad">${adFtr}</div>` : ''}
  <footer class="site-footer">
    <div class="wrap foot-grid">
      <div>
        <div class="brand-foot">${footBrand}</div>
        <p class="muted">${e(getSet(st, 'tagline'))}</p>
      </div>
      <div><h4>Categories</h4>${footCats}</div>
      <div><h4>Explore</h4><a href="/games">All ${totalGames.toLocaleString()} Games</a><a href="/premium">Premium VIP (${premGamesCount.toLocaleString()})</a><a href="/popular">Hot Games</a><a href="/new">New Games</a><a href="/blog">Blog</a><a href="/sitemap.xml">Sitemap</a></div>
      <div><h4>Information</h4>${footPages}</div>
    </div>
    <div class="wrap copy">&copy; ${new Date().getFullYear()} ${e(site)}. All rights reserved. Game titles and images belong to their respective owners.</div>
  </footer>
</div>
<div class="fav-backdrop" id="favBackdrop" hidden></div>
<aside class="fav-drawer" id="panel-favorites" aria-label="Favorites and Recently Played" hidden>
  <div class="fav-head">
    <h3>&#10084; My Games</h3>
    <button type="button" class="icon-btn" id="closeFavorites" aria-label="Close">&times;</button>
  </div>
  <div class="fav-tabs">
    <button type="button" class="fav-tab active" data-tab="fav">Favorites</button>
    <button type="button" class="fav-tab" data-tab="recent">Recently Played</button>
  </div>
  <div class="fav-list" id="favDrawerList"></div>
</aside>
<button type="button" class="back-to-top" id="backToTop" aria-label="Back to top" hidden>&#8593;</button>
<script src="/assets/js/app.js?v=${APP_VERSION}" defer></script>
${bodyEnd}
</body>
</html>`;
}

function renderHome(st, baseUrl) {
  const perPage = Math.max(8, Math.min(60, parseInt(getSet(st, 'per_page', '48'), 10) || 48));
  const homePosts = Math.max(0, Math.min(20, parseInt(getSet(st, 'home_posts', '6'), 10) || 6));
  const bucket = currentRotationBucket();

  const pubGames = [];
  const baseGames = [];
  const premGames = [];
  const byCat = new Map();
  for (let i = 0; i < st.games.length; i++) {
    const g = st.games[i];
    if (g.status !== 1) continue;
    pubGames.push(g);
    if (g.is_premium) premGames.push(g);
    else baseGames.push(g);
    let arr = byCat.get(g.category_id);
    if (!arr) {
      arr = [];
      byCat.set(g.category_id, arr);
    }
    arr.push(g);
  }

  // Build rotating pools across all 41,600+ games (refreshed every 15 minutes)
  const heroGames = mixedRotatingSlice(baseGames, premGames, 7, bucket, 1);
  const featured = mixedRotatingSlice(baseGames, premGames, 8, bucket, 3);
  const topPool = [...pubGames].sort((a, b) => b.plays - a.plays || b.id - a.id).slice(0, 1500);
  const popular = rotatingSlice(topPool, 12, bucket, 2);
  const latestPool = [...pubGames].sort((a, b) => b.created_at.localeCompare(a.created_at) || b.id - a.id).slice(0, 1800);
  const latestShow = rotatingSlice(latestPool, Math.min(18, perPage), bucket, 4);
  const premShowcase = rotatingSlice(premGames, 12, bucket, 5);
  const exploreSlice = rotatingSlice(pubGames, 24, bucket, 7);

  const cats = navCategories(st);
  const byCount = [...cats].sort((a, b) => b.n - a.n || a.name.localeCompare(b.name));
  const premSecs = Array.isArray(st.premiumSections) ? st.premiumSections : [];
  const premPills = premSecs
    .slice(0, 12)
    .map((s) => `<a class="prem-chip" href="/premium/${e(s.slug)}"><span>${premSecIcon(s.title)}</span><span>${e(s.title)}</span><small>${Number(s.count || 0).toLocaleString()}</small></a>`)
    .join('');

  const heroCards = heroGames
    .slice(0, 7)
    .map((g, i) => {
      const big = i === 0 || i === 5 ? ' big' : '';
      const fp = i === 0 ? 'fetchpriority="high"' : 'loading="lazy"';
      const badge = g.is_premium
        ? '<span class="eg-badge eg-badge-vip">VIP</span>'
        : i === 0
          ? ''
          : i % 2 === 1
            ? '<span class="eg-badge eg-badge-top">Top rated</span>'
            : '<span class="eg-badge eg-badge-hot">Hot</span>';
      return `<a class="hero-card${big}" href="/game/${e(g.slug)}" data-slug="${e(g.slug)}" data-title="${e(g.title)}" data-thumb="${e(assetUrl(g.thumb))}"><img src="${e(assetUrl(g.thumb))}" alt="${e(g.title)}" ${fp}>${badge}<span class="hero-shade"></span><span class="hero-info"><b>${e(g.title)}</b></span></a>`;
    })
    .join('');

  const catSections = byCount
    .map((c, ci) => {
      const catPool = byCat.get(c.id) || [];
      const gs = rotatingSlice(catPool, 12, bucket, 100 + c.id);
      const adSlot = ci % 2 === 0 ? `home_cat_${(ci % 4) + 1}` : 'home_cat';
      const adHtml = renderAd(st, adSlot, false);
      return `<section><div class="sec-head"><h2>${e(c.name)} Games</h2><a href="/category/${e(c.slug)}">View all (${c.n.toLocaleString()})</a></div>${gameGrid(gs, 'grid-big')}</section>${adHtml}`;
    })
    .join('');

  const pubPosts = st.posts.filter((p) => p.status === 1).sort((a, b) => b.created_at.localeCompare(a.created_at));
  let postsHtml = '';
  if (homePosts > 0 && pubPosts.length) {
    const cards = pubPosts
      .slice(0, homePosts)
      .map(
        (p) =>
          `<a class="post-card" href="/blog/${e(p.slug)}">` +
          (p.image ? `<img loading="lazy" src="${e(assetUrl(p.image))}" alt="${e(p.title)}">` : '') +
          `<span class="pc-body"><small>${e(fmtDate(p.created_at))}</small><b>${e(p.title)}</b><span>${e(excerpt(p.excerpt || p.content, 110))}</span></span></a>`
      )
      .join('');
    postsHtml = `<section><div class="sec-head"><h2>&#128214; From the Blog</h2><a href="/blog">View more</a></div><div class="posts">${cards}</div></section>`;
  }

  const recentSeed = popular.slice(0, 3).map((g) => `<a class="recent-mini" href="/game/${e(g.slug)}" title="${e(g.title)}"><img src="${e(assetUrl(g.thumb))}" alt="${e(g.title)}" loading="lazy"></a>`).join('');

  const body = `
<div class="recent-bar" id="recentTopBar">
  <button type="button" class="recent-pill" id="recentBarBtn">Recently played &#8250;</button>
  <div class="recent-thumbs" id="recentTopThumbs">${recentSeed}</div>
</div>
<div class="sec-head sec-top"><h2>Top Games on ${e(getSet(st, 'site_name', 'Gamevoo Online'))}</h2><a href="/games">Browse all ${pubGames.length.toLocaleString()} games</a></div>
<section class="hero eg-mosaic">${heroCards}</section>
${renderAd(st, 'home', false)}
<section>
  <div class="sec-head"><h2>Trending Now</h2><a href="/popular">View more</a></div>
  ${gameGrid(popular.slice(0, 12), 'grid-big', (g, i) => (g.is_premium ? 'VIP' : i % 2 === 0 ? 'Hot' : 'Top rated'))}
</section>
<section>
  <div class="sec-head"><h2>&#11088; Premium VIP Zone (${premGames.length.toLocaleString()})</h2><a href="/premium">Explore all ${premSecs.length} sections</a></div>
  ${premPills ? `<div class="prem-chips">${premPills}<a class="prem-chip on" href="/premium">All ${premSecs.length} Sections &rsaquo;</a></div>` : ''}
  ${gameGrid(premShowcase, 'grid-big', 'VIP')}
</section>
<section>
  <div class="sec-head"><h2>Featured Games</h2><a href="/games">View more</a></div>
  ${gameGrid(featured, 'grid-big', (g) => (g.is_premium ? 'VIP' : 'Hot'))}
</section>
${renderAd(st, 'home_mid', false)}
<section>
  <div class="sec-head"><h2>New games</h2><a href="/new">View more</a></div>
  ${gameGrid(latestShow.slice(0, 18), 'grid-big', (g) => (g.is_premium ? 'VIP' : 'New'))}
</section>
${renderAd(st, 'home_cat', false)}
${catSections}
<section>
  <div class="sec-head"><h2>Explore All Games</h2><a href="/games">View all ${pubGames.length.toLocaleString()}</a></div>
  <div class="grid grid-big" id="infiniteGrid" data-api="/api/games?sort=rotate&amp;b=${bucket}" data-page="1" data-has-more="1">${exploreSlice.map((g) => gameCard(g)).join('')}</div>
  <div class="load-more-wrap"><button type="button" class="btn-play" id="loadMoreBtn">Load More Games</button></div>
</section>
${postsHtml}
${renderAd(st, 'home_bottom', false)}
<section class="about-box prose">${fillTokens(getSet(st, 'home_about'), st, baseUrl)}</section>`;
  const site = getSet(st, 'site_name', 'Gamevoo Online');
  const homeSeo = {
    canonical: baseUrl,
    description: `Play ${pubGames.length.toLocaleString()}+ free online HTML5 & mobile games instantly on ${site} (gamevoo.online). ${premSecs.length} Premium VIP sections + 20 categories — no downloads required!`,
    image: heroGames[0] ? assetUrl(heroGames[0].thumb) : baseUrl.replace(/\/$/, '') + '/assets/img/post-1.jpg',
    jsonLd: [
      {
        '@context': 'https://schema.org',
        '@type': 'WebSite',
        name: site,
        alternateName: ['Gamevoo', 'Gamevoo Online', 'Gamevoo Games', 'Gamevo Online', 'gamevoo.online'],
        url: baseUrl,
        potentialAction: {
          '@type': 'SearchAction',
          target: `${baseUrl}search?q={search_term_string}`,
          'query-input': 'required name=search_term_string',
        },
      },
      {
        '@context': 'https://schema.org',
        '@type': 'Organization',
        name: site,
        url: baseUrl,
        logo: baseUrl.replace(/\/$/, '') + '/assets/img/favicon.svg',
      },
      {
        '@context': 'https://schema.org',
        '@type': 'CollectionPage',
        name: `${site} — ${pubGames.length.toLocaleString()}+ Free Online Games`,
        description: `Browse ${pubGames.length.toLocaleString()}+ free online games including ${premGames.length.toLocaleString()}+ Premium VIP games across ${premSecs.length} sub-sections and ${cats.length} main categories.`,
        url: baseUrl,
        numberOfItems: pubGames.length,
      },
      {
        '@context': 'https://schema.org',
        '@type': 'FAQPage',
        mainEntity: [
          {
            '@type': 'Question',
            name: `How many free online games are on ${site}?`,
            acceptedAnswer: {
              '@type': 'Answer',
              text: `${site} hosts over ${pubGames.length.toLocaleString()} free HTML5 browser and mobile games, including ${premGames.length.toLocaleString()}+ Premium VIP titles across ${premSecs.length} curated sections.`,
            },
          },
          {
            '@type': 'Question',
            name: 'Do I need to download or install anything to play Gamevoo games?',
            acceptedAnswer: {
              '@type': 'Answer',
              text: 'No. Every game on Gamevoo.online runs directly in your desktop or mobile web browser with zero downloads or sign-up required.',
            },
          },
        ],
      },
    ],
  };
  return renderLayout(st, body, `${site} — Play ${pubGames.length.toLocaleString()}+ Free Online & Mobile Games`, '', baseUrl, false, homeSeo);
}

function renderPremium(st, baseUrl, sectionSlug = '', pageNum = 1) {
  const secs = Array.isArray(st.premiumSections) ? st.premiumSections : [];
  const bucket = currentRotationBucket();
  const premGames = st.games.filter((g) => g.status === 1 && g.is_premium);
  const bySec = new Map();
  secs.forEach((s) => bySec.set(s.title, []));
  for (let i = 0; i < premGames.length; i++) {
    const g = premGames[i];
    const gs = Array.isArray(g.premium_sections) ? g.premium_sections : [];
    for (let j = 0; j < gs.length; j++) {
      const list = bySec.get(gs[j]);
      if (list) list.push(g);
    }
  }

  const activeSec = sectionSlug ? secs.find((s) => s.slug === sectionSlug) : null;
  if (sectionSlug && !activeSec) return null;

  const chips = [
    `<a class="prem-chip${!activeSec ? ' on' : ''}" href="/premium"><span>&#11088;</span><span>All VIP</span><small>${premGames.length.toLocaleString()}</small></a>`,
    ...secs.map((s) => {
      const cnt = (bySec.get(s.title) || []).length;
      const isOn = activeSec && activeSec.slug === s.slug ? ' on' : '';
      return `<a class="prem-chip${isOn}" href="/premium/${e(s.slug)}"><span>${premSecIcon(s.title)}</span><span>${e(s.title)}</span><small>${cnt.toLocaleString()}</small></a>`;
    }),
  ].join('');

  const site = getSet(st, 'site_name', 'Gamevoo Online');
  if (activeSec) {
    const secGames = (bySec.get(activeSec.title) || []).sort((a, b) => b.plays - a.plays || b.id - a.id);
    const perPage = 36;
    const chunk = secGames.slice((pageNum - 1) * perPage, pageNum * perPage);
    const hasMore = pageNum * perPage < secGames.length ? '1' : '0';
    const body = `
<nav class="crumbs"><a href="/">Home</a> &rsaquo; <a href="/premium">Premium</a> &rsaquo; <span>${e(activeSec.title)}</span></nav>
<section class="prem-hero">
  <div>
    <span class="prem-pill">&#11088; Premium VIP Section</span>
    <h1>${premSecIcon(activeSec.title)} ${e(activeSec.title)} Games (${secGames.length.toLocaleString()})</h1>
    <p>Curated VIP ${e(activeSec.title)} HTML5 &amp; mobile browser games — instant play with zero downloads on ${e(site)}.</p>
  </div>
  <a class="btn-sm" href="/premium">&#8592; All ${secs.length} VIP Sections</a>
</section>
<div class="prem-chips">${chips}</div>
${renderAd(st, 'home', false)}
<div class="grid grid-big" id="infiniteGrid" data-api="/api/games?premium=1&amp;section=${e(activeSec.slug)}" data-page="${pageNum}" data-has-more="${hasMore}">${chunk.map((g) => gameCard(g, 'VIP')).join('')}</div>
${hasMore === '1' ? '<div class="load-more-wrap"><button type="button" class="btn-play" id="loadMoreBtn">Load More VIP Games</button></div>' : ''}
${renderAd(st, 'listing_bottom', false)}`;
    return renderLayout(st, body, `${activeSec.title} Premium Games (${secGames.length.toLocaleString()}) | ${site}`, '', baseUrl, false, {
      canonical: `${baseUrl}premium/${activeSec.slug}`,
      description: `Play ${secGames.length.toLocaleString()} free VIP ${activeSec.title} online & mobile games on ${site}. No download needed.`,
      image: chunk[0] ? assetUrl(chunk[0].thumb) : '',
    });
  }

  const sectionsHtml = secs
    .map((s, si) => {
      const list = bySec.get(s.title) || [];
      if (!list.length) return '';
      const preview = rotatingSlice(list, 12, bucket, 500 + si);
      const adHtml = si % 4 === 1 ? renderAd(st, 'home_mid', false) : '';
      return `<section><div class="sec-head"><h2>${premSecIcon(s.title)} ${e(s.title)} <small class="muted">(${list.length.toLocaleString()})</small></h2><a href="/premium/${e(s.slug)}">View all ${list.length.toLocaleString()}</a></div>${gameGrid(preview, 'grid-big', 'VIP')}</section>${adHtml}`;
    })
    .join('');

  const body = `
<nav class="crumbs"><a href="/">Home</a> &rsaquo; <span>Premium VIP Zone</span></nav>
<section class="prem-hero">
  <div>
    <span class="prem-pill">&#11088; Premium VIP Collection</span>
    <h1>Premium Online Games (${premGames.length.toLocaleString()})</h1>
    <p>Explore ${premGames.length.toLocaleString()} exclusive VIP HTML5 &amp; mobile games across ${secs.length} hand-organized sub-sections, rotating dynamically every 15 minutes.</p>
  </div>
  <a class="btn-play" href="/games">All ${(st.games.filter((g) => g.status === 1).length).toLocaleString()} Games</a>
</section>
<div class="prem-chips">${chips}</div>
${renderAd(st, 'home', false)}
${sectionsHtml}
${renderAd(st, 'listing_bottom', false)}`;
  return renderLayout(st, body, `Premium VIP Games (${premGames.length.toLocaleString()}) — ${secs.length} Sections | ${site}`, '', baseUrl, false, {
    canonical: `${baseUrl}premium`,
    description: `Browse ${premGames.length.toLocaleString()} Premium VIP online HTML5 & mobile games across ${secs.length} categories including Boys, Girls, Action, Puzzles, Racing, Simulators & Two Players on ${site}.`,
    image: premGames[0] ? assetUrl(premGames[0].thumb) : '',
  });
}

function signToken(ts) {
  return crypto.createHmac('sha256', ADMIN_SECRET_SHA256).update(String(ts)).digest('hex');
}

function makeCookieToken() {
  const ts = String(Date.now());
  return `${ts}.${signToken(ts)}`;
}

function verifyCookieToken(rawCookie) {
  const m = String(rawCookie || '').match(/(?:^|;\s*)gvo_gate=([^;]+)/);
  if (!m) return false;
  const parts = m[1].split('.');
  if (parts.length !== 2) return false;
  const expected = signToken(parts[0]);
  try {
    return crypto.timingSafeEqual(Buffer.from(parts[1]), Buffer.from(expected));
  } catch (_) {
    return false;
  }
}

function renderGate(st, err = '') {
  const site = getSet(st, 'site_name', 'Gamevoo Online');
  const fav = getSet(st, 'favicon') || 'assets/img/favicon.svg';
  const acc = getSet(st, 'accent', '#2563eb');
  const acc2 = getSet(st, 'accent2', '#0ea5e9');
  const errHtml = err ? `<div class="flash err">${e(err)}</div>` : '';
  const rightRailAds = !isGame
    ? `<aside class="eg-right-ads" aria-label="Sponsored">` +
      renderAd(st, 'rail_top', false) +
      renderAd(st, 'rail_bottom', false) +
      `</aside>`
    : '';

  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow"><title>Restricted Access - ${e(site)}</title>
<link rel="icon" href="${e(assetUrl(fav))}"><style>:root{--a:${e(acc)};--a2:${e(acc2)}}</style>
<link rel="stylesheet" href="/assets/css/admin.css?v=${APP_VERSION}"></head><body class="login-body">
<form method="post" action="/adminpannel/" class="login-box">
  <img src="${e(assetUrl(fav))}" width="56" height="56" style="object-fit:contain;margin:0 auto;border-radius:12px" alt="">
  <h1>Restricted Access</h1><p class="muted">Enter secret password to continue</p>
  ${errHtml}
  <input type="hidden" name="gate_form" value="1">
  <label>Secret password<input type="password" name="secret_pass" autofocus required autocomplete="off"></label>
  <button class="btn" type="submit">Unlock</button>
  <p class="small"><a href="/">&larr; Back to site</a></p>
</form></body></html>`;
}

function renderAdmin(st, sub, qs, baseUrl, flashMsg = null) {
  const catalog = loadCatalog();
  const hashes = new Set(st.games.map((g) => g.url_hash));
  const poolCount = catalog.filter((g) => !hashes.has(urlHash(g.u))).length;
  const catMap = Object.fromEntries(st.categories.map((c) => [c.id, c]));
  const unread = st.messages.filter((m) => !m.is_read).length;

  const nav = [
    ['dashboard', 'Dashboard', '📊'],
    ['games', 'Games', '🎮'],
    ['fetch', 'Fetch Games', '⬇️'],
    ['categories', 'Categories', '🗂️'],
    ['posts', 'Blog Articles', '📝'],
    ['pages', 'Pages', '📄'],
    ['messages', 'Messages', '✉️'],
    ['code', 'Ads (Adsterra & AdSense)', '💰'],
    ['settings', 'Settings', '⚙️'],
    ['tools', 'Tools & Sitemap', '🧰'],
  ];
  const activeMap = { game_edit: 'games', post_edit: 'posts', page_edit: 'pages' };
  const active = activeMap[sub] || sub;
  const navHtml = nav
    .map(
      ([k, lbl, ico]) =>
        `<a class="${active === k ? 'on' : ''}" href="/adminpannel/?p=${k}"><span>${ico}</span> ${lbl}${k === 'messages' && unread ? ` <b class="pill">${unread}</b>` : ''}</a>`
    )
    .join('');

  let body = '';
  if (sub === 'games') {
    const qStr = String(qs.q || '').trim().toLowerCase();
    const catF = parseInt(qs.cat || '0', 10) || 0;
    const stF = String(qs.st || '');
    const filtered = st.games
      .filter((g) => {
        if (qStr && !g.title.toLowerCase().includes(qStr)) return false;
        if (catF && g.category_id !== catF) return false;
        if ((stF === '0' || stF === '1') && String(g.status) !== stF) return false;
        return true;
      })
      .sort((a, b) => b.id - a.id);
    const perP = 30;
    const pages = Math.max(1, Math.ceil(filtered.length / perP));
    const pg = Math.max(1, Math.min(pages, parseInt(qs.page || '1', 10) || 1));
    const items = filtered.slice((pg - 1) * perP, pg * perP);
    const catOpts = st.categories
      .map((c) => `<option value="${c.id}" ${catF === c.id ? 'selected' : ''}>${e(c.name)}</option>`)
      .join('');
    const moveOpts = st.categories.map((c) => `<option value="${c.id}">${e(c.name)}</option>`).join('');
    const rowsHtml = items.length
      ? items
        .map(
          (g) =>
            `<tr><td><input type="checkbox" name="ids[]" value="${g.id}"></td>` +
            `<td width="56"><img class="th" loading="lazy" src="${e(assetUrl(g.thumb))}" alt=""></td>` +
            `<td><a href="/adminpannel/?p=game_edit&id=${g.id}"><b>${e(g.title)}</b></a>${g.featured ? ' <span class="badge b-star">★ featured</span>' : ''}</td>` +
            `<td>${e((catMap[g.category_id] || {}).name || 'Arcade')}</td><td>${g.plays.toLocaleString()}</td>` +
            `<td><span class="badge ${g.status ? 'b-ok' : 'b-off'}">${g.status ? 'Published' : 'Hidden'}</span></td>` +
            `<td class="muted small">${e(fmtDate(g.created_at))}</td>` +
            `<td class="r"><a href="/adminpannel/?p=game_edit&id=${g.id}">Edit</a> · <a href="/game/${e(g.slug)}" target="_blank">View</a></td></tr>`
        )
        .join('')
      : '<tr><td colspan="8" class="muted">No games found.</td></tr>';
    body = `
<div class="bar-row"><form class="filters" method="get"><input type="hidden" name="p" value="games">
  <input name="q" value="${e(qs.q || '')}" placeholder="Search title...">
  <select name="cat"><option value="0">All categories</option>${catOpts}</select>
  <select name="st"><option value="">Any status</option><option value="1" ${stF === '1' ? 'selected' : ''}>Published</option><option value="0" ${stF === '0' ? 'selected' : ''}>Hidden</option></select>
  <button class="btn btn-sm">Filter</button></form>
  <a class="btn" href="/adminpannel/?p=game_edit">+ Add game</a></div>
<p class="muted">${filtered.length.toLocaleString()} game(s)</p>
<form method="post" action="/adminpannel/?p=games">
<div class="bulk"><select name="bulk"><option value="">Bulk action...</option><option value="publish">Publish</option><option value="unpublish">Unpublish</option><option value="feature">Mark featured</option><option value="unfeature">Remove featured</option><option value="move">Move to category</option><option value="delete">Delete</option></select>
  <select name="move_cat"><option value="0">(category for "Move")</option>${moveOpts}</select>
  <button class="btn btn-sm" data-confirm-if="delete">Apply</button></div>
<table class="tbl full"><thead><tr><th width="30"><input type="checkbox" data-all></th><th></th><th>Title</th><th>Category</th><th>Plays</th><th>Status</th><th>Added</th><th></th></tr></thead><tbody>${rowsHtml}</tbody></table></form>
${pagination(pg, pages, '/adminpannel/?p=games')}`;
  } else if (sub === 'game_edit') {
    const gid = parseInt(qs.id || '0', 10) || 0;
    const g = (gid && st.games.find((x) => x.id === gid)) || {
      title: '', slug: '', description: '', thumb: '', banner: '', url: '', category_id: 0, featured: 0, status: 1,
    };
    const catOpts = st.categories
      .map((c) => `<option value="${c.id}" ${g.category_id === c.id ? 'selected' : ''}>${e(c.name)}</option>`)
      .join('');
    const delBtn = gid
      ? `<a class="btn btn-sm btn-ghost" target="_blank" href="/game/${e(g.slug)}">View</a> <button class="btn btn-sm btn-danger" name="delete" value="1" data-confirm="Delete this game permanently?">Delete</button>`
      : '';
    body = `
<form method="post" action="/adminpannel/?p=game_edit${gid ? `&id=${gid}` : ''}" class="panel form">
  <div class="cols"><label>Game name<input name="title" value="${e(g.title)}" required maxlength="120"></label>
  <label>URL slug <small>(empty = auto)</small><input name="slug" value="${e(g.slug)}" placeholder="auto"></label></div>
  <label>Game URL <small>(embed / iframe link)</small><input name="url" value="${e(g.url)}" placeholder="https://..." required></label>
  <label>Description<textarea name="description" rows="6">${e(g.description)}</textarea></label>
  <label>Thumbnail image URL<input name="thumb" value="${e(g.thumb)}" placeholder="https://..." required></label>
  <label>Banner image URL <small>(optional)</small><input name="banner" value="${e(g.banner)}"></label>
  <div class="cols"><label>Category<select name="category_id"><option value="0">- choose -</option>${catOpts}</select></label>
  <label>...or create a new category<input name="new_category" placeholder="e.g. Memory"></label></div>
  <div class="checks"><label><input type="checkbox" name="status" ${g.status ? 'checked' : ''}> Published</label>
  <label><input type="checkbox" name="featured" ${g.featured ? 'checked' : ''}> Featured on home page</label></div>
  ${g.thumb ? `<img class="th-big" src="${e(assetUrl(g.thumb))}" alt="">` : ''}
  <div class="actions"><button class="btn">Save game</button><a class="btn btn-sm btn-ghost" href="/adminpannel/?p=games">Cancel</a> ${delBtn}</div>
</form>`;
  } else if (sub === 'fetch') {
    const catOpts = st.categories.map((c) => `<option>${e(c.name)}</option>`).join('');
    const fetchedHtml = st.fetched.length
      ? `<form method="post" action="/adminpannel/?p=fetch" class="panel"><input type="hidden" name="do" value="install">
  <div class="bar-row"><h3 style="margin:0">2. Select &amp; install (<span id="selCount">${st.fetched.length}</span> of ${st.fetched.length} selected)</h3>
    <div><label class="chk"><input type="checkbox" data-all="pick" checked> Select all</label> <button class="btn">✅ Install &amp; Publish selected</button> <button class="btn btn-sm btn-ghost" name="do" value="clear" formnovalidate>Clear</button></div></div>
  <div class="fetch-grid">${st.fetched.map((g, i) => `<label class="fcard"><input type="checkbox" name="pick[]" value="${i}" checked><img loading="lazy" src="${e(g.i)}" alt=""><b>${e(g.t)}</b><small>${e(g.c)}</small></label>`).join('')}</div>
</form>`
      : '';
    body = `
<form method="post" action="/adminpannel/?p=fetch" class="panel form"><input type="hidden" name="do" value="fetch">
  <h3>1. Fetch games</h3>
  <div class="cols3">
    <label>Source<select name="source"><option value="catalog">Built-in catalog (offline, always works)</option></select></label>
    <label>How many<select name="count"><option>20</option><option>30</option><option selected>50</option><option>100</option></select></label>
    <label>Category <small>(optional)</small><select name="category"><option value="">Any (random mix)</option>${catOpts}</select></label>
  </div>
  <p class="muted small">Built-in catalog: <b>${poolCount.toLocaleString()}</b> games not yet installed.</p>
  <div class="actions"><button class="btn">⬇️ Fetch Games</button></div>
</form>${fetchedHtml}`;
  } else if (sub === 'categories') {
    const crows = st.categories
      .map((c) => {
        const cnt = st.games.filter((g) => g.category_id === c.id).length;
        return `<form method="post" action="/adminpannel/?p=categories" class="crow"><input type="hidden" name="id" value="${c.id}"><input name="name" value="${e(c.name)}"><input name="slug" value="${e(c.slug)}"><input name="description" value="${e(c.description || '')}"><a href="/adminpannel/?p=games&cat=${c.id}">${cnt}</a><span class="nowrap"><button class="btn btn-sm" name="act" value="save">Save</button> <button class="btn btn-sm btn-danger" name="act" value="delete" data-confirm="Delete this category?" ${cnt ? 'disabled' : ''}>Delete</button></span></form>`;
      })
      .join('');
    body = `
<form method="post" action="/adminpannel/?p=categories" class="panel form inline-add"><input type="hidden" name="act" value="add"><h3>Add category</h3>
  <div class="cols"><label>Name<input name="name" required maxlength="60"></label><label>Description <small>(optional)</small><input name="description"></label></div><div class="actions"><button class="btn">Add category</button></div></form>
<div class="panel"><div class="crow chead"><span>Name</span><span>Slug</span><span>Description</span><span>Games</span><span></span></div>${crows}</div>`;
  } else if (sub === 'posts') {
    const rowsHtml = st.posts
      .map(
        (p) =>
          `<tr><td width="64">${p.image ? `<img class="th" src="${e(assetUrl(p.image))}" alt="">` : ''}</td>` +
          `<td><a href="/adminpannel/?p=post_edit&id=${p.id}"><b>${e(p.title)}</b></a></td><td class="muted small">/blog/${e(p.slug)}</td>` +
          `<td><span class="badge ${p.status ? 'b-ok' : 'b-off'}">${p.status ? 'Published' : 'Draft'}</span></td><td class="muted small">${e(fmtDate(p.created_at))}</td>` +
          `<td class="r nowrap"><a href="/adminpannel/?p=post_edit&id=${p.id}">Edit</a> · <a href="/blog/${e(p.slug)}" target="_blank">View</a> ` +
          `<form method="post" action="/adminpannel/?p=posts" style="display:inline"><input type="hidden" name="act" value="delete"><input type="hidden" name="id" value="${p.id}"> · <button class="link-danger" data-confirm="Delete this article?">Delete</button></form></td></tr>`
      )
      .join('');
    body = `<div class="bar-row"><p class="muted"><b>${st.posts.length}</b> article(s).</p><a class="btn" href="/adminpannel/?p=post_edit">+ New article</a></div><table class="tbl full"><thead><tr><th></th><th>Title</th><th>URL</th><th>Status</th><th>Date</th><th></th></tr></thead><tbody>${rowsHtml}</tbody></table>`;
  } else if (sub === 'post_edit') {
    const pid = parseInt(qs.id || '0', 10) || 0;
    const p = (pid && st.posts.find((x) => x.id === pid)) || { title: '', slug: '', excerpt: '', content: '', image: 'assets/img/post-1.jpg', status: 1 };
    body = `
<form method="post" action="/adminpannel/?p=post_edit${pid ? `&id=${pid}` : ''}" class="panel form">
  <div class="cols"><label>Title<input name="title" value="${e(p.title)}" required maxlength="200"></label>
  <label>URL slug <small>(empty = auto)</small><input name="slug" value="${e(p.slug)}" placeholder="auto"></label></div>
  <label>Short summary<textarea name="excerpt" rows="2" maxlength="400">${e(p.excerpt)}</textarea></label>
  <label>Featured image URL<input name="image" value="${e(p.image)}"></label>
  <label>Article content (HTML)<textarea id="content" name="content" rows="14" class="mono">${e(p.content)}</textarea></label>
  <div class="checks"><label><input type="checkbox" name="status" ${p.status ? 'checked' : ''}> Published</label></div>
  <div class="actions"><button class="btn">Save article</button><a class="btn btn-sm btn-ghost" href="/adminpannel/?p=posts">Cancel</a></div>
</form>`;
  } else if (sub === 'pages') {
    const rowsHtml = st.pages
      .map(
        (p) =>
          `<tr><td><a href="/adminpannel/?p=page_edit&id=${p.id}"><b>${e(p.title)}</b></a></td><td class="muted small">/${e(p.slug)}</td><td>${p.footer ? 'Yes' : 'No'}</td>` +
          `<td class="r nowrap"><a href="/adminpannel/?p=page_edit&id=${p.id}">Edit</a> · <a href="/${e(p.slug)}" target="_blank">View</a>` +
          (!p.is_system ? ` <form method="post" action="/adminpannel/?p=pages" style="display:inline"><input type="hidden" name="act" value="delete"><input type="hidden" name="id" value="${p.id}"> · <button class="link-danger" data-confirm="Delete this page?">Delete</button></form>` : '') +
          `</td></tr>`
      )
      .join('');
    body = `<div class="bar-row"><p class="muted">Pages linked in footer.</p><a class="btn" href="/adminpannel/?p=page_edit">+ New page</a></div><table class="tbl full"><thead><tr><th>Title</th><th>URL</th><th>In footer</th><th></th></tr></thead><tbody>${rowsHtml}</tbody></table>`;
  } else if (sub === 'page_edit') {
    const pid = parseInt(qs.id || '0', 10) || 0;
    const p = (pid && st.pages.find((x) => x.id === pid)) || { title: '', slug: '', content: '', footer: 1, sort: 10, is_system: 0 };
    body = `
<form method="post" action="/adminpannel/?p=page_edit${pid ? `&id=${pid}` : ''}" class="panel form">
  <div class="cols"><label>Page title<input name="title" value="${e(p.title)}" required></label>
  <label>URL slug<input name="slug" value="${e(p.slug)}" ${p.is_system ? 'readonly' : ''} placeholder="auto"></label></div>
  <label>Content (HTML)<textarea id="content" name="content" rows="16" class="mono">${e(p.content)}</textarea></label>
  <div class="cols"><label>Footer order<input type="number" name="sort" value="${p.sort}"></label>
  <div class="checks"><label><input type="checkbox" name="footer" ${p.footer ? 'checked' : ''}> Show link in footer</label></div></div>
  <div class="actions"><button class="btn">Save page</button><a class="btn btn-sm btn-ghost" href="/adminpannel/?p=pages">Cancel</a></div>
</form>`;
  } else if (sub === 'messages') {
    body = st.messages.length
      ? st.messages
        .map(
          (m) =>
            `<div class="panel msg ${m.is_read ? '' : 'unread'}"><div class="bar-row"><div><b>${e(m.name)}</b> &lt;<a href="mailto:${e(m.email)}">${e(m.email)}</a>&gt; <small class="muted">${e(fmtDate(m.created_at))}</small></div>` +
            `<form method="post" action="/adminpannel/?p=messages"><input type="hidden" name="id" value="${m.id}">${m.is_read ? '' : '<button class="btn btn-sm" name="act" value="read">Mark read</button> '}<button class="btn btn-sm btn-danger" name="act" value="delete">Delete</button></form></div><p>${e(m.message)}</p></div>`
        )
        .join('')
      : '<p class="muted">No messages yet. Messages sent from the <a href="/contact-us" target="_blank">Contact Us</a> page appear here.</p>';
  } else if (sub === 'code') {
    const slots = [
      ['header', 'Below header (every page)', '728x90 Leaderboard / Responsive'],
      ['home', 'Home & listing top', '728x90 / Native Banner / In-Feed'],
      ['home_mid', 'Home — between New & Most Played', '728x90 / Native Banner'],
      ['home_cat', 'Home — before Category rows', '728x90 / Native Banner'],
      ['home_cat_1', 'Home — after Category row 1', '728x90 / Native Banner'],
      ['home_cat_2', 'Home — after Category row 2', '728x90 / Native Banner'],
      ['home_cat_3', 'Home — after Category row 3', '728x90 / Native Banner'],
      ['home_cat_4', 'Home — after Category row 4', '728x90 / Native Banner'],
      ['home_bottom', 'Home — above About section', '728x90 / Native Banner'],
      ['listing_bottom', 'Listing / Search / Category bottom', '728x90 / Native Banner'],
      ['game_top', 'Game page — above player', '728x90 / Responsive'],
      ['game_below', 'Game page — below player', '728x90 / 468x60 / Responsive'],
      ['game_side', 'Game page — sidebar top', '300x250 / 160x600'],
      ['game_side_bottom', 'Game page — sidebar bottom', '300x250 / 160x600'],
      ['game_related', 'Game page — above Related Games', '728x90 / Native Banner'],
      ['article', 'Blog article — top', 'In-Article / Native / 300x250'],
      ['article_bottom', 'Blog article — bottom', '728x90 / Native Banner'],
      ['blog_list', 'Blog listing — top', '728x90 / Native Banner'],
      ['blog_bottom', 'Blog listing — bottom', '728x90 / Native Banner'],
      ['page_top', 'Static pages — top', '728x90 / Responsive'],
      ['page_bottom', 'Static pages — bottom', '728x90 / Responsive'],
      ['footer', 'Above footer (every page)', '728x90 / Native Banner'],
    ];
    const modes = [
      ['adsterra_first', '1st Adsterra (fallback to AdSense if slot empty)'],
      ['both_adsterra_first', 'Both Active (Adsterra 1st, AdSense 2nd)'],
      ['both_adsense_first', 'Both Active (AdSense 1st, Adsterra 2nd)'],
      ['adsense_first', '1st AdSense (fallback to Adsterra if slot empty)'],
      ['adsterra_only', 'Adsterra Only'],
      ['adsense_only', 'Google AdSense Only'],
    ];
    const adsOn = getSet(st, 'ads_enabled', '0') === '1';
    const noGameAds = getSet(st, 'no_ads_on_game', '0') === '1';
    const showLbl = getSet(st, 'ad_show_label', '1') === '1';
    const asOn = getSet(st, 'adsterra_enabled', '0') === '1';
    const gaOn = getSet(st, 'adsense_enabled', '0') === '1';
    const modeCur = getSet(st, 'ad_mode', 'adsterra_first');
    body = `
<form method="post" action="/adminpannel/?p=code" class="panel form">
  <h3>Advertisement Control Center</h3>
  <div class="ad-summary">
    <label class="chk"><input type="checkbox" name="ads_enabled" ${adsOn ? 'checked' : ''}> <b>Master Switch:</b> Enable advertisements on site</label>
    <label class="chk"><input type="checkbox" name="no_ads_on_game" ${noGameAds ? 'checked' : ''}> <b>Clean Gameplay:</b> Disable site ads &amp; popunders on game play pages</label>
    <label class="chk"><input type="checkbox" name="ad_show_label" ${showLbl ? 'checked' : ''}> Show "Advertisement" label above banners</label>
  </div>
  <div class="cols">
    <label>Ad Network Priority &amp; Mode<select name="ad_mode">${modes.map(([k, l]) => `<option value="${k}" ${modeCur === k ? 'selected' : ''}>${e(l)}</option>`).join('')}</select></label>
    <div class="ad-status-row"><span class="badge ${asOn ? 'b-ok' : 'b-off'}">1st: Adsterra ${asOn ? 'ON' : 'OFF'}</span> <span class="badge ${gaOn ? 'b-ok' : 'b-off'}">2nd: AdSense ${gaOn ? 'ON' : 'OFF'}</span></div>
  </div>
  <div class="ad-tabs" role="tablist">
    <button type="button" class="ad-tab on" data-tab="adsterra">1. Adsterra Ads</button>
    <button type="button" class="ad-tab" data-tab="adsense">2. Google AdSense</button>
    <button type="button" class="ad-tab" data-tab="custom">3. Custom Scripts &amp; head.txt</button>
  </div>
  <div class="ad-pane on" id="pane-adsterra">
    <div class="bar-row"><h3 style="margin:0">Adsterra Configuration</h3><label class="chk"><input type="checkbox" name="adsterra_enabled" ${asOn ? 'checked' : ''}> Enable Adsterra</label></div>
    <div class="cols"><label>Popunder Script<textarea name="adsterra_popunder" rows="2" class="mono">${e(getSet(st, 'adsterra_popunder'))}</textarea></label>
    <label>Social Bar Script<textarea name="adsterra_socialbar" rows="2" class="mono">${e(getSet(st, 'adsterra_socialbar'))}</textarea></label></div>
    <div class="cols"><label>Smartlink URL #1 <small>(rotates on click with cooldown)</small><input name="adsterra_smartlink" value="${e(getSet(st, 'adsterra_smartlink'))}" placeholder="https://..."></label>
    <label>Smartlink URL #2 <small>(optional rotation)</small><input name="adsterra_smartlink_2" value="${e(getSet(st, 'adsterra_smartlink_2'))}" placeholder="https://..."></label></div>
    <div class="cols"><label>Smartlink URL #3 <small>(optional rotation)</small><input name="adsterra_smartlink_3" value="${e(getSet(st, 'adsterra_smartlink_3'))}" placeholder="https://..."></label>
    <label>Smartlink Cooldown (seconds)<input type="number" min="5" max="600" name="adsterra_smartlink_interval" value="${e(getSet(st, 'adsterra_smartlink_interval', '30'))}"></label></div>
    <label>Sticky Bottom Floating Banner <small>(pinned at bottom of screen on all pages)</small><textarea name="adsterra_sticky_bottom" rows="2" class="mono">${e(getSet(st, 'adsterra_sticky_bottom'))}</textarea></label>
    <h3>Auto-Fill Banners <small class="muted">(paste once to fill every empty zone site-wide)</small></h3>
    <div class="cols"><label>Default Wide Banner <small>(auto-fills all 12 wide slots unless overridden below)</small><textarea name="adsterra_default_wide" rows="2" class="mono">${e(getSet(st, 'adsterra_default_wide'))}</textarea></label>
    <label>Default Sidebar Banner <small>(auto-fills game sidebar top &amp; bottom)</small><textarea name="adsterra_default_side" rows="2" class="mono">${e(getSet(st, 'adsterra_default_side'))}</textarea></label></div>
    <h3>Individual Slot Overrides (Optional)</h3>
    <div class="cols">${slots.map(([k, l, s]) => `<label>${e(l)} <small>(${e(s)})</small><textarea name="adsterra_${k}" rows="2" class="mono">${e(getSet(st, `adsterra_${k}`))}</textarea></label>`).join('')}</div>
  </div>
  <div class="ad-pane" id="pane-adsense">
    <div class="bar-row"><h3 style="margin:0">Google AdSense Configuration</h3><label class="chk"><input type="checkbox" name="adsense_enabled" ${gaOn ? 'checked' : ''}> Enable AdSense</label></div>
    <label>AdSense Publisher ID<input name="adsense_pub_id" value="${e(getSet(st, 'adsense_pub_id'))}" placeholder="ca-pub-XXXXXXXXXXXXXXXX"></label>
    <label>ads.txt<textarea name="ads" rows="3" class="mono">${e(st.adsTxt)}</textarea></label>
    <div class="cols">${slots.map(([k, l, s]) => `<label>${e(l)} <small>(${e(s)})</small><textarea name="adsense_${k}" rows="2" class="mono">${e(getSet(st, `adsense_${k}`))}</textarea></label>`).join('')}</div>
  </div>
  <div class="ad-pane" id="pane-custom">
    <h3>head.txt</h3><textarea name="head" rows="5" class="mono">${e(st.headTxt)}</textarea>
    <h3>Footer / Body End Scripts</h3><textarea name="body_end_code" rows="3" class="mono">${e(getSet(st, 'body_end_code'))}</textarea>
  </div>
  <div class="actions"><button class="btn">Save all advertisement settings</button></div>
</form>
<script>document.querySelectorAll('.ad-tab').forEach(function(t){t.addEventListener('click',function(){document.querySelectorAll('.ad-tab').forEach(function(x){x.classList.remove('on')});document.querySelectorAll('.ad-pane').forEach(function(p){p.classList.remove('on')});t.classList.add('on');var el=document.getElementById('pane-'+t.getAttribute('data-tab'));if(el)el.classList.add('on');})});</script>`;
  } else if (sub === 'settings') {
    const acc = getSet(st, 'accent', '#2563eb');
    const acc2 = getSet(st, 'accent2', '#0ea5e9');
    const defTh = getSet(st, 'default_theme', 'light');
    const tog = getSet(st, 'theme_toggle', '1') !== '0';
    const presets = [
      ['Sapphire Clean', '#2563eb', '#0ea5e9'],
      ['Emerald Mint', '#0d9488', '#14b8a6'],
      ['Indigo Studio', '#4f46e5', '#06b6d4'],
      ['Warm Amber', '#d97706', '#f59e0b'],
      ['Rose Editorial', '#e11d48', '#fb7185'],
    ];
    body = `
<form method="post" action="/adminpannel/?p=settings" class="panel form">
  <h3>General</h3>
  <div class="cols"><label>Website name<input name="site_name" value="${e(getSet(st, 'site_name'))}" required></label><label>Tagline<input name="tagline" value="${e(getSet(st, 'tagline'))}"></label></div>
  <label>Contact email<input type="email" name="contact_email" value="${e(getSet(st, 'contact_email'))}"></label>
  <h3>Logo &amp; Favicon</h3>
  <div class="cols"><label>Logo URL or path<input name="logo_url" value="${e(getSet(st, 'logo'))}" placeholder="uploads/logo.png or https://..."></label>
  <label>Favicon URL or path<input name="favicon_url" value="${e(getSet(st, 'favicon'))}" placeholder="assets/img/favicon.svg"></label></div>
  <h3>Theme &amp; Colors</h3>
  <div class="presets">${presets.map(([l, p1, p2]) => `<button type="button" class="preset-btn" data-p1="${p1}" data-p2="${p2}"><span class="swatch" style="background:linear-gradient(135deg,${p1},${p2})"></span>${l}</button>`).join('')}</div>
  <div class="cols"><label>Primary theme color<input type="color" name="accent" id="accentInput" value="${e(acc)}" class="color"></label>
  <label>Secondary accent color<input type="color" name="accent2" id="accent2Input" value="${e(acc2)}" class="color"></label></div>
  <div class="cols"><label>Default site mode<select name="default_theme"><option value="light" ${defTh === 'light' ? 'selected' : ''}>Light</option><option value="dark" ${defTh === 'dark' ? 'selected' : ''}>Dark</option></select></label>
  <div class="checks" style="padding-top:20px"><label><input type="checkbox" name="theme_toggle" ${tog ? 'checked' : ''}> Show Light/Dark toggle button in header</label></div></div>
  <h3>Layout &amp; Counts</h3>
  <div class="cols3"><label>Games per page<input type="number" min="8" max="60" name="per_page" value="${e(getSet(st, 'per_page', '24'))}"></label>
  <label>Blog articles per page<input type="number" min="4" max="30" name="blog_per_page" value="${e(getSet(st, 'blog_per_page', '10'))}"></label>
  <label>Blog articles on home page<input type="number" min="0" max="20" name="home_posts" value="${e(getSet(st, 'home_posts', '6'))}"></label></div>
  <h3>SEO</h3>
  <label>Home page title<input name="meta_title" value="${e(getSet(st, 'meta_title'))}" maxlength="70"></label>
  <label>Meta description<textarea name="meta_description" rows="2" maxlength="200">${e(getSet(st, 'meta_description'))}</textarea></label>
  <label>Meta keywords<input name="meta_keywords" value="${e(getSet(st, 'meta_keywords'))}"></label>
  <label>Home page "About" block (HTML)<textarea name="home_about" rows="5" class="mono">${e(getSet(st, 'home_about'))}</textarea></label>
  <h3>Game partners</h3>
  <div class="cols"><label>GameMonetize Publisher ID<input name="gm_publisher" value="${e(getSet(st, 'gm_publisher'))}" placeholder="optional"></label>
  <label>GamePix SID<input name="gp_sid" value="${e(getSet(st, 'gp_sid'))}" placeholder="optional"></label></div>
  <div class="actions"><button class="btn">Save settings</button></div>
</form>
<script>document.querySelectorAll('.preset-btn').forEach(function(b){b.addEventListener('click',function(){document.getElementById('accentInput').value=b.getAttribute('data-p1');document.getElementById('accent2Input').value=b.getAttribute('data-p2');})});</script>`;
  } else if (sub === 'tools') {
    body = `<div class="panel"><h3>Sitemap &amp; Site Links</h3>
  <p class="muted">Dynamic sitemap includes ${st.games.filter((g) => g.status === 1).length} games, ${st.categories.length} categories, and ${st.posts.filter((p) => p.status === 1).length} articles.</p>
  <div class="linkbox"><p><b>Sitemap URL:</b> <a href="/sitemap.xml" target="_blank">${e(baseUrl)}sitemap.xml</a></p>
  <ul class="linklist"><li><a target="_blank" href="/">${e(baseUrl)}</a></li><li><a target="_blank" href="/games">${e(baseUrl)}games</a></li><li><a target="_blank" href="/blog">${e(baseUrl)}blog</a></li>${st.pages.map((p) => `<li><a target="_blank" href="/${e(p.slug)}">${e(baseUrl)}${e(p.slug)}</a></li>`).join('')}</ul></div></div>`;
  } else {
    sub = 'dashboard';
    const pubCnt = st.games.filter((g) => g.status === 1).length;
    const hidCnt = st.games.filter((g) => g.status === 0).length;
    const totalPlays = st.games.reduce((s, g) => s + (g.plays || 0), 0);
    const stats = [
      ['Published games', pubCnt, 'games'],
      ['Hidden games', hidCnt, 'games'],
      ['Categories', st.categories.length, 'categories'],
      ['Articles', st.posts.length, 'posts'],
      ['Total plays', totalPlays, 'games'],
      ['Unread messages', unread, 'messages'],
    ];
    const latest = [...st.games].sort((a, b) => b.id - a.id).slice(0, 8);
    const top = [...st.games].sort((a, b) => b.plays - a.plays).slice(0, 5);
    body = `
<div class="cta"><div><h2>Add more games in one click</h2><p>${poolCount.toLocaleString()} ready-to-install games are waiting in the built-in catalog.</p></div><a class="btn" href="/adminpannel/?p=fetch">⬇️ Fetch Games</a></div>
<div class="stats">${stats.map(([l, v, lnk]) => `<a class="stat" href="/adminpannel/?p=${lnk}"><b>${v.toLocaleString()}</b><span>${l}</span></a>`).join('')}</div>
<div class="two">
  <section class="panel"><h3>Latest games</h3><table class="tbl">${latest.map((g) => `<tr><td width="52"><img class="th" src="${e(assetUrl(g.thumb))}" alt=""></td><td><a href="/adminpannel/?p=game_edit&id=${g.id}">${e(g.title)}</a><br><small class="muted">${e((catMap[g.category_id] || {}).name || '')}</small></td><td><span class="badge ${g.status ? 'b-ok' : 'b-off'}">${g.status ? 'Published' : 'Hidden'}</span></td></tr>`).join('')}</table></section>
  <section class="panel"><h3>Most played</h3><table class="tbl">${top.map((g) => `<tr><td><a href="/game/${e(g.slug)}" target="_blank">${e(g.title)}</a></td><td class="r">${g.plays.toLocaleString()} plays</td></tr>`).join('')}</table>
  <h3 style="margin-top:22px">Quick links</h3>
  <p><a class="btn btn-sm" href="/adminpannel/?p=post_edit">+ New article</a> <a class="btn btn-sm" href="/adminpannel/?p=game_edit">+ Add game</a> <a class="btn btn-sm" href="/adminpannel/?p=code">Ads &amp; AdSense</a> <a class="btn btn-sm" href="/adminpannel/?p=tools">Sitemap</a></p></section>
</div>`;
  }

  const site = getSet(st, 'site_name', 'Gamevoo Online');
  const fav = getSet(st, 'favicon') || 'assets/img/favicon.svg';
  const acc = getSet(st, 'accent', '#2563eb');
  const acc2 = getSet(st, 'accent2', '#0ea5e9');
  const titleLbl = sub === 'fetch' ? 'Fetch Games' : sub === 'code' ? 'Advertisements (Adsterra & AdSense)' : sub.replace('_', ' ');
  const flashHtml = flashMsg ? `<div class="flash ${flashMsg[0] === 'err' ? 'err' : 'ok'}">${e(flashMsg[1])}</div>` : '';

  const rightRailAds = !isGame
    ? `<aside class="eg-right-ads" aria-label="Sponsored">` +
      renderAd(st, 'rail_top', false) +
      renderAd(st, 'rail_bottom', false) +
      `</aside>`
    : '';

  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow">
<title>${e(titleLbl)} - ${e(site)} Admin</title><link rel="icon" href="${e(assetUrl(fav))}">
<style>:root{--a:${e(acc)};--a2:${e(acc2)}}</style>
<link rel="stylesheet" href="/assets/css/admin.css?v=${APP_VERSION}"></head>
<body>
<aside class="side" id="side">
  <a class="logo" href="/adminpannel/"><img src="${e(assetUrl(fav))}" width="30" height="30" style="object-fit:contain;border-radius:8px" alt=""> <span>${e(site)}</span></a>
  <nav>${navHtml}</nav>
  <div class="side-foot"><a href="/" target="_blank" rel="noopener">🌐 View site</a><a href="/adminpannel/?p=logout">🔒 Lock &amp; Logout</a></div>
</aside>
<div class="content">
  <header class="top"><button class="burger" id="burger" type="button" aria-label="Menu">☰</button><h1>${e(titleLbl)}</h1>
    <a class="btn btn-sm" href="/adminpannel/?p=fetch">⬇️ Fetch Games</a></header>
  ${flashHtml}
  <main class="inner">${body}</main>
</div>
<script src="/assets/js/admin.js?v=${APP_VERSION}"></script>
</body></html>`;
}

function send(res, body, status = 200, ctype = 'text/html; charset=utf-8', extraHeaders = {}) {
  res.statusCode = status;
  res.setHeader('Content-Type', ctype);
  res.setHeader('Permissions-Policy', 'gamepad=*, fullscreen=*, autoplay=*, accelerometer=*, gyroscope=*');
  Object.entries(extraHeaders).forEach(([k, v]) => res.setHeader(k, v));
  res.end(body);
}

function redirect(res, loc, cookie = null) {
  res.statusCode = 302;
  res.setHeader('Location', loc);
  if (cookie) res.setHeader('Set-Cookie', cookie);
  res.end();
}

function readBody(req) {
  return new Promise((resolve) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => resolve(querystring.parse(Buffer.concat(chunks).toString('utf8'))));
  });
}

module.exports = async (req, res) => {
  const parsedUrl = new URL(req.url || '/', 'https://gamevoo.local');
  const rawPath = decodeURIComponent(parsedUrl.pathname);
  const clean = rawPath.replace(/^\/+|\/+$/g, '');
  if (clean === 'api/mcp' || clean === 'mcp' || clean === 'gemini-mcp' || clean === 'api/gemini-mcp' || clean.startsWith('embed/')) {
    return require('../includes/mcp_server.js')(req, res);
  }

  const st = getState();
  const qs = Object.fromEntries(parsedUrl.searchParams.entries());
  const host = req.headers.host || 'localhost';
  const proto = req.headers['x-forwarded-proto'] || 'https';
  const baseUrl = `${proto}://${host}/`;

  const seg = clean ? clean.split('/') : [];
  if (clean === 'index.php') seg.length = 0;

  // Handle POST
  if (req.method === 'POST') {
    const post = await readBody(req);
    const pval = (k, d = '') => String(Array.isArray(post[k]) ? post[k][0] : (post[k] != null ? post[k] : d));

    if (seg[0] === 'contact-us') {
      const name = pval('name').trim().slice(0, 100);
      const email = pval('email').trim().slice(0, 150);
      const msg = pval('message').trim().slice(0, 3000);
      if (name && email.includes('@') && msg.length >= 5 && !pval('website')) {
        st.messages.unshift({ id: st.nextIds.msg++, name, email, message: msg, is_read: 0, created_at: new Date().toISOString() });
        saveState(st);
        return redirect(res, '/contact-us?sent=1');
      }
      return redirect(res, '/contact-us?err=1');
    }

    if (seg[0] === 'adminpannel') {
      if (pval('gate_form') === '1' || !verifyCookieToken(req.headers.cookie)) {
        const digest = crypto.createHash('sha256').update(pval('secret_pass')).digest('hex');
        if (digest === ADMIN_SECRET_SHA256) {
          const tok = makeCookieToken();
          return redirect(res, '/adminpannel/', `gvo_gate=${tok}; HttpOnly; SameSite=Lax; Path=/`);
        }
        return send(res, renderGate(st, 'Invalid secret password.'), 403);
      }

      const sub = qs.p || 'dashboard';
      if (sub === 'games') {
        const rawIds = post['ids[]'];
        const ids = (Array.isArray(rawIds) ? rawIds : rawIds ? [rawIds] : []).map(Number).filter(Boolean);
        const act = pval('bulk');
        if (ids.length && act) {
          const idSet = new Set(ids);
          if (act === 'publish') st.games.forEach((g) => { if (idSet.has(g.id)) g.status = 1; });
          else if (act === 'unpublish') st.games.forEach((g) => { if (idSet.has(g.id)) g.status = 0; });
          else if (act === 'feature') st.games.forEach((g) => { if (idSet.has(g.id)) g.featured = 1; });
          else if (act === 'unfeature') st.games.forEach((g) => { if (idSet.has(g.id)) g.featured = 0; });
          else if (act === 'delete') st.games = st.games.filter((g) => !idSet.has(g.id));
          else if (act === 'move' && Number(pval('move_cat')) > 0) {
            const mc = Number(pval('move_cat'));
            st.games.forEach((g) => { if (idSet.has(g.id)) g.category_id = mc; });
          }
          saveState(st);
          return redirect(res, '/adminpannel/?p=games&ok=updated');
        }
        return redirect(res, '/adminpannel/?p=games');
      }

      if (sub === 'game_edit') {
        const gid = parseInt(qs.id || '0', 10) || 0;
        if (pval('delete') === '1' && gid) {
          st.games = st.games.filter((g) => g.id !== gid);
          saveState(st);
          return redirect(res, '/adminpannel/?p=games');
        }
        const title = cleanText(pval('title'), 120);
        const u = pval('url').trim();
        const thumb = pval('thumb').trim();
        let cid = parseInt(pval('category_id', '0'), 10) || 0;
        if (pval('new_category').trim()) {
          const cname = pval('new_category').trim().slice(0, 60);
          let cat = st.categories.find((c) => c.name === cname);
          if (!cat) {
            cat = { id: st.nextIds.cat++, name: cname, slug: uniqueSlug(st.categories, cname), description: '' };
            st.categories.push(cat);
          }
          cid = cat.id;
        }
        if (title && /^https?:\/\//i.test(u) && thumb && cid) {
          const slug = uniqueSlug(st.games, pval('slug').trim() || title, gid);
          const obj = {
            title, slug, description: pval('description').trim(), thumb, banner: pval('banner').trim(),
            url: u, url_hash: urlHash(u), category_id: cid,
            featured: 'featured' in post ? 1 : 0, status: 'status' in post ? 1 : 0,
          };
          if (gid) {
            const idx = st.games.findIndex((x) => x.id === gid);
            if (idx >= 0) st.games[idx] = { ...st.games[idx], ...obj };
          } else {
            st.games.push({ id: st.nextIds.game++, plays: 0, created_at: new Date().toISOString(), ...obj });
          }
          saveState(st);
          return redirect(res, '/adminpannel/?p=games');
        }
        return redirect(res, `/adminpannel/?p=game_edit${gid ? `&id=${gid}` : ''}`);
      }

      if (sub === 'fetch') {
        const doAct = pval('do');
        if (doAct === 'fetch') {
          const cnt = Math.max(1, Math.min(100, parseInt(pval('count', '50'), 10) || 50));
          const catF = pval('category').trim().toLowerCase();
          const installed = new Set(st.games.map((g) => g.url_hash));
          const pool = loadCatalog().filter((g) => (!catF || String(g.c || '').toLowerCase() === catF) && !installed.has(urlHash(g.u)));
          for (let i = pool.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [pool[i], pool[j]] = [pool[j], pool[i]];
          }
          st.fetched = pool.slice(0, cnt);
          saveState(st);
        } else if (doAct === 'install') {
          const rawPicks = post['pick[]'];
          const picks = (Array.isArray(rawPicks) ? rawPicks : rawPicks ? [rawPicks] : []).map(Number);
          picks.forEach((idx) => {
            const g = st.fetched[idx];
            if (!g) return;
            const h = urlHash(g.u);
            if (st.games.some((x) => x.url_hash === h)) return;
            let cat = st.categories.find((c) => c.name === g.c);
            if (!cat) {
              cat = { id: st.nextIds.cat++, name: g.c, slug: uniqueSlug(st.categories, g.c), description: '' };
              st.categories.push(cat);
            }
            st.games.push({
              id: st.nextIds.game++, title: cleanText(g.t, 120), slug: uniqueSlug(st.games, g.t),
              description: cleanText(g.d || '', 4000), thumb: g.i, banner: '', url: g.u, url_hash: h,
              category_id: cat.id, plays: 0, featured: 0, status: 1, created_at: new Date().toISOString(),
            });
          });
          st.fetched = [];
          saveState(st);
        } else if (doAct === 'clear') {
          st.fetched = [];
          saveState(st);
        }
        return redirect(res, '/adminpannel/?p=fetch');
      }

      if (sub === 'categories') {
        const act = pval('act');
        const cid = parseInt(pval('id', '0'), 10) || 0;
        const name = pval('name').replace(/\s+/g, ' ').trim().slice(0, 60);
        if (act === 'add' && name && !st.categories.some((c) => c.name === name)) {
          st.categories.push({ id: st.nextIds.cat++, name, slug: uniqueSlug(st.categories, name), description: pval('description').trim() });
        } else if (act === 'save' && cid && name) {
          const cat = st.categories.find((c) => c.id === cid);
          if (cat) {
            cat.name = name;
            cat.slug = uniqueSlug(st.categories, pval('slug').trim() || name, cid);
            cat.description = pval('description').trim();
          }
        } else if (act === 'delete' && cid && !st.games.some((g) => g.category_id === cid)) {
          st.categories = st.categories.filter((c) => c.id !== cid);
        }
        saveState(st);
        return redirect(res, '/adminpannel/?p=categories');
      }

      if (sub === 'posts' && pval('act') === 'delete') {
        const pid = parseInt(pval('id', '0'), 10) || 0;
        st.posts = st.posts.filter((p) => p.id !== pid);
        saveState(st);
        return redirect(res, '/adminpannel/?p=posts');
      }

      if (sub === 'post_edit') {
        const pid = parseInt(qs.id || '0', 10) || 0;
        const title = pval('title').trim();
        const content = pval('content');
        if (title && content.trim()) {
          const obj = {
            title, slug: uniqueSlug(st.posts, pval('slug').trim() || title, pid),
            excerpt: pval('excerpt').trim(), content, image: pval('image').trim(), status: 'status' in post ? 1 : 0,
          };
          if (pid) {
            const idx = st.posts.findIndex((p) => p.id === pid);
            if (idx >= 0) st.posts[idx] = { ...st.posts[idx], ...obj };
          } else {
            st.posts.push({ id: st.nextIds.post++, created_at: new Date().toISOString(), ...obj });
          }
          saveState(st);
        }
        return redirect(res, '/adminpannel/?p=posts');
      }

      if (sub === 'pages' && pval('act') === 'delete') {
        const pid = parseInt(pval('id', '0'), 10) || 0;
        st.pages = st.pages.filter((p) => p.id !== pid || p.is_system);
        saveState(st);
        return redirect(res, '/adminpannel/?p=pages');
      }

      if (sub === 'page_edit') {
        const pid = parseInt(qs.id || '0', 10) || 0;
        const title = pval('title').trim();
        if (title) {
          const footer = 'footer' in post ? 1 : 0;
          const sort = parseInt(pval('sort', '0'), 10) || 0;
          if (pid) {
            const pg = st.pages.find((p) => p.id === pid);
            if (pg) { pg.title = title; pg.content = pval('content'); pg.footer = footer; pg.sort = sort; }
          } else {
            st.pages.push({ id: st.nextIds.page++, slug: uniqueSlug(st.pages, pval('slug').trim() || title), title, content: pval('content'), footer, sort, is_system: 0 });
          }
          saveState(st);
        }
        return redirect(res, '/adminpannel/?p=pages');
      }

      if (sub === 'messages') {
        const mid = parseInt(pval('id', '0'), 10) || 0;
        if (pval('act') === 'delete') st.messages = st.messages.filter((m) => m.id !== mid);
        else if (pval('act') === 'read') { const m = st.messages.find((x) => x.id === mid); if (m) m.is_read = 1; }
        saveState(st);
        return redirect(res, '/adminpannel/?p=messages');
      }

      if (sub === 'code') {
        st.settings.ads_enabled = 'ads_enabled' in post ? '1' : '0';
        st.settings.no_ads_on_game = 'no_ads_on_game' in post ? '1' : '0';
        st.settings.ad_show_label = 'ad_show_label' in post ? '1' : '0';
        st.settings.ad_mode = pval('ad_mode', 'adsterra_first');
        st.settings.adsterra_enabled = 'adsterra_enabled' in post ? '1' : '0';
        st.settings.adsense_enabled = 'adsense_enabled' in post ? '1' : '0';
        ['adsterra_popunder', 'adsterra_socialbar', 'adsterra_smartlink', 'adsterra_smartlink_2', 'adsterra_smartlink_3', 'adsterra_default_wide', 'adsterra_default_side', 'adsterra_sticky_bottom', 'adsense_pub_id', 'body_end_code'].forEach((k) => { st.settings[k] = pval(k); });
        st.settings.adsterra_smartlink_interval = String(Math.max(5, Math.min(600, parseInt(pval('adsterra_smartlink_interval', '30'), 10) || 30)));
        ['header', 'home', 'home_mid', 'home_cat', 'home_cat_1', 'home_cat_2', 'home_cat_3', 'home_cat_4', 'home_bottom', 'listing_bottom', 'game_top', 'game_below', 'game_side', 'game_side_bottom', 'game_related', 'article', 'article_bottom', 'blog_list', 'blog_bottom', 'page_top', 'page_bottom', 'footer'].forEach((sKey) => {
          st.settings[`adsterra_${sKey}`] = pval(`adsterra_${sKey}`);
          st.settings[`adsense_${sKey}`] = pval(`adsense_${sKey}`);
        });
        if ('head' in post) st.headTxt = pval('head');
        if ('ads' in post) st.adsTxt = pval('ads');
        saveState(st);
        return redirect(res, '/adminpannel/?p=code&ok=saved');
      }

      if (sub === 'settings') {
        ['site_name', 'tagline', 'contact_email', 'meta_title', 'meta_description', 'meta_keywords', 'home_about', 'gm_publisher', 'gp_sid'].forEach((k) => {
          st.settings[k] = pval(k).trim();
        });
        if (!st.settings.site_name) st.settings.site_name = 'Gamevoo Online';
        if (/^#[0-9a-f]{6}$/i.test(pval('accent').trim())) st.settings.accent = pval('accent').trim();
        if (/^#[0-9a-f]{6}$/i.test(pval('accent2').trim())) st.settings.accent2 = pval('accent2').trim();
        st.settings.default_theme = pval('default_theme') === 'dark' ? 'dark' : 'light';
        st.settings.theme_toggle = 'theme_toggle' in post ? '1' : '0';
        st.settings.per_page = String(Math.max(8, Math.min(60, parseInt(pval('per_page', '24'), 10) || 24)));
        st.settings.blog_per_page = String(Math.max(4, Math.min(30, parseInt(pval('blog_per_page', '10'), 10) || 10)));
        st.settings.home_posts = String(Math.max(0, Math.min(20, parseInt(pval('home_posts', '6'), 10) || 6)));
        st.settings.logo = pval('logo_url').trim();
        st.settings.favicon = pval('favicon_url').trim();
        saveState(st);
        return redirect(res, '/adminpannel/?p=settings&ok=saved');
      }

      return redirect(res, '/adminpannel/');
    }

    return send(res, 'Bad Request', 400);
  }

  // Handle GET
  if (seg[0] === 'adframe' && seg.length === 1) {
    const k = String(qs.k || '').replace(/[^a-f0-9]/gi, '');
    const w = Math.max(120, Math.min(1000, parseInt(qs.w || '728', 10) || 728));
    const h = Math.max(40, Math.min(800, parseInt(qs.h || '90', 10) || 90));
    if (!/^[a-f0-9]{16,64}$/i.test(k)) return send(res, 'Bad Request', 400, 'text/plain');
    return send(
      res,
      `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><style>html,body{margin:0;padding:0;background:transparent;overflow:hidden;display:flex;align-items:center;justify-content:center;width:100%;height:100%}</style></head><body><script>atOptions={'key':'${k}','format':'iframe','height':${h},'width':${w},'params':{}};</script><script data-cfasync="false" src="https://bicea.org/22/${k}"></script></body></html>`,
      200,
      'text/html; charset=utf-8',
      { 'X-Robots-Tag': 'noindex, nofollow' }
    );
  }

  if (!seg.length) {
    return send(res, renderHome(st, baseUrl), 200, 'text/html; charset=utf-8', {
      'Cache-Control': 'public, max-age=60, s-maxage=60, stale-while-revalidate=30',
    });
  }

  if (seg[0] === 'adminpannel' && seg.length === 1) {
    const sub = qs.p || 'dashboard';
    if (sub === 'logout') {
      return redirect(res, '/adminpannel/', 'gvo_gate=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0');
    }
    if (!verifyCookieToken(req.headers.cookie)) {
      return send(res, renderGate(st));
    }
    const flashMsg = qs.ok ? ['ok', 'Changes saved.'] : null;
    return send(res, renderAdmin(st, sub, qs, baseUrl, flashMsg));
  }

  if (seg[0] === 'api' && seg[1] === 'games' && seg.length === 2) {
    const perPage = Math.max(12, Math.min(60, parseInt(qs.limit || '36', 10) || 36));
    const pageNum = Math.max(1, parseInt(qs.page || '1', 10) || 1);
    const sort = String(qs.sort || 'new');
    const catSlug = String(qs.cat || '').trim();
    const secSlug = String(qs.section || '').trim();
    const onlyPrem = qs.premium === '1' || qs.premium === 'true';
    const qStr = String(qs.q || '').trim().toLowerCase();
    let list = st.games.filter((g) => g.status === 1);
    if (onlyPrem || secSlug) {
      list = list.filter((g) => g.is_premium);
    }
    if (secSlug) {
      const secs = Array.isArray(st.premiumSections) ? st.premiumSections : [];
      const secObj = secs.find((s) => s.slug === secSlug);
      list = secObj ? list.filter((g) => Array.isArray(g.premium_sections) && g.premium_sections.includes(secObj.title)) : [];
    }
    if (catSlug) {
      const c = st.categories.find((x) => x.slug === catSlug);
      list = c ? list.filter((g) => g.category_id === c.id) : [];
    }
    if (qStr) {
      list = list.filter((g) => g.title.toLowerCase().includes(qStr));
    }
    const start = (pageNum - 1) * perPage;
    let sliceList;
    if (sort === 'rotate' && list.length > 0) {
      const bVal = /^\d+$/.test(String(qs.b || '')) ? parseInt(qs.b, 10) : currentRotationBucket();
      const n = list.length;
      const step = pickStride(n, bVal, 7);
      const offset = rotationStart(n, bVal, 7);
      const end = Math.min(n, start + perPage);
      sliceList = [];
      for (let idx = start; idx < end; idx++) {
        sliceList.push(list[(offset + idx * step) % n]);
      }
    } else {
      if (sort === 'popular') list.sort((a, b) => b.plays - a.plays || b.id - a.id);
      else if (sort === 'id') list.sort((a, b) => b.id - a.id);
      else list.sort((a, b) => b.created_at.localeCompare(a.created_at) || b.id - a.id);
      sliceList = list.slice(start, start + perPage);
    }
    const chunk = sliceList.map((g) => ({
      slug: g.slug,
      title: g.title,
      thumb: assetUrl(g.thumb),
      vip: g.is_premium ? 1 : 0,
    }));
    return send(res, JSON.stringify({ items: chunk, hasMore: start + perPage < list.length, total: list.length }), 200, 'application/json; charset=utf-8');
  }

  if (seg[0] === 'api' && seg[1] === 'vip-src' && seg.length === 2) {
    const appId = parseInt(qs.id || '0', 10) || 0;
    const rawUrl = appId ? await resolveVipFrameUrl(appId) : '';
    const dev = qs.mobile === '1' ? 'mobile' : 'desktop';
    const src = rawUrl ? buildVipIframeUrl(rawUrl, appId, baseUrl, dev) : '';
    return send(res, JSON.stringify({ ok: Boolean(src), src }), 200, 'application/json; charset=utf-8', {
      'Cache-Control': 'public, max-age=300, s-maxage=300',
    });
  }

  if (seg[0] === 'games' && seg.length === 1) {
    const perPage = 36;
    const pubGames = st.games.filter((g) => g.status === 1).sort((a, b) => b.created_at.localeCompare(a.created_at) || b.id - a.id);
    const pageNum = Math.max(1, parseInt(qs.page || '1', 10) || 1);
    const chunk = pubGames.slice((pageNum - 1) * perPage, pageNum * perPage);
    const hasMore = pageNum * perPage < pubGames.length ? '1' : '0';
    const body = `<h1 class="page-title">All Games</h1><p class="muted lead">Browse all ${pubGames.length.toLocaleString()} free online games, scroll down to load more.</p>${renderAd(st, 'home', false)}<div class="grid grid-big" id="infiniteGrid" data-api="/api/games?sort=new" data-page="${pageNum}" data-has-more="${hasMore}">${chunk.map((g) => gameCard(g)).join('')}</div>${hasMore === '1' ? '<div class="load-more-wrap"><button type="button" class="btn-play" id="loadMoreBtn">Load More Games</button></div>' : ''}${renderAd(st, 'listing_bottom', false)}`;
    return send(res, renderLayout(st, body, `All ${pubGames.length.toLocaleString()} Free Online Games | ${getSet(st, 'site_name')}`, '', baseUrl, false, {
      canonical: `${baseUrl}games`,
      description: `Browse and play ${pubGames.length.toLocaleString()}+ free HTML5 browser games on ${getSet(st, 'site_name')}.`,
    }));
  }

  if (seg[0] === 'popular' && seg.length === 1) {
    const perPage = 36;
    const pubGames = st.games.filter((g) => g.status === 1).sort((a, b) => b.plays - a.plays || b.id - a.id);
    const pageNum = Math.max(1, parseInt(qs.page || '1', 10) || 1);
    const chunk = pubGames.slice((pageNum - 1) * perPage, pageNum * perPage);
    const hasMore = pageNum * perPage < pubGames.length ? '1' : '0';
    const body = `<h1 class="page-title">&#128293; Hot &amp; Most Played Games</h1><p class="muted lead">The most played HTML5 games on ${e(getSet(st, 'site_name'))}.</p>${renderAd(st, 'home', false)}<div class="grid grid-big" id="infiniteGrid" data-api="/api/games?sort=popular" data-page="${pageNum}" data-has-more="${hasMore}">${chunk.map((g, i) => gameCard(g, i % 2 === 0 ? 'Hot' : 'Top rated')).join('')}</div>${hasMore === '1' ? '<div class="load-more-wrap"><button type="button" class="btn-play" id="loadMoreBtn">Load More Games</button></div>' : ''}${renderAd(st, 'listing_bottom', false)}`;
    return send(res, renderLayout(st, body, `Hot & Trending Games | ${getSet(st, 'site_name')}`, '', baseUrl, false, {
      canonical: `${baseUrl}popular`,
      description: `Play the hottest and most popular free online games on ${getSet(st, 'site_name')}.`,
    }));
  }

  if (seg[0] === 'new' && seg.length === 1) {
    const perPage = 36;
    const pubGames = st.games.filter((g) => g.status === 1).sort((a, b) => b.id - a.id);
    const pageNum = Math.max(1, parseInt(qs.page || '1', 10) || 1);
    const chunk = pubGames.slice((pageNum - 1) * perPage, pageNum * perPage);
    const hasMore = pageNum * perPage < pubGames.length ? '1' : '0';
    const body = `<h1 class="page-title">&#10024; New Games</h1><p class="muted lead">Freshly added browser games ready to play instantly.</p>${renderAd(st, 'home', false)}<div class="grid grid-big" id="infiniteGrid" data-api="/api/games?sort=id" data-page="${pageNum}" data-has-more="${hasMore}">${chunk.map((g) => gameCard(g, 'New')).join('')}</div>${hasMore === '1' ? '<div class="load-more-wrap"><button type="button" class="btn-play" id="loadMoreBtn">Load More Games</button></div>' : ''}${renderAd(st, 'listing_bottom', false)}`;
    return send(res, renderLayout(st, body, `New Free Online Games | ${getSet(st, 'site_name')}`, '', baseUrl, false, {
      canonical: `${baseUrl}new`,
      description: `Discover newly added free HTML5 browser games on ${getSet(st, 'site_name')}.`,
    }));
  }

  if (seg[0] === 'premium' && seg.length <= 2) {
    const secSlug = seg.length === 2 ? seg[1] : '';
    const pageNum = Math.max(1, parseInt(qs.page || '1', 10) || 1);
    const html = renderPremium(st, baseUrl, secSlug, pageNum);
    if (html) {
      return send(res, html, 200, 'text/html; charset=utf-8', !secSlug ? {
        'Cache-Control': 'public, max-age=60, s-maxage=60, stale-while-revalidate=30',
      } : {});
    }
  }

  if (seg[0] === 'category' && seg.length === 2) {
    const c = st.categories.find((x) => x.slug === seg[1]);
    if (c) {
      const perPage = 36;
      const cgames = st.games.filter((g) => g.status === 1 && g.category_id === c.id).sort((a, b) => b.created_at.localeCompare(a.created_at) || b.id - a.id);
      const pageNum = Math.max(1, parseInt(qs.page || '1', 10) || 1);
      const chunk = cgames.slice((pageNum - 1) * perPage, pageNum * perPage);
      const hasMore = pageNum * perPage < cgames.length ? '1' : '0';
      const body = `<h1 class="page-title">${e(c.name)} Games</h1><p class="muted lead">${cgames.length.toLocaleString()} games in this category, all playable instantly in your browser.</p>${renderAd(st, 'home', false)}<div class="grid grid-big" id="infiniteGrid" data-api="/api/games?cat=${e(c.slug)}" data-page="${pageNum}" data-has-more="${hasMore}">${chunk.map((g) => gameCard(g)).join('')}</div>${hasMore === '1' ? '<div class="load-more-wrap"><button type="button" class="btn-play" id="loadMoreBtn">Load More Games</button></div>' : ''}${renderAd(st, 'listing_bottom', false)}`;
      return send(res, renderLayout(st, body, `Free ${c.name} Games Online (${cgames.length.toLocaleString()}) | ${getSet(st, 'site_name')}`, '', baseUrl, false, {
        canonical: `${baseUrl}category/${c.slug}`,
        description: `Play ${cgames.length.toLocaleString()} free ${c.name} games online instantly in your browser on ${getSet(st, 'site_name')}.`,
        image: cgames[0] ? assetUrl(cgames[0].thumb) : '',
      }));
    }
  }

  if (seg[0] === 'game' && seg.length === 2) {
    const g = st.games.find((x) => x.slug === seg[1] && x.status === 1);
    if (g) {
      g.plays = (g.plays || 0) + 1;
      const cat = st.categories.find((c) => c.id === g.category_id) || { name: 'Arcade', slug: 'arcade' };
      const related = st.games.filter((x) => x.status === 1 && x.category_id === g.category_id && x.id !== g.id).slice(0, 26);
      if (related.length < 26) {
        const seen = new Set([g.id, ...related.map((r) => r.id)]);
        related.push(...st.games.filter((x) => x.status === 1 && !seen.has(x.id)).slice(0, 26 - related.length));
      }
      const paras = String(g.description || '').trim().split(/\n{2,}/).filter((p) => p.trim()).map((p) => `<p>${e(p.trim())}</p>`).join('');
      const bgImg = assetUrl(g.banner || g.thumb);
      const sideGames = related.slice(0, 14).map((r, i) => gameCard(r, i < 6 ? (i % 2 === 0 ? 'Hot' : 'Top rated') : 'New')).join('');
      const bottomGames = gameGrid(related.slice(14, 26), 'grid-sm', (_, i) => (i % 3 === 0 ? 'Hot' : i % 3 === 1 ? 'Top rated' : ''));
      const appId = vipAppId(g);
      let gSrc = frameSrc(g, st);
      if (g.is_premium && appId) {
        const rawCdn = await resolveVipFrameUrl(appId);
        const isMobUa = /Mobi|Android|iPhone|iPad/i.test(String(req.headers['user-agent'] || ''));
        gSrc = rawCdn ? buildVipIframeUrl(rawCdn, appId, baseUrl, isMobUa ? 'mobile' : 'desktop') : '';
      }
      const vipBadge = g.is_premium ? `<a class="eg-badge eg-badge-vip" href="/premium" style="position:static;display:inline-block;vertical-align:middle;margin-right:6px">VIP</a>` : '';
      const body = `
<div class="game-layout eg-player-layout">
  <div class="game-main">
    <div class="player" id="player" data-src="${e(gSrc)}" data-vip-id="${e(appId || '')}" data-launch="frame">
      <div class="cover" style="background-image:url('${e(bgImg)}')">
        <div class="cover-in">
          <img src="${e(assetUrl(g.thumb))}" alt="${e(g.title)}" width="200" height="150">
          <button type="button" class="btn-play" id="playBtn">&#9654; Play Now</button>
          <small>${g.is_premium ? '&#11088; VIP Game &middot; ' : ''}Free &middot; No download &middot; Plays in your browser</small>
        </div>
      </div>
    </div>
    <div class="player-bar" data-slug="${e(g.slug)}" data-title="${e(g.title)}" data-thumb="${e(assetUrl(g.thumb))}">
      <div class="player-title-wrap">
        <h1 class="player-title">${vipBadge}${e(g.title)}</h1>
        <span class="muted small">&middot; <a href="/category/${e(cat.slug)}">${e(cat.name)}</a> &middot; &#127918; ${e(fmtNum(g.plays))} plays</span>
      </div>
      <span class="player-actions">
        <button type="button" class="btn-sm" id="likeGame" title="Like">&#128077; <span id="likeCount">0</span></button>
        <button type="button" class="btn-sm" id="dislikeGame" title="Dislike">&#128078;</button>
        <button type="button" class="btn-sm" id="addFavoritesGame" title="Add to Favorites">&#10084; Favorite</button>
        <button type="button" class="btn-sm" id="expandBtn" title="Theater Mode">&#8690;</button>
        <button type="button" class="btn-sm" id="reloadBtn" title="Reload">&#8635;</button>
        <button type="button" class="btn-sm" id="fsBtn" title="Fullscreen">&#9974;</button>
      </span>
    </div>
    ${renderAd(st, 'game_top', true)}
    ${bottomGames}
    ${renderAd(st, 'game_below', true)}
    <section class="prose box"><h2>About ${e(g.title)}</h2>${paras}</section>
  </div>
  <aside class="game-side">
    <div class="grid grid-side">${sideGames}</div>
    ${renderAd(st, 'game_side', true)}
    ${renderAd(st, 'game_side_bottom', true)}
  </aside>
</div>
${renderAd(st, 'game_related', true)}`;
      const gameUrl = `${baseUrl}game/${g.slug}`;
      return send(res, renderLayout(st, body, `${g.title} - Play Free Online | ${getSet(st, 'site_name')}`, '', baseUrl, true, {
        canonical: gameUrl,
        description: excerpt(g.description, 160) || `Play ${g.title} online for free in your browser on ${getSet(st, 'site_name')}.`,
        image: assetUrl(g.thumb),
        jsonLd: [
          {
            '@context': 'https://schema.org',
            '@type': 'VideoGame',
            name: g.title,
            description: excerpt(g.description, 300),
            image: assetUrl(g.thumb),
            url: gameUrl,
            genre: cat.name,
            gamePlatform: 'Web Browser',
            applicationCategory: 'Game',
            operatingSystem: 'Any',
            offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
          },
          {
            '@context': 'https://schema.org',
            '@type': 'BreadcrumbList',
            itemListElement: [
              { '@type': 'ListItem', position: 1, name: 'Home', item: baseUrl },
              { '@type': 'ListItem', position: 2, name: cat.name, item: `${baseUrl}category/${cat.slug}` },
              { '@type': 'ListItem', position: 3, name: g.title, item: gameUrl },
            ],
          },
        ],
      }));
    }
  }

  if (seg[0] === 'search' && seg.length === 1) {
    const qStr = String(qs.q || '').trim().slice(0, 60);
    const matches = qStr ? st.games.filter((g) => g.status === 1 && g.title.toLowerCase().includes(qStr.toLowerCase())).sort((a, b) => b.plays - a.plays) : [];
    const body = `<nav class="crumbs"><a href="/">Home</a> &rsaquo; <span>Search</span></nav><h1 class="page-title">${qStr ? `Search results for "${e(qStr)}"` : 'Search games'}</h1><p class="muted lead">${qStr ? `${matches.length} game(s) found.` : 'Type a game name in the search box above.'}</p>${matches.length ? gameGrid(matches.slice(0, 48)) : '<div class="empty">No games found.</div>'}`;
    return send(res, renderLayout(st, body, `Search | ${getSet(st, 'site_name')}`, qStr, baseUrl, false, { canonical: `${baseUrl}search`, noindex: true }));
  }

  if (seg[0] === 'blog' && seg.length === 1) {
    const pubPosts = st.posts.filter((p) => p.status === 1).sort((a, b) => b.created_at.localeCompare(a.created_at));
    const cards = pubPosts
      .map(
        (p) =>
          `<a class="post-card" href="/blog/${e(p.slug)}">${p.image ? `<img loading="lazy" src="${e(assetUrl(p.image))}" alt="${e(p.title)}">` : ''}<span class="pc-body"><small>${e(fmtDate(p.created_at))}</small><b>${e(p.title)}</b><span>${e(excerpt(p.excerpt || p.content, 130))}</span></span></a>`
      )
      .join('');
    const body = `<nav class="crumbs"><a href="/">Home</a> &rsaquo; <span>Blog</span></nav><h1 class="page-title">Blog</h1><p class="muted lead">Tips, guides and ideas for getting more out of free online games.</p>${renderAd(st, 'blog_list', false)}<div class="posts">${cards}</div>${renderAd(st, 'blog_bottom', false)}`;
    return send(res, renderLayout(st, body, `Blog | ${getSet(st, 'site_name')}`, '', baseUrl));
  }

  if (seg[0] === 'blog' && seg.length === 2) {
    const p = st.posts.find((x) => x.slug === seg[1] && x.status === 1);
    if (p) {
      const others = st.posts.filter((x) => x.status === 1 && x.id !== p.id).slice(0, 3);
      const otherCards = others
        .map((o) => `<a class="post-card" href="/blog/${e(o.slug)}">${o.image ? `<img loading="lazy" src="${e(assetUrl(o.image))}" alt="${e(o.title)}">` : ''}<span class="pc-body"><small>${e(fmtDate(o.created_at))}</small><b>${e(o.title)}</b></span></a>`)
        .join('');
      const body = `<nav class="crumbs"><a href="/">Home</a> &rsaquo; <a href="/blog">Blog</a> &rsaquo; <span>${e(p.title)}</span></nav><article class="article"><h1 class="page-title">${e(p.title)}</h1><p class="muted small">Published ${e(fmtDate(p.created_at))} &middot; ${e(getSet(st, 'site_name'))}</p>${p.image ? `<img class="article-img" src="${e(assetUrl(p.image))}" alt="${e(p.title)}">` : ''}${renderAd(st, 'article', false)}<div class="prose">${fillTokens(p.content, st, baseUrl)}</div>${renderAd(st, 'article_bottom', false)}</article>${others.length ? `<section><div class="sec-head"><h2>More articles</h2></div><div class="posts">${otherCards}</div></section>` : ''}`;
      return send(res, renderLayout(st, body, `${p.title} | ${getSet(st, 'site_name')}`, '', baseUrl));
    }
  }

  if (seg.length === 1) {
    const p = st.pages.find((x) => x.slug === seg[0]);
    if (p) {
      let extra = '';
      if (p.slug === 'contact-us') {
        if ('sent' in qs) extra = '<div class="notice ok">Thank you! Your message has been received.</div>';
        else {
          extra = `${'err' in qs ? '<div class="notice err">Please fill in your name, a valid email and a message.</div>' : ''}<form method="post" class="form box" action="/contact-us"><label>Your name<input name="name" required maxlength="100"></label><label>Email address<input type="email" name="email" required maxlength="150"></label><label>Message<textarea name="message" rows="6" required maxlength="3000"></textarea></label><input type="text" name="website" class="hp" tabindex="-1" autocomplete="off" aria-hidden="true"><button class="btn-play" type="submit">Send message</button></form>`;
        }
      }
      const body = `<nav class="crumbs"><a href="/">Home</a> &rsaquo; <span>${e(p.title)}</span></nav><article class="article narrow"><h1 class="page-title">${e(p.title)}</h1>${renderAd(st, 'page_top', false)}<div class="prose">${fillTokens(p.content, st, baseUrl)}</div>${extra}${renderAd(st, 'page_bottom', false)}</article>`;
      return send(res, renderLayout(st, body, `${p.title} | ${getSet(st, 'site_name')}`, '', baseUrl));
    }
  }

  if (clean === 'google6fc1f558a106b9a5.html') {
    return send(res, 'google-site-verification: google6fc1f558a106b9a5.html\n', 200, 'text/html; charset=utf-8');
  }

  if (clean === 'robots.txt') {
    const txt = `User-agent: *\nAllow: /\nDisallow: /adminpannel/\nDisallow: /install/\nDisallow: /search\nDisallow: /adframe\nDisallow: /api/\n\nSitemap: ${baseUrl}sitemap.xml\n`;
    return send(res, txt, 200, 'text/plain; charset=utf-8');
  }

  if (clean === 'sitemap.xml') {
    const activeCount = st.games.reduce((n, g) => n + (g.status === 1 ? 1 : 0), 0);
    const gameChunks = Math.max(1, Math.ceil(activeCount / SITEMAP_CHUNK));
    const entries = [`<sitemap><loc>${e(baseUrl)}sitemap-main.xml</loc></sitemap>`];
    for (let i = 1; i <= gameChunks; i++) {
      entries.push(`<sitemap><loc>${e(baseUrl)}sitemap-games-${i}.xml</loc></sitemap>`);
    }
    const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${entries.join('')}</sitemapindex>`;
    return send(res, xml, 200, 'application/xml; charset=utf-8');
  }

  if (clean === 'sitemap-main.xml') {
    const urls = [
      { loc: baseUrl, p: '1.0', f: 'hourly' },
      { loc: `${baseUrl}games`, p: '0.9', f: 'daily' },
      { loc: `${baseUrl}premium`, p: '0.9', f: 'hourly' },
      { loc: `${baseUrl}popular`, p: '0.9', f: 'daily' },
      { loc: `${baseUrl}new`, p: '0.9', f: 'daily' },
      { loc: `${baseUrl}blog`, p: '0.8', f: 'weekly' },
    ];
    st.categories.forEach((c) => urls.push({ loc: `${baseUrl}category/${c.slug}`, p: '0.8', f: 'daily' }));
    (Array.isArray(st.premiumSections) ? st.premiumSections : []).forEach((s) =>
      urls.push({ loc: `${baseUrl}premium/${s.slug}`, p: '0.8', f: 'daily' })
    );
    st.posts.filter((p) => p.status === 1).forEach((p) => urls.push({ loc: `${baseUrl}blog/${p.slug}`, p: '0.7', f: 'monthly' }));
    st.pages.forEach((p) => urls.push({ loc: `${baseUrl}${p.slug}`, p: '0.5', f: 'monthly' }));
    const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls.map((u) => `<url><loc>${e(u.loc)}</loc><changefreq>${u.f}</changefreq><priority>${u.p}</priority></url>`).join('')}</urlset>`;
    return send(res, xml, 200, 'application/xml; charset=utf-8');
  }

  const smGameMatch = /^sitemap-games-(\d+)\.xml$/.exec(clean);
  if (smGameMatch) {
    const idx = Math.max(1, parseInt(smGameMatch[1], 10) || 1);
    const active = st.games.filter((g) => g.status === 1);
    const start = (idx - 1) * SITEMAP_CHUNK;
    const chunk = active.slice(start, start + SITEMAP_CHUNK);
    if (chunk.length) {
      const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${chunk.map((g) => `<url><loc>${e(`${baseUrl}game/${g.slug}`)}</loc><changefreq>weekly</changefreq><priority>0.7</priority></url>`).join('')}</urlset>`;
      return send(res, xml, 200, 'application/xml; charset=utf-8');
    }
  }

  return send(res, renderLayout(st, '<div class="empty big404"><h1>404</h1><p>Sorry, we could not find that page.</p><p><a class="btn-play" href="/">Back to home</a> <a class="btn-sm" href="/games">Browse games</a></p></div>', `Page not found | ${getSet(st, 'site_name')}`, '', baseUrl), 404);
};
