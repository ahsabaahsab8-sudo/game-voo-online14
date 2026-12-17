const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const path = require('path');

const ROOT = fs.existsSync(path.join(process.cwd(), 'data', 'catalog.json'))
  ? process.cwd()
  : path.resolve(__dirname, '..');
const SITE_ORIGIN = 'https://www.gamevoo.online';
const WIDGET_URI = 'ui://widget/gamevoo-player.html';
const PROTOCOL_VERSION = '2025-03-26';
const MIME_SKYBRIDGE = 'text/html+skybridge';
const MIME_MCP_APP = 'text/html;profile=mcp-app';

const FRAME_DOMAINS = [
  SITE_ORIGIN,
  'https://html5.gamemonetize.co',
  'https://html5.gamemonetize.com',
  'https://html5.gamemonetize.games',
  'https://gamemonetize.com',
  'https://gamemonetize.co',
  'https://gamemonetize.games',
  'https://www.gamemonetize.com',
];

const RESOURCE_DOMAINS = [
  SITE_ORIGIN,
  'https://img.gamemonetize.com',
  'https://html5.gamemonetize.co',
  'https://html5.gamemonetize.com',
];

const WIDGET_META = {
  'openai/widgetPrefersBorder': true,
  'openai/widgetDomain': SITE_ORIGIN,
  'openai/widgetDescription':
    'Interactive Gamevoo arcade card & inline HTML5 player backed by 24,895+ GameMonetize games.',
  'openai/widgetCSP': {
    connect_domains: [SITE_ORIGIN],
    resource_domains: RESOURCE_DOMAINS,
    frame_domains: FRAME_DOMAINS,
  },
  ui: {
    prefersBorder: true,
    csp: {
      connectDomains: [SITE_ORIGIN],
      resourceDomains: RESOURCE_DOMAINS,
      frameDomains: FRAME_DOMAINS,
    },
  },
};

const TOOL_META = {
  'openai/outputTemplate': WIDGET_URI,
  'openai/widgetAccessible': true,
  'openai/toolInvocation/invoking': 'Searching Gamevoo arcade…',
  'openai/toolInvocation/invoked': 'Games ready on Gamevoo',
  ui: {
    resourceUri: WIDGET_URI,
  },
};

let INDEX_CACHE = null;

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

function cleanText(s, maxLen = 280) {
  let t = String(s || '')
    .replace(/<[^>]+>/g, '')
    .replace(/[ \t]+/g, ' ')
    .trim();
  if (t.length > maxLen) t = `${t.slice(0, maxLen).trim()}…`;
  return t;
}

function loadCatalogIndex() {
  if (INDEX_CACHE) return INDEX_CACHE;
  const raw = fs.readFileSync(path.join(ROOT, 'data', 'catalog.json'), 'utf8');
  const rows = JSON.parse(raw);

  const usedSlugs = new Set();
  const usedCatSlugs = new Set();
  const usedHashes = new Set();
  const categories = [];
  const catByName = new Map();
  const catBySlug = new Map();
  const games = [];
  const gameBySlug = new Map();

  function fastSlug(base, set) {
    const b = slugify(base);
    let s = b;
    let i = 2;
    while (set.has(s)) {
      s = `${b}-${i++}`;
    }
    set.add(s);
    return s;
  }

  function getOrCreateCat(name) {
    const clean =
      String(name || '')
        .replace(/<[^>]+>/g, '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 60) || 'Arcade';
    if (catByName.has(clean)) return catByName.get(clean);
    const cat = {
      name: clean,
      slug: fastSlug(clean, usedCatSlugs),
      count: 0,
    };
    catByName.set(clean, cat);
    catBySlug.set(cat.slug, cat);
    categories.push(cat);
    return cat;
  }

  rows.forEach((g, idx) => {
    const title = cleanText(g.t, 120);
    const embedUrl = String(g.u || '').trim();
    const thumb = String(g.i || '').trim();
    if (!title || !embedUrl || !thumb) return;
    const h = urlHash(embedUrl);
    if (usedHashes.has(h)) return;
    usedHashes.add(h);

    const cat = getOrCreateCat(g.c || 'Arcade');
    cat.count += 1;

    const slug = fastSlug(title, usedSlugs);
    const desc = cleanText(g.d || '', 260);
    const entry = {
      id: games.length + 1,
      slug,
      title,
      description: desc,
      thumb,
      embedUrl,
      webUrl: `${SITE_ORIGIN}/game/${slug}`,
      category: cat.name,
      categorySlug: cat.slug,
      plays: ((idx * 137 + 42) % 980) + 25,
      featured: idx < 12,
      searchText: `${title} ${cat.name} ${desc}`.toLowerCase(),
    };
    games.push(entry);
    gameBySlug.set(slug, entry);
  });

  const trending = [...games].sort((a, b) => b.plays - a.plays).slice(0, 60);

  INDEX_CACHE = {
    totalGames: games.length,
    categories: categories.sort((a, b) => b.count - a.count),
    catBySlug,
    games,
    gameBySlug,
    trending,
  };
  return INDEX_CACHE;
}

function toDirectCoUrl(rawUrl) {
  return String(rawUrl || '').replace(/^https:\/\/html5\.gamemonetize\.com\//i, 'https://html5.gamemonetize.co/');
}

function escHtml(s) {
  return String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function serializeGame(g) {
  return {
    id: g.id,
    slug: g.slug,
    title: g.title,
    description: g.description,
    thumb: g.thumb,
    embedUrl: `${SITE_ORIGIN}/embed/${g.slug}`,
    directUrl: toDirectCoUrl(g.embedUrl),
    sourceUrl: g.embedUrl,
    webUrl: g.webUrl,
    category: g.category,
    categorySlug: g.categorySlug,
    plays: g.plays,
  };
}

function resolveCategory(index, rawCat) {
  if (!rawCat) return null;
  const q = String(rawCat).trim().toLowerCase();
  const s = slugify(q);
  if (index.catBySlug.has(s)) return index.catBySlug.get(s);
  return (
    index.categories.find(
      (c) =>
        c.name.toLowerCase() === q ||
        c.slug === q ||
        c.name.toLowerCase().includes(q) ||
        c.slug.includes(s),
    ) || null
  );
}

function searchGamesTool(args = {}) {
  const index = loadCatalogIndex();
  const query = String(args.query || '').trim();
  const limit = Math.max(1, Math.min(24, Number(args.limit) || 12));
  const cat = resolveCategory(index, args.category);

  const tokens = query
    .toLowerCase()
    .split(/\s+/)
    .filter((t) => t.length > 0);

  let pool = index.games;
  if (cat) {
    pool = pool.filter((g) => g.categorySlug === cat.slug);
  }

  let matches;
  if (tokens.length === 0) {
    matches = pool.slice(0, limit);
  } else {
    const scored = [];
    for (const g of pool) {
      const titleLower = g.title.toLowerCase();
      let score = 0;
      let allHit = true;
      for (const tok of tokens) {
        if (titleLower.includes(tok)) {
          score += titleLower.startsWith(tok) ? 8 : 5;
        } else if (g.searchText.includes(tok)) {
          score += 2;
        } else {
          allHit = false;
          break;
        }
      }
      if (allHit) {
        if (titleLower === query.toLowerCase()) score += 20;
        scored.push({ g, score });
      }
    }
    scored.sort((a, b) => b.score - a.score || b.g.plays - a.g.plays);
    matches = scored.slice(0, limit).map((x) => x.g);
  }

  const serialized = matches.map(serializeGame);
  const label = [query && `"${query}"`, cat && `category ${cat.name}`]
    .filter(Boolean)
    .join(' in ');

  const summary = serialized.length
    ? `Found ${serialized.length} Gamevoo games${label ? ` for ${label}` : ''} (from ${index.totalGames.toLocaleString()} games provided by GameMonetize): ${serialized
        .slice(0, 5)
        .map((g) => `${g.title} (${g.webUrl})`)
        .join(', ')}.`
    : `No games matched ${label || 'that query'} on Gamevoo. Try another keyword or browse popular categories.`;

  return {
    content: [{ type: 'text', text: summary }],
    structuredContent: {
      mode: 'list',
      query,
      category: cat ? cat.name : null,
      categorySlug: cat ? cat.slug : null,
      totalCatalogGames: index.totalGames,
      attribution: 'Games provided via GameMonetize distribution network',
      categories: index.categories.slice(0, 12),
      games: serialized,
    },
    _meta: TOOL_META,
  };
}

function browseCategoryTool(args = {}) {
  const index = loadCatalogIndex();
  const limit = Math.max(1, Math.min(24, Number(args.limit) || 12));
  const cat = resolveCategory(index, args.category);

  if (!cat) {
    const cats = index.categories;
    const summary = `Gamevoo has ${cats.length} game categories across ${index.totalGames.toLocaleString()} HTML5 games: ${cats
      .map((c) => `${c.name} (${c.count})`)
      .join(', ')}.`;
    return {
      content: [{ type: 'text', text: summary }],
      structuredContent: {
        mode: 'categories',
        totalCatalogGames: index.totalGames,
        attribution: 'Games provided via GameMonetize distribution network',
        categories: cats,
        games: index.trending.slice(0, limit).map(serializeGame),
      },
      _meta: TOOL_META,
    };
  }

  const matches = index.games
    .filter((g) => g.categorySlug === cat.slug)
    .slice(0, limit)
    .map(serializeGame);

  return {
    content: [
      {
        type: 'text',
        text: `Showing ${matches.length} of ${cat.count.toLocaleString()} ${cat.name} games on Gamevoo (powered by GameMonetize).`,
      },
    ],
    structuredContent: {
      mode: 'list',
      category: cat.name,
      categorySlug: cat.slug,
      totalCatalogGames: index.totalGames,
      attribution: 'Games provided via GameMonetize distribution network',
      categories: index.categories.slice(0, 12),
      games: matches,
    },
    _meta: TOOL_META,
  };
}

function trendingGamesTool(args = {}) {
  const index = loadCatalogIndex();
  const limit = Math.max(1, Math.min(24, Number(args.limit) || 12));
  const offset = Math.max(0, Number(args.offset) || 0);
  const picks = index.trending.slice(offset, offset + limit).map(serializeGame);

  return {
    content: [
      {
        type: 'text',
        text: `Top ${picks.length} trending games on Gamevoo right now: ${picks
          .slice(0, 5)
          .map((g) => g.title)
          .join(', ')}.`,
      },
    ],
    structuredContent: {
      mode: 'list',
      category: 'Trending',
      totalCatalogGames: index.totalGames,
      attribution: 'Games provided via GameMonetize distribution network',
      categories: index.categories.slice(0, 12),
      games: picks,
    },
    _meta: TOOL_META,
  };
}

function playGameTool(args = {}) {
  const index = loadCatalogIndex();
  const slugArg = slugify(args.slug || '');
  const titleArg = String(args.title || args.query || '').trim().toLowerCase();

  let game = args.slug ? index.gameBySlug.get(slugArg) : null;
  if (!game && titleArg) {
    game =
      index.games.find((g) => g.title.toLowerCase() === titleArg) ||
      index.games.find((g) => g.title.toLowerCase().includes(titleArg));
  }
  if (!game && args.random) {
    game = index.games[Math.floor(Math.random() * index.games.length)];
  }
  if (!game) {
    return searchGamesTool({ query: args.title || args.slug || '', limit: 8 });
  }

  const serialized = serializeGame(game);
  const related = index.games
    .filter((g) => g.categorySlug === game.categorySlug && g.slug !== game.slug)
    .slice(0, 6)
    .map(serializeGame);

  return {
    content: [
      {
        type: 'text',
        text: `Loaded "${game.title}" (${game.category}) in the Gamevoo player. Play inline or open ${game.webUrl}. Games provided by GameMonetize.`,
      },
    ],
    structuredContent: {
      mode: 'play',
      selectedGame: serialized,
      totalCatalogGames: index.totalGames,
      attribution: 'Games provided via GameMonetize distribution network',
      categories: index.categories.slice(0, 12),
      games: [serialized, ...related],
    },
    _meta: TOOL_META,
  };
}

const TOOLS = [
  {
    name: 'search_games',
    title: 'Search Gamevoo Games',
    description:
      'Search 24,895+ free HTML5 games on Gamevoo.online (provided via GameMonetize) by keyword, title, or optional category, and open an interactive grid to play inline or on gamevoo.online.',
    inputSchema: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: 'Game name or keyword (e.g. "car", "stickman", "chess", "parking").',
        },
        category: {
          type: 'string',
          description: 'Optional category filter (e.g. "Racing", "Action", "2 Player", "Puzzles").',
        },
        limit: {
          type: 'integer',
          minimum: 1,
          maximum: 24,
          description: 'Number of games to return (default 12).',
        },
      },
      additionalProperties: false,
    },
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      openWorldHint: false,
    },
    _meta: TOOL_META,
  },
  {
    name: 'browse_category',
    title: 'Browse Gamevoo Categories',
    description:
      'List all 19 game categories on Gamevoo.online or retrieve top games from a specific category.',
    inputSchema: {
      type: 'object',
      properties: {
        category: {
          type: 'string',
          description: 'Optional category name or slug (e.g. "Racing", "2 Player", "Girls", "Arcade").',
        },
        limit: {
          type: 'integer',
          minimum: 1,
          maximum: 24,
          description: 'Maximum games to return (default 12).',
        },
      },
      additionalProperties: false,
    },
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      openWorldHint: false,
    },
    _meta: TOOL_META,
  },
  {
    name: 'trending_games',
    title: 'Trending Games on Gamevoo',
    description: 'Fetch popular and trending HTML5 games from Gamevoo.online.',
    inputSchema: {
      type: 'object',
      properties: {
        limit: {
          type: 'integer',
          minimum: 1,
          maximum: 24,
          description: 'Maximum games to return (default 12).',
        },
        offset: {
          type: 'integer',
          minimum: 0,
          description: 'Pagination offset (default 0).',
        },
      },
      additionalProperties: false,
    },
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      openWorldHint: false,
    },
    _meta: TOOL_META,
  },
  {
    name: 'play_game',
    title: 'Launch Game in Gamevoo Player',
    description:
      'Launch a specific Gamevoo / GameMonetize HTML5 game directly inside the interactive player widget or provide its direct gamevoo.online link.',
    inputSchema: {
      type: 'object',
      properties: {
        slug: {
          type: 'string',
          description: 'Exact Gamevoo game slug (e.g. "digital-circus-run-and-shoot").',
        },
        title: {
          type: 'string',
          description: 'Game title to match if slug is unknown.',
        },
        random: {
          type: 'boolean',
          description: 'If true and no slug/title is provided, pick a surprise game.',
        },
      },
      additionalProperties: false,
    },
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      openWorldHint: false,
    },
    _meta: TOOL_META,
  },
];

function buildWidgetHtml() {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Gamevoo Interactive Player</title>
<style>
  :root {
    --bg: #0b0d14;
    --panel: #131624;
    --panel-hi: #1b2035;
    --border: rgba(255,255,255,0.10);
    --text: #f7f8fc;
    --muted: #9aa0b8;
    --accent: #7c5cff;
    --pink: #ff5c8a;
  }
  * { box-sizing: border-box; }
  html, body {
    margin: 0;
    padding: 0;
    background: var(--bg);
    color: var(--text);
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
  }
  .wrap {
    padding: 14px;
    max-width: 980px;
    margin: 0 auto;
  }
  .topbar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    margin-bottom: 12px;
  }
  .brand {
    display: flex;
    align-items: center;
    gap: 10px;
  }
  .badge {
    width: 34px;
    height: 34px;
    border-radius: 10px;
    background: linear-gradient(135deg, var(--accent), var(--pink));
    display: grid;
    place-items: center;
    font-weight: 900;
    font-size: 16px;
    color: #fff;
    flex-shrink: 0;
  }
  .brand h1 {
    font-size: 15px;
    margin: 0;
    font-weight: 800;
    letter-spacing: -0.2px;
  }
  .brand p {
    margin: 2px 0 0;
    font-size: 11px;
    color: var(--muted);
  }
  .search-row {
    display: flex;
    gap: 6px;
    flex: 1 1 240px;
    max-width: 360px;
  }
  .search-row input {
    flex: 1;
    min-width: 0;
    background: var(--panel);
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: 10px;
    padding: 8px 11px;
    font-size: 12.5px;
    outline: none;
  }
  .search-row input:focus {
    border-color: var(--accent);
  }
  .btn {
    border: 0;
    border-radius: 10px;
    padding: 8px 12px;
    font-size: 12px;
    font-weight: 700;
    cursor: pointer;
    color: #fff;
    background: linear-gradient(135deg, var(--accent), #5b3df5);
    text-decoration: none;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 5px;
    white-space: nowrap;
  }
  .btn-ghost {
    background: var(--panel-hi);
    border: 1px solid var(--border);
    color: var(--text);
  }
  .chips {
    display: flex;
    gap: 6px;
    overflow-x: auto;
    padding-bottom: 8px;
    margin-bottom: 10px;
    scrollbar-width: none;
  }
  .chips::-webkit-scrollbar { display: none; }
  .chip {
    background: var(--panel);
    border: 1px solid var(--border);
    color: var(--muted);
    border-radius: 999px;
    padding: 5px 11px;
    font-size: 11.5px;
    font-weight: 700;
    cursor: pointer;
    white-space: nowrap;
  }
  .chip.active, .chip:hover {
    background: rgba(124,92,255,0.22);
    border-color: var(--accent);
    color: #fff;
  }
  .player-stage {
    background: #05060b;
    border: 1px solid var(--border);
    border-radius: 16px;
    overflow: hidden;
    margin-bottom: 14px;
    display: none;
  }
  .player-stage.open { display: block; }
  .player-head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 10px 12px;
    background: var(--panel);
    border-bottom: 1px solid var(--border);
  }
  .player-title {
    font-size: 13.5px;
    font-weight: 800;
    margin: 0;
  }
  .player-sub {
    font-size: 11px;
    color: var(--muted);
  }
  .player-actions {
    display: flex;
    gap: 6px;
    flex-wrap: wrap;
  }
  .frame-box {
    position: relative;
    width: 100%;
    aspect-ratio: 16 / 9;
    min-height: 320px;
    background: #000;
  }
  .frame-box iframe {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    border: 0;
    display: block;
  }
  .player-foot {
    padding: 8px 12px;
    background: var(--panel);
    border-top: 1px solid var(--border);
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    font-size: 11px;
    color: var(--muted);
  }
  .grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(175px, 1fr));
    gap: 10px;
  }
  .card {
    background: var(--panel);
    border: 1px solid var(--border);
    border-radius: 14px;
    overflow: hidden;
    display: flex;
    flex-direction: column;
    transition: transform 0.14s ease, border-color 0.14s ease;
  }
  .card:hover {
    transform: translateY(-2px);
    border-color: rgba(124,92,255,0.55);
  }
  .thumb {
    position: relative;
    aspect-ratio: 4 / 3;
    background: #171a2b;
    overflow: hidden;
  }
  .thumb img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    display: block;
  }
  .cat-pill {
    position: absolute;
    top: 7px;
    left: 7px;
    background: rgba(8,10,18,0.78);
    border: 1px solid rgba(255,255,255,0.16);
    color: #fff;
    font-size: 10px;
    font-weight: 700;
    padding: 2px 7px;
    border-radius: 999px;
  }
  .card-body {
    padding: 9px 10px 10px;
    display: flex;
    flex-direction: column;
    gap: 8px;
    flex: 1;
    justify-content: space-between;
  }
  .card-title {
    font-size: 12.5px;
    font-weight: 800;
    line-height: 1.25;
    display: -webkit-box;
    -webkit-line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }
  .card-actions {
    display: grid;
    grid-template-columns: 1fr auto;
    gap: 6px;
  }
  .empty {
    padding: 28px;
    text-align: center;
    background: var(--panel);
    border: 1px solid var(--border);
    border-radius: 14px;
    color: var(--muted);
    font-size: 13px;
  }
  .footer-note {
    margin-top: 12px;
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    gap: 8px;
    font-size: 11px;
    color: var(--muted);
  }
  .footer-note a { color: #b7a7ff; text-decoration: none; font-weight: 700; }
</style>
</head>
<body>
<div class="wrap">
  <div class="topbar">
    <div class="brand">
      <div class="badge">G</div>
      <div>
        <h1 id="headline">Gamevoo Arcade</h1>
        <p id="subline">24,895+ HTML5 games · Provided via GameMonetize</p>
      </div>
    </div>
    <form class="search-row" id="searchForm">
      <input id="searchInput" type="search" placeholder="Search 24,895+ games…" />
      <button class="btn" type="submit">Find</button>
    </form>
  </div>

  <div class="chips" id="chips"></div>

  <div class="player-stage" id="playerStage">
    <div class="player-head">
      <div>
        <div class="player-title" id="playerTitle">Loading…</div>
        <div class="player-sub" id="playerMeta"></div>
      </div>
      <div class="player-actions">
        <button class="btn btn-ghost" id="switchMirrorBtn" type="button">Direct Mirror</button>
        <a class="btn" id="openWebBtn" href="${SITE_ORIGIN}" target="_blank" rel="noopener">Play Fullscreen on Gamevoo.online</a>
        <button class="btn btn-ghost" id="closePlayerBtn" type="button">Back to Games</button>
      </div>
    </div>
    <div class="frame-box">
      <iframe id="gameFrame" title="Gamevoo Inline Player" allowfullscreen
        allow="autoplay *; fullscreen *; gamepad *; accelerometer *; gyroscope *"></iframe>
    </div>
    <div class="player-foot">
      <span>Game served from GameMonetize official distribution network.</span>
      <span id="playerFallbackNote">If blank or blocked, use "Play Fullscreen on Gamevoo.online" above.</span>
    </div>
  </div>

  <div class="grid" id="grid"></div>
  <div class="empty" id="emptyState" style="display:none">No matching games found. Try a keyword or tap Trending.</div>

  <div class="footer-note">
    <span>Games provided via GameMonetize distribution network</span>
    <a id="browseAllLink" href="${SITE_ORIGIN}/" target="_blank" rel="noopener">Browse all 24,895+ games on Gamevoo.online →</a>
  </div>
</div>

<script>
(function () {
  var state = {
    games: [],
    categories: [],
    selectedGame: null,
    activeCategory: null,
    totalCatalogGames: 24895
  };

  function openExternal(url) {
    if (window.openai && typeof window.openai.openExternal === 'function') {
      try { window.openai.openExternal({ href: url }); return; } catch (_) {}
    }
    window.open(url, '_blank', 'noopener');
  }

  function applyPayload(payload) {
    if (!payload || typeof payload !== 'object') return;
    if (Array.isArray(payload.games)) state.games = payload.games;
    if (Array.isArray(payload.categories)) state.categories = payload.categories;
    if (payload.totalCatalogGames) state.totalCatalogGames = payload.totalCatalogGames;
    state.activeCategory = payload.category || null;
    if (payload.mode === 'play' && payload.selectedGame) {
      state.selectedGame = payload.selectedGame;
    } else if (payload.mode !== 'play') {
      state.selectedGame = null;
    }
    render();
  }

  async function runTool(name, args) {
    if (window.openai && typeof window.openai.callTool === 'function') {
      try {
        var res = await window.openai.callTool(name, args);
        if (res && res.structuredContent) {
          applyPayload(res.structuredContent);
          return;
        }
      } catch (_) {}
    }
    // Standalone HTTP fallback when previewed outside ChatGPT
    try {
      var r = await fetch('/api/mcp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: Date.now(),
          method: 'tools/call',
          params: { name: name, arguments: args }
        })
      });
      var data = await r.json();
      if (data && data.result && data.result.structuredContent) {
        applyPayload(data.result.structuredContent);
      }
    } catch (_) {}
  }

  function openInlineGame(g) {
    state.selectedGame = g;
    state.useDirectMirror = false;
    renderPlayer();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function renderPlayer() {
    var stage = document.getElementById('playerStage');
    var frame = document.getElementById('gameFrame');
    var titleEl = document.getElementById('playerTitle');
    var metaEl = document.getElementById('playerMeta');
    var openBtn = document.getElementById('openWebBtn');
    var mirrorBtn = document.getElementById('switchMirrorBtn');

    if (!state.selectedGame) {
      stage.classList.remove('open');
      frame.src = 'about:blank';
      return;
    }
    var g = state.selectedGame;
    var targetSrc = state.useDirectMirror && g.directUrl ? g.directUrl : g.embedUrl;
    titleEl.textContent = g.title;
    metaEl.textContent =
      g.category +
      (state.useDirectMirror ? ' · Direct GameMonetize (.co)' : ' · Gamevoo Player');
    if (mirrorBtn) {
      mirrorBtn.textContent = state.useDirectMirror ? 'Gamevoo Frame' : 'Direct Mirror';
      mirrorBtn.onclick = function () {
        state.useDirectMirror = !state.useDirectMirror;
        renderPlayer();
      };
    }
    openBtn.href = g.webUrl;
    openBtn.onclick = function (ev) {
      ev.preventDefault();
      openExternal(g.webUrl);
    };
    if (frame.src !== targetSrc) {
      frame.src = targetSrc;
    }
    stage.classList.add('open');
  }

  function renderChips() {
    var chips = document.getElementById('chips');
    chips.innerHTML = '';
    var list = [{ name: 'Trending', slug: '__trending' }].concat(state.categories || []);
    list.slice(0, 14).forEach(function (c) {
      var btn = document.createElement('button');
      btn.type = 'button';
      var active = (state.activeCategory === c.name) || (!state.activeCategory && c.slug === '__trending');
      btn.className = 'chip' + (active ? ' active' : '');
      btn.textContent = c.count ? (c.name + ' (' + c.count + ')') : c.name;
      btn.onclick = function () {
        if (c.slug === '__trending') runTool('trending_games', { limit: 12 });
        else runTool('browse_category', { category: c.name, limit: 12 });
      };
      chips.appendChild(btn);
    });
  }

  function renderGrid() {
    var grid = document.getElementById('grid');
    var empty = document.getElementById('emptyState');
    grid.innerHTML = '';
    if (!state.games || !state.games.length) {
      empty.style.display = 'block';
      return;
    }
    empty.style.display = 'none';

    state.games.forEach(function (g) {
      var card = document.createElement('div');
      card.className = 'card';

      var thumb = document.createElement('div');
      thumb.className = 'thumb';
      var img = document.createElement('img');
      img.src = g.thumb;
      img.alt = g.title;
      img.loading = 'lazy';
      var cat = document.createElement('span');
      cat.className = 'cat-pill';
      cat.textContent = g.category;
      thumb.appendChild(img);
      thumb.appendChild(cat);

      var body = document.createElement('div');
      body.className = 'card-body';

      var title = document.createElement('div');
      title.className = 'card-title';
      title.textContent = g.title;

      var actions = document.createElement('div');
      actions.className = 'card-actions';

      var playBtn = document.createElement('button');
      playBtn.type = 'button';
      playBtn.className = 'btn';
      playBtn.textContent = 'Play Here';
      playBtn.onclick = function () { openInlineGame(g); };

      var extLink = document.createElement('a');
      extLink.className = 'btn btn-ghost';
      extLink.href = g.webUrl;
      extLink.target = '_blank';
      extLink.rel = 'noopener';
      extLink.title = 'Open on Gamevoo.online';
      extLink.textContent = 'Web';
      extLink.onclick = function (ev) {
        ev.preventDefault();
        openExternal(g.webUrl);
      };

      actions.appendChild(playBtn);
      actions.appendChild(extLink);
      body.appendChild(title);
      body.appendChild(actions);
      card.appendChild(thumb);
      card.appendChild(body);
      grid.appendChild(card);
    });
  }

  function render() {
    var sub = document.getElementById('subline');
    sub.textContent =
      (state.totalCatalogGames || 24895).toLocaleString() +
      '+ HTML5 games · Provided via GameMonetize';
    renderChips();
    renderPlayer();
    renderGrid();
  }

  document.getElementById('searchForm').addEventListener('submit', function (e) {
    e.preventDefault();
    var q = document.getElementById('searchInput').value.trim();
    if (!q) runTool('trending_games', { limit: 12 });
    else runTool('search_games', { query: q, limit: 12 });
  });

  document.getElementById('closePlayerBtn').addEventListener('click', function () {
    state.selectedGame = null;
    renderPlayer();
  });

  document.getElementById('browseAllLink').addEventListener('click', function (ev) {
    ev.preventDefault();
    if (window.parent !== window && !window.openai) {
      window.parent.postMessage({ jsonrpc: '2.0', id: Date.now(), method: 'ui/open-link', params: { url: '${SITE_ORIGIN}/' } }, '*');
      return;
    }
    openExternal('${SITE_ORIGIN}/');
  });

  // Standard MCP Apps (SEP-1865 / Gemini / Claude) JSON-RPC postMessage bridge
  var mcpPending = {};
  var mcpInitId = null;
  function sendMcpBridge(method, params, id) {
    if (window.parent === window) return;
    var msg = { jsonrpc: '2.0', method: method, params: params || {} };
    if (id !== undefined && id !== null) msg.id = id;
    window.parent.postMessage(msg, '*');
  }

  window.addEventListener('openai:set_globals', function (ev) {
    var g = (ev && ev.detail && ev.detail.globals) || window.openai;
    if (g && g.toolOutput) applyPayload(g.toolOutput);
  });

  window.addEventListener('message', function (ev) {
    var d = ev && ev.data;
    if (!d || typeof d !== 'object') return;
    if (d.id !== undefined && d.id === mcpInitId && !d.error) {
      sendMcpBridge('ui/notifications/initialized', {});
      return;
    }
    if (d.id !== undefined && mcpPending[d.id]) {
      var resolve = mcpPending[d.id];
      delete mcpPending[d.id];
      resolve(d);
      return;
    }
    if (d.method === 'ui/notifications/tool-result' && d.params && d.params.structuredContent) {
      applyPayload(d.params.structuredContent);
    }
  });

  var origRunTool = runTool;
  runTool = async function (name, args) {
    if (!window.openai && window.parent !== window) {
      try {
        var reqId = Date.now() + Math.floor(Math.random() * 1000);
        var res = await new Promise(function (resolve) {
          mcpPending[reqId] = resolve;
          sendMcpBridge('tools/call', { name: name, arguments: args }, reqId);
          setTimeout(function () {
            if (mcpPending[reqId]) { delete mcpPending[reqId]; resolve(null); }
          }, 8000);
        });
        if (res && res.result && res.result.structuredContent) {
          applyPayload(res.result.structuredContent);
          return;
        }
      } catch (_) {}
    }
    return origRunTool(name, args);
  };

  if (window.openai && window.openai.toolOutput) {
    applyPayload(window.openai.toolOutput);
  } else if (window.parent !== window) {
    mcpInitId = 1;
    sendMcpBridge('ui/initialize', {
      appInfo: { name: 'Gamevoo', version: '1.0.0' },
      appCapabilities: {},
      protocolVersion: '2026-01-26'
    }, mcpInitId);
  } else {
    runTool('trending_games', { limit: 12 });
  }
})();
</script>
</body>
</html>`;
}

function handleJsonRpcMessage(msg, useMcpAppProfile = false) {
  if (!msg || typeof msg !== 'object') {
    return {
      jsonrpc: '2.0',
      id: null,
      error: { code: -32600, message: 'Invalid Request' },
    };
  }

  const mimeType = useMcpAppProfile ? MIME_MCP_APP : MIME_SKYBRIDGE;
  const { id, method, params } = msg;
  const isNotification = id === undefined || id === null;

  if (isNotification) {
    return null;
  }

  try {
    switch (method) {
      case 'initialize': {
        const clientProto = params && params.protocolVersion;
        return {
          jsonrpc: '2.0',
          id,
          result: {
            protocolVersion:
              typeof clientProto === 'string' && clientProto.trim()
                ? clientProto
                : PROTOCOL_VERSION,
            capabilities: {
              tools: { listChanged: false },
              resources: { subscribe: false, listChanged: false },
            },
            serverInfo: {
              name: 'gamevoo-online',
              title: 'Gamevoo.online Arcade',
              version: '1.0.0',
            },
            instructions:
              'Use search_games, browse_category, trending_games, and play_game to find and play any of the 24,895+ HTML5 games on Gamevoo.online (games provided by GameMonetize distribution network).',
          },
        };
      }

      case 'ping':
        return { jsonrpc: '2.0', id, result: {} };

      case 'tools/list':
        return {
          jsonrpc: '2.0',
          id,
          result: {
            tools: TOOLS,
          },
        };

      case 'tools/call': {
        const toolName = params && params.name;
        const args = (params && params.arguments) || {};
        let result;
        if (toolName === 'search_games') result = searchGamesTool(args);
        else if (toolName === 'browse_category') result = browseCategoryTool(args);
        else if (toolName === 'trending_games') result = trendingGamesTool(args);
        else if (toolName === 'play_game') result = playGameTool(args);
        else {
          return {
            jsonrpc: '2.0',
            id,
            error: { code: -32602, message: `Unknown tool: ${toolName}` },
          };
        }
        return { jsonrpc: '2.0', id, result };
      }

      case 'resources/list':
        return {
          jsonrpc: '2.0',
          id,
          result: {
            resources: [
              {
                uri: WIDGET_URI,
                name: 'Gamevoo Interactive Player',
                description:
                  'Interactive Gamevoo game browser and inline GameMonetize iframe player widget.',
                mimeType,
                _meta: WIDGET_META,
              },
            ],
          },
        };

      case 'resources/templates/list':
        return { jsonrpc: '2.0', id, result: { resourceTemplates: [] } };

      case 'resources/read': {
        const uri = params && params.uri;
        if (uri !== WIDGET_URI) {
          return {
            jsonrpc: '2.0',
            id,
            error: { code: -32002, message: `Resource not found: ${uri}` },
          };
        }
        return {
          jsonrpc: '2.0',
          id,
          result: {
            contents: [
              {
                uri: WIDGET_URI,
                mimeType,
                text: buildWidgetHtml(),
                _meta: WIDGET_META,
              },
            ],
          },
        };
      }

      default:
        return {
          jsonrpc: '2.0',
          id,
          error: { code: -32601, message: `Method not found: ${method}` },
        };
    }
  } catch (err) {
    return {
      jsonrpc: '2.0',
      id,
      error: {
        code: -32603,
        message: err && err.message ? err.message : 'Internal server error',
      },
    };
  }
}

function setCorsHeaders(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
  res.setHeader(
    'Access-Control-Allow-Headers',
    'Content-Type, Accept, Authorization, Mcp-Session-Id, Mcp-Protocol-Version',
  );
  res.setHeader('Access-Control-Expose-Headers', 'Mcp-Session-Id');
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    if (req.body !== undefined && req.body !== null) {
      if (typeof req.body === 'string') {
        try {
          resolve(req.body ? JSON.parse(req.body) : null);
        } catch (err) {
          reject(err);
        }
        return;
      }
      resolve(req.body);
      return;
    }
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8').trim();
      if (!text) {
        resolve(null);
        return;
      }
      try {
        resolve(JSON.parse(text));
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

async function handleEmbedRoute(slug, res) {
  const index = loadCatalogIndex();
  const game = index.gameBySlug.get(slugify(slug));
  res.setHeader('Referrer-Policy', 'origin');
  res.setHeader('Permissions-Policy', 'gamepad=*, fullscreen=*, autoplay=*, accelerometer=*, gyroscope=*');
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  if (!game) {
    res.statusCode = 404;
    res.end('<!DOCTYPE html><html><body style="margin:0;background:#0b0d14;color:#fff;font-family:sans-serif;display:grid;place-items:center;height:100vh">Game not found</body></html>');
    return;
  }

  let resolvedSrc = game.embedUrl;
  let upstreamEmpty = false;
  try {
    const r = await fetch(game.embedUrl, {
      redirect: 'follow',
      signal: AbortSignal.timeout(3500),
      headers: { Referer: `${SITE_ORIGIN}/` },
    });
    if (r.url) resolvedSrc = r.url;
    const body = await r.text();
    if (!r.ok || body.trim().length < 40) {
      upstreamEmpty = true;
    }
  } catch (_) {
    resolvedSrc = toDirectCoUrl(game.embedUrl);
  }

  res.statusCode = 200;
  if (upstreamEmpty) {
    res.end(`<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escHtml(game.title)}</title>
<style>
  html,body{margin:0;height:100%;background:#0b0d14;color:#f7f8fc;font-family:system-ui,sans-serif;display:grid;place-items:center;text-align:center;padding:20px}
  .box{max-width:420px;background:#131624;border:1px solid rgba(255,255,255,0.12);border-radius:16px;padding:22px}
  h2{margin:0 0 8px;font-size:17px}
  p{margin:0 0 16px;font-size:13px;color:#9aa0b8;line-height:1.5}
  a{display:inline-block;background:linear-gradient(135deg,#7c5cff,#5b3df5);color:#fff;text-decoration:none;font-weight:700;font-size:13px;padding:10px 16px;border-radius:10px}
</style></head><body><div class="box">
  <h2>Game Archive Offline</h2>
  <p>${escHtml(game.title)} returned an empty game file from GameMonetize's CDN. Open it on Gamevoo.online or tap Back to Games to play another game.</p>
  <a href="${escHtml(game.webUrl)}" target="_blank" rel="noopener">Open on Gamevoo.online</a>
</div></body></html>`);
    return;
  }

  res.end(`<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="referrer" content="origin">
<title>${escHtml(game.title)} | Gamevoo</title>
<style>
  html,body,iframe{margin:0;padding:0;width:100%;height:100%;border:0;overflow:hidden;background:#000;display:block}
</style></head><body>
<iframe src="${escHtml(resolvedSrc)}" allowfullscreen scrolling="no"
  allow="autoplay *; fullscreen *; gamepad *; accelerometer *; gyroscope *; clipboard-write *"></iframe>
</body></html>`);
}

async function handler(req, res) {
  setCorsHeaders(res);

  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.end();
    return;
  }

  const reqUrl = String(req.url || '/api/mcp');
  const urlPath = reqUrl.split('?')[0].replace(/^\/+|\/+$/g, '');
  if (req.method === 'GET' && urlPath.startsWith('embed/')) {
    return handleEmbedRoute(urlPath.slice('embed/'.length), res);
  }
  const queryPart = reqUrl.includes('?') ? reqUrl.split('?')[1] : '';
  const searchParams = new URLSearchParams(queryPart);
  const ua = String(req.headers['user-agent'] || '').toLowerCase();
  const hostParam = String(searchParams.get('host') || '').toLowerCase();
  const useMcpAppProfile =
    urlPath === 'gemini-mcp' ||
    urlPath === 'api/gemini-mcp' ||
    hostParam === 'gemini' ||
    hostParam === 'mcp-app' ||
    (!ua.includes('openai') && !ua.includes('chatgpt') && (ua.includes('google') || ua.includes('gemini')));

  if (req.method === 'GET') {
    if (searchParams.get('preview') === '1') {
      res.statusCode = 200;
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.end(buildWidgetHtml());
      return;
    }
    const accept = String(req.headers.accept || '');
    if (accept.includes('text/event-stream') && !accept.includes('application/json')) {
      res.statusCode = 405;
      res.setHeader('Allow', 'POST, OPTIONS');
      res.end('Method Not Allowed: stateless MCP server uses POST.');
      return;
    }
    const index = loadCatalogIndex();
    res.statusCode = 200;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(
      JSON.stringify({
        ok: true,
        server: 'gamevoo-online',
        protocolVersion: PROTOCOL_VERSION,
        widgetMimeType: useMcpAppProfile ? MIME_MCP_APP : MIME_SKYBRIDGE,
        endpoint: `${SITE_ORIGIN}/api/mcp`,
        geminiEndpoint: `${SITE_ORIGIN}/gemini-mcp`,
        totalGames: index.totalGames,
        categories: index.categories.length,
        tools: TOOLS.map((t) => t.name),
        widgetPreview: `${SITE_ORIGIN}/api/mcp?preview=1`,
      }),
    );
    return;
  }

  if (req.method === 'DELETE') {
    res.statusCode = 200;
    res.end();
    return;
  }

  if (req.method !== 'POST') {
    res.statusCode = 405;
    res.setHeader('Allow', 'GET, POST, DELETE, OPTIONS');
    res.end('Method Not Allowed');
    return;
  }

  let body;
  try {
    body = await readJsonBody(req);
  } catch (_) {
    res.statusCode = 400;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(
      JSON.stringify({
        jsonrpc: '2.0',
        id: null,
        error: { code: -32700, message: 'Parse error' },
      }),
    );
    return;
  }

  if (Array.isArray(body)) {
    const replies = body.map((m) => handleJsonRpcMessage(m, useMcpAppProfile)).filter(Boolean);
    if (!replies.length) {
      res.statusCode = 202;
      res.end();
      return;
    }
    res.statusCode = 200;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify(replies));
    return;
  }

  const reply = handleJsonRpcMessage(body, useMcpAppProfile);
  if (!reply) {
    res.statusCode = 202;
    res.end();
    return;
  }

  res.statusCode = 200;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(reply));
}

module.exports = handler;

if (require.main === module) {
  const port = Number(process.env.MCP_PORT || 8787);
  const srv = http.createServer((req, res) => handler(req, res));
  srv.listen(port, () => {
    const idx = loadCatalogIndex();
    console.log(
      `Gamevoo MCP Server listening on http://localhost:${port}/api/mcp (${idx.totalGames} games, ${idx.categories.length} categories).`,
    );
    console.log(`Widget browser preview: http://localhost:${port}/api/mcp?preview=1`);
  });
}
