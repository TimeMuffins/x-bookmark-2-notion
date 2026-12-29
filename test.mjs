import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {copyFileSync,existsSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

const code=readFileSync(new URL('./worker.mjs',import.meta.url),'utf8');
const {default:worker,page,mediaFor}=await import('data:text/javascript;charset=utf-8,'+encodeURIComponent(code));

// Fixed clock, so results do not depend on the run date.
let now = Date.parse('2026-12-29T06:00:00Z');
Date.now = () => now;

// Page formatting.
assert.equal(page({id:'1',text:'😀'.repeat(2000)}).children.length,3);
const url='https://pbs.twimg.com/media/example?format=jpg&name=medium';
assert.equal(mediaFor({attachments:{media_keys:['p']}},{includes:{media:[{media_key:'p',type:'photo',url}]}})[0].url,url);
const old=page({id:'21',text:'Original',historical:true,related:[{id:'22',text:'Follow-up'}]});
assert.equal(old.properties.Historical.checkbox,true);
assert.equal(old.properties.Read.checkbox,true);
assert.equal(old.children.at(-1).paragraph.rich_text[0].text.content,'Follow-up');
assert.equal(old.children.at(-1).paragraph.rich_text.at(-1).text.link.url,'https://x.com/i/web/status/22');
assert.equal((await worker.fetch(new Request('https://example.org/'),{})).status,403);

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
  const m={env,sql,created:[],attempts:[],bookmarks:[],extra:()=>({}),media:[],thread:()=>[],errors:()=>undefined,reads:{main:0,history:0},calls:0,noHistorical:false,reject:()=>false,exchanges:0,queries:()=>queries};
  const types={Post:'title',Source:'url',Author:'rich_text','Post ID':'rich_text',Topics:'multi_select',Published:'date',Read:'checkbox',Star:'checkbox',Historical:'checkbox',Media:'files'};
  const idOf=b=>b.properties['Post ID'].rich_text[0].text.content;
  m.postText=id=>'Post '+id;
  m.ids=()=>m.created.map(idOf);
  globalThis.fetch=async(url,opts)=>{
    const u=new URL(url), body=opts.method==='POST'&&u.hostname==='api.notion.com'?JSON.parse(opts.body):null;
    assert.equal(opts.redirect,'manual');m.calls++;
    if(u.pathname.endsWith('/oauth2/token')){m.exchanges++;return Response.json({access_token:'plain-access',refresh_token:'plain-refresh',expires_in:7200})}
    if(u.pathname.endsWith('/users/me'))return Response.json({data:{id:'42'}});
    if(u.pathname.endsWith('/search/all'))return Response.json({data:m.thread(u.searchParams.get('query'))});
    if(u.pathname.endsWith('/bookmarks')){
      const from=Number(u.searchParams.get('pagination_token')||0), size=Number(u.searchParams.get('max_results')), kind=size===20?'history':'main', part=m.bookmarks.slice(from,from+size);
      m.reads[kind]++;
      // Page links made before the expiry stay broken. Reading from the top gives working ones.
      if(kind==='history'&&!from)m.expired=false;
      if(kind==='history'&&m.expired)return new Response('',{status:400});
      return Response.json({errors:m.errors(kind),data:part.map(id=>({id,text:m.postText(id),author_id:'7',...m.extra(id)})),includes:{media:m.media},meta:{result_count:part.length,next_token:from+size<m.bookmarks.length?String(from+size):undefined}});
    }
    if(u.pathname.endsWith('/users'))return Response.json({data:[{id:'7',name:'Writer',username:'writer'}]});
    if(u.pathname.endsWith('/query')){
      const want=body.filter.or.map(x=>x.rich_text.equals);assert.ok(want.length<=100);
      return Response.json({results:[...m.ids(),...m.saved||[]].filter(id=>want.includes(id)).map(id=>({properties:{'Post ID':{rich_text:[{plain_text:id}]}}}))});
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
  // Signed in, with every current bookmark already imported.
  m.ready=async list=>{await m.login();m.bookmarks=list;await m.all();m.created.length=0;m.saved=new Set(list)};
  // One scheduled run, then an hour's wait.
  m.run=async()=>{m.calls=0;await worker.scheduled(null,env);assert.ok(m.calls<=50,'Workers Free limit: '+m.calls);now+=3600000};
  m.all=async()=>{for(let i=0;i<40;i++){await m.run();if((await m.text('status')).includes('Everything is imported'))return}assert.fail('Import did not finish')};
  m.hold=()=>sql.prepare("INSERT OR REPLACE INTO kv VALUES ('lock',?)").run(String(now));
  m.free_lock=()=>sql.prepare("DELETE FROM kv WHERE k='lock'").run();
  return m;
}
// Skip the politeness delays between calls. Other timers keep their length.
const realTimeout=setTimeout;
globalThis.setTimeout=(fn,ms,...a)=>realTimeout(fn,ms===400||ms===1000?0:ms,...a);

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
{ // Locking: overlapping runs are skipped and stale locks expire.
  const m=setup();await m.login();m.bookmarks=['1'];
  m.hold();
  assert.match(await m.text('sync'),/busy/);
  await worker.scheduled(null,m.env);assert.equal(m.created.length,0);
  now+=900001;
  await worker.scheduled(null,m.env);assert.deepEqual(m.ids(),['1']);
  assert.equal(m.sql.prepare("SELECT count(*) n FROM kv WHERE k='lock'").get().n,0);
}
const list=(top,length)=>Array.from({length},(_,i)=>String(top-i));
{ // The first run starts importing older bookmarks at once, 14 at a time.
  const m=setup();await m.login();m.bookmarks=list(1050,50);
  await m.run();assert.deepEqual(m.ids(),m.bookmarks.slice(0,14));
  assert.match(await m.text('status'),/Saved 0 new posts and 14 older bookmarks\. The next run continues\./);
  assert.ok(m.created.every(b=>b.properties.Historical.checkbox&&b.properties.Read.checkbox));
  assert.equal(m.created[0].properties.Author.rich_text[0].text.content,'Writer');
  await m.run();await m.run();assert.equal(m.created.length,42);
  await m.run();assert.deepEqual(m.ids(),m.bookmarks);
  assert.match(await m.text('status'),/and 8 older .*Everything is imported/);
  // Once everything is imported, a run costs one read and no pages.
  m.reads={main:0,history:0};await m.run();
  assert.deepEqual(m.reads,{main:1,history:0});assert.equal(m.created.length,50);
}
{ // New bookmarks go first and older ones fill the rest of the run.
  const m=setup();await m.login();m.bookmarks=list(1200,200);
  await m.run();m.created.length=0;m.saved=new Set(list(1200,14));
  const fresh=list(2008,8);m.bookmarks=[...fresh,...m.bookmarks];
  await m.run();
  assert.deepEqual(m.ids().slice(0,8),[...fresh].reverse());
  assert.deepEqual(m.ids().slice(8),list(1186,6));
  assert.ok(m.created.slice(0,8).every(b=>!b.properties.Read.checkbox&&!b.properties.Historical));
  assert.match(await m.text('status'),/Saved 8 new posts and 6 older/);
}
{ // New bookmarks that do not fit carry over to the next runs, and none are lost.
  const m=setup();await m.ready(list(1010,10));
  m.bookmarks=[...list(2055,55),...m.bookmarks];
  await m.run();assert.equal(m.created.length,14);
  await m.all();assert.deepEqual(m.ids(),list(2055,55).reverse());
  assert.ok(m.created.every(b=>!b.properties.Read.checkbox));
}
{ // Fourteen posts fit in one run even when each needs a thread search and a title.
  const m=setup();await m.login();
  m.env.AI={run:async()=>{m.calls++;return {response:'A guide to fitness tools'}}};
  m.bookmarks=Array.from({length:60},(_,i)=>String(1900000000000000000n-BigInt(i)));
  m.extra=id=>({conversation_id:id,public_metrics:{reply_count:3}});
  // The third run also renews the X sign-in.
  for(let i=1;i<=3;i++){await m.run();assert.equal(m.created.length,14*i)}
  assert.equal(m.exchanges,2);
}
{ // Posts that need every retry still stay inside the call limit.
  const m=setup();await m.login();let titles=0;
  m.env.AI={run:async()=>{titles++;m.calls++;return {response:'A guide to fitness tools'}}};
  m.bookmarks=Array.from({length:60},(_,i)=>String(1900000000000000000n-BigInt(i)));
  m.extra=id=>({conversation_id:id,public_metrics:{reply_count:3}});
  // Every post is rejected twice before the link-only version is accepted.
  m.media=[{media_key:'p',type:'photo',url:'https://pbs.twimg.com/media/Example.jpg'}];
  const extra=m.extra;m.extra=id=>({...extra(id),attachments:{media_keys:['p']}});
  m.reject=(id,b)=>b.properties.Post.title[0].text.content!=='X post '+id;
  await m.run();assert.ok(m.created.length>=7,'Saved '+m.created.length);assert.ok(titles>=7);
  m.reject=()=>false;await m.all();assert.deepEqual(m.ids(),m.bookmarks);
}
{ // Titles, media and threads end up on the page.
  const m=setup(),id='1900000000000000000',photo='https://pbs.twimg.com/media/Example.jpg',preview='https://pbs.twimg.com/ext_tw_video_thumb/1/pu/img/example.jpg';
  await m.ready(['1']);m.bookmarks=[id,'1'];m.postText=()=>'Fitness tools';
  m.env.AI={run:async()=>({response:'A guide to fitness tools'})};
  m.extra=x=>x===id?{conversation_id:id,public_metrics:{reply_count:2},attachments:{media_keys:['p','v','hidden','p','bad']}}:{};
  m.media=[{media_key:'bad',type:'photo',url:'https://other.invalid/file.jpg'},{media_key:'v',type:'video',preview_image_url:preview},{media_key:'p',type:'photo',url:photo,alt_text:'Example'}];
  const reply=(n,to,author_id='7')=>({id:n,text:'Reply '+n,author_id,conversation_id:id,referenced_tweets:[{type:'replied_to',id:to}]});
  m.thread=q=>{assert.equal(q,'conversation_id:'+id+' from:7');return [reply('1900000000000000002','1900000000000000001'),reply('1900000000000000001',id),reply('1900000000000000009','5'),reply('1900000000000000003',id,'8'),{id,text:'Search copy',author_id:'7',conversation_id:id}]};
  assert.match(await m.text('sync'),/Saved 1 new/);
  const [p]=m.created,text=b=>b.paragraph?.rich_text[0].text.content;
  assert.equal(p.properties.Post.title[0].text.content,'A guide to fitness tools');
  assert.equal(text(p.children[0]),'Fitness tools');
  assert.equal(p.properties.Source.url,'https://x.com/i/web/status/'+id);
  assert.equal(p.properties.Topics.multi_select.length,2);
  assert.equal(p.cover.external.url,photo);
  assert.equal(p.properties.Media.files.length,2);
  assert.equal(p.children[1].image.caption[0].text.content,'Example');
  assert.equal(p.children[2].image.external.url,preview);
  assert.equal(p.children[2].image.caption[0].text.link.url,p.properties.Source.url);
  // Only the author's connected replies, oldest first.
  assert.deepEqual(p.children.slice(4).map(text),['Reply 1900000000000000001','Reply 1900000000000000002']);
}
{ // Bookmarking old posts again does not hide new ones.
  const m=setup();await m.ready(['3','2','1']);
  m.bookmarks=['2','10','3','1'];await m.run();
  m.bookmarks=['10','11','2','3','1'];await m.run();
  assert.deepEqual(m.ids(),['10','11']);
  // The new post can even be pushed onto the next page.
  const n=setup(),base=list(110,10);await n.ready(base);
  n.bookmarks=[...base.slice(0,9),'200','201',base[9]];await n.run();
  assert.deepEqual(n.ids(),['201','200']);
}
{ // A full page of re-bookmarked posts does not hide a new one on the next page.
  const all=list(130,30), top=all.slice(0,10), rest=all.slice(10);
  const mixed=['124','129','121','130','126','122','128','125','123','127'];
  for(const [moved,below] of [[mixed,rest],[[...top].reverse(),rest],[rest.slice(0,10),[...top,...rest.slice(10)]]]){
    const m=setup();await m.ready(all);
    // Learn the order of all 30 first, as a long-running checkpoint would.
    m.bookmarks=all.slice(1);await m.run();m.bookmarks=all;await m.run();
    m.bookmarks=[...moved,'500',...below];
    await m.run();assert.deepEqual(m.ids(),['500']);
    // The new order is remembered, so a quiet run is back to one read.
    m.reads.main=0;await m.run();assert.equal(m.reads.main,1);
  }
}
{ // Removing bookmarks neither deletes nor imports anything.
  const m=setup(),all=list(140,40);await m.ready(all);
  m.bookmarks=['500',...all.slice(3)];await m.run();
  assert.deepEqual(m.ids(),['500']);
}
{ // If every known bookmark is gone, the whole list is checked again and nothing is saved twice.
  const m=setup(),all=list(1300,300);await m.ready(all);
  m.bookmarks=['5000',...all.slice(120)];m.saved.delete('1050');
  await m.all();
  assert.deepEqual([...m.ids()].sort(),['1050','5000']);
}
{ // The rescan button finds posts missing in Notion.
  const m=setup(),all=list(1060,60);await m.ready(all);m.saved.delete('1005');
  await m.run();assert.deepEqual(m.ids(),[]);
  assert.match(await m.text('rescan'),/all bookmarks again/);
  await m.all();assert.deepEqual(m.ids(),['1005']);
}
{ // An expired page link restarts the older import without duplicates.
  const m=setup();await m.login();m.bookmarks=list(1080,80);await m.run();
  m.expired=true;await m.run();assert.match(await m.text('status'),/paused: api\.x\.com HTTP 400/);
  await m.all();assert.deepEqual([...m.ids()].sort(),[...m.bookmarks].sort());
}
{ // An interrupted run neither loses nor repeats posts.
  const m=setup();await m.ready(['1']);m.bookmarks=['4','3','2','1'];
  m.reject=id=>id==='3';const fetch=globalThis.fetch;
  globalThis.fetch=(url,opts)=>url.endsWith('/pages')&&m.created.length===1?Promise.reject(Error('Connection lost')):fetch(url,opts);
  assert.equal((await m.post('sync')).status,502);assert.deepEqual(m.ids(),['2']);
  globalThis.fetch=fetch;m.reject=()=>false;await m.text('sync');assert.deepEqual(m.ids(),['2','3','4']);
}
{ // A rejected post is saved as a link. A broken database still stops the sync.
  const m=setup();await m.ready(['1']);
  m.reject=(id,b)=>id==='10'&&b.properties.Post.title[0].text.content!=='X post 10';
  m.bookmarks=['11','10','1'];assert.match(await m.text('sync'),/Saved 2 .*1 saved as links only/);
  assert.deepEqual(m.ids(),['10','11']);
  assert.equal(m.created[0].properties.Source.url,'https://x.com/i/web/status/10');
  m.reject=()=>true;m.bookmarks=['12','11','10','1'];
  assert.equal((await m.post('sync')).status,502);assert.match(await m.text('status'),/api\.notion\.com HTTP 400/);
  m.reject=()=>false;assert.match(await m.text('sync'),/Saved 1 /);
}
{ // Unreachable posts are skipped. Other X errors stop the sync with a clear status.
  const m=setup();await m.ready(['1']);
  m.bookmarks=['2','1'];
  m.errors=()=>[{resource_type:'tweet',type:'https://api.twitter.com/2/problems/server-error'}];
  assert.equal((await m.post('sync')).status,502);assert.match(await m.text('status'),/Incomplete X response/);
  m.errors=()=>[{resource_type:'tweet',type:'https://api.twitter.com/2/problems/resource-not-found'}];
  assert.match(await m.text('sync'),/Saved 1 /);
}
{ // A bad page of older bookmarks is read once per run and does not hold up new ones.
  const m=setup();await m.login();m.bookmarks=list(1040,40);
  await worker.scheduled(null,m.env);const before=m.created.length;now+=21600000;
  m.bookmarks=['2000',...m.bookmarks];m.errors=kind=>kind==='history'?[{}]:undefined;m.reads.history=0;
  await m.run();assert.equal(m.reads.history,1);assert.ok(m.ids().includes('2000')&&m.created.length>before);
  m.errors=()=>undefined;await m.all();assert.equal(new Set(m.ids()).size,41);assert.equal(m.created.length,41);
}
{ // A missing Historical property is caught at setup.
  const m=setup();await m.login();m.noHistorical=true;
  const r=await m.post('connect');assert.equal(r.status,400);assert.match(await r.text(),/Historical/);
}
{ // Titles never split an emoji.
  const m=setup();await m.ready(['1']);
  m.postText=()=>'あ'.repeat(84)+'😀'+'い'.repeat(10);
  m.reject=(id,b)=>!b.properties.Post.title[0].text.content.isWellFormed();
  m.bookmarks=['2','1'];assert.match(await m.text('sync'),/Saved 1 new posts and 0 older bookmarks\. Everything is imported\.$/);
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
    ]){
      const r=configure({...good,...bad});
      assert.notEqual(r.status,0);assert.match(r.stderr,message);
      assert.ok(!existsSync(there('worker.local.mjs'))&&!existsSync(there('wrangler.local.jsonc')));
    }
    const original=readFileSync(there('worker.mjs'),'utf8');
    assert.equal(configure(good).status,0);
    const built=readFileSync(there('worker.local.mjs'),'utf8');
    assert.ok(built.includes(good.WORKER_ORIGIN)&&built.includes(good.NOTION_SOURCE_ID));
    assert.equal(readFileSync(there('wrangler.local.jsonc'),'utf8'),base.replace('YOUR_D1_DATABASE_ID',id));
    assert.equal(readFileSync(there('worker.mjs'),'utf8'),original);
    // A committed database ID needs no secret.
    writeFileSync(there('wrangler.jsonc'),base.replace('YOUR_D1_DATABASE_ID',id));
    assert.equal(configure({...good,D1_DATABASE_ID:''}).status,0);
  }finally{rmSync(dir,{recursive:true,force:true})}
}
console.log('Offline bookmark sync checks passed.');
