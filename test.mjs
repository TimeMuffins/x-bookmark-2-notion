import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {copyFileSync,existsSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

// Check the actual Worker settings before substituting deterministic test fixtures.
const loadWorker = source => import('data:text/javascript;charset=utf-8,' + encodeURIComponent(source));
function validatePromo({promoEnd, caps}) {
  assert.ok(Number.isFinite(promoEnd) && Number.isFinite(new Date(promoEnd).getTime()),
    'promoEnd must be a valid timestamp (a past date disables optional requests)');
  for (const key of ['history', 'media', 'authors', 'threads']) {
    assert.ok(caps && Object.hasOwn(caps, key) && Number.isSafeInteger(caps[key]) && caps[key] >= 0,
      'caps.' + key + ' must be a non-negative safe integer in thousandths of a dollar');
  }
}

let code=readFileSync(new URL('./worker.mjs',import.meta.url),'utf8');
// Export only in memory. Importing the module does not invoke any Worker handlers.
validatePromo(await loadWorker(code + '\nexport { promoEnd, caps };'));

const disabled = {promoEnd: Date.parse('2020-01-01T00:00:00Z'), caps: {history:0, media:0, authors:0, threads:0}};
assert.doesNotThrow(() => validatePromo(disabled));
for (const promoEnd of [NaN, Infinity, 1e20, 'invalid']) {
  assert.throws(() => validatePromo({...disabled, promoEnd}), /promoEnd/);
}
for (const key of Object.keys(disabled.caps)) {
  const missing = {...disabled.caps};
  delete missing[key];
  assert.throws(() => validatePromo({...disabled, caps:missing}), /caps\./);
  for (const value of [-1, 0.5, NaN, Infinity, '0', Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => validatePromo({...disabled, caps:{...disabled.caps, [key]:value}}), /caps\./);
  }
}

// Exercise eligible imports even when the installation has disabled them.
for(const [line,value] of [
  [/^const promoEnd=.*$/gm,"const promoEnd=Date.parse('2027-03-26T18:30:00Z');"],
  [/^const caps=.*$/gm,'const caps={history:2000,media:3000,authors:3000,threads:5000};'],
]){
  assert.equal(code.match(line)?.length,1,'Expected one line matching '+line);
  code=code.replace(line,()=>value);
}
const {default:worker,sync,page,mediaFor}=await loadWorker(code);

// Fixed clock inside the promo window, so results do not depend on the run date.
let now = Date.parse('2026-12-29T06:00:00Z');
Date.now = () => now;

// In-memory state and a closed set of mock routes. No network or secrets.
const data = {tokens:{access:'mock',until:Date.now()+3600000}};
const db = {get:async k=>structuredClone(data[k]), set:async(k,v)=>{data[k]=structuredClone(v)}};
const pages = [], writes = [];
let fail = false;
const batch = (ids,next_token)=>({data:ids.map(id=>({id,text:'Fitness tools',author_id:'7'})),meta:{next_token,result_count:ids.length}});
const go = (env={})=>sync(env,db,async()=>{});
globalThis.fetch = async (url,opts)=>{
  if(url.endsWith('/users/me'))return Response.json({data:{id:'42'}});
  if(url.endsWith('/usage/credits'))return Response.json({data:{free_balance:0.50}});
  if(url.includes('/bookmarks?'))return Response.json(pages.shift());
  if(url.endsWith('/query'))return Response.json({results:JSON.parse(opts.body).filter.rich_text.equals==='2'?[{}]:[]});
  assert.ok(url.endsWith('/pages'),url);
  if(fail)return new Response('',{status:403});
  writes.push(JSON.parse(opts.body));return Response.json({});
};

pages.push(batch(['1'],'more'));
assert.match(await go(),/Baseline/);
assert.equal(writes.length,0);
pages.push(batch(['3','2'],'more'),batch(['1']));
assert.match(await go({AI:{run:async()=>({response:'A guide to fitness tools'})}}),/Saved 1/);
assert.equal(writes[0].properties.Post.title[0].text.content,'A guide to fitness tools');
assert.equal(writes[0].children[0].paragraph.rich_text[0].text.content,'Fitness tools');
assert.equal(writes[0].properties.Source.url,'https://x.com/i/web/status/3');
assert.equal(writes[0].properties.Topics.multi_select.length,2);
assert.equal(writes[0].properties.Read.checkbox,false);
pages.push(batch(['3','2']));await go();assert.equal(writes.length,1);
pages.push(batch(['4','3']));fail=true;await assert.rejects(go,/403/);
assert.equal(data.checkpoint.ids[0],'3');
pages.push(batch(['4','3']));fail=false;await go();assert.equal(writes.length,2);
pages.push(...[1,2,3].map(i=>batch([String(i+5)],'more')));await assert.rejects(go,/overlap/);
pages.push({errors:[{}]});await assert.rejects(go,/Incomplete/);
assert.equal(page({id:'1',text:'😀'.repeat(2000)}).children.length,3);
assert.equal((await worker.fetch(new Request('https://example.org/'),{})).status,403);
const ids=Array.from({length:15},(_,i)=>String(19-i));
pages.push(batch(ids.slice(0,10),'more'),batch([...ids.slice(10),'4']));
assert.match(await go(),/Saved 12/);
pages.push(batch(ids.slice(0,10)));assert.match(await go(),/Saved 3/);
pages.push(batch(['900']));await assert.rejects(go,/No overlap/);

const photo='https://pbs.twimg.com/media/Example.jpg';
const preview='https://pbs.twimg.com/ext_tw_video_thumb/1/pu/img/example.jpg';
const med=batch(['20','19']);
med.data[0].attachments={media_keys:['p','v','hidden','p','bad']};
med.includes={media:[{media_key:'bad',type:'photo',url:'https://other.invalid/file.jpg'},{media_key:'v',type:'video',preview_image_url:preview},{media_key:'p',type:'photo',url:photo,alt_text:'Example'}]};
pages.push(med);await go();const result=writes.at(-1);
assert.equal(result.cover.external.url,photo);
assert.equal(result.properties.Media.files.length,2);
assert.equal(result.children[1].image.caption[0].text.content,'Example');
assert.equal(result.children[2].image.external.url,preview);
assert.equal(result.children[2].image.caption[0].text.link.url,result.properties.Source.url);
const url='https://pbs.twimg.com/media/example?format=jpg&name=medium';
assert.equal(mediaFor({attachments:{media_keys:['p']}},{includes:{media:[{media_key:'p',type:'photo',url}]}})[0].url,url);
const old=page({id:'21',text:'Original',historical:true,related:[{id:'22',text:'Follow-up'}]});
assert.equal(old.properties.Historical.checkbox,true);
assert.equal(old.properties.Read.checkbox,true);
assert.equal(old.children.at(-1).paragraph.rich_text[0].text.content,'Follow-up');
assert.equal(old.children.at(-1).paragraph.rich_text.at(-1).text.link.url,'https://x.com/i/web/status/22');

// Full Worker checks: real SQL and encryption, with mocked X and Notion.
crypto.subtle.timingSafeEqual ??= (a,b)=>Buffer.from(a).equals(Buffer.from(b));
const origin='https://your-worker.your-subdomain.workers.dev', KEY='a'.repeat(32);
function setup() {
  const sql=new DatabaseSync(':memory:');
  let queries=0;
  const DB={prepare:text=>{
    let args=[];
    const stmt={bind:(...a)=>{args=a;return stmt},
      run:async()=>{queries++;return {meta:{changes:Number(sql.prepare(text).run(...args).changes)}}},
      first:async col=>{queries++;return sql.prepare(text).get(...args)?.[col]??null}};
    return stmt;
  }};
  const env={DB,ADMIN_KEY:KEY,VAULT_KEY:'v'.repeat(32),X_CLIENT_ID:'x',X_CLIENT_SECRET:'y',NOTION_TOKEN:'z'};
  const m={env,sql,created:[],attempts:[],bookmarks:[],free:0,errors:()=>undefined,reads:{main:0,history:0},noHistorical:false,reject:()=>false,exchanges:0,queries:()=>queries};
  const types={Post:'title',Source:'url',Author:'rich_text','Post ID':'rich_text',Topics:'multi_select',Published:'date',Read:'checkbox',Star:'checkbox',Historical:'checkbox',Media:'files'};
  const idOf=b=>b.properties['Post ID'].rich_text[0].text.content;
  m.postText=id=>'Post '+id;
  m.ids=()=>m.created.map(idOf);
  globalThis.fetch=async(url,opts)=>{
    const u=new URL(url), body=opts.method==='POST'&&u.hostname==='api.notion.com'?JSON.parse(opts.body):null;
    assert.equal(opts.redirect,'manual');
    if(u.pathname.endsWith('/oauth2/token')){m.exchanges++;return Response.json({access_token:'plain-access',refresh_token:'plain-refresh',expires_in:7200})}
    if(u.pathname.endsWith('/users/me'))return Response.json({data:{id:'42'}});
    if(u.pathname.endsWith('/usage/credits'))return Response.json({data:{free_balance:m.free}});
    if(u.pathname.endsWith('/bookmarks')){
      const from=Number(u.searchParams.get('pagination_token')||0), size=Number(u.searchParams.get('max_results')), kind=size===5?'history':'main', part=m.bookmarks.slice(from,from+size);
      m.reads[kind]++;
      return Response.json({errors:m.errors(kind),data:part.map(id=>({id,text:m.postText(id),author_id:'7'})),meta:{result_count:part.length,next_token:from+size<m.bookmarks.length?String(from+size):undefined}});
    }
    if(u.pathname.endsWith('/users'))return Response.json({data:[{id:'7',name:'Writer',username:'writer'}]});
    if(u.pathname.endsWith('/query')){
      if(m.noHistorical&&JSON.stringify(body.filter).includes('"Historical"'))return new Response('',{status:400});
      const f=body.filter, want=(f.or||[f]).map(x=>x.rich_text?.equals);
      return Response.json({results:m.ids().filter(id=>want.includes(id)).map(id=>({properties:{'Post ID':{rich_text:[{plain_text:id}]}}}))});
    }
    if(u.pathname.includes('/data_sources/'))return Response.json({properties:Object.fromEntries(Object.entries(types).filter(([k])=>!m.noHistorical||k!=='Historical').map(([k,type])=>[k,{type}]))});
    assert.ok(u.pathname.endsWith('/pages'),url);
    m.attempts.push(body);
    if(m.reject(idOf(body),body))return new Response('',{status:400});
    m.created.push(body);return Response.json({});
  };
  m.get=(path,headers={})=>worker.fetch(new Request(origin+path,{headers}),env);
  m.post=(action,extra={})=>worker.fetch(new Request(origin+'/',{method:'POST',headers:{Origin:origin},body:new URLSearchParams({key:KEY,action,...extra})}),env);
  m.text=async(...a)=>(await m.post(...a)).text();
  m.connect=async()=>{
    const r=await m.post('connect');assert.equal(r.status,303);
    return {state:new URL(r.headers.get('Location')).searchParams.get('state'),Cookie:r.headers.get('Set-Cookie').split(';')[0]};
  };
  m.login=async()=>{const {state,Cookie}=await m.connect();const r=await m.get('/callback?code=c&state='+state,{Cookie});assert.equal(r.status,200)};
  m.hold=()=>sql.prepare("INSERT OR REPLACE INTO kv VALUES ('lock',?)").run(String(now));
  m.free_lock=()=>sql.prepare("DELETE FROM kv WHERE k='lock'").run();
  return m;
}
// Skip the politeness delay between Notion calls. Other timers keep their length.
const realTimeout=setTimeout;
globalThis.setTimeout=(fn,ms,...a)=>realTimeout(fn,ms===400?0:ms,...a);

{ // Admin key and origin checks.
  const m=setup();
  assert.equal((await m.post('status',{key:'wrong'})).status,403);
  assert.equal((await worker.fetch(new Request(origin+'/',{method:'POST',headers:{Origin:'https://evil.example'},body:new URLSearchParams({key:KEY,action:'status'})}),m.env)).status,403);
  assert.equal(await m.text('status'),'No runs yet.');
}
{ // Strangers cannot use the callback to touch D1 or hold the lock.
  const m=setup();
  assert.equal((await m.get('/callback?code=c&state=s')).status,403);
  assert.equal(m.queries(),0);
  const {state,Cookie}=await m.connect();
  m.sql.exec("CREATE TRIGGER no_lock BEFORE INSERT ON kv WHEN NEW.k='lock' BEGIN SELECT RAISE(ABORT,'locked'); END");
  for(const [s,c] of [['bad',Cookie],[state,'__Host-bind=bad']])assert.equal((await m.get('/callback?code=c&state='+s,{Cookie:c})).status,403);
  m.sql.exec('DROP TRIGGER no_lock');
  assert.equal(m.exchanges,0);
  // A busy callback keeps the sign-in usable. A finished one cannot be replayed.
  m.hold();assert.equal((await m.get('/callback?code=c&state='+state,{Cookie})).status,409);m.free_lock();
  assert.equal((await m.get('/callback?code=c&state='+state,{Cookie})).status,200);
  assert.equal((await m.get('/callback?code=c&state='+state,{Cookie})).status,403);
  assert.equal(m.exchanges,1);
  // Expired sign-ins fail.
  const late=await m.connect();now+=600001;
  assert.equal((await m.get('/callback?code=c&state='+late.state,{Cookie:late.Cookie})).status,403);
  // Stored tokens are encrypted and bound to VAULT_KEY.
  const saved=m.sql.prepare("SELECT v FROM kv WHERE k='tokens'").get().v;
  const [,bytes]=JSON.parse(saved);
  assert.ok(!Buffer.from(bytes).includes('plain-'));
  m.env.VAULT_KEY='w'.repeat(32);assert.equal((await m.post('sync')).status,502);
  m.env.VAULT_KEY='short';await assert.rejects(worker.scheduled(null,m.env),/VAULT_KEY/);
}
{ // Locking: skipped cron runs are recorded and stale locks expire.
  const m=setup();await m.login();m.bookmarks=['1'];
  m.hold();
  assert.match(await m.text('sync'),/busy/);
  await worker.scheduled(null,m.env);assert.match(await m.text('status'),/skipped/);
  now+=900001;
  await worker.scheduled(null,m.env);assert.match(await m.text('status'),/Baseline/);
  assert.equal(m.sql.prepare("SELECT count(*) n FROM kv WHERE k='lock'").get().n,0);
}
{ // Bookmarking old posts again does not hide new ones.
  const m=setup();await m.login();m.bookmarks=['3','2','1'];await m.text('sync');
  m.bookmarks=['2','10','3','1'];assert.match(await m.text('sync'),/Saved 1 /);
  m.bookmarks=['10','11','2','3','1'];await m.text('sync');
  assert.deepEqual(m.ids(),['10','11']);
  // The new post can even be pushed onto the next page.
  const n=setup();await n.login();
  const base=Array.from({length:10},(_,i)=>String(110-i));
  n.bookmarks=base;await n.text('sync');
  n.bookmarks=[...base.slice(0,9),'200','201',base[9]];await n.text('sync');
  assert.deepEqual(n.ids(),['201','200']);
}
{ // A full page of re-bookmarked posts does not hide a new one on the next page.
  const all=Array.from({length:30},(_,i)=>String(130-i)), top=all.slice(0,10), rest=all.slice(10);
  const mixed=['124','129','121','130','126','122','128','125','123','127'];
  for(const [moved,below] of [[mixed,rest],[[...top].reverse(),rest],[rest.slice(0,10),[...top,...rest.slice(10)]]]){
    const m=setup();await m.login();m.bookmarks=all;await m.text('sync');
    // Learn the order of all 30 first, as a long-running checkpoint would.
    m.bookmarks=all.slice(1);await m.text('sync');m.bookmarks=all;await m.text('sync');
    m.bookmarks=[...moved,'500',...below];
    assert.match(await m.text('sync'),/Saved 1 /);assert.deepEqual(m.ids(),['500']);
    // The new order is remembered, so a quiet run is back to one read.
    m.reads.main=0;assert.match(await m.text('sync'),/Saved 0 /);assert.equal(m.reads.main,1);
  }
}
{ // Usual runs still cost one read.
  const m=setup();await m.login();
  const all=Array.from({length:30},(_,i)=>String(130-i));
  m.bookmarks=all;await m.text('sync');m.reads.main=0;
  await m.text('sync');assert.equal(m.reads.main,1);
  m.bookmarks=['500',...all];assert.match(await m.text('sync'),/Saved 1 /);assert.equal(m.reads.main,2);
}
{ // Removing a bookmark does not import posts that predate the baseline.
  const m=setup();await m.login();
  const all=Array.from({length:40},(_,i)=>String(140-i));
  m.bookmarks=all;await m.text('sync');
  m.bookmarks=['500',...all.slice(3)];assert.match(await m.text('sync'),/Saved 1 /);
  assert.deepEqual(m.ids(),['500']);
}
{ // A rejected post is saved as a link. A broken database still stops the sync.
  const m=setup();await m.login();m.bookmarks=['1'];await m.text('sync');
  m.reject=(id,b)=>id==='10'&&b.properties.Post.title[0].text.content!=='X post 10';
  m.bookmarks=['11','10','1'];assert.match(await m.text('sync'),/Saved 2 .*1 saved as links only/);
  assert.deepEqual(m.ids(),['10','11']);
  assert.equal(m.created[0].properties.Source.url,'https://x.com/i/web/status/10');
  m.reject=()=>true;m.bookmarks=['12','11','10','1'];
  assert.equal((await m.post('sync')).status,502);
  m.reject=()=>false;assert.match(await m.text('sync'),/Saved 1 /);
}
{ // A stuck checkpoint can be reset, with confirmation.
  const m=setup();await m.login();m.bookmarks=['1'];await m.text('sync');
  m.bookmarks=['9'];assert.equal((await m.post('sync')).status,502);
  assert.equal((await m.post('reset')).status,400);
  assert.match(await m.text('reset',{confirm:'reset'}),/reset/);
  assert.match(await m.text('sync'),/Baseline/);
  m.bookmarks=['10','9'];assert.match(await m.text('sync'),/Saved 1 /);
}
{ // Historical import: capped per run and per day, marked read, no duplicates.
  const m=setup();await m.login();m.free=100;
  m.bookmarks=Array.from({length:70},(_,i)=>String(170-i));await m.text('sync');
  m.reject=(id,b)=>id==='165'&&b.properties.Post.title[0].text.content!=='X post 165';
  assert.match(await m.text('sync'),/ 13 older/);
  assert.ok(m.created.every(b=>b.properties.Historical.checkbox&&b.properties.Read.checkbox));
  assert.ok(m.ids().includes('165'));
  for(let i=0;i<5;i++)await m.text('sync');
  assert.equal(m.created.length,50);
  now+=86400000;
  for(let i=0;i<3;i++)await m.text('sync');
  assert.equal(new Set(m.ids()).size,70);assert.equal(m.created.length,70);
}
{ // Unreachable posts are skipped. Other X errors stop the sync with a clear status.
  const m=setup();await m.login();m.bookmarks=['1'];await m.text('sync');
  m.bookmarks=['2','1'];
  m.errors=()=>[{resource_type:'tweet',type:'https://api.twitter.com/2/problems/server-error'}];
  assert.equal((await m.post('sync')).status,502);assert.match(await m.text('status'),/Incomplete X response/);
  m.errors=()=>[{resource_type:'tweet',type:'https://api.twitter.com/2/problems/resource-not-found'}];
  assert.match(await m.text('sync'),/Saved 1 /);
}
{ // A bad history page is charged once a day, not on every run.
  const m=setup();await m.login();m.free=100;m.bookmarks=['3','2','1'];await m.text('sync');
  m.errors=kind=>kind==='history'?[{}]:undefined;
  for(let i=0;i<4;i++)await m.text('sync');
  assert.equal(m.reads.history,1);
  now+=86400000;m.errors=()=>undefined;
  assert.match(await m.text('sync'),/ 3 older/);
}
{ // A missing Historical property is caught at setup and shown in Status.
  const m=setup();await m.login();m.bookmarks=['1'];await m.text('sync');
  m.free=100;m.noHistorical=true;
  assert.match(await m.text('sync'),/History import paused: api\.notion\.com HTTP 400/);
  const r=await m.post('connect');assert.equal(r.status,400);assert.match(await r.text(),/Historical/);
}
{ // Titles never split an emoji.
  const m=setup();await m.login();m.bookmarks=['1'];await m.text('sync');
  m.postText=()=>'あ'.repeat(84)+'😀'+'い'.repeat(10);
  m.reject=(id,b)=>!b.properties.Post.title[0].text.content.isWellFormed();
  m.bookmarks=['2','1'];assert.match(await m.text('sync'),/Saved 1 new posts and 0 older bookmarks\.$/);
  assert.ok(page({id:'1',text:m.postText()}).properties.Post.title[0].text.content.isWellFormed());
}
{ // Work already started is handed to waitUntil, so a disconnect does not drop it at once.
  const m=setup();await m.login();m.bookmarks=['1'];
  const kept=[];
  const r=await worker.fetch(new Request(origin+'/',{method:'POST',headers:{Origin:origin},body:new URLSearchParams({key:KEY,action:'sync'})}),m.env,{waitUntil:p=>kept.push(p)});
  assert.equal(r.status,200);assert.equal(kept.length,1);await kept[0];
}
{ // Deployment settings fill generated files and leave the sources alone.
  const dir=mkdtempSync(join(tmpdir(),'bookmark-inbox-'));
  try{
    const here=name=>fileURLToPath(new URL('./'+name,import.meta.url)),there=name=>join(dir,name);
    for(const name of ['configure.mjs','worker.mjs','wrangler.jsonc'])copyFileSync(here(name),there(name));
    // Start from the placeholder, so this also passes in a copy that commits its own database ID.
    const base=readFileSync(there('wrangler.jsonc'),'utf8').replace(/("database_id": )"[^"]*"/,'$1"YOUR_D1_DATABASE_ID"');
    writeFileSync(there('wrangler.jsonc'),base);
    const id='11111111-2222-3333-4444-555555555555';
    const good={WORKER_ORIGIN:'https://x-bookmark-inbox.example.workers.dev',NOTION_SOURCE_ID:'00000000-0000-0000-0000-000000000000',D1_DATABASE_ID:id};
    const configure=env=>spawnSync(process.execPath,['configure.mjs'],{cwd:dir,env,encoding:'utf8'});
    for(const [bad,message] of [
      [{WORKER_ORIGIN:''},/WORKER_ORIGIN/],[{NOTION_SOURCE_ID:'x'},/NOTION_SOURCE_ID/],[{D1_DATABASE_ID:''},/D1_DATABASE_ID/],
      [{PROMO_END:'2030-01-31'},/PROMO_END/],[{PROMO_END:'2030-13-01T00:00:00Z'},/PROMO_END/],
    ]){
      const r=configure({...good,...bad});
      assert.notEqual(r.status,0);assert.match(r.stderr,message);
      assert.ok(!existsSync(there('worker.local.mjs'))&&!existsSync(there('wrangler.local.jsonc')));
    }
    const original=readFileSync(there('worker.mjs'),'utf8'),promo=/^const promoEnd=.*$/m;
    // GitHub passes an unset variable as an empty string.
    assert.equal(configure({...good,PROMO_END:''}).status,0);
    assert.equal(readFileSync(there('worker.local.mjs'),'utf8').match(promo)[0],original.match(promo)[0]);
    assert.equal(configure({...good,PROMO_END:'2030-01-31T00:00:00Z'}).status,0);
    const built=readFileSync(there('worker.local.mjs'),'utf8');
    assert.equal(built.match(promo)[0],"const promoEnd=Date.parse('2030-01-31T00:00:00Z');");
    assert.ok(built.includes(good.WORKER_ORIGIN)&&built.includes(good.NOTION_SOURCE_ID));
    assert.equal(readFileSync(there('wrangler.local.jsonc'),'utf8'),base.replace('YOUR_D1_DATABASE_ID',id));
    assert.equal(readFileSync(there('worker.mjs'),'utf8'),original);
    // A committed database ID needs no secret.
    writeFileSync(there('wrangler.jsonc'),base.replace('YOUR_D1_DATABASE_ID',id));
    assert.equal(configure({...good,D1_DATABASE_ID:''}).status,0);
  }finally{rmSync(dir,{recursive:true,force:true})}
}
console.log('Offline bookmark sync checks passed.');
