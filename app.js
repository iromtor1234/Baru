'use strict';
// ---------- helpers ----------
const $=id=>document.getElementById(id);
const h=(t,c,x)=>{const e=document.createElement(t);if(c)e.className=c;if(x!=null)e.textContent=x;return e;};
const boost=v=>window.bgBoost&&bgBoost(v);
const say=(id,msg,err)=>{const e=$(id);e.className='status'+(err?' error':'');e.textContent=msg;};
const VALID=/^[A-Za-z0-9][A-Za-z0-9._-]{0,38}$/,KEY='radar-target';
const VIEWS=['auth','password','home','tools','list','tool','results','admin'];
const LOCKEDV=['tools','list','tool','results'];
let ME=null,CSRF='',DEMO=false,mode='login';
const premium=()=>!!ME&&(ME.role==='vip'||ME.role==='admin');
const isAdmin=()=>!!ME&&ME.role==='admin';
const goto=t=>{location.hash.slice(1)===t?route():(location.hash=t);};


// ---------- API (real server, or a small in-memory demo when no server exists) ----------
async function api(path,opt={}){
  if(DEMO) return mock(path,opt);
  const o={method:opt.method||'GET',headers:{'X-CSRF-Token':CSRF},credentials:'same-origin'};
  if(opt.body instanceof FormData) o.body=opt.body;
  else if(opt.body){o.headers['Content-Type']='application/json';o.body=JSON.stringify(opt.body);}
  let r;try{r=await fetch(path,o);}catch{return {ok:false,status:0,d:{error:'Can’t reach the server. Is app.py still running?'}};}
  let d=null;try{d=await r.json();}catch{}
  if(r.status===403&&d&&/^Session expired/.test(d.error||'')&&!opt.retried){   // stale CSRF token (e.g. after sign out): get a fresh one, retry once
    try{CSRF=(await(await fetch('/api/me',{credentials:'same-origin'})).json()).csrf;}catch{}
    return api(path,{...opt,retried:true});
  }
  if(r.status===401&&ME){ME=null;renderAcct();route();}
  return {ok:r.ok,status:r.status,d:d||{error:'Server error (HTTP '+r.status+').'}};
}
const MU=[{uid:'U7K2M9QX',username:'demo_admin',role:'admin',pw:'demo1234'},{uid:'UQ4D8TW3',username:'demo_vip',role:'vip',pw:'demo1234',vip_until:Date.now()/1000+864000}];
const rid=()=>'U'+Array.from({length:8},()=>'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[Math.random()*32|0]).join('');
const pub=u=>({uid:u.uid,username:u.username,role:u.role,vip_until:u.vip_until||null,must_change:false,created:'demo'});
async function mock(path,opt){
  const b=opt.body||{},ok=d=>({ok:true,status:200,d}),no=(e,s=400)=>({ok:false,status:s,d:{error:e}});
  const [p,qs]=path.split('?'),q=(new URLSearchParams(qs||'').get('q')||'').toLowerCase(),nm=String(b.username||'').toLowerCase();
  if(p==='/api/login'){const u=MU.find(x=>x.username===nm&&x.pw===b.password);return u?ok({user:pub(u),csrf:'demo'}):no('Invalid username or password.',401);}
  if(p==='/api/register'){if(MU.some(x=>x.username===nm))return no('That username is taken.',409);const u={uid:rid(),username:b.username,role:'visitor',pw:b.password};MU.push(u);return ok({user:pub(u),csrf:'demo'});}
  if(p==='/api/logout') return ok({});
  if(p==='/api/admin/users') return ok({users:MU.filter(u=>!q||(u.uid+u.username).toLowerCase().includes(q)).map(pub),audit:[]});
  if(p==='/api/admin/role'){const u=MU.find(x=>x.uid===b.uid);if(!u)return no('User not found.',404);u.role=b.role;u.vip_until=b.role==='vip'&&b.days?Date.now()/1000+b.days*86400:null;if(ME&&ME.uid===u.uid)ME=pub(u);return ok({});}
  if(p.startsWith('/api/tool/')){const t=p.slice(10),s=window.__DEMO__&&window.__DEMO__[t==='console'?'console_'+(b.module||'whois'):t];if(s)return ok({...s,sample:true});}
  if(p==='/api/trace'&&window.__DEMO__&&window.__DEMO__.trace)return ok({...window.__DEMO__.trace,sample:true});
  return no('Preview mode: tools only run on your own server.',501);
}

// ---------- modal ----------
function modal(title,text,btns){
  $('m-t').textContent=title;$('m-b').textContent=text;const a=$('m-act');a.textContent='';
  btns.forEach(([t,f,g])=>{const b=h('button',g?'ghost':'',t);b.onclick=()=>{$('modal').hidden=true;if(f)f();};a.appendChild(b);});
  $('modal').hidden=false;a.firstChild.focus();
}
const premiumModal=()=>modal('VIP only','These tools are for VIP members. Ask an admin to upgrade your account and give them your ID: '+ME.uid+'.',[['OK']]);
addEventListener('keydown',e=>{if(e.key==='Escape'){$('modal').hidden=true;$('sheet').hidden=true;}});

// ---------- account chip + routing ----------
function renderAcct(){
  const a=$('acct');a.textContent='';
  if(ME){a.append(h('span','uid',ME.uid),h('b','',ME.username),h('span','role '+ME.role,ME.role));const o=h('button','link','Sign out');o.onclick=logout;a.appendChild(o);}
  else{const i=h('button','link','Sign in');i.onclick=()=>goto('auth');a.appendChild(i);}
  $('n-admin').hidden=$('n-search').hidden=!isAdmin();
}
async function logout(){await api('/api/logout',{method:'POST'});ME=null;try{sessionStorage.removeItem('guest')}catch{}renderAcct();document.querySelector('.tab[data-m="login"]').click();goto('auth');}

let CAT=[],TID='',LIST='',POP=false;
function route(){
  let t=location.hash.slice(1);
  if(!t) t=(ME||sessionStorage.getItem('guest'))?'home':'auth';
  let v=t;POP=false;
  if(t.startsWith('t-')){TID=t.slice(2);v='tool';}
  else if(t==='free'||t==='vip'){LIST=t;v='list';}
  if(!VIEWS.includes(v)) v='home';
  if(ME&&ME.must_change) v='password';
  else if(v==='password'||(v==='auth'&&ME)) v='home';
  if(LOCKEDV.includes(v)&&!ME){POP=true;v='tools';}   // guests: the Tools page sits behind a login/register popup
  else if(v==='list'&&LIST==='vip'&&!premium()){v='tools';setTimeout(premiumModal,0);}
  else if(v==='tool'){const tl=BYID(TID);if(!tl)v='tools';else if(locked(tl)){v='tools';setTimeout(premiumModal,0);}}
  if(v==='admin'&&!isAdmin()) v='home';
  show(v);
}
function show(v){
  VIEWS.forEach(x=>$('v-'+x).hidden=x!==v&&!(x==='auth'&&POP));
  $('v-auth').classList.toggle('pop',POP);$('a-close').hidden=!POP;$('a-guest').hidden=POP;
  document.body.dataset.v=v;$('sheet').hidden=true;
  document.querySelectorAll('.bar a').forEach(a=>a.removeAttribute('aria-current'));
  const cur=v==='home'?'home':v==='admin'?'admin':(v==='auth'||v==='password')?'':'tools';
  const el=cur&&document.querySelector('.bar a[href="#'+cur+'"]');if(el)el.setAttribute('aria-current','page');
  scrollTo(0,0);onView(v);
  if(v==='tools')renderTiers();
  if(v==='list')renderList();
  if(v==='tool')openTool();
  if(v==='admin')loadUsers();
  if(v==='results')scan();else boost(1);
  if(POP)setTimeout(()=>$('a-user').focus(),60);
}

// ---------- sign in / register / password ----------
document.querySelectorAll('.tab').forEach(t=>t.onclick=()=>{
  mode=t.dataset.m;document.querySelectorAll('.tab').forEach(x=>x.setAttribute('aria-selected',x===t));
  $('a-go').textContent=mode==='login'?'Sign in':'Create account';
  $('a-pass').autocomplete=mode==='login'?'current-password':'new-password';
  $('a-pass').placeholder=mode==='login'?'Password':'Password (8+ characters, a letter and a number)';say('a-status','');
});
$('af').addEventListener('submit',async e=>{
  e.preventDefault();say('a-status','');
  const r=await api(mode==='login'?'/api/login':'/api/register',{method:'POST',body:{username:$('a-user').value.trim(),password:$('a-pass').value}});
  if(!r.ok) return say('a-status',r.d.error||'Something went wrong.',true);
  ME=r.d.user;CSRF=r.d.csrf||CSRF;$('a-pass').value='';renderAcct();
  const t=location.hash.slice(1);if(!t||t==='auth')goto('home');else route();
});
$('a-guest').onclick=()=>{try{sessionStorage.setItem('guest','1')}catch{}goto('home');};
$('pf').addEventListener('submit',async e=>{
  e.preventDefault();
  const r=await api('/api/password',{method:'POST',body:{current:$('pw-cur').value,new:$('pw-new').value}});
  if(!r.ok) return say('pw-status',r.d.error||'Could not change the password.',true);
  ME.must_change=false;$('pw-cur').value='';$('pw-new').value='';say('pw-status','');goto('home');
});

// ---------- tools: plans, lists, tool pages ----------
const BYID=id=>CAT.find(t=>t.id===id);
const locked=t=>t.tier==='vip'&&!premium();
const TIPS={domain:['a domain','example.com'],ip:['an IP address','8.8.8.8'],email:['an email address','name@example.com'],user:['a username','username'],text:['a keyword, name, email or phone','Type here'],coords:['coordinates (latitude, longitude)','48.8584, 2.2945']};
const OK={domain:/^(?=.{4,253}$)([a-z0-9-]{1,63}\.)+[a-z]{2,24}$/,ip:/^[0-9a-f:.]{3,45}$/i,email:/^[^\s@]{1,64}@[^\s@]+\.[^\s@]{2,}$/,user:VALID,coords:/^-?\d{1,3}(\.\d+)?,-?\d{1,3}(\.\d+)?$/,text:/^.{1,100}$/};
const norm=(k,q)=>{q=q.trim();return k==='domain'?q.replace(/^[a-z]+:\/\//i,'').split(/[/?#]/)[0].toLowerCase():k==='coords'?q.replace(/\s+/g,''):q;};
const BTN={run:'Run',go:'Open',trace:'Trace',geo:'Locate photo',sun:'Calculate',dorks:'Build queries',exif:'Read metadata'};
const CONSOLE=['whois','hostharvest','surface','devradar','wayback'];
const DORKS=[['Documents (PDF)','site:{q} filetype:pdf'],['Spreadsheets','site:{q} filetype:xls OR filetype:xlsx OR filetype:csv'],['Word documents','site:{q} filetype:doc OR filetype:docx'],['Open directories','site:{q} intitle:"index of"'],['Login pages','site:{q} inurl:login OR inurl:admin'],['Config, log and backup files','site:{q} ext:log OR ext:bak OR ext:conf'],['Subdomains','site:*.{q} -www'],['Mentions of the term','"{q}"'],['LinkedIn mentions','"{q}" site:linkedin.com']];

function renderTiers(){
  const free=CAT.filter(t=>t.tier==='free').length;
  $('t-free-n').textContent=free+' basic tools';$('t-vip-n').textContent='All '+CAT.length+' tools';
  $('tier-vip').classList.toggle('lock',!premium());$('t-vip-tag').textContent=premium()?'Unlocked.':'VIP only.';
}
function renderList(){
  const vip=LIST==='vip',g=$('lgrid');g.textContent='';
  $('l-title').textContent=vip?'VIP tools':'Free tools';
  $('l-lead').textContent=vip?'Every tool in the toolkit.':'Basic tools, free for every account.';
  const list=vip?CAT:CAT.filter(t=>t.tier==='free');let i=0;
  (vip?[...new Set(list.map(t=>t.cat))]:[null]).forEach(c=>{
    if(c)g.appendChild(h('h3','cat',c));
    const row=h('div','tgrid');
    list.filter(t=>!c||t.cat===c).forEach(t=>{
      const a=h('a','tool');a.href='#t-'+t.id;a.style.setProperty('--i',i++);
      a.append(h('h2','',t.n),h('p','',t.d),h('span','tag',t.k==='go'?'Guided lookup':'Runs on this site'));row.appendChild(a);});
    g.appendChild(row);});
}
function stepsOf(t){
  const s=[];if(t.consent)s.push('Tick the box to confirm the face is yours, or that you have the person’s consent.');
  const pick={exif:'Choose a photo (JPG).',geo:'Choose a clear photo (JPG, PNG or WebP, up to 8 MB).',sun:'Enter coordinates, a date and your time zone offset.'}[t.k];
  if(pick)s.push(pick);else if(t.in==='console')s.push('Pick a module, then enter its target.');else if(t.in!=='none')s.push('Enter '+TIPS[t.in][0]+'.');
  s.push(t.k==='exif'?'The photo is read in your browser and never uploaded.':'Press '+BTN[t.k]+(t.k==='go'?'. The page opens in a new tab.':'.'));
  s.push(t.how);return s;
}
function openTool(){
  const t=BYID(TID),hd=$('tool-head'),box=$('tool-form');
  hd.textContent='';box.textContent='';$('tool-out').textContent='';say('tool-status','');
  const bk=h('a','back','All tools');bk.href='#tools';
  hd.append(bk,h('h1','',t.n),h('p','lead',t.d),h('h3','how','How to use'));
  const ol=h('ol','steps');stepsOf(t).forEach(x=>ol.appendChild(h('li','',x)));hd.appendChild(ol);
  if(t.k==='exif')exifPanel(box);else if(t.k==='geo')geoPanel(box);else if(t.k==='sun')sunPanel(box);else inputForm(t,box);
}
function inputForm(t,box){
  const f=h('form','panel row'),out=$('tool-out');f.autocomplete='off';
  let sel=null,inp=null,chk=null;
  if(t.in==='console'){sel=h('select');CONSOLE.forEach(m=>{const o=h('option','',BYID(m).n);o.value=m;sel.appendChild(o);});sel.setAttribute('aria-label','Module');f.appendChild(sel);}
  const kind=()=>sel?BYID(sel.value).in:t.in;
  if(t.in!=='none'){
    inp=h('input');inp.type='text';inp.maxLength=100;inp.required=true;inp.autocapitalize='none';inp.spellcheck=false;inp.setAttribute('aria-label','Input');
    const ph=()=>{inp.placeholder=TIPS[kind()][1];};ph();if(sel)sel.onchange=ph;f.appendChild(inp);}
  if(t.consent){const l=h('label','chk');chk=h('input');chk.type='checkbox';l.append(chk,h('span','','The face is mine, or I have the person’s consent to search for it.'));f.appendChild(l);}
  const b=h('button','',BTN[t.k]);b.type='submit';if(chk){b.disabled=true;chk.onchange=()=>{b.disabled=!chk.checked;};}
  f.appendChild(b);box.appendChild(f);
  f.onsubmit=async e=>{
    e.preventDefault();out.textContent='';
    const k=kind(),q=inp?norm(k,inp.value):'';
    if(inp&&!OK[k].test(q)) return say('tool-status','Enter '+TIPS[k][0]+'.',true);
    if(t.k==='go') return launch(t,q);
    if(t.k==='trace') return startTrace(q);
    if(t.k==='dorks') return dorks(q,out);
    say('tool-status','Working…');boost(4);
    const r=await api('/api/tool/'+t.id,{method:'POST',body:{q,module:sel?sel.value:undefined}});boost(1);
    if(!r.ok) return say('tool-status',r.d.error||'The lookup failed.',true);
    say('tool-status','Done.');render(r.d,out);
  };
}
function launch(t,q){
  if(DEMO) return say('tool-status','Preview mode: lookups run on your own server.',true);
  window.open('/go/'+t.id+(q?'?q='+encodeURIComponent(q):''),'_blank','noopener');
  if(q&&navigator.clipboard)navigator.clipboard.writeText(q).then(()=>say('tool-status','Opened in a new tab. Your entry is copied in case you need to paste it.'),()=>say('tool-status','Opened in a new tab.'));
  else say('tool-status','Opened in a new tab.');
}
function startTrace(q){
  try{localStorage.setItem(KEY,q)}catch{}
  let w=null;try{w=window.open(location.href.split('#')[0]+'#results','_blank')}catch{}
  if(w)say('tool-status','Trace started in a new tab.');else goto('results');
}
// ---------- result views: each tool looks like its original ----------
const V={};
const chip=(t,c)=>h('span','chip'+(c?' '+c:''),t);
const kvRows=rows=>{const kv=h('div','kv');rows.forEach(([k,v])=>kv.append(h('span','k',k),h('span','v',v)));return kv;};
function termBox(title,lines,out){
  const box=h('div','term'),bar=h('div','tbar'),body=h('div','tbody'),PRE={ok:'[+] ',info:'[*] ',bad:'[-] ',warn:'[x] '};
  bar.append(h('i','d r'),h('i','d y'),h('i','d g'),h('span','ttl',title||'console'));
  lines.forEach((l,i)=>{
    const row=h('div','tl '+(l.c||'p'));row.style.setProperty('--i',Math.min(i,50));
    if(PRE[l.c])row.appendChild(h('span','pf',PRE[l.c]));
    if(l.href&&/^https?:\/\//.test(l.href)){const a=h('a','',l.t);a.href=l.href;a.target='_blank';a.rel='noopener noreferrer';row.appendChild(a);}
    else row.appendChild(document.createTextNode(l.t));
    body.appendChild(row);
  });
  box.append(bar,body);out.appendChild(box);
}
V.term=(d,out)=>termBox(d.title,d.lines,out);
V.whois=(d,out)=>{
  out.append(h('h3','sub','Domain registration data'),h('pre','whois',d.raw),h('h3','sub','DNS records'));
  const t=h('table','dt');d.dns.forEach(([k,v])=>{const r=h('tr');r.append(h('td','k',k),h('td','',v));t.appendChild(r);});out.appendChild(t);
};
V.wayback=(d,out)=>{
  const by={};d.snaps.forEach(s=>{(by[s.ts.slice(0,4)]=by[s.ts.slice(0,4)]||[]).push(s);});
  const years=Object.keys(by).sort();
  if(!years.length) return out.appendChild(h('p','note','No archived copies were found.'));
  out.appendChild(h('h3','sub',d.snaps.length+' captures from '+years[0]+' to '+years[years.length-1]));
  const hist=h('div','hist'),cal=h('div','cal'),max=Math.max(...years.map(y=>by[y].length)),M=['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  out.append(hist,cal);
  const show=y=>{cal.textContent='';hist.querySelectorAll('.yr').forEach(b=>b.classList.toggle('on',b.dataset.y===y));
    M.forEach((m,i)=>{const s=by[y].find(x=>+x.ts.slice(4,6)===i+1),c=h(s?'a':'div','mon'+(s?' has':''));c.style.setProperty('--i',i);c.appendChild(h('b','',m));
      if(s){c.href=s.href;c.target='_blank';c.rel='noopener noreferrer';c.appendChild(h('small','',s.ts.slice(6,8)+'/'+s.ts.slice(4,6)));}cal.appendChild(c);});};
  years.forEach(y=>{const b=h('button','yr'),bar=h('span','ybar');b.type='button';b.dataset.y=y;bar.style.setProperty('--h',Math.max(8,Math.round(by[y].length/max*100))+'%');b.append(bar,h('small','',y));b.onclick=()=>show(y);hist.appendChild(b);});
  show(years[years.length-1]);
};
V.host=(d,out)=>{
  const g=d.geo||{},head=h('div','hosthead');head.append(h('h2','',d.ip),h('small','',[g.org,g.city,g.country].filter(Boolean).join(' · ')));out.appendChild(head);
  if(!d.found&&!g.country) return out.appendChild(h('p','note','No information is recorded for this address.'));
  out.appendChild(kvRows([['Country',g.country],['Region / city',[g.region,g.city].filter(Boolean).join(', ')],['Organization',g.org],['ISP',g.isp],['ASN',g.asn],['Hostnames',(d.hostnames||[]).join(', ')],['Tags',(d.tags||[]).join(', ')]].filter(r=>r[1])));
  if((d.ports||[]).length){out.appendChild(h('h3','sub','Open ports'));const c=h('div','chips');d.ports.forEach(p=>c.appendChild(chip(p)));out.appendChild(c);}
  const sv=d.services&&d.services.length?d.services:(d.cpes||[]).map(x=>({name:x}));
  if(sv.length){out.appendChild(h('h3','sub','Services'));const gr=h('div','grid');sv.forEach((s,i)=>{const c=h('div','svc');c.style.setProperty('--i',i);if(s.port!=null)c.appendChild(h('b','',s.port+(s.proto?' / '+s.proto.toLowerCase():'')));c.appendChild(h('small','',s.name||''));gr.appendChild(c);});out.appendChild(gr);}
  if((d.vulns||[]).length){out.appendChild(h('h3','sub','Vulnerabilities'));const c=h('div','chips');d.vulns.forEach(v=>{const a=h('a','chip red',v);a.href='https://nvd.nist.gov/vuln/detail/'+encodeURIComponent(v);a.target='_blank';a.rel='noopener noreferrer';c.appendChild(a);});out.appendChild(c);}
};
V.vt=(d,out)=>{
  const s=d.stats||{},bad=(s.malicious||0)+(s.suspicious||0),tot=Object.values(s).reduce((a,b)=>a+(+b||0),0)||1;
  const box=h('div','vt'),ring=h('div','ring '+(bad?'bad':'good')),msg=h('div','vtmsg');
  ring.style.setProperty('--p',(bad?Math.max(6,Math.round(bad/tot*100)):100)+'%');ring.append(h('b','',bad+' / '+tot),h('small','',"security vendors’ flags"));
  msg.append(h('b','',bad?bad+' security vendor'+(bad===1?'':'s')+' flagged this '+d.kind+' as malicious':'No security vendors flagged this '+d.kind+' as malicious'),h('small','',d.target));
  box.append(ring,msg);out.appendChild(box);
  const c=h('div','chips');Object.entries(s).forEach(([k,v])=>c.appendChild(chip(k+': '+v,k==='malicious'&&v?'red':'')));
  out.append(h('h3','sub','Analysis stats'),c,h('p','note','Community score: '+d.reputation));
};
V.hibp=(d,out)=>{
  const bad=d.breaches.length>0,ban=h('div','hibp '+(bad?'pwn':'safe'));
  ban.append(h('h2','',bad?'Oh no — pwned!':'Good news — no pwnage found!'),h('p','',bad?'Pwned in '+d.breaches.length+' data breach'+(d.breaches.length===1?'':'es')+'.':'No breached account was found for '+d.email+'.'));
  out.appendChild(ban);if(!bad)return;
  out.appendChild(h('h3','sub','Breaches you were pwned in'));
  d.breaches.forEach((b,i)=>{const c=h('div','breach'),top=h('div','btop');c.style.setProperty('--i',i);
    top.append(h('b','',b.name),h('small','',b.date+(b.count?' · '+Number(b.count).toLocaleString()+' accounts':'')));c.append(top,h('p','','Compromised data: '+(b.classes||[]).join(', ')));out.appendChild(c);});
};
V.hunter=(d,out)=>{
  out.appendChild(h('h3','sub',d.emails.length?(d.org||d.domain)+': '+d.emails.length+' email addresses':'No email addresses found'));
  if(d.pattern)out.appendChild(h('p','note','Most common pattern: '+d.pattern.replace(/[{}]/g,'')+'@'+d.domain));
  d.emails.forEach((e,i)=>{const r=h('div','hrow'),l=h('div'),bar=h('span','conf');r.style.setProperty('--i',i);
    l.append(h('b','',e.value),h('small','',[e.name,e.pos].filter(Boolean).join(' · ')+(e.sources?' · '+e.sources+' sources':'')));
    bar.style.setProperty('--w',(e.conf||0)+'%');bar.appendChild(h('i'));r.append(l,bar,h('span','pct',(e.conf||0)+'%'));out.appendChild(r);});
};
V.tech=(d,out)=>{
  const k=Object.keys(d.groups).sort();if(!k.length)return out.appendChild(h('p','note','Nothing was detected.'));
  out.appendChild(h('h3','sub','Technologies on '+d.domain));
  k.forEach(g=>{out.appendChild(h('h3','cat',g));const c=h('div','chips');d.groups[g].forEach(x=>c.appendChild(chip(x)));out.appendChild(c);});
};
V.graph=(d,out)=>{
  const g=d.graph,NS='http://www.w3.org/2000/svg',ips=[...new Set(g.nodes.flatMap(n=>n.ips))],H=Math.max(g.nodes.length,ips.length,2)*46+40,svg=document.createElementNS(NS,'svg');
  svg.setAttribute('viewBox','0 0 780 '+H);svg.setAttribute('class','graph');
  const mk=(p,n,a,tx)=>{const e=document.createElementNS(NS,n);for(const k in a)e.setAttribute(k,a[k]);if(tx!=null)e.textContent=tx;p.appendChild(e);return e;};
  const col=(arr,x)=>Object.fromEntries(arr.map((v,i)=>[v,[x,20+(i+.5)*(H-40)/Math.max(arr.length,1)-16]])),pd=[20,H/2-16],pn=col(g.nodes.map(n=>n.name),315),pi=col(ips,610);
  const det=h('div','kv det'),show=(type,val,extra)=>{det.textContent='';[['Entity type',type],['Value',val],...extra].forEach(([k,v])=>det.append(h('span','k',k),h('span','v',v)));};
  const rootInfo=[['Hostnames',String(g.nodes.length)],['IP addresses',String(ips.length)]];show('Domain',g.root,rootInfo);
  let i=0;
  const edge=(a,b)=>{const e=mk(svg,'path',{d:'M'+(a[0]+150)+','+(a[1]+16)+' C'+(a[0]+225)+','+(a[1]+16)+' '+(b[0]-75)+','+(b[1]+16)+' '+b[0]+','+(b[1]+16),class:'edge',pathLength:1});e.style.setProperty('--i',i++);};
  g.nodes.forEach(n=>{edge(pd,pn[n.name]);n.ips.forEach(ip=>edge(pn[n.name],pi[ip]));});
  const ent=(cls,type,val,[x,y],extra)=>{
    const e=mk(svg,'g',{class:'ent '+cls,transform:'translate('+x+','+y+')',tabindex:0,role:'button'});e.style.setProperty('--i',i++);
    mk(e,'rect',{width:150,height:32,rx:8});mk(e,'circle',{cx:16,cy:16,r:7});mk(e,'text',{x:32,y:20},val.length>19?val.slice(0,18)+'…':val);
    const f=()=>show(type,val,extra);e.addEventListener('click',f);e.addEventListener('keydown',ev=>{if(ev.key==='Enter')f();});};
  ent('dom','Domain',g.root,pd,rootInfo);
  g.nodes.forEach(n=>ent('dns','DNS Name',n.name,pn[n.name],[['Resolves to',n.ips.join(', ')]]));
  ips.forEach(ip=>ent('ip','IP Address',ip,pi[ip],[['Used by',g.nodes.filter(n=>n.ips.includes(ip)).map(n=>n.name).join(', ')]]));
  const leg=h('div','chips');leg.append(chip('1 Domain'),chip(g.nodes.length+' DNS Name'),chip(ips.length+' IP Address'));
  out.append(leg,svg,h('h3','sub','Entity details (click a box)'),det);
};
V.spider=(d,out)=>{
  const top=h('div','spidh');top.append(h('b','',d.target),chip('FINISHED','green'));out.appendChild(top);
  const t=h('table','dt st'),hd=h('tr');['Type','Unique data elements','Total data elements'].forEach(x=>hd.appendChild(h('th','',x)));t.appendChild(hd);
  d.events.forEach(ev=>{const r=h('tr','clk'),dr=h('tr','dr'),td=h('td');r.append(h('td','',ev.type),h('td','',new Set(ev.items).size),h('td','',ev.items.length));
    dr.hidden=true;td.colSpan=3;td.appendChild(h('pre','',ev.items.join('\n')));dr.appendChild(td);r.onclick=()=>{dr.hidden=!dr.hidden;};t.append(r,dr);});
  out.append(h('h3','sub','Scan summary (click a row to browse its data)'),t);
};

function render(d,out){
  if(d.sample)out.appendChild(h('p','banner','Preview sample: example output for example data, not a live lookup.'));
  if(d.view&&V[d.view])return V[d.view](d,out);
  if(d.graph)out.appendChild(graph(d.graph));
  (d.sections||[]).forEach(s=>{
    const sec=h('div','rsec');sec.appendChild(h('h3','',s.title));
    if(s.rows){const kv=h('div','kv');s.rows.forEach(([k,v])=>kv.append(h('span','k',k),h('span','v',v)));sec.appendChild(kv);}
    if(s.items){const g=h('div','grid');s.items.forEach((x,i)=>{const c=item(x);c.style.setProperty('--i',Math.min(i,20));g.appendChild(c);});sec.appendChild(g);}
    if(s.text)sec.appendChild(h('pre','',s.text));
    out.appendChild(sec);
  });
}
function item(x){
  const ok=x.url&&/^https:\/\//.test(x.url),a=h(ok?'a':'div','card');
  if(ok){a.href=x.url;a.target='_blank';a.rel='noopener noreferrer';}
  const box=h('span','info');box.appendChild(h('b','',x.label));if(x.meta)box.appendChild(h('small','',x.meta));
  a.appendChild(box);return a;
}
function graph(g){
  const NS='http://www.w3.org/2000/svg',svg=document.createElementNS(NS,'svg');svg.setAttribute('viewBox','0 0 760 460');svg.setAttribute('class','graph');
  const mk=(n,a,tx)=>{const e=document.createElementNS(NS,n);for(const k in a)e.setAttribute(k,a[k]);if(tx!=null)e.textContent=tx;svg.appendChild(e);return e;};
  const cx=380,cy=230,N=Math.max(g.nodes.length,1);let i=0;
  g.nodes.forEach((n,k)=>{
    const a=k/N*6.2832-1.5708,x=cx+Math.cos(a)*120,y=cy+Math.sin(a)*120;
    mk('line',{x1:cx,y1:cy,x2:x,y2:y,class:'edge'});
    n.ips.forEach((ip,j)=>{const b=a+(j?.2:-.2),X=cx+Math.cos(b)*195,Y=cy+Math.sin(b)*195;
      mk('line',{x1:x,y1:y,x2:X,y2:Y,class:'edge'});
      mk('circle',{cx:X,cy:Y,r:4,class:'node ip'}).style.setProperty('--i',i++);
      mk('text',{x:X+(X>cx?8:-8),y:Y+3,class:'lbl','text-anchor':X>cx?'start':'end'},ip);});
    mk('circle',{cx:x,cy:y,r:6,class:'node sub'}).style.setProperty('--i',i++);
    mk('text',{x:x+(x>cx?10:-10),y:y-8,class:'lbl','text-anchor':x>cx?'start':'end'},n.name.replace('.'+g.root,'')||n.name);
  });
  mk('circle',{cx,cy,r:11,class:'node root'});mk('text',{x:cx,y:cy+28,class:'lbl root','text-anchor':'middle'},g.root);
  return svg;
}
const DCAT=['Files Containing Juicy Info','Files Containing Juicy Info','Files Containing Juicy Info','Sensitive Directories','Pages Containing Login Portals','Files Containing Juicy Info','Web Server Detection','General Mentions','General Mentions'];
function dorks(q,out){
  const t=h('table','dt'),hd=h('tr');['Query','Category',''].forEach(x=>hd.appendChild(h('th','',x)));t.appendChild(hd);
  DORKS.forEach(([n,tp],i)=>{
    const qq=tp.split('{q}').join(q),r=h('tr'),a=h('a','chip','Search'),c1=h('td'),c3=h('td');
    a.href='https://www.google.com/search?q='+encodeURIComponent(qq);a.target='_blank';a.rel='noopener noreferrer';
    c1.append(h('code','dk',qq),h('small','',n));c3.appendChild(a);r.append(c1,h('td','',DCAT[i]),c3);r.style.setProperty('--i',i);t.appendChild(r);});
  out.appendChild(t);say('tool-status',DORKS.length+' queries ready. Each opens a search in a new tab.');
}

// ---- Sun & Shadow (runs fully in the browser)
function sunPos(ms,lat,lng){
  const R=Math.PI/180,day=ms/864e5-.5+2440588-2451545,lw=-lng*R,phi=lat*R,M=R*(357.5291+.98560028*day),
    L=M+R*(1.9148*Math.sin(M)+.02*Math.sin(2*M)+.0003*Math.sin(3*M))+R*102.9372+Math.PI,e=R*23.4397,
    dec=Math.asin(Math.sin(e)*Math.sin(L)),ra=Math.atan2(Math.sin(L)*Math.cos(e),Math.cos(L)),H=R*(280.16+360.9856235*day)-lw-ra;
  return{az:(Math.atan2(Math.sin(H),Math.cos(H)*Math.sin(phi)-Math.tan(dec)*Math.cos(phi))/R+180)%360,
         el:Math.asin(Math.sin(phi)*Math.sin(dec)+Math.cos(phi)*Math.cos(dec)*Math.cos(H))/R};
}
function sunPanel(box){
  const f=h('form','panel col'),c=h('input'),d=h('input'),o=h('input'),b=h('button','','Calculate');
  c.type='text';c.placeholder='Coordinates, e.g. 48.8584, 2.2945';c.required=true;c.setAttribute('aria-label','Coordinates');
  d.type='date';d.required=true;d.value=new Date().toISOString().slice(0,10);d.setAttribute('aria-label','Date');
  o.type='number';o.step='0.5';o.min=-12;o.max=14;o.value=-new Date().getTimezoneOffset()/60;o.setAttribute('aria-label','Time zone offset from UTC in hours');
  b.type='submit';f.append(c,d,h('small','hint','Time zone offset from UTC, in hours'),o,b);box.appendChild(f);
  f.onsubmit=e=>{
    e.preventDefault();$('tool-out').textContent='';
    const m=c.value.match(/^\s*(-?\d{1,3}(?:\.\d+)?)\s*,\s*(-?\d{1,3}(?:\.\d+)?)\s*$/);
    if(!m||Math.abs(+m[1])>90||Math.abs(+m[2])>180) return say('tool-status','Enter coordinates as latitude, longitude.',true);
    const [Y,M,D]=d.value.split('-').map(Number),base=Date.UTC(Y,M-1,D)-(+o.value||0)*36e5;
    say('tool-status','Times are local, using the offset you entered. Drag the slider to move the sun.');
    sunView(+m[1],+m[2],base,$('tool-out'));
  };
}
function sunView(lat,lng,base,out){
  const E=[],A=[];for(let mi=0;mi<=1440;mi++){const p=sunPos(base+mi*6e4,lat,lng);E.push(p.el);A.push(p.az);}
  const cross=(lv,up)=>{for(let i=1;i<=1440;i++)if(up?(E[i-1]<lv&&E[i]>=lv):(E[i-1]>=lv&&E[i]<lv))return i;return null;};
  const hm=mi=>mi==null?'—':String(mi/60|0).padStart(2,'0')+':'+String(mi%60).padStart(2,'0');
  const noon=E.indexOf(Math.max(...E)),rise=cross(0,1),set=cross(0,0),dir=a=>['N','NE','E','SE','S','SW','W','NW'][Math.round(a/45)%8];
  const NS='http://www.w3.org/2000/svg',mk=(s,n,a,tx)=>{const e=document.createElementNS(NS,n);for(const k in a)e.setAttribute(k,a[k]);if(tx!=null)e.textContent=tx;s.appendChild(e);return e;};
  const X=mi=>20+mi/1440*600,Y=el=>190-(Math.max(-20,Math.min(90,el))+20)/110*170;
  const wrap=h('div','sunbox'),ch=document.createElementNS(NS,'svg'),cp=document.createElementNS(NS,'svg');
  ch.setAttribute('viewBox','0 0 640 215');ch.setAttribute('class','sunchart');cp.setAttribute('viewBox','0 0 220 220');cp.setAttribute('class','compass');
  let dd='';for(let mi=0;mi<=1440;mi+=10)dd+=(mi?'L':'M')+X(mi).toFixed(1)+','+Y(E[mi]).toFixed(1);
  mk(ch,'rect',{x:20,y:Y(0),width:600,height:190-Y(0),class:'night'});mk(ch,'line',{x1:20,x2:620,y1:Y(0),y2:Y(0),class:'horizon'});mk(ch,'path',{d:dd,class:'arc',pathLength:1});
  for(let hr=0;hr<=24;hr+=3)mk(ch,'text',{x:X(hr*60),y:208,class:'lbl','text-anchor':'middle'},String(hr).padStart(2,'0'));
  const line=mk(ch,'line',{y1:20,y2:190,class:'cursor'}),dot=mk(ch,'circle',{r:8,class:'sundot'});
  mk(cp,'circle',{cx:110,cy:110,r:90,class:'ring2'});[['N',110,18],['E',204,114],['S',110,210],['W',16,114]].forEach(([t,x,y])=>mk(cp,'text',{x,y,class:'lbl','text-anchor':'middle'},t));
  const sh=mk(cp,'line',{x1:110,y1:110,class:'shadow'}),sd=mk(cp,'circle',{cx:110,cy:110,r:9,class:'sundot'});mk(cp,'circle',{cx:110,cy:110,r:4,class:'ctr'});
  const info=h('p','suninfo'),sl=h('input');sl.type='range';sl.min=0;sl.max=1440;sl.value=noon;sl.setAttribute('aria-label','Time of day');
  const upd=()=>{const mi=+sl.value,el=E[mi],az=A[mi],r=Math.PI/180;
    dot.setAttribute('cx',X(mi));dot.setAttribute('cy',Y(el));line.setAttribute('x1',X(mi));line.setAttribute('x2',X(mi));
    const k=Math.max(.12,1-Math.max(el,0)/90);sd.setAttribute('cx',110+Math.sin(az*r)*85*k);sd.setAttribute('cy',110-Math.cos(az*r)*85*k);
    const len=el>0?Math.min(80,12/Math.tan(Math.max(el,3)*r)):0;sh.setAttribute('x2',110-Math.sin(az*r)*len);sh.setAttribute('y2',110+Math.cos(az*r)*len);
    info.textContent=hm(mi)+' · '+(el>0?'azimuth '+az.toFixed(0)+'° '+dir(az)+' · elevation '+el.toFixed(1)+'° · shadow '+(el<2?'very long':(1/Math.tan(el*r)).toFixed(2)+'× height'):'the sun is below the horizon');};
  sl.oninput=upd;upd();wrap.append(ch,cp);
  out.append(wrap,sl,info,kvRows([['Dawn',hm(cross(-6,1))],['Sunrise',hm(rise)],['Golden hour ends',hm(cross(6,1))],['Solar noon',hm(noon)],['Golden hour starts',hm(cross(6,0))],['Sunset',hm(set)],['Dusk',hm(cross(-6,0))],['Day length',rise!=null&&set!=null?((set-rise)/60).toFixed(1)+' h':'—']]));
}

// ---- Photo Metadata (EXIF, read in the browser; nothing is uploaded)
function readExif(buf){
  const v=new DataView(buf);if(v.byteLength<4||v.getUint16(0)!==0xFFD8)return null;
  let o=2;
  while(o+4<v.byteLength){
    const m=v.getUint16(o);if(m===0xFFDA)break;
    const len=v.getUint16(o+2);
    if(m===0xFFE1&&v.getUint32(o+4)===0x45786966)return tiff(v,o+10);
    o+=2+len;
  }
  return null;
}
function tiff(v,b){
  const le=v.getUint16(b)===0x4949,g16=o=>v.getUint16(o,le),g32=o=>v.getUint32(o,le),SZ=[0,1,1,2,4,8,1,1,2,4,8,4,8];
  const ifd=off=>{
    const r={},n=g16(b+off);
    for(let i=0;i<n;i++){
      const e=b+off+2+i*12,tag=g16(e),ty=g16(e+2),cnt=g32(e+4),sz=(SZ[ty]||1)*cnt,p=sz>4?b+g32(e+8):e+8;
      if(p+sz>v.byteLength)continue;
      let val=null;
      if(ty===2){val='';for(let k=0;k<cnt-1;k++)val+=String.fromCharCode(v.getUint8(p+k));}
      else if(ty===3)val=cnt>1?Array.from({length:cnt},(_,k)=>g16(p+2*k)):g16(p);
      else if(ty===4)val=g32(p);
      else if(ty===5||ty===10){const a=Array.from({length:cnt},(_,k)=>{const dn=g32(p+8*k+4),nu=ty===10?v.getInt32(p+8*k,le):g32(p+8*k);return dn?nu/dn:0;});val=cnt===1?a[0]:a;}
      r[tag]=val;
    }
    return r;
  };
  const i0=ifd(g32(b+4));
  return{le,i0,ex:i0[0x8769]?ifd(i0[0x8769]):{},gp:i0[0x8825]?ifd(i0[0x8825]):{}};
}
const TN={0x010F:'Make',0x0110:'Camera Model Name',0x0112:'Orientation',0x011A:'X Resolution',0x011B:'Y Resolution',0x0128:'Resolution Unit',0x0131:'Software',0x0132:'Modify Date',0x013B:'Artist',0x8298:'Copyright',0x829A:'Exposure Time',0x829D:'F Number',0x8827:'ISO',0x9003:'Date/Time Original',0x9004:'Create Date',0x9204:'Exposure Compensation',0x9209:'Flash',0x920A:'Focal Length',0xA002:'Exif Image Width',0xA003:'Exif Image Height',0xA405:'Focal Length In 35mm Format',0xA433:'Lens Make',0xA434:'Lens Model'};
function exifOut(x,file,out){
  const {i0,ex:e,gp,le}=x,P=(k,v)=>({c:'p',t:k.padEnd(32)+': '+v}),L=[];
  L.push(P('File Name',file.name),P('File Size',file.size>1024?(file.size/1024).toFixed(0)+' kB':file.size+' bytes'),P('File Type','JPEG'),P('MIME Type','image/jpeg'),P('Exif Byte Order',le?'Little-endian (Intel, II)':'Big-endian (Motorola, MM)'));
  const fmt=(k,v)=>k===0x829A?(v>=1?String(v):'1/'+Math.round(1/v)):k===0x920A?(+v).toFixed(1)+' mm':k===0x829D?(+v).toFixed(1):Array.isArray(v)?v.join(' '):v;
  [i0,e].forEach(dc=>{for(const k in dc){if(TN[k]&&dc[k]!=null&&dc[k]!=='')L.push(P(TN[k],fmt(+k,dc[k])));}});
  const dms=a=>Array.isArray(a)&&a.length>=3?Math.floor(a[0])+' deg '+Math.floor(a[1])+"' "+(+a[2]).toFixed(2)+'"':null,la=dms(gp[2]),lo=dms(gp[4]);
  if(la)L.push(P('GPS Latitude',la+' '+gp[1]));if(lo)L.push(P('GPS Longitude',lo+' '+gp[3]));
  if(gp[6]!=null)L.push(P('GPS Altitude',(+gp[6]).toFixed(1)+' m'));
  if(la&&lo)L.push(P('GPS Position',la+' '+gp[1]+', '+lo+' '+gp[3]));
  termBox('metadata',L,out);
  const dd=(a,r)=>Array.isArray(a)&&a.length>=3?(a[0]+a[1]/60+a[2]/3600)*(r==='S'||r==='W'?-1:1):null,lat=dd(gp[2],gp[1]),lng=dd(gp[4],gp[3]);
  if(lat!=null&&lng!=null){const g=h('div','grid');g.appendChild(item({label:'Open this location on a map',url:'https://www.openstreetmap.org/?mlat='+lat+'&mlon='+lng+'#map=16/'+lat+'/'+lng,meta:lat.toFixed(6)+', '+lng.toFixed(6)}));out.appendChild(g);}
}
function exifPanel(box){
  const f=h('form','panel col'),fi=h('input');fi.type='file';fi.accept='image/jpeg';fi.setAttribute('aria-label','Photo');f.appendChild(fi);box.appendChild(f);
  fi.onchange=async()=>{
    const out=$('tool-out');out.textContent='';const file=fi.files[0];if(!file)return;
    let x=null;try{x=readExif(await file.arrayBuffer());}catch{}
    if(!x) return say('tool-status','No metadata found. Many apps strip it, and only JPEG photos are supported.',true);
    say('tool-status','Read in your browser. Nothing was uploaded.');exifOut(x,file,out);
  };
}

// ---- Geo Locator
function geoPanel(box){
  const f=h('form','panel col'),fi=h('input'),im=h('img'),b=h('button','','Locate photo');let file=null;
  fi.type='file';fi.accept='image/jpeg,image/png,image/webp';fi.setAttribute('aria-label','Photo');im.id='p-prev';im.alt='Selected photo preview';im.hidden=true;b.type='submit';
  f.append(fi,im,b);box.appendChild(f);
  fi.onchange=()=>{file=fi.files[0]||null;$('tool-out').textContent='';say('tool-status','');im.hidden=!file;if(!file)return;const fr=new FileReader();fr.onload=()=>{im.src=fr.result};fr.readAsDataURL(file);};
  f.onsubmit=async e=>{
    e.preventDefault();const out=$('tool-out');out.textContent='';
    if(!file) return say('tool-status','Choose a photo first.',true);
    if(file.size>8*1024*1024) return say('tool-status','That photo is over 8 MB.',true);
    const fd=new FormData();fd.append('image',file);say('tool-status','Locating the photo…');boost(4);
    const r=await api('/api/geo',{method:'POST',body:fd});boost(1);
    if(!r.ok||!r.d.predictions) return say('tool-status',r.d.error||'The photo could not be located.',true);
    const n=r.d.predictions.length;say('tool-status',n+' possible location'+(n===1?'':'s')+'.');
    const g=h('div','grid');r.d.predictions.forEach((p,i)=>g.appendChild(pred(p,i)));out.appendChild(g);
  };
}
function pred(p,i){
  const lat=+p.lat,lon=+p.lon,a=h('a','card');a.target='_blank';a.rel='noopener noreferrer';
  a.href='https://www.openstreetmap.org/?mlat='+lat+'&mlon='+lon+'#map=11/'+lat+'/'+lon;
  const box=h('span','info'),s=h('small'),c=+p.confidence;
  s.textContent=lat.toFixed(4)+', '+lon.toFixed(4)+(p.confidence!=null&&isFinite(c)?' · '+Math.round(c<=1?c*100:c)+'% match':'');
  box.append(h('b','',[p.city,p.province,p.country].filter(Boolean).join(', ')||'Unknown place'),s);
  if(p.confidence!=null&&isFinite(c)){const bar=h('span','conf');bar.style.setProperty('--w',Math.round(c<=1?c*100:c)+'%');bar.appendChild(h('i'));box.appendChild(bar);}
  a.append(h('span','badge',i+1),box);return a;
}

// ---- Handle Tracer results (opens in a new tab)
function fail(m){$('spinner').hidden=true;$('r-title').textContent='Something went wrong';say('r-status',m,true);boost(1);}
async function scan(){
  $('grid').textContent='';$('r-term').textContent='';$('r-tabs').hidden=true;$('r-term').hidden=true;$('grid').hidden=false;$('spinner').hidden=false;say('r-status','');
  document.querySelectorAll('.rtab').forEach(x=>x.setAttribute('aria-selected',x.dataset.v==='cards'));
  let n='';try{n=localStorage.getItem(KEY)||''}catch{}
  if(!VALID.test(n)) return fail('That username isn’t valid. Go back and try another.');
  $('r-title').textContent='Accounts for “'+n+'”';say('r-status','Scanning 100 sites. This can take up to a minute.');boost(5);
  const r=await api('/api/trace?username='+encodeURIComponent(n));
  if(!r.ok) return fail(r.d.error||'The scan failed.');
  $('spinner').hidden=true;boost(1);const res=r.d.results,c=res.length;
  say('r-status',(r.d.sample?'Preview sample. ':'')+(c?c+' account'+(c===1?'':'s')+' found.':'No real profile found for this username.'));
  res.forEach(x=>$('grid').appendChild(card(x)));
  const lines=[{c:'info',t:'Checking username '+n+' on:'}];
  res.forEach(x=>{lines.push({c:'ok',t:x.site+': '+x.url,href:x.url});const ks=Object.entries(x.info||{});ks.forEach(([k,v],i)=>lines.push({c:'p',t:(i===ks.length-1?'└─':'├─')+k+': '+v}));});
  lines.push({c:'info',t:'Search completed with '+c+' results'});
  termBox('trace',lines,$('r-term'));$('r-tabs').hidden=!c;
}
document.querySelectorAll('.rtab').forEach(b=>b.onclick=()=>{document.querySelectorAll('.rtab').forEach(x=>x.setAttribute('aria-selected',x===b));$('grid').hidden=b.dataset.v!=='cards';$('r-term').hidden=b.dataset.v!=='term';});
function card(r){
  const a=h('a','card');a.href=r.url;a.target='_blank';a.rel='noopener noreferrer';
  const bd=h('span','badge',r.site.charAt(0).toUpperCase()),box=h('span','info'),s=h('small');
  try{s.textContent=new URL(r.url).hostname}catch{s.textContent=r.url}
  box.append(h('b','',r.site),s);
  const ok=h('span','check','✅');ok.setAttribute('role','img');ok.setAttribute('aria-label','Profile found');
  let lead=bd;
  if(r.image&&/^https?:\/\//i.test(r.image)){const im=h('img','avatar');im.src=r.image;im.alt=r.site+' profile picture';im.loading='lazy';im.referrerPolicy='no-referrer';im.onerror=()=>im.replaceWith(bd);lead=im;}
  a.append(lead,box,ok);return a;
}
$('a-close').onclick=()=>{POP=false;goto('home');};

// ---------- Admin: user list, roles, hotbar search ----------
function urow(u){
  const r=h('div','urow'),sel=h('select'),days=h('input','days');
  ['visitor','vip','admin'].forEach(x=>{const o=h('option','',x);o.value=x;if(x===u.role)o.selected=true;sel.appendChild(o);});
  sel.setAttribute('aria-label','Role for '+u.username);
  days.type='number';days.min=1;days.max=3650;days.placeholder='VIP days';days.hidden=u.role!=='vip';days.setAttribute('aria-label','VIP days');
  sel.onchange=()=>{days.hidden=sel.value!=='vip';};
  const save=h('button','small','Save');
  save.onclick=async()=>{
    const body={uid:u.uid,role:sel.value};if(sel.value==='vip'&&days.value)body.days=parseInt(days.value,10);
    const x=await api('/api/admin/role',{method:'POST',body});
    say('ad-status',x.ok?'Saved '+u.username+'.':(x.d.error||'Could not save.'),!x.ok);
    if(x.ok){if(ME&&ME.uid===u.uid){ME.role=sel.value;renderAcct();}loadUsers();}
  };
  r.append(h('code','uid',u.uid),h('b','',u.username),sel,days,save);
  if(u.vip_until)r.appendChild(h('small','','VIP until '+new Date(u.vip_until*1000).toLocaleDateString()));
  return r;
}
async function loadUsers(){
  const r=await api('/api/admin/users');
  if(!r.ok) return say('ad-status',r.d.error||'Could not load users.',true);
  const box=$('ulist');box.textContent='';const n=r.d.users.length;
  say('ad-status',n+' account'+(n===1?'':'s'));
  r.d.users.forEach(u=>box.appendChild(urow(u)));
  const au=$('audit');au.textContent='';
  (r.d.audit||[]).forEach(a=>au.appendChild(h('li','',a.ts+' · '+a.actor+' · '+a.action+' → '+a.target)));
}
let st;
$('n-search').onclick=()=>{const s=$('sheet');s.hidden=!s.hidden;if(!s.hidden)$('s-q').focus();};
$('s-q').addEventListener('input',()=>{clearTimeout(st);st=setTimeout(searchUsers,250);});
async function searchUsers(){
  const q=$('s-q').value.trim(),o=$('s-out');o.textContent='';if(!q)return;
  const r=await api('/api/admin/users?q='+encodeURIComponent(q));
  if(!r.ok) return o.appendChild(h('p','status error',r.d.error||'Search failed.'));
  if(!r.d.users.length) o.appendChild(h('p','status','No user found.'));
  r.d.users.slice(0,8).forEach(u=>{const row=h('div','srow');row.append(h('code','uid',u.uid),h('b','',u.username),h('span','role '+u.role,u.role));o.appendChild(row);});
}
$('n-credit').onclick=()=>modal('Credit','Coming soon.',[['OK']]);
addEventListener('hashchange',route);

async function init(){
  try{const r=await fetch('/api/me',{credentials:'same-origin'}),d=await r.json();if(!r.ok||typeof d.csrf!=='string')throw 0;CSRF=d.csrf;ME=d.user;}
  catch{DEMO=true;$('demo').hidden=false;}
  try{CAT=window.__TOOLS__||await(await fetch('/tools.json')).json();}catch{CAT=[];}
  $('stat-tools').dataset.n=CAT.length;
  renderAcct();route();
}

// ---------- Extras ----------
const glow=document.createElement('div');glow.id='glow';document.body.appendChild(glow);
addEventListener('pointermove',e=>{glow.style.transform='translate('+e.clientX+'px,'+e.clientY+'px)';});
const CALM=matchMedia('(prefers-reduced-motion: reduce)').matches;
function scramble(el){
  const txt=el.dataset.t||(el.dataset.t=el.textContent),CH='█▓▒░<>/\\|+*#';let f=0;
  clearInterval(el._s);
  el._s=setInterval(()=>{el.textContent=[...txt].map((c,i)=>c===' '||i<f/2?c:CH[Math.random()*CH.length|0]).join('');if(++f>txt.length*2){el.textContent=txt;clearInterval(el._s);}},28);
}
function count(){document.querySelectorAll('[data-n]').forEach(b=>{const n=+b.dataset.n;let i=0;clearInterval(b._c);b._c=setInterval(()=>{b.textContent=Math.ceil(n*(++i)/30);if(i>=30)clearInterval(b._c);},25);});}
function onView(h){
  window.bgPulse&&bgPulse();
  if(!CALM&&h!=='results'){const t=document.querySelector('#v-'+h+' h1');if(t&&!t.id)scramble(t);}
  if(h==='home')count();
}
(function(){
  const W=['a username','an email address','a phone number','a face','where a photo was taken'],el=$('typed');
  let w=0,c=0,del=false;
  (function tick(){const s=W[w];c+=del?-1:1;el.textContent=s.slice(0,c);let d=del?35:70;
    if(!del&&c===s.length){del=true;d=1400;}else if(del&&c===0){del=false;w=(w+1)%W.length;d=350;}
    setTimeout(tick,d);})();
})();
addEventListener('pointermove',e=>{
  const t=e.target.closest&&e.target.closest('.tool');
  document.querySelectorAll('.tool').forEach(x=>{if(x!==t)x.style.transform='';});
  if(!t||CALM)return;
  const r=t.getBoundingClientRect(),px=(e.clientX-r.left)/r.width-.5,py=(e.clientY-r.top)/r.height-.5;
  t.style.transform='perspective(700px) rotateY('+px*14+'deg) rotateX('+(-py*14)+'deg) translateZ(8px)';
});

init();
