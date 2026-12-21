export const SEO_DOMAINS = [
  'lycamobile.co.uk',
  'smarty.co.uk',
  'idmobile.co.uk',
  'voxi.co.uk',
  'giffgaff.com',
  'lebara.co.uk'
] as const;

export type SeoDomain = (typeof SEO_DOMAINS)[number];

export function dataForSeoConfigured() {
  return Boolean(process.env.DATAFORSEO_LOGIN && process.env.DATAFORSEO_PASSWORD);
}

export function supabaseConfigured() {
  return Boolean(process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY);
}

function supabaseConfig() {
  const url = process.env.SUPABASE_URL?.replace(/\/+$/, '');
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error('Supabase is not configured. Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in Vercel.');
  return { url, key };
}

export async function dataForSeoPost<T = unknown>(path: string, body: unknown): Promise<T> {
  const login = process.env.DATAFORSEO_LOGIN;
  const password = process.env.DATAFORSEO_PASSWORD;
  if (!login || !password) throw new Error('DataForSEO is not configured. Set DATAFORSEO_LOGIN and DATAFORSEO_PASSWORD in Vercel.');

  const authorization = Buffer.from(login + ':' + password).toString('base64');
  const response = await fetch('https://api.dataforseo.com' + path, {
    method: 'POST',
    headers: {
      Authorization: 'Basic ' + authorization,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(45000),
    cache: 'no-store'
  });

  const raw = await response.text();
  let payload: any;
  try {
    payload = JSON.parse(raw);
  } catch {
    throw new Error('DataForSEO returned a non-JSON response (HTTP ' + response.status + ').');
  }

  if (!response.ok || (typeof payload.status_code === 'number' && payload.status_code !== 20000)) {
    throw new Error('DataForSEO error (' + (payload.status_code ?? response.status) + '): ' + (payload.status_message ?? raw.slice(0, 300)));
  }

  const failedTask = Array.isArray(payload.tasks)
    ? payload.tasks.find((task: any) => task.status_code && task.status_code !== 20000)
    : null;
  if (failedTask) {
    throw new Error('DataForSEO task error (' + failedTask.status_code + '): ' + (failedTask.status_message ?? 'Unknown task error'));
  }
  return payload as T;
}

export async function supabaseRequest<T = unknown>(path: string, init: RequestInit = {}): Promise<T> {
  const { url, key } = supabaseConfig();
  const response = await fetch(url + '/rest/v1/' + path, {
    ...init,
    headers: {
      apikey: key,
      Authorization: 'Bearer ' + key,
      'Content-Type': 'application/json',
      ...(init.headers || {})
    },
    cache: 'no-store'
  });

  const raw = await response.text();
  if (!response.ok) {
    throw new Error('Supabase error (' + response.status + '): ' + raw.slice(0, 500));
  }
  if (!raw) return undefined as T;
  return JSON.parse(raw) as T;
}

export function isCronAuthorized(request: Request) {
  const secret = process.env.CRON_SECRET;
  return Boolean(secret && request.headers.get('authorization') === 'Bearer ' + secret);
}

export function safeErrorMessage(error: unknown) {
  return error instanceof Error ? error.message : 'Unexpected integration error.';
}
