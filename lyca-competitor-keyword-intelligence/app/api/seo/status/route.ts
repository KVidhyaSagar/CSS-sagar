import { NextResponse } from 'next/server';
import { dataForSeoConfigured, safeErrorMessage, supabaseConfigured, supabaseRequest } from '@/lib/seo-data';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const providerConfigured = dataForSeoConfigured();
  const databaseConfigured = supabaseConfigured();
  let databaseConnected = false;
  let lastSync: Record<string, unknown> | null = null;
  let databaseError: string | null = null;

  if (databaseConfigured) {
    try {
      const rows = await supabaseRequest<Record<string, unknown>[]>(
        'seo_sync_runs?select=id,status,started_at,completed_at,domain_count,keyword_count,total_cost,error_message&order=started_at.desc&limit=1'
      );
      databaseConnected = true;
      lastSync = rows[0] ?? null;
    } catch (error) {
      databaseError = safeErrorMessage(error);
    }
  }

  return NextResponse.json({
    provider: 'DataForSEO',
    providerConfigured,
    databaseConfigured,
    databaseConnected,
    ready: providerConfigured && databaseConnected,
    lastSync,
    databaseError,
    schedule: 'Every Monday at 03:00 UTC'
  });
}
