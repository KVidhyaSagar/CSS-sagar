'use client';

import { useEffect, useMemo, useRef, useState } from 'react';

type RankRecord = {
  keyword: string;
  domain: string;
  position: number;
  url: string;
  volume: number | null;
  difficulty: number | null;
  intent: string;
  checkedAt: string;
};
type RankSnapshot = {
  id: string;
  importedAt: number;
  label: string;
  source: string;
  records: RankRecord[];
};
type CrawledPage = {
  domain: string;
  url: string;
  title: string;
  description: string;
  h1: string[];
  headings: string[];
  wordCount: number;
  keywords: { term: string; count: number }[];
  status: number;
};
type SavedPage = CrawledPage & {
  firstSeenAt: number;
  lastSeenAt: number;
  lastScanId: string;
  seenInLatestScan: boolean;
  newInLatestScan: boolean;
};
type CrawlEvent = {
  type: string;
  message?: string;
  domain?: string;
  page?: CrawledPage;
  error?: string;
  total?: number;
};
type GapRow = {
  keyword: string;
  lyca: RankRecord | null;
  competitors: { domain: string; record: RankRecord }[];
  volume: number | null;
  difficulty: number | null;
  intent: string;
  bestPosition: number;
  overlap: number;
};

const STORAGE_KEY = 'lyca-domain-vs-domain-v3';
const DOMAINS = [
  'lycamobile.co.uk',
  'smarty.co.uk',
  'idmobile.co.uk',
  'voxi.co.uk',
  'giffgaff.com',
  'lebara.co.uk'
];
const BRAND: Record<string, string> = {
  'lycamobile.co.uk': 'Lyca Mobile',
  'smarty.co.uk': 'SMARTY',
  'idmobile.co.uk': 'iD Mobile',
  'voxi.co.uk': 'VOXI',
  'giffgaff.com': 'giffgaff',
  'lebara.co.uk': 'Lebara'
};

function normaliseDomain(value: string) {
  return value.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').split('/')[0].split(':')[0];
}
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '"') {
      if (quoted && text[i + 1] === '"') { cell += '"'; i++; }
      else quoted = !quoted;
    } else if (ch === ',' && !quoted) {
      row.push(cell.trim()); cell = '';
    } else if ((ch === '\n' || ch === '\r') && !quoted) {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell.trim()); cell = '';
      if (row.some(v => v !== '')) rows.push(row);
      row = [];
    } else {
      cell += ch;
    }
  }
  row.push(cell.trim());
  if (row.some(v => v !== '')) rows.push(row);
  return rows;
}
function safeNumber(value: string | undefined): number | null {
  if (!value || !value.trim()) return null;
  const n = Number(value.replace(/,/g, '').replace(/%$/, ''));
  return Number.isFinite(n) ? n : null;
}
function formatNumber(value: number | null | undefined) {
  return value === null || value === undefined ? '—' : new Intl.NumberFormat('en-GB').format(value);
}
function formatDate(value: number) {
  return new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }).format(new Date(value));
}
function csvDownload(name: string, rows: (string | number | null | undefined)[][]) {
  const csv = rows.map(row => row.map(value => '"' + String(value ?? '').replace(/"/g, '""') + '"').join(',')).join('\r\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = name; a.click();
  URL.revokeObjectURL(url);
}

export default function Home() {
  const [snapshots, setSnapshots] = useState<RankSnapshot[]>([]);
  const [savedPages, setSavedPages] = useState<SavedPage[]>([]);
  const [activeTab, setActiveTab] = useState<'overview' | 'keywords' | 'pages'>('overview');
  const [keywordTab, setKeywordTab] = useState<'All' | 'Missing' | 'Weak' | 'Shared'>('Missing');
  const [domainFilter, setDomainFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [hydrated, setHydrated] = useState(false);
  const [notice, setNotice] = useState('');
  const [noticeKind, setNoticeKind] = useState<'success' | 'error' | 'info'>('info');
  const [crawlLimit, setCrawlLimit] = useState(8);
  const [running, setRunning] = useState(false);
  const [crawlLogs, setCrawlLogs] = useState<string[]>(['Ready to discover pages from the six tracked domains.']);
  const [crawlProgress, setCrawlProgress] = useState({ done: 0, total: 0 });
  const [lastCrawlAt, setLastCrawlAt] = useState<number | null>(null);
  const [seoConnection, setSeoConnection] = useState<{
    providerConfigured: boolean;
    databaseConfigured: boolean;
    databaseConnected: boolean;
    lastSync: { status?: string; completed_at?: string; keyword_count?: number; total_cost?: number; error_message?: string | null } | null;
    databaseError?: string | null;
    schedule?: string;
  } | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch('/api/seo/status', { cache: 'no-store' })
      .then(response => response.ok ? response.json() : Promise.reject(new Error('Status request failed')))
      .then(data => { if (!cancelled) setSeoConnection(data); })
      .catch(() => { if (!cancelled) setSeoConnection(null); });
    return () => { cancelled = true; };
  }, []);
  const fileInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    try {
      const stored = localStorage.getItem(STORAGE_KEY);
      if (stored) {
        const data = JSON.parse(stored);
        setSnapshots(Array.isArray(data.snapshots) ? data.snapshots : []);
        setSavedPages(Array.isArray(data.pages) ? data.pages : []);
        setLastCrawlAt(typeof data.lastCrawlAt === 'number' ? data.lastCrawlAt : null);
      }
    } catch {
      setNotice('Saved browser data could not be read. You can import your ranking CSV again.');
      setNoticeKind('error');
    }
    setHydrated(true);
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ snapshots, pages: savedPages, lastCrawlAt }));
    } catch {
      setNotice('Browser storage is full. Export your data and remove older snapshots or page records.');
      setNoticeKind('error');
    }
  }, [hydrated, snapshots, savedPages, lastCrawlAt]);

  const orderedSnapshots = useMemo(
    () => [...snapshots].sort((a, b) => b.importedAt - a.importedAt),
    [snapshots]
  );
  const latest = orderedSnapshots[0] || null;
  const previous = orderedSnapshots[1] || null;
  const latestRecords = latest?.records || [];

  const keywordIndex = useMemo(() => {
    const index = new Map<string, Map<string, RankRecord>>();
    latestRecords.forEach(record => {
      const key = record.keyword.toLowerCase();
      if (!index.has(key)) index.set(key, new Map());
      const byDomain = index.get(key)!;
      const current = byDomain.get(record.domain);
      if (!current || record.position < current.position) byDomain.set(record.domain, record);
    });
    return index;
  }, [latestRecords]);

  const gapRows = useMemo(() => {
    const rows: GapRow[] = [];
    keywordIndex.forEach((byDomain, keyword) => {
      const lyca = byDomain.get('lycamobile.co.uk') || null;
      const competitors = DOMAINS.filter(domain => domain !== 'lycamobile.co.uk')
        .map(domain => ({ domain, record: byDomain.get(domain) }))
        .filter((entry): entry is { domain: string; record: RankRecord } => Boolean(entry.record));
      const all = [lyca, ...competitors.map(item => item.record)].filter(Boolean) as RankRecord[];
      const volumeValues = all.map(r => r.volume).filter((v): v is number => v !== null);
      const kdValues = all.map(r => r.difficulty).filter((v): v is number => v !== null);
      rows.push({
        keyword,
        lyca,
        competitors,
        volume: volumeValues.length ? Math.max(...volumeValues) : null,
        difficulty: kdValues.length ? Math.max(...kdValues) : null,
        intent: all.find(r => r.intent)?.intent || '—',
        bestPosition: Math.min(...all.map(r => r.position)),
        overlap: all.length
      });
    });
    return rows;
  }, [keywordIndex]);

  const missingRows = gapRows.filter(row => !row.lyca && row.competitors.length > 0);
  const weakRows = gapRows.filter(row => row.lyca && row.competitors.some(item => item.record.position < row.lyca!.position));
  const sharedRows = gapRows.filter(row => row.overlap > 1);
  const visibleGapRows = (keywordTab === 'Missing' ? missingRows : keywordTab === 'Weak' ? weakRows : keywordTab === 'Shared' ? sharedRows : gapRows)
    .filter(row => row.keyword.includes(search.trim().toLowerCase()))
    .filter(row => domainFilter === 'all' || row.competitors.some(item => item.domain === domainFilter) || (row.lyca && domainFilter === 'lycamobile.co.uk'))
    .sort((a, b) => (b.volume || 0) - (a.volume || 0) || a.bestPosition - b.bestPosition);

  const domainStats = useMemo(() => DOMAINS.map(domain => {
    const records = latestRecords.filter(record => record.domain === domain);
    const bestByKeyword = new Map<string, number>();
    records.forEach(record => {
      const key = record.keyword.toLowerCase();
      const current = bestByKeyword.get(key);
      if (current === undefined || record.position < current) bestByKeyword.set(key, record.position);
    });
    const positions = [...bestByKeyword.values()];
    const keywords = new Set(bestByKeyword.keys());
    return {
      domain,
      count: keywords.size,
      top3: positions.filter(p => p <= 3).length,
      top10: positions.filter(p => p <= 10).length,
      top20: positions.filter(p => p <= 20).length,
      average: positions.length ? positions.reduce((a, b) => a + b, 0) / positions.length : null
    };
  }), [latestRecords]);

  const pairOverlap = useMemo(() => {
    return DOMAINS.slice(1).map(domain => {
      let count = 0;
      keywordIndex.forEach(byDomain => {
        if (byDomain.has('lycamobile.co.uk') && byDomain.has(domain)) count++;
      });
      return { domain, count };
    }).sort((a, b) => b.count - a.count);
  }, [keywordIndex]);

  const rankedPageChanges = useMemo(() => {
    if (!latest || !previous) return [];
    const oldKeys = new Set(previous.records.filter(r => r.url).map(r => r.domain + '|' + r.url.replace(/\/$/, '').toLowerCase()));
    const current = new Map<string, { domain: string; url: string; keywords: Set<string>; best: number }>();
    latest.records.filter(r => r.url).forEach(record => {
      const key = record.domain + '|' + record.url.replace(/\/$/, '').toLowerCase();
      const entry = current.get(key) || { domain: record.domain, url: record.url, keywords: new Set<string>(), best: record.position };
      entry.keywords.add(record.keyword);
      entry.best = Math.min(entry.best, record.position);
      current.set(key, entry);
    });
    return [...current.entries()].filter(([key]) => !oldKeys.has(key)).map(([, item]) => ({
      domain: item.domain, url: item.url, keywords: item.keywords.size, best: item.best
    })).sort((a, b) => a.best - b.best);
  }, [latest, previous]);

  const newlyDiscoveredPages = savedPages.filter(page => page.newInLatestScan && page.seenInLatestScan);
  const unseenPages = savedPages.filter(page => !page.seenInLatestScan).length;
  const totalKeywords = new Set(latestRecords.map(r => r.keyword.toLowerCase())).size;
  const allSixOverlap = gapRows.filter(row => row.overlap === 6).length;
  const weakCount = weakRows.length;
  const rankCoverage = latestRecords.length ? Math.round((domainStats.find(s => s.domain === 'lycamobile.co.uk')?.count || 0) / Math.max(1, totalKeywords) * 100) : 0;

  async function importFiles(files: FileList | File[]) {
    const list = Array.from(files);
    if (!list.length) return;
    try {
      const parsedFiles = await Promise.all(list.map(file => file.text().then(text => ({ name: file.name, rows: parseCsv(text) }))));
      const records: RankRecord[] = [];
      for (const file of parsedFiles) {
        if (file.rows.length < 2) continue;
        const headers = file.rows[0].map(v => v.trim().toLowerCase().replace(/^\uFEFF/, '').replace(/[\s-]+/g, '_'));
        const find = (names: string[]) => headers.findIndex(h => names.includes(h));
        const keywordIndexCsv = find(['keyword', 'query', 'search_term', 'term']);
        const domainIndexCsv = find(['domain', 'website', 'root_domain']);
        const positionIndexCsv = find(['position', 'rank', 'organic_position', 'average_position']);
        const urlIndexCsv = find(['url', 'page', 'landing_page', 'ranking_url']);
        const volumeIndexCsv = find(['volume', 'search_volume', 'monthly_volume']);
        const kdIndexCsv = find(['difficulty', 'kd', 'keyword_difficulty', 'kd_percent']);
        const intentIndexCsv = find(['intent', 'search_intent']);
        const dateIndexCsv = find(['checked_at', 'snapshot_date', 'date', 'tracking_date']);
        if (keywordIndexCsv < 0 || domainIndexCsv < 0 || positionIndexCsv < 0) {
          throw new Error(file.name + ': required columns are keyword, domain and position. See the CSV template.');
        }
        file.rows.slice(1).forEach(row => {
          const keyword = row[keywordIndexCsv]?.trim();
          const domain = normaliseDomain(row[domainIndexCsv] || '');
          const position = safeNumber(row[positionIndexCsv]);
          if (!keyword || !DOMAINS.includes(domain) || position === null || position < 1 || position > 100) return;
          records.push({
            keyword,
            domain,
            position,
            url: urlIndexCsv >= 0 ? (row[urlIndexCsv] || '').trim() : '',
            volume: volumeIndexCsv >= 0 ? safeNumber(row[volumeIndexCsv]) : null,
            difficulty: kdIndexCsv >= 0 ? safeNumber(row[kdIndexCsv]) : null,
            intent: intentIndexCsv >= 0 ? (row[intentIndexCsv] || '').trim() : '',
            checkedAt: dateIndexCsv >= 0 ? (row[dateIndexCsv] || '').trim() : ''
          });
        });
      }
      if (!records.length) throw new Error('No valid rows found. Check that domains match the six defaults and positions are between 1 and 100.');
      const dates = [...new Set(records.map(r => r.checkedAt).filter(Boolean))].sort();
      const importedAt = Date.now();
      const label = dates.length === 1 ? dates[0] : 'Imported ' + formatDate(importedAt);
      const snapshot: RankSnapshot = {
        id: 'snap-' + importedAt,
        importedAt,
        label,
        source: list.map(file => file.name).join(', '),
        records
      };
      setSnapshots(old => [snapshot, ...old].slice(0, 15));
      setNotice('Imported ' + records.length + ' ranking rows across ' + new Set(records.map(r => r.domain)).size + ' domains.'); 
      setNoticeKind('success');
      setActiveTab('overview');
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Could not import the CSV.');
      setNoticeKind('error');
    }
    if (fileInput.current) fileInput.current.value = '';
  }

  async function startCrawl() {
    setRunning(true);
    setCrawlLogs(['Starting UK page discovery across six domains…']);
    setCrawlProgress({ done: 0, total: DOMAINS.length * crawlLimit });
    setNotice('Crawl running. Discovered URLs will be saved in this browser.');
    setNoticeKind('info');
    const scanId = 'scan-' + Date.now();
    const scanStarted = Date.now();
    const found: CrawledPage[] = [];
    try {
      const response = await fetch('/api/crawl', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ domains: DOMAINS, limit: crawlLimit })
      });
      if (!response.ok || !response.body) throw new Error(await response.text() || 'Could not start the site crawler.');
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let completed = false;
      while (true) {
        const result = await reader.read();
        if (result.done) break;
        buffer += decoder.decode(result.value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';
        for (const line of lines) {
          if (!line.trim()) continue;
          let event: CrawlEvent;
          try { event = JSON.parse(line); } catch { continue; }
          if (event.type === 'log' && event.message) setCrawlLogs(old => [...old, event.message!].slice(-80));
          if (event.type === 'page' && event.page) {
            found.push(event.page);
            setCrawlProgress(old => ({ ...old, done: old.done + 1 }));
          }
          if (event.type === 'domain-done' && event.domain) setCrawlLogs(old => [...old, 'Finished ' + BRAND[event.domain!] + '.'].slice(-80));
          if (event.type === 'error' && event.error) setNotice(event.error);
          if (event.type === 'done') {
            completed = true;
            setCrawlLogs(old => [...old, event.message || 'Discovery completed.'].slice(-80));
          }
        }
      }
      if (buffer.trim()) {
        try {
          const event: CrawlEvent = JSON.parse(buffer);
          if (event.type === 'page' && event.page) found.push(event.page);
          if (event.type === 'done') completed = true;
        } catch {}
      }
      const byUrl = new Map(found.map(page => [page.domain + '|' + page.url, page]));
      setSavedPages(old => {
        const next = new Map(old.map(page => [page.domain + '|' + page.url, page]));
        found.forEach(page => {
          const key = page.domain + '|' + page.url;
          const existing = next.get(key);
          next.set(key, {
            ...page,
            firstSeenAt: existing?.firstSeenAt || scanStarted,
            lastSeenAt: Date.now(),
            lastScanId: scanId,
            seenInLatestScan: true,
            newInLatestScan: !existing
          });
        });
        DOMAINS.forEach(domain => {
          old.filter(page => page.domain === domain && !byUrl.has(domain + '|' + page.url)).forEach(page => {
            next.set(domain + '|' + page.url, { ...page, lastScanId: scanId, seenInLatestScan: false, newInLatestScan: false });
          });
        });
        return [...next.values()].sort((a, b) => b.lastSeenAt - a.lastSeenAt);
      });
      setLastCrawlAt(Date.now());
      setNotice('Page discovery collected ' + found.length + ' pages. ' + (completed ? 'Results saved locally.' : 'The stream ended before completion; results are partial.'));
      setNoticeKind(completed ? 'success' : 'info');
      setActiveTab('pages');
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Unexpected crawler error.');
      setNoticeKind('error');
      setCrawlLogs(old => [...old, 'Crawl stopped.'].slice(-80));
    } finally {
      setRunning(false);
    }
  }

  function exportKeywords() {
    const rows: (string | number | null)[][] = [
      ['Keyword', 'Lyca position', 'Best competitor', 'Best competitor position', 'Competitors ranking', 'Overlap domains', 'Volume', 'Difficulty', 'Intent']
    ];
    visibleGapRows.forEach(row => {
      const best = [...row.competitors].sort((a, b) => a.record.position - b.record.position)[0];
      rows.push([
        row.keyword, row.lyca?.position ?? 'Missing', best ? BRAND[best.domain] : '',
        best?.record.position ?? '', row.competitors.map(item => BRAND[item.domain]).join(' | '),
        row.overlap, row.volume, row.difficulty, row.intent
      ]);
    });
    csvDownload('lyca-' + keywordTab.toLowerCase() + '-keyword-gap.csv', rows);
  }

  const commonCount = latest ? allSixOverlap : 0;
  const newRankedCount = rankedPageChanges.length;
  const domainStatus = (domain: string) => domain === 'lycamobile.co.uk' ? 'PRIMARY' : 'COMPETITOR';

  return (
    <main className="app-shell">
      <header className="app-header">
        <div className="brand-lockup">
          <div className="brand-icon">L<span>+</span></div>
          <div><div className="brand-name">LYCA <b>SEARCH INTELLIGENCE</b></div><div className="brand-caption">DOMAIN COMPARISON WORKSPACE</div></div>
        </div>
        <div className="header-right">
          <span className="region-pill"><span className="uk-flag">🇬🇧</span> UK DATABASE</span>
          <span className="engine-pill"><i/> GOOGLE ORGANIC · DESKTOP</span>
        </div>
      </header>

      <section className="page-heading">
        <div>
          <div className="breadcrumb">SEO INTELLIGENCE <span>/</span> COMPETITIVE LANDSCAPE</div>
          <h1>Domain <em>vs</em> Domain</h1>
          <p>Compare organic keyword rankings, find content gaps and spot pages entering the search results.</p>
        </div>
        <div className="heading-actions">
          <button className="button button-quiet" onClick={() => csvDownload('lyca-ranking-template.csv', [['keyword','domain','position','url','volume','difficulty','intent','checked_at']])}>↓ CSV template</button>
          <button className="button button-outline" onClick={() => fileInput.current?.click()}>↑ Import rankings</button>
          <button className="button button-primary" onClick={startCrawl} disabled={running}>{running ? <><span className="spinner"/> Discovering…</> : '⌕  Discover pages'}</button>
          <input ref={fileInput} type="file" accept=".csv,text/csv" multiple hidden onChange={e => e.target.files && importFiles(e.target.files)} />
        </div>
      </section>

      {notice && <div className={'notice ' + noticeKind}><span>{noticeKind === 'success' ? '✓' : noticeKind === 'error' ? '!' : 'i'}</span>{notice}<button onClick={() => setNotice('')}>×</button></div>}

      <section className="tracked-domains panel">
        <div className="section-top">
          <div><div className="overline">TRACKED MARKET</div><h2>Six domains · One search landscape</h2></div>
          <div className="source-state">{latest ? <><span className="source-dot ready"/> Ranking snapshot: {latest.label}</> : <><span className="source-dot pending"/> Ranking data not imported</>}</div>
        </div>
        <div className="domain-list">
          {DOMAINS.map(domain => (
            <div className={'domain-chip ' + (domain === 'lycamobile.co.uk' ? 'primary-domain' : '')} key={domain}>
              <div className="domain-avatar">{BRAND[domain].slice(0,1)}</div>
              <div className="domain-chip-copy"><strong>{BRAND[domain]}</strong><small>{domain}</small></div>
              <span className="domain-tag">{domainStatus(domain)}</span>
            </div>
          ))}
        </div>
        <div className="domain-footnote">Lyca Mobile is the comparison baseline. VOXI uses its official UK domain, voxi.co.uk.</div>
      </section>

      <section className="tracked-domains panel" aria-label="Automated SEO data connection">
        <div className="section-top">
          <div>
            <div className="overline">AUTOMATED RANKING DATA</div>
            <h2>DataForSEO connection</h2>
          </div>
          <div className="source-state">
            {seoConnection?.databaseConnected && seoConnection.providerConfigured
              ? <><span className="source-dot ready"/> Integration ready</>
              : <><span className="source-dot pending"/> Setup required</>}
          </div>
        </div>
        <div className="domain-list">
          <div className="domain-chip">
            <div className="domain-avatar">D</div>
            <div className="domain-chip-copy">
              <strong>DataForSEO API</strong>
              <small>{seoConnection?.providerConfigured ? 'Credentials configured' : 'DATAFORSEO_LOGIN / DATAFORSEO_PASSWORD missing'}</small>
            </div>
            <span className="domain-tag">{seoConnection?.providerConfigured ? 'READY' : 'NOT SET'}</span>
          </div>
          <div className="domain-chip">
            <div className="domain-avatar">DB</div>
            <div className="domain-chip-copy">
              <strong>Supabase snapshot database</strong>
              <small>{seoConnection?.databaseConnected ? 'Database connected' : seoConnection?.databaseConfigured ? 'Database not reachable or schema not installed' : 'SUPABASE_URL / service role key missing'}</small>
            </div>
            <span className="domain-tag">{seoConnection?.databaseConnected ? 'READY' : 'NOT SET'}</span>
          </div>
        </div>
        <div className="domain-footnote">
          {seoConnection?.lastSync?.completed_at
            ? 'Last sync: ' + new Date(seoConnection.lastSync.completed_at).toLocaleString('en-GB') + ' · ' + formatNumber(Number(seoConnection.lastSync.keyword_count ?? 0)) + ' keyword rows · Status: ' + (seoConnection.lastSync.status ?? 'unknown')
            : 'No provider ranking snapshot saved yet.'}
          {' '}Weekly schedule: Monday 03:00 UTC (08:30 India time), once the provider and database credentials are configured.
        </div>
        {seoConnection?.databaseError && <div className="domain-footnote">Database check: {seoConnection.databaseError}</div>}
        <div className="domain-footnote">This connection imports provider-reported UK organic rankings (up to 1,000 keywords per domain, positions 1–100), search volume, keyword difficulty, CPC, intent and ranking URLs. The existing crawler remains a separate page-discovery source.</div>
      </section>

      <nav className="workspace-tabs">
        <button className={activeTab === 'overview' ? 'selected' : ''} onClick={() => setActiveTab('overview')}>Overview <span>01</span></button>
        <button className={activeTab === 'keywords' ? 'selected' : ''} onClick={() => setActiveTab('keywords')}>Keyword gap <span>02</span></button>
        <button className={activeTab === 'pages' ? 'selected' : ''} onClick={() => setActiveTab('pages')}>Page tracking <span>03</span></button>
        <div className="tab-context">UK · Organic · Desktop</div>
      </nav>

      {activeTab === 'overview' && (
        <>
          <section className="metric-grid">
            <div className="metric-card">
              <div className="metric-label">TRACKED KEYWORDS</div>
              <div className="metric-value">{latest ? formatNumber(totalKeywords) : '—'}</div>
              <div className="metric-foot">{latest ? 'Unique keywords across all domains' : 'Import rankings to calculate'}</div>
            </div>
            <div className="metric-card accent-card">
              <div className="metric-label">MISSING KEYWORDS</div>
              <div className="metric-value">{latest ? formatNumber(missingRows.length) : '—'}</div>
              <div className="metric-foot">Competitors rank · Lyca does not</div>
            </div>
            <div className="metric-card">
              <div className="metric-label">WEAK KEYWORDS</div>
              <div className="metric-value">{latest ? formatNumber(weakCount) : '—'}</div>
              <div className="metric-foot">Competitor ranking is stronger than Lyca</div>
            </div>
            <div className="metric-card">
              <div className="metric-label">ALL-DOMAIN OVERLAP</div>
              <div className="metric-value">{latest ? formatNumber(commonCount) : '—'}</div>
              <div className="metric-foot">Keywords ranked by all six domains</div>
            </div>
          </section>

          <section className="main-grid">
            <div className="panel domain-performance">
              <div className="section-top">
                <div><div className="overline">01 / ORGANIC FOOTPRINT</div><h2>Domain performance</h2></div>
                <span className="small-meta">{latest ? 'Latest imported snapshot' : 'Awaiting ranking data'}</span>
              </div>
              {!latest ? (
                <div className="empty-state"><div className="empty-icon">↥</div><strong>Ranking data needed</strong><p>Import one CSV containing keyword positions for Lyca and its competitors. The dashboard will calculate keyword counts, top positions and overlap.</p><button className="button button-outline" onClick={() => fileInput.current?.click()}>Import ranking CSV</button></div>
              ) : (
                <div className="domain-table-wrap">
                  <table className="data-table domain-table">
                    <thead><tr><th>DOMAIN</th><th>RANKED KEYWORDS</th><th>TOP 3</th><th>TOP 10</th><th>TOP 20</th><th>AVG. POSITION</th></tr></thead>
                    <tbody>{domainStats.map(stat => (
                      <tr key={stat.domain} className={stat.domain === 'lycamobile.co.uk' ? 'lyca-row' : ''}>
                        <td><div className="domain-cell"><span className="mini-avatar">{BRAND[stat.domain].slice(0,1)}</span><div><b>{BRAND[stat.domain]}</b><small>{stat.domain}</small></div>{stat.domain === 'lycamobile.co.uk' && <span className="you-pill">YOU</span>}</div></td>
                        <td className="strong-number">{formatNumber(stat.count)}</td><td>{formatNumber(stat.top3)}</td><td>{formatNumber(stat.top10)}</td><td>{formatNumber(stat.top20)}</td><td>{stat.average === null ? '—' : stat.average.toFixed(1)}</td>
                      </tr>
                    ))}</tbody>
                  </table>
                </div>
              )}
              {latest && <div className="table-note">Positions are from your imported ranking snapshot. Only positions 1–100 are accepted.</div>}
            </div>

            <div className="panel overlap-panel">
              <div className="section-top"><div><div className="overline">02 / KEYWORD INTERSECTION</div><h2>Lyca overlap</h2></div><span className="small-meta">vs. each competitor</span></div>
              {!latest ? <div className="empty-compact">Import ranking data to reveal keyword intersections.</div> : (
                <div className="overlap-list">
                  {pairOverlap.map((item, i) => {
                    const max = Math.max(1, ...pairOverlap.map(x => x.count));
                    return <div className="overlap-item" key={item.domain}><div className="overlap-label"><span>{BRAND[item.domain]}</span><b>{formatNumber(item.count)}</b></div><div className="bar-track"><div className={'bar-fill bar-' + i} style={{ width: (item.count / max * 100) + '%' }}/></div></div>;
                  })}
                  <div className="overlap-summary"><strong>{formatNumber(allSixOverlap)}</strong><span>keywords are shared by all six domains</span></div>
                </div>
              )}
            </div>
          </section>

          <section className="panel opportunities-panel">
            <div className="section-top">
              <div><div className="overline">03 / GROWTH OPPORTUNITIES</div><h2>Keywords competitors have that Lyca does not</h2></div>
              <button className="text-link" onClick={() => { setKeywordTab('Missing'); setActiveTab('keywords'); }}>View all missing keywords →</button>
            </div>
            {!latest ? <div className="empty-compact">No ranking data yet. Import a snapshot to identify missing keywords.</div> : missingRows.length === 0 ? <div className="empty-compact">No missing keywords in the imported snapshot. This may change with a broader keyword set.</div> : (
              <div className="opportunity-list">
                {missingRows.slice(0, 6).map(row => {
                  const best = [...row.competitors].sort((a, b) => a.record.position - b.record.position)[0];
                  return <div className="opportunity-row" key={row.keyword}><div className="keyword-name"><b>{row.keyword}</b><small>{row.intent}</small></div><span className="position-badge">#{best.record.position} {BRAND[best.domain]}</span><span className="muted-cell">{formatNumber(row.volume)} vol.</span><span className="muted-cell">{row.competitors.length}/5 competitors</span></div>;
                })}
              </div>
            )}
          </section>
        </>
      )}

      {activeTab === 'keywords' && (
        <section className="panel keyword-workspace">
          <div className="section-top">
            <div><div className="overline">04 / ORGANIC KEYWORD GAP</div><h2>Find ranking opportunities</h2><p className="section-description">Keyword positions are compared against Lyca as the primary domain.</p></div>
            <button className="button button-outline" disabled={!latest} onClick={exportKeywords}>↓ Export CSV</button>
          </div>
          <div className="gap-summary">
            <button className={keywordTab === 'Missing' ? 'gap-stat active' : 'gap-stat'} onClick={() => setKeywordTab('Missing')}><span>MISSING</span><b>{latest ? formatNumber(missingRows.length) : '—'}</b><small>Competitors rank, Lyca does not</small></button>
            <button className={keywordTab === 'Weak' ? 'gap-stat active' : 'gap-stat'} onClick={() => setKeywordTab('Weak')}><span>WEAK</span><b>{latest ? formatNumber(weakRows.length) : '—'}</b><small>Competitors rank above Lyca</small></button>
            <button className={keywordTab === 'Shared' ? 'gap-stat active' : 'gap-stat'} onClick={() => setKeywordTab('Shared')}><span>SHARED</span><b>{latest ? formatNumber(sharedRows.length) : '—'}</b><small>Ranked by 2+ domains</small></button>
            <button className={keywordTab === 'All' ? 'gap-stat active' : 'gap-stat'} onClick={() => setKeywordTab('All')}><span>ALL KEYWORDS</span><b>{latest ? formatNumber(gapRows.length) : '—'}</b><small>Any tracked domain ranks</small></button>
          </div>
          <div className="table-controls">
            <div className="search-wrap"><span>⌕</span><input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search keywords…"/></div>
            <select value={domainFilter} onChange={e => setDomainFilter(e.target.value)}><option value="all">All competitor domains</option>{DOMAINS.slice(1).map(d => <option key={d} value={d}>{BRAND[d]}</option>)}</select>
            <span className="table-count">{latest ? visibleGapRows.length + ' keywords' : 'No data loaded'}</span>
          </div>
          {!latest ? <div className="empty-state"><div className="empty-icon">↥</div><strong>Import a ranking CSV</strong><p>Your file should include keyword, domain and position. Volume, difficulty, intent and ranking URL are optional.</p><button className="button button-primary" onClick={() => fileInput.current?.click()}>Import rankings</button></div> : (
            <div className="table-scroll">
              <table className="data-table keyword-table">
                <thead><tr><th>KEYWORD</th><th>LYCA POSITION</th><th>BEST COMPETITOR</th><th>POSITION</th><th>OVERLAP</th><th>VOLUME</th><th>KD</th></tr></thead>
                <tbody>{visibleGapRows.map(row => {
                  const best = [...row.competitors].sort((a, b) => a.record.position - b.record.position)[0];
                  return <tr key={row.keyword}><td><b>{row.keyword}</b><small>{row.intent}</small></td><td>{row.lyca ? <span className="rank-number">#{row.lyca.position}</span> : <span className="missing-label">Not ranking</span>}</td><td>{best ? BRAND[best.domain] : '—'}</td><td>{best ? <span className="rank-number">#{best.record.position}</span> : '—'}</td><td><span className="overlap-pill">{row.overlap}/6</span></td><td>{formatNumber(row.volume)}</td><td>{row.difficulty === null ? '—' : row.difficulty}</td></tr>;
                })}</tbody>
              </table>
              {visibleGapRows.length === 0 && <div className="empty-compact">No keywords match this filter in the latest snapshot.</div>}
            </div>
          )}
          <div className="method-note"><b>Definitions:</b> Missing = at least one competitor ranks in the top 100 and Lyca does not. Weak = at least one competitor has a better (lower) position than Lyca. Shared = two or more tracked domains rank for the keyword.</div>
        </section>
      )}

      {activeTab === 'pages' && (
        <>
          <section className="metric-grid page-metrics">
            <div className="metric-card"><div className="metric-label">PAGES DISCOVERED</div><div className="metric-value">{formatNumber(savedPages.length)}</div><div className="metric-foot">URLs found in sitemap or site links</div></div>
            <div className="metric-card accent-card"><div className="metric-label">NEWLY DISCOVERED</div><div className="metric-value">{formatNumber(newlyDiscoveredPages.length)}</div><div className="metric-foot">First discovered in the latest scan</div></div>
            <div className="metric-card"><div className="metric-label">NEWLY RANKED PAGES</div><div className="metric-value">{latest && previous ? formatNumber(newRankedCount) : '—'}</div><div className="metric-foot">{latest && previous ? 'New ranking URLs vs. previous snapshot' : 'Requires two ranking snapshots'}</div></div>
            <div className="metric-card"><div className="metric-label">NOT IN LAST SAMPLE</div><div className="metric-value">{formatNumber(unseenPages)}</div><div className="metric-foot">Previously discovered, not returned last crawl</div></div>
          </section>
          <section className="panel page-tracker">
            <div className="section-top">
              <div><div className="overline">05 / PAGE DISCOVERY</div><h2>New and changing pages</h2><p className="section-description">Crawl discovers public URLs. Ranking imports identify which URLs started ranking for keywords.</p></div>
              <div className="crawl-control"><label>Pages / domain <select value={crawlLimit} onChange={e => setCrawlLimit(Number(e.target.value))} disabled={running}><option value={4}>4</option><option value={8}>8</option><option value={12}>12</option><option value={20}>20</option></select></label><button className="button button-primary" onClick={startCrawl} disabled={running}>{running ? <><span className="spinner"/> Scanning…</> : '⌕ Run page discovery'}</button></div>
            </div>
            <div className="crawl-progress"><div className="crawl-progress-line"><div style={{ width: crawlProgress.total ? Math.min(100, crawlProgress.done / crawlProgress.total * 100) + '%' : '0%' }}/></div><div className="crawl-meta"><span>{running ? 'Crawl in progress' : lastCrawlAt ? 'Last completed: ' + formatDate(lastCrawlAt) : 'No crawl run yet'}</span><span>{crawlProgress.done} pages collected</span></div></div>
            {crawlLogs.length > 0 && <div className="crawl-log">{crawlLogs.slice(-3).map((line, i) => <div key={i}><i>›</i>{line}</div>)}</div>}
          </section>
          <section className="panel page-results">
            <div className="section-top"><div><div className="overline">06 / RANKED URL CHANGES</div><h2>Newly ranked pages</h2></div><span className="small-meta">{latest && previous ? 'Latest vs. previous ranking snapshot' : 'Requires two ranking snapshots'}</span></div>
            {!latest || !previous ? <div className="empty-compact">Import two ranking snapshots with URL columns to compare newly ranking pages. The first upload establishes the baseline.</div> : rankedPageChanges.length === 0 ? <div className="empty-compact">No newly ranking URLs detected between the two latest snapshots.</div> : <div className="table-scroll"><table className="data-table"><thead><tr><th>DOMAIN</th><th>NEW RANKING URL</th><th>KEYWORDS RANKING</th><th>BEST POSITION</th></tr></thead><tbody>{rankedPageChanges.map((page, i) => <tr key={page.domain + page.url + i}><td>{BRAND[page.domain]}</td><td><a className="page-url" href={page.url} target="_blank" rel="noreferrer">{page.url}</a></td><td>{page.keywords}</td><td><span className="rank-number">#{page.best}</span></td></tr>)}</tbody></table></div>}
          </section>
          <section className="panel page-results">
            <div className="section-top"><div><div className="overline">07 / CRAWLED URL INVENTORY</div><h2>Discovered pages</h2></div><span className="small-meta">{savedPages.length} URLs saved in this browser</span></div>
            {!savedPages.length ? <div className="empty-compact">Run page discovery to collect sitemap and internal-link URLs for the six domains.</div> : <div className="table-scroll"><table className="data-table"><thead><tr><th>DOMAIN</th><th>DISCOVERED URL</th><th>TITLE / H1</th><th>WORDS</th><th>FIRST SEEN</th><th>LAST SAMPLE</th></tr></thead><tbody>{savedPages.filter(p => domainFilter === 'all' || p.domain === domainFilter).filter(p => !search || (p.url + ' ' + p.title).toLowerCase().includes(search.toLowerCase())).slice(0, 100).map(page => <tr key={page.domain + page.url}><td>{BRAND[page.domain]}</td><td><a className="page-url" href={page.url} target="_blank" rel="noreferrer">{page.url}</a><small className={page.seenInLatestScan ? 'status-live' : 'status-muted'}>{page.seenInLatestScan ? 'Seen in latest sample' : 'Not returned in latest sample'}</small></td><td>{page.title || page.h1[0] || '—'}</td><td>{formatNumber(page.wordCount)}</td><td>{formatDate(page.firstSeenAt)}</td><td>{formatDate(page.lastSeenAt)}</td></tr>)}</tbody></table></div>}
            <div className="method-note">“Not returned in latest sample” is not proof a URL was deleted or deindexed. Crawl limits, robots rules, temporary blocks and sitemap changes can affect discovery.</div>
          </section>
        </>
      )}

      <footer className="app-footer">
        <span>LYCA SEARCH INTELLIGENCE <b>·</b> UK DATABASE</span>
        <span>{latest ? 'Ranking data imported ' + formatDate(latest.importedAt) : 'No ranking source connected'} <b>·</b> Browser-local history</span>
      </footer>
      <aside className="data-disclaimer">Ranking positions, volume and difficulty come only from your imported dataset. Page discovery is based on publicly accessible sitemaps and internal links; it does not measure Google rankings.</aside>
    </main>
  );
}
