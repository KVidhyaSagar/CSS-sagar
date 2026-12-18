'use client';
import { useMemo, useState } from 'react';

type PageResult = { domain:string; url:string; title:string; description:string; h1:string[]; headings:string[]; wordCount:number; keywords:{term:string;count:number}[]; status:number };
type EventData = { type:string; message?:string; domain?:string; page?:PageResult; totals?:{pages:number;domains:number}; error?:string };
const DEFAULT_DOMAINS = ['https://www.lycamobile.co.uk','https://www.smarty.co.uk','https://www.lebara.co.uk','https://www.giffgaff.com'];

export default function Home() {
 const [domains,setDomains] = useState(DEFAULT_DOMAINS.join('\n'));
 const [limit,setLimit] = useState(10);
 const [running,setRunning] = useState(false);
 const [logs,setLogs] = useState<string[]>(['Ready. Add competitor domains and start a crawl.']);
 const [pages,setPages] = useState<PageResult[]>([]);
 const [filter,setFilter] = useState('all');
 const [query,setQuery] = useState('');
 const [tab,setTab] = useState<'pages'|'keywords'>('pages');
 const [progress,setProgress] = useState({done:0,total:0,domain:''});
 const [error,setError] = useState('');
 const [finished,setFinished] = useState(false);
 const cleanDomains = useMemo(()=>domains.split(/[\n,]+/).map(x=>x.trim()).filter(Boolean),[domains]);
 const allKeywords = useMemo(()=>{
   const map = new Map<string,{term:string;count:number;pages:Set<string>;domains:Set<string>}>();
   pages.forEach(p=>p.keywords.forEach(k=>{const old=map.get(k.term)||{term:k.term,count:0,pages:new Set<string>(),domains:new Set<string>()};old.count+=k.count;old.pages.add(p.url);old.domains.add(p.domain);map.set(k.term,old);}));
   return [...map.values()].sort((a,b)=>b.count-a.count).map(x=>({...x,pageCount:x.pages.size,domainList:[...x.domains].join(', ')}));
 },[pages]);
 const visiblePages = pages.filter(p=>(filter==='all'||p.domain===filter)&&(`${p.url} ${p.title} ${p.description} ${p.headings.join(' ')}`.toLowerCase().includes(query.toLowerCase())));
 const visibleKeywords = allKeywords.filter(k=>(filter==='all'||k.domainList.split(', ').includes(filter))&&k.term.includes(query.toLowerCase()));
 async function startCrawl(){
   setRunning(true);setFinished(false);setError('');setPages([]);setLogs(['Starting crawl…']);setProgress({done:0,total:cleanDomains.length*limit,domain:''});
   try {
    const response=await fetch('/api/crawl',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({domains:cleanDomains,limit})});
    if(!response.ok||!response.body) throw new Error(await response.text()||'Could not start crawler.');
    const reader=response.body.getReader();const decoder=new TextDecoder();let buffer='';
    while(true){const {value,done}=await reader.read();if(done)break;buffer+=decoder.decode(value,{stream:true});const lines=buffer.split('\n');buffer=lines.pop()||'';for(const line of lines){if(!line.trim())continue;let e:EventData;try{e=JSON.parse(line)}catch{continue}
      if(e.type==='log'&&e.message)setLogs(old=>[...old,e.message!].slice(-150));
      if(e.type==='page'&&e.page){setPages(old=>[...old,e.page!]);setProgress(p=>({...p,done:p.done+1,domain:e.page!.domain}));}
      if(e.type==='progress'&&e.totals)setProgress(p=>({...p,total:e.totals!.pages,domain:e.domain||p.domain}));
      if(e.type==='error'&&e.error)setError(old=>old ? old+'; '+(e.error ?? '') : (e.error ?? ''));
      if(e.type==='done'){setFinished(true);setLogs(old=>[...old,e.message||'Crawl completed.']);}
    }}
   } catch(e){setError(e instanceof Error?e.message:'Unexpected crawler error');setLogs(old=>[...old,'Crawl stopped: '+(e instanceof Error?e.message:'Unexpected error')]);}
   finally{setRunning(false);}
 }
 function exportCSV(kind:'pages'|'keywords'){
  const rows = kind==='pages' ? [['Domain','URL','HTTP status','Title','Title length','Meta description','Description length','H1','All headings','Word count','Top keywords'],...visiblePages.map(p=>[p.domain,p.url,p.status,p.title,p.title.length,p.description,p.description.length,p.h1.join(' | '),p.headings.join(' | '),p.wordCount,p.keywords.map(k=>`${k.term} (${k.count})`).join(' | ')])] : [['Keyword','Occurrences','Pages','Domains'],...visibleKeywords.map(k=>[k.term,k.count,k.pageCount,k.domainList])];
  const csv=rows.map(r=>r.map(v=>'"'+String(v??'').replace(/"/g,'""')+'"').join(',')).join('\r\n');const blob=new Blob([csv],{type:'text/csv;charset=utf-8;'});const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=`lyca-${kind}-research.csv`;a.click();URL.revokeObjectURL(a.href);
 }
 return <main className="shell">
  <header className="topbar"><div className="brand"><div className="logo">L</div><div><div className="brandname">LYCA <span>INTELLIGENCE</span></div><div className="subbrand">COMPETITOR RESEARCH WORKSPACE</div></div></div><div className="live"><i/> WEBSITE CRAWLER</div></header>
  <section className="hero"><div><div className="eyebrow">ORGANIC SEARCH · COMPETITOR ANALYSIS</div><h1>Keyword Intelligence</h1><p>Discover the keywords competitors use across their websites. Crawl pages, inspect on-page SEO and export the findings.</p></div><div className="heroMark">LI<span> / 01</span></div></section>
  <section className="controls panel"><div className="panelhead"><div><div className="eyebrow">01 / CONFIGURATION</div><h2>Configure your crawl</h2></div><span className="smalltag">NO SEMRUSH API REQUIRED</span></div><div className="configgrid"><label className="field domainfield"><span>COMPETITOR DOMAINS <small>One domain per line</small></span><textarea value={domains} onChange={e=>setDomains(e.target.value)} disabled={running}/></label><div className="rightconfig"><label className="field"><span>PAGE LIMIT <small>Per domain</small></span><div className="rangeval">{limit} <small>pages / domain</small></div><input type="range" min="1" max="25" value={limit} onChange={e=>setLimit(Number(e.target.value))} disabled={running}/><div className="rangeends"><span>1 page</span><span>25 pages</span></div></label><div className="domainchips">{cleanDomains.map(d=><span key={d}>{d.replace(/^https?:\/\//,'').replace(/\/$/,'')}</span>)}</div><button className="primary" onClick={startCrawl} disabled={running||!cleanDomains.length}>{running?<><b className="spinner"/> CRAWLING WEBSITES…</>:'▶  START CRAWL'}</button></div></div></section>
  <section className="stats"><div className="stat panel"><span>CRAWLED PAGES</span><strong>{pages.length}</strong><small>Across all domains</small></div><div className="stat panel"><span>UNIQUE KEYWORDS</span><strong>{allKeywords.length}</strong><small>Extracted from page content</small></div><div className="stat panel"><span>DOMAINS</span><strong>{new Set(pages.map(p=>p.domain)).size}</strong><small>With crawl results</small></div><div className="stat panel"><span>CRAWL STATUS</span><strong className="statusword">{running?'RUNNING':finished?'COMPLETE':'READY'}</strong><small>{error?'Some pages could not be crawled':'Robots rules and site access apply'}</small></div></section>
  <section className="panel progresspanel"><div className="progresshead"><div><div className="eyebrow">02 / LIVE ACTIVITY</div><h2>Crawl activity</h2></div><span className="progresscount">{pages.length} <small>pages collected</small></span></div><div className="progressbar"><div style={{width:`${progress.total?Math.min(100,(progress.done/progress.total)*100):0}%`}}/></div><div className="logbox">{logs.slice(-5).map((l,i)=><div className="logline" key={i}><span>›</span>{l}</div>)}</div>{error&&<div className="errorline">{error}</div>}</section>
  <section className="panel results"><div className="resultshead"><div><div className="eyebrow">03 / RESEARCH OUTPUT</div><h2>Crawl results</h2></div><div className="exports"><button className="secondary" disabled={!pages.length} onClick={()=>exportCSV('pages')}>↓ Export pages CSV</button><button className="secondary" disabled={!allKeywords.length} onClick={()=>exportCSV('keywords')}>↓ Export keywords CSV</button></div></div><div className="toolbar"><div className="tabs"><button className={tab==='pages'?'active':''} onClick={()=>setTab('pages')}>Page analysis <b>{pages.length}</b></button><button className={tab==='keywords'?'active':''} onClick={()=>setTab('keywords')}>Keyword inventory <b>{allKeywords.length}</b></button></div><input className="search" placeholder="Search URL, title or keyword…" value={query} onChange={e=>setQuery(e.target.value)}/><select value={filter} onChange={e=>setFilter(e.target.value)}><option value="all">All domains</option>{[...new Set(pages.map(p=>p.domain))].map(d=><option key={d} value={d}>{d}</option>)}</select></div>
  {tab==='pages'?<div className="tablewrap"><table><thead><tr><th>PAGE / DOMAIN</th><th>TITLE</th><th>META DESCRIPTION</th><th>HEADINGS</th><th>WORDS</th></tr></thead><tbody>{visiblePages.map((p,i)=><tr key={p.url+i}><td><div className="domainname">{p.domain}</div><a href={p.url} target="_blank" rel="noreferrer">{p.url.replace(/^https?:\/\//,'')}</a><div className="http">HTTP {p.status}</div></td><td><strong>{p.title||'—'}</strong><div className="len">{p.title.length} characters</div></td><td>{p.description||'—'}<div className="len">{p.description.length} characters</div></td><td><div className="h1">{p.h1.length?p.h1.join(' · '):'No H1 found'}</div><div className="len">{p.headings.length} headings total</div></td><td className="number">{p.wordCount.toLocaleString()}</td></tr>)}</tbody></table>{!visiblePages.length&&<div className="empty">{pages.length?'No pages match your search.':'Your crawl results will appear here.'}</div>}</div>:<div className="tablewrap"><table><thead><tr><th>KEYWORD / PHRASE</th><th>OCCURRENCES</th><th>PAGES</th><th>DOMAINS</th></tr></thead><tbody>{visibleKeywords.map((k:any)=><tr key={k.term}><td><strong>{k.term}</strong></td><td className="number">{k.count}</td><td className="number">{k.pageCount}</td><td>{k.domainList}</td></tr>)}</tbody></table>{!visibleKeywords.length&&<div className="empty">Keyword inventory will appear after crawling.</div>}</div>}</section>
  <footer>LYCA KEYWORD INTELLIGENCE <span>Website content analysis only · Not Google ranking or search-volume data</span></footer>
 </main>;
}
