# Lyca Competitor Keyword Intelligence

A browser-based Next.js dashboard for crawling public pages on Lycamobile UK, SMARTY, Lebara and giffgaff. No Semrush API key, Python installation or local server setup is required for the deployed app.

## Deploy to Vercel

1. Sign in to https://vercel.com/.
2. Select **Add New → Project** and import `KVidhyaSagar/CSS-sagar` from GitHub.
3. In the Vercel project configuration, set **Root Directory** to `lyca-competitor-keyword-intelligence`.
4. Keep the detected Next.js framework settings.
5. Click **Deploy**.

No environment variables are required for this first version.

## Features

- Crawl same-domain HTML pages on the four configured UK competitor websites.
- Adjustable page limit (1–25 pages per domain).
- Extract titles, meta descriptions, H1–H6 headings, body word count and common single-word/two-word terms.
- Stream crawl activity and page results to the browser while the crawl runs.
- Filter results by domain and search text.
- Export page analysis and keyword inventory to CSV.

## Important limitations

- This is website-content keyword research, not Google ranking data. It does not provide search volume, keyword difficulty, CPC, SERP positions or organic traffic.
- Crawling is restricted to the four configured domains in `app/api/crawl/route.ts`.
- The crawler checks robots.txt, follows same-host links only, and runs from a Vercel serverless function. A website may block automated requests, return incomplete HTML, or restrict access by region/IP.
- Crawl limits are capped at 25 pages per domain. Function duration and third-party website response times can limit large crawls.
- Results are held in browser memory for the current session; they are not saved to a database.
- Use responsibly and comply with each website's terms and crawling policies.
