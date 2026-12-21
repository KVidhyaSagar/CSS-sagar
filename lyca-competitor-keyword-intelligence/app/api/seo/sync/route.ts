import { NextResponse } from 'next/server';
import { dataForSeoConfigured, dataForSeoPost, isCronAuthorized, safeErrorMessage, SEO_DOMAINS, supabaseConfigured, supabaseRequest } from '@/lib/seo-data';

export const runtime = 'nodejs';
export const maxDuration = 60;
export const dynamic = 'force-dynamic';

type RankedKeywordItem = {
  keyword_data?: {
    keyword?: string;
    keyword_info?: { search_volume?: number | null; cpc?: number | null };
    keyword_properties?: { keyword_difficulty?: number | null };
    search_intent_info?: { main_intent?: string | null };
  };
  ranked_serp_element?: {
    serp_item?: { type?: string; rank_group?: number; url?: string };
  };
};

type DataForSeoResponse = {
  cost?: number;
  tasks?: Array<{
    cost?: number;
    result?: Array<{ total_count?: number; items?: RankedKeywordItem[] }>;
  }>;
};

async function fetchDomain(domain: string, snapshotDate: string) {
  const response = await dataForSeoPost<DataForSeoResponse>(
    '/v3/dataforseo_labs/google/ranked_keywords/live',
    [{
      target: domain,
      location_name: 'United Kingdom',
      language_name: 'English',
      item_types: ['organic'],
      load_rank_absolute: true,
      filters: [
        ['ranked_serp_element.serp_item.type', '=', 'organic'],
        'and',
        ['ranked_serp_element.serp_item.rank_group', '<=', 100]
      ],
      limit: 1000
    }]
  );

  const task = response.tasks?.[0];
  const result = task?.result?.[0];
  const items = result?.items ?? [];
  const byKeyword = new Map<string, Record<string, unknown>>();

  for (const item of items) {
    const keywordData = item.keyword_data;
    const serpItem = item.ranked_serp_element?.serp_item;
    const keyword = keywordData?.keyword?.trim();
    const position = Number(serpItem?.rank_group);
    if (!keyword || !Number.isFinite(position) || position < 1 || position > 100 || serpItem?.type !== 'organic') continue;

    const record = {
      snapshot_date: snapshotDate,
      domain,
      keyword,
      position,
      ranking_url: serpItem.url ?? null,
      search_volume: keywordData?.keyword_info?.search_volume ?? null,
      keyword_difficulty: keywordData?.keyword_properties?.keyword_difficulty ?? null,
      cpc: keywordData?.keyword_info?.cpc ?? null,
      search_intent: keywordData?.search_intent_info?.main_intent ?? null,
      provider: 'dataforseo'
    };
    const current = byKeyword.get(keyword.toLowerCase()) as { position?: number } | undefined;
    if (!current || position < Number(current.position)) byKeyword.set(keyword.toLowerCase(), record);
  }

  return {
    domain,
    rows: Array.from(byKeyword.values()),
    totalAvailable: result?.total_count ?? items.length,
    cost: Number(task?.cost ?? response.cost ?? 0)
  };
}

async function updateRun(id: string, values: Record<string, unknown>) {
  await supabaseRequest(
    'seo_sync_runs?id=eq.' + encodeURIComponent(id),
    { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify(values) }
  );
}

export async function GET(request: Request) {
  if (!isCronAuthorized(request)) {
    return NextResponse.json({ error: 'Unauthorized. This endpoint is reserved for the Vercel scheduled job.' }, { status: 401 });
  }

  const missing: string[] = [];
  if (!dataForSeoConfigured()) missing.push('DATAFORSEO_LOGIN', 'DATAFORSEO_PASSWORD');
  if (!supabaseConfigured()) missing.push('SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY');
  if (missing.length) {
    return NextResponse.json({
      status: 'setup_required',
      message: 'The scheduled job is installed but will not call paid APIs until the required credentials are configured.',
      missing
    });
  }

  const runId = crypto.randomUUID();
  const startedAt = new Date().toISOString();
  const snapshotDate = startedAt.slice(0, 10);

  try {
    await supabaseRequest('seo_sync_runs', {
      method: 'POST',
      headers: { Prefer: 'return=minimal' },
      body: JSON.stringify({
        id: runId,
        status: 'running',
        started_at: startedAt,
        domain_count: 0,
        keyword_count: 0,
        total_cost: 0
      })
    });

    const results = await Promise.all(SEO_DOMAINS.map(domain => fetchDomain(domain, snapshotDate)));
    const rows = results.flatMap(result => result.rows);

    for (let index = 0; index < rows.length; index += 500) {
      const batch = rows.slice(index, index + 500);
      await supabaseRequest('seo_rankings?on_conflict=snapshot_date,domain,keyword', {
        method: 'POST',
        headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
        body: JSON.stringify(batch)
      });
    }

    const totalCost = results.reduce((sum, result) => sum + result.cost, 0);
    const completedAt = new Date().toISOString();
    await updateRun(runId, {
      status: 'success',
      completed_at: completedAt,
      domain_count: results.length,
      keyword_count: rows.length,
      total_cost: totalCost,
      error_message: null
    });

    return NextResponse.json({
      status: 'success',
      snapshotDate,
      domains: results.map(result => ({
        domain: result.domain,
        keywordsSaved: result.rows.length,
        providerTotalAvailable: result.totalAvailable
      })),
      keywordRowsSaved: rows.length,
      estimatedProviderCost: Number(totalCost.toFixed(6)),
      completedAt
    });
  } catch (error) {
    const message = safeErrorMessage(error);
    try {
      await updateRun(runId, {
        status: 'failed',
        completed_at: new Date().toISOString(),
        error_message: message
      });
    } catch {
      // The original error is more useful than a secondary logging failure.
    }
    return NextResponse.json({ status: 'failed', error: message }, { status: 500 });
  }
}
