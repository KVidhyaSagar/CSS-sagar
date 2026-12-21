import { NextRequest } from 'next/server';
import * as cheerio from 'cheerio';

export const runtime = 'nodejs';
export const maxDuration = 60;

const ROOT_DOMAINS = [
  'lycamobile.co.uk',
  'smarty.co.uk',
  'idmobile.co.uk',
  'voxi.co.uk',
  'giffgaff.com',
  'lebara.co.uk'
];
const ALLOWED_HOSTS = new Set(ROOT_DOMAINS.flatMap(domain => [domain, 'www.' + domain]));
const BOT_NAME = 'LycaKeywordResearchBot';
const USER_AGENT = 'LycaKeywordResearchBot/1.0 (+public website page discovery)';
const STOP_WORDS = new Set((
  'a an and are as at be been but by can could did do does for from had has have he her here hers him his how i if in into is it its may me more most my no not of on or our out over she should so some than that the their them then there these they this those to too under up us very was we were what when where which who will with you your about after all also any back before between both each first get gets getting go going good great help home just like make many mobile new now one only other page plan plans sim than use using used website visit welcome unlimited data deal deals offer offers buy shop customer customers phone phones number calling call international services service price pricing cost cheap cheapest best uk england online available order top support faq find out learn read discover explore'.split(/\s+/)
));

type RobotsRule = { type: 'allow' | 'disallow'; path: string };
type RobotsInfo = { rules: RobotsRule[]; sitemaps: string[] };
type StreamController = ReadableStreamDefaultController<Uint8Array>;

function emit(controller: StreamController, value: unknown) {
  controller.enqueue(new TextEncoder().encode(JSON.stringify(value) + '\n'));
}

function rootDomain(hostname: string) {
  return hostname.toLowerCase().replace(/^www\./, '');
}
function normaliseUrl(raw: string) {
  const url = new URL(raw);
  url.hash = '';
  url.search = '';
  if (url.pathname !== '/') url.pathname = url.pathname.replace(/\/+$/, '');
  return url.toString();
}
function allowedHost(hostname: string, root: string) {
  return rootDomain(hostname) === root && ALLOWED_HOSTS.has(hostname.toLowerCase());
}
async function fetchWithTimeout(url: string, timeoutMs = 3500): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      signal: controller.signal,
      redirect: 'manual',
      headers: {
        'User-Agent': USER_AGENT,
        Accept: 'text/html,application/xhtml+xml,application/xml,text/xml,*/*'
      },
      cache: 'no-store'
    });
  } finally {
    clearTimeout(timer);
  }
}
async function fetchSameSite(url: string, root: string, timeoutMs = 3500, redirects = 0): Promise<Response> {
  const response = await fetchWithTimeout(url, timeoutMs);
  if (response.status >= 300 && response.status < 400 && redirects < 3) {
    const location = response.headers.get('location');
    if (location) {
      const nextUrl = new URL(location, url);
      if (['http:', 'https:'].includes(nextUrl.protocol) && allowedHost(nextUrl.hostname, root)) {
        return fetchSameSite(nextUrl.toString(), root, timeoutMs, redirects + 1);
      }
    }
  }
  return response;
}
async function fetchHtml(url: string, root: string): Promise<{ status: number; html: string; finalUrl: string }> {
  const response = await fetchSameSite(url, root);
  const finalUrl = response.url || url;
  if (!response.ok) return { status: response.status, html: '', finalUrl };
  const contentType = response.headers.get('content-type') || '';
  if (!contentType.includes('text/html') && !contentType.includes('application/xhtml+xml')) {
    return { status: response.status, html: '', finalUrl };
  }
  const html = (await response.text()).slice(0, 1_800_000);
  return { status: response.status, html, finalUrl };
}
async function robotsInfo(origin: string, root: string): Promise<RobotsInfo | null> {
  try {
    const response = await fetchSameSite(origin + '/robots.txt', root, 3000);
    if (response.status === 404 || response.status === 410) return { rules: [], sitemaps: [] };
    if (!response.ok) return null;
    const text = (await response.text()).slice(0, 200_000);
    const groups: Array<{ agents: string[]; rules: RobotsRule[] }> = [];
    const sitemaps: string[] = [];
    let agents: string[] = [];
    let rules: RobotsRule[] = [];
    const flush = () => {
      if (agents.length) groups.push({ agents, rules });
      agents = [];
      rules = [];
    };
    for (const rawLine of text.split(/\r?\n/)) {
      const line = rawLine.split('#')[0].trim();
      if (!line) continue;
      const separator = line.indexOf(':');
      if (separator < 0) continue;
      const key = line.slice(0, separator).trim().toLowerCase();
      const value = line.slice(separator + 1).trim();
      if (key === 'sitemap' && value) {
        try {
          const sitemapUrl = new URL(value, origin);
          if (allowedHost(sitemapUrl.hostname, root)) sitemaps.push(sitemapUrl.toString());
        } catch {}
      } else if (key === 'user-agent') {
        if (rules.length) flush();
        agents.push(value.toLowerCase());
      } else if ((key === 'allow' || key === 'disallow') && agents.length && value) {
        rules.push({ type: key, path: value });
      }
    }
    flush();
    const exactGroups = groups.filter(group => group.agents.includes(BOT_NAME.toLowerCase()));
    const wildcardGroups = groups.filter(group => group.agents.includes('*'));
    const chosen = exactGroups.length ? exactGroups : wildcardGroups;
    return { rules: chosen.flatMap(group => group.rules), sitemaps: [...new Set(sitemaps)] };
  } catch {
    return null;
  }
}
function isAllowedByRobots(path: string, rules: RobotsRule[]) {
  const matches = rules
    .filter(rule => path.startsWith(rule.path))
    .sort((a, b) => b.path.length - a.path.length);
  if (!matches.length) return true;
  const longest = matches[0].path.length;
  return !matches.some(rule => rule.type === 'disallow' && rule.path.length === longest);
}
async function sitemapUrls(origin: string, root: string, robotsSitemaps: string[]) {
  const initial = [...robotsSitemaps, origin + '/sitemap.xml', origin + '/sitemap_index.xml'];
  const visited = new Set<string>();
  const pageUrls: string[] = [];
  const sitemapQueue = initial.slice(0, 8);
  while (sitemapQueue.length && visited.size < 12 && pageUrls.length < 500) {
    const sitemap = sitemapQueue.shift()!;
    if (visited.has(sitemap)) continue;
    visited.add(sitemap);
    try {
      const response = await fetchSameSite(sitemap, root, 3000);
      if (!response.ok) continue;
      const contentType = response.headers.get('content-type') || '';
      if (contentType && !contentType.includes('xml') && !contentType.includes('text/plain')) continue;
      const xml = (await response.text()).slice(0, 1_800_000);
      const $ = cheerio.load(xml, { xmlMode: true });
      const locations = $('loc').map((_, element) => $(element).text().trim()).get().filter(Boolean);
      for (const raw of locations) {
        try {
          const url = new URL(raw, origin);
          if (!allowedHost(url.hostname, root) || !['http:', 'https:'].includes(url.protocol)) continue;
          if (/sitemap[^/]*\.xml(?:$|\?)/i.test(url.pathname) && !visited.has(url.toString()) && visited.size + sitemapQueue.length < 12) {
            sitemapQueue.push(url.toString());
          } else if (!/\.(xml|gz|pdf|jpg|jpeg|png|gif|webp|svg|zip|docx?|xlsx?|mp4|mp3)$/i.test(url.pathname)) {
            const clean = normaliseUrl(url.toString());
            if (!pageUrls.includes(clean)) pageUrls.push(clean);
          }
        } catch {}
      }
    } catch {}
  }
  return pageUrls;
}
function extractKeywords(text: string) {
  const words = (text.toLowerCase().match(/[a-z][a-z0-9'-]{2,}/g) || [])
    .filter(word => !STOP_WORDS.has(word) && !/^\d+$/.test(word));
  const counts = new Map<string, number>();
  for (let index = 0; index < words.length; index++) {
    const word = words[index];
    counts.set(word, (counts.get(word) || 0) + 1);
    if (index < words.length - 1) {
      const phrase = word + ' ' + words[index + 1];
      counts.set(phrase, (counts.get(phrase) || 0) + 1);
    }
  }
  return [...counts.entries()]
    .filter(([term, count]) => count >= 2 && term.length > 3)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 25)
    .map(([term, count]) => ({ term, count }));
}
async function crawlOneDomain(origin: string, limit: number, controller: StreamController) {
  const root = rootDomain(new URL(origin).hostname);
  emit(controller, { type: 'log', message: 'Checking robots.txt and sitemap for ' + root + '…' });
  const robots = await robotsInfo(origin, root);
  if (!robots) {
    emit(controller, { type: 'log', message: 'Could not read robots.txt for ' + root + '; skipped as a precaution.' });
    emit(controller, { type: 'domain-done', domain: root, pages: 0 });
    return 0;
  }
  const sitemap = await sitemapUrls(origin, root, robots.sitemaps);
  const queue = [...sitemap, origin + '/'];
  const seen = new Set<string>();
  let count = 0;
  while (queue.length && count < limit) {
    const current = queue.shift()!;
    let cleanUrl = '';
    try { cleanUrl = normaliseUrl(current); } catch { continue; }
    if (seen.has(cleanUrl)) continue;
    seen.add(cleanUrl);
    const parsed = new URL(cleanUrl);
    if (!allowedHost(parsed.hostname, root) || !isAllowedByRobots(parsed.pathname, robots.rules)) continue;
    try {
      const fetched = await fetchHtml(cleanUrl, root);
      if (!fetched.html) {
        emit(controller, { type: 'log', message: 'Skipped ' + cleanUrl + ' (HTTP ' + fetched.status + ' or non-HTML).' });
        continue;
      }
      const finalUrl = normaliseUrl(fetched.finalUrl || cleanUrl);
      const final = new URL(finalUrl);
      if (!allowedHost(final.hostname, root)) continue;
      const $ = cheerio.load(fetched.html);
      $('script, style, noscript, svg, iframe, header, footer, nav').remove();
      const title = $('title').first().text().trim();
      const description = (
        $('meta[name="description"]').attr('content') ||
        $('meta[property="og:description"]').attr('content') ||
        ''
      ).trim();
      const h1 = $('h1').map((_, element) => $(element).text().trim()).get().filter(Boolean);
      const headings = $('h1, h2, h3, h4, h5, h6')
        .map((_, element) => (element as any).tagName.toUpperCase() + ': ' + $(element).text().trim())
        .get().filter(value => value.length > 3).slice(0, 60);
      const bodyText = $('body').text().replace(/\s+/g, ' ').trim();
      const wordCount = (bodyText.match(/[a-z0-9][a-z0-9'-]*/gi) || []).length;
      const keywords = extractKeywords(title + ' ' + description + ' ' + h1.join(' ') + ' ' + headings.join(' ') + ' ' + bodyText);
      emit(controller, {
        type: 'page',
        page: {
          domain: root,
          url: finalUrl,
          title,
          description,
          h1,
          headings,
          wordCount,
          keywords,
          status: fetched.status
        }
      });
      count++;
      emit(controller, { type: 'log', message: 'Discovered ' + root + ': ' + finalUrl });
      $('a[href]').each((_, element) => {
        if (queue.length >= 700) return;
        const href = $(element).attr('href');
        if (!href || href.startsWith('#') || /^(mailto:|tel:|javascript:)/i.test(href)) return;
        try {
          const link = new URL(href, finalUrl);
          if (
            allowedHost(link.hostname, root) &&
            ['http:', 'https:'].includes(link.protocol) &&
            !/\.(pdf|jpg|jpeg|png|gif|webp|svg|zip|docx?|xlsx?|mp4|mp3)(?:\?|$)/i.test(link.pathname)
          ) {
            const next = normaliseUrl(link.toString());
            if (!seen.has(next) && !queue.includes(next)) queue.push(next);
          }
        } catch {}
      });
    } catch (error) {
      emit(controller, { type: 'log', message: 'Error on ' + cleanUrl + ': ' + (error instanceof Error ? error.message : 'fetch failed') });
    }
  }
  emit(controller, { type: 'log', message: 'Completed ' + root + ': ' + count + ' page(s) sampled.' });
  emit(controller, { type: 'domain-done', domain: root, pages: count });
  return count;
}

export async function POST(request: NextRequest) {
  let body: { domains?: unknown; limit?: unknown };
  try {
    body = await request.json();
  } catch {
    return new Response('Invalid JSON body.', { status: 400 });
  }
  const rawDomains = Array.isArray(body.domains) ? body.domains.slice(0, 6) : [];
  const limit = Math.max(1, Math.min(20, Number(body.limit) || 8));
  const origins: string[] = [];
  for (const value of rawDomains) {
    if (typeof value !== 'string' || !value.trim()) return new Response('Each domain must be a website hostname.', { status: 400 });
    try {
      const candidate = new URL(value.includes('://') ? value : 'https://' + value);
      const root = rootDomain(candidate.hostname);
      if (!['http:', 'https:'].includes(candidate.protocol) || candidate.username || candidate.password || !ROOT_DOMAINS.includes(root) || !allowedHost(candidate.hostname, root)) {
        return new Response('Unsupported domain: ' + candidate.hostname + '. Use Lyca Mobile, SMARTY, iD Mobile, VOXI, giffgaff or Lebara UK.', { status: 400 });
      }
      const origin = 'https://' + root;
      if (!origins.includes(origin)) origins.push(origin);
    } catch {
      return new Response('Invalid domain: ' + value, { status: 400 });
    }
  }
  if (!origins.length) return new Response('The crawl needs at least one supported domain.', { status: 400 });

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      try {
        emit(controller, { type: 'log', message: 'Page discovery started for ' + origins.length + ' UK domains. Limit: ' + limit + ' pages per domain.' });
        const counts = await Promise.all(origins.map(origin => crawlOneDomain(origin, limit, controller)));
        const total = counts.reduce((sum, value) => sum + value, 0);
        emit(controller, { type: 'done', message: 'Page discovery finished. ' + total + ' page(s) collected across ' + origins.length + ' domains.', total });
      } catch (error) {
        emit(controller, { type: 'error', error: error instanceof Error ? error.message : 'Crawler failed.' });
      } finally {
        controller.close();
      }
    }
  });
  return new Response(stream, {
    headers: {
      'Content-Type': 'application/x-ndjson; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      'X-Accel-Buffering': 'no'
    }
  });
}
