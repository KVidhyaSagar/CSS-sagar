import { NextRequest } from 'next/server';
import * as cheerio from 'cheerio';

export const runtime = 'nodejs';
export const maxDuration = 60;

const ALLOWED_HOSTS = new Set([
  'lycamobile.co.uk', 'www.lycamobile.co.uk',
  'smarty.co.uk', 'www.smarty.co.uk',
  'lebara.co.uk', 'www.lebara.co.uk',
  'giffgaff.com', 'www.giffgaff.com'
]);

const BOT_NAME = 'LycaKeywordResearchBot';
const USER_AGENT = 'LycaKeywordResearchBot/1.0 (+website content analysis)';
const STOP_WORDS = new Set((
  'a an and are as at be been but by can could did do does for from had has have he her here hers him his how i if in into is it its may me more most my no not of on or our out over she should so some than that the their them then there these they this those to too under up us very was we were what when where which who will with you your about after all also any back before between both each first get gets getting go going good great help home just like make many mobile new now one only other page plan plans sim than use using used website visit welcome unlimited data deal deals offer offers buy shop customer customers phone phones number calling call international services service price pricing cost cheap cheapest best uk england online available order top support faq find out learn read discover explore'.split(/\s+/)
));

type RobotsRule = { type: 'allow' | 'disallow'; path: string };

function emit(controller: ReadableStreamDefaultController, value: unknown) {
  controller.enqueue(new TextEncoder().encode(JSON.stringify(value) + '\n'));
}

function normaliseUrl(raw: string) {
  const url = new URL(raw);
  url.hash = '';
  url.search = '';
  if (url.pathname !== '/') url.pathname = url.pathname.replace(/\/+$/, '');
  return url.toString();
}

async function fetchWithTimeout(url: string, timeoutMs = 6500): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      signal: controller.signal,
      redirect: 'manual',
      headers: {
        'User-Agent': USER_AGENT,
        Accept: 'text/html,application/xhtml+xml'
      },
      cache: 'no-store'
    });
  } finally {
    clearTimeout(timer);
  }
}

async function fetchHtml(url: string): Promise<{ status: number; html: string }> {
  const response = await fetchWithTimeout(url);
  if (response.status >= 300 && response.status < 400) {
    const location = response.headers.get('location');
    if (location) {
      const nextUrl = new URL(location, url);
      if (nextUrl.protocol.startsWith('http') && nextUrl.hostname === new URL(url).hostname) {
        return fetchHtml(nextUrl.toString());
      }
    }
  }
  if (!response.ok) return { status: response.status, html: '' };

  const contentType = response.headers.get('content-type') || '';
  if (!contentType.includes('text/html') && !contentType.includes('application/xhtml+xml')) {
    return { status: response.status, html: '' };
  }

  const html = (await response.text()).slice(0, 2_000_000);
  return { status: response.status, html };
}

async function robotsRules(origin: string): Promise<RobotsRule[] | null> {
  try {
    const response = await fetchWithTimeout(origin + '/robots.txt', 4000);
    if (!response.ok) return [];
    const text = (await response.text()).slice(0, 200_000);
    const groups: Array<{ agents: string[]; rules: RobotsRule[] }> = [];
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

      if (key === 'user-agent') {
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
    return chosen.flatMap(group => group.rules);
  } catch {
    return null;
  }
}

function isAllowedByRobots(path: string, rules: RobotsRule[] | null) {
  if (rules === null) return false;
  const matches = rules
    .filter(rule => path.startsWith(rule.path))
    .sort((a, b) => b.path.length - a.path.length);
  if (!matches.length) return true;
  if (matches[0].type === 'allow') return true;
  const longest = matches[0].path.length;
  return !matches.some(rule => rule.type === 'allow' && rule.path.length === longest);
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
    .slice(0, 30)
    .map(([term, count]) => ({ term, count }));
}

export async function POST(request: NextRequest) {
  let body: { domains?: unknown; limit?: unknown };
  try {
    body = await request.json();
  } catch {
    return new Response('Invalid JSON body.', { status: 400 });
  }

  const rawDomains = Array.isArray(body.domains) ? body.domains.slice(0, 4) : [];
  const limit = Math.max(1, Math.min(25, Number(body.limit) || 10));
  const origins: string[] = [];

  for (const rawValue of rawDomains) {
    if (typeof rawValue !== 'string' || !rawValue.trim()) {
      return new Response('Each domain must be a valid website URL.', { status: 400 });
    }
    try {
      const candidate = new URL(rawValue.includes('://') ? rawValue : 'https://' + rawValue);
      if (!['http:', 'https:'].includes(candidate.protocol) || candidate.username || candidate.password || !ALLOWED_HOSTS.has(candidate.hostname)) {
        return new Response('Unsupported domain: ' + candidate.hostname + '. Allowed: Lycamobile UK, SMARTY, Lebara and giffgaff.', { status: 400 });
      }
      if (!origins.includes(candidate.origin)) origins.push(candidate.origin);
    } catch {
      return new Response('Invalid domain: ' + rawValue, { status: 400 });
    }
  }

  if (!origins.length) {
    return new Response('Add at least one supported competitor domain.', { status: 400 });
  }

  const stream = new ReadableStream({
    async start(controller) {
      let totalPages = 0;
      try {
        emit(controller, { type: 'log', message: 'Crawl queued for ' + origins.length + ' domain(s), up to ' + limit + ' pages each.' });

        for (const origin of origins) {
          const host = new URL(origin).hostname;
          emit(controller, { type: 'log', message: 'Checking ' + host + ' robots.txt…' });
          const rules = await robotsRules(origin);

          if (rules === null) {
            emit(controller, { type: 'log', message: 'Could not read robots.txt for ' + host + '; skipping this domain as a precaution.' });
            continue;
          }

          const queue = [origin + '/'];
          const seen = new Set<string>();
          let pagesForDomain = 0;

          while (queue.length && pagesForDomain < limit) {
            const current = queue.shift()!;
            let cleanUrl: string;
            try {
              cleanUrl = normaliseUrl(current);
            } catch {
              continue;
            }
            if (seen.has(cleanUrl)) continue;
            seen.add(cleanUrl);

            const parsedUrl = new URL(cleanUrl);
            if (parsedUrl.hostname !== host || !isAllowedByRobots(parsedUrl.pathname, rules)) {
              continue;
            }

            try {
              const fetched = await fetchHtml(cleanUrl);
              if (!fetched.html) {
                emit(controller, { type: 'log', message: 'Skipped ' + cleanUrl + ' (HTTP ' + fetched.status + ' or non-HTML response).' });
                continue;
              }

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
                .get()
                .filter(value => value.length > 3)
                .slice(0, 80);
              const bodyText = $('body').text().replace(/\s+/g, ' ').trim();
              const wordCount = (bodyText.match(/[a-z0-9][a-z0-9'-]*/gi) || []).length;
              const keywords = extractKeywords(title + ' ' + description + ' ' + h1.join(' ') + ' ' + headings.join(' ') + ' ' + bodyText);

              const page = {
                domain: host,
                url: cleanUrl,
                title,
                description,
                h1,
                headings,
                wordCount,
                keywords,
                status: fetched.status
              };

              emit(controller, { type: 'page', page });
              pagesForDomain++;
              totalPages++;
              emit(controller, { type: 'log', message: 'Crawled ' + host + ': ' + cleanUrl });

              $('a[href]').each((_, element) => {
                if (queue.length >= 500) return;
                const href = $(element).attr('href');
                if (!href || href.startsWith('#') || /^(mailto:|tel:|javascript:)/i.test(href)) return;
                try {
                  const link = new URL(href, cleanUrl);
                  if (
                    link.hostname === host &&
                    ['http:', 'https:'].includes(link.protocol) &&
                    !/\.(pdf|jpg|jpeg|png|gif|webp|svg|zip|docx?|xlsx?|mp4|mp3)(\?|$)/i.test(link.pathname)
                  ) {
                    const next = normaliseUrl(link.toString());
                    if (!seen.has(next) && !queue.includes(next)) queue.push(next);
                  }
                } catch {
                  // Ignore malformed links.
                }
              });
            } catch (error) {
              emit(controller, {
                type: 'log',
                message: 'Error on ' + cleanUrl + ': ' + (error instanceof Error ? error.message : 'fetch failed')
              });
            }
          }

          emit(controller, { type: 'log', message: 'Finished ' + host + ': ' + pagesForDomain + ' page(s).' });
        }

        emit(controller, { type: 'done', message: 'Crawl completed. ' + totalPages + ' page(s) collected.' });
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
