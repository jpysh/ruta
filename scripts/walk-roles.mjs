// E2E_BASE_URL=http://localhost:8097 [TEXT=200] OUT=<folder> node scripts/walk-roles.mjs — the walk before a release: admin, therapist,
// next therapist, guest and doctor each do their job on a phone, on a throwaway example centre (it writes to it). One size at a time.
import { chromium } from '@playwright/test';
import assert from 'node:assert/strict'; import { mkdirSync } from 'node:fs';
const APP=process.env.E2E_BASE_URL, big=process.env.TEXT==='200', n=big?1:0, OUT=`${process.env.OUT}/${big?'200':'100'}`; mkdirSync(OUT,{recursive:true});
if(!APP||APP.includes(':8080')) throw new Error('throwaway only');
let token; const api=async(path,method='GET',body)=>{const r=await fetch(`${APP}/api${path}`,{method,headers:{'Content-Type':'application/json',...(token?{Authorization:`Bearer ${token}`}:{})},body:body&&JSON.stringify(body)});const t=await r.text();if(!r.ok)throw new Error(`${path} ${r.status} ${t.slice(0,200)}`);return t?JSON.parse(t):null;};
({token}=await api('/auth/login','POST',{email:'admin@example.com',password:'demo1234'}));
const today=new Date(Date.now()+5.5*3600e3).toISOString().slice(0,10), SAY='Wear loose, comfortable clothes and come 10 minutes early.';
const b=await chromium.launch(), ctx=await b.newContext({viewport:{width:375,height:812},hasTouch:true,isMobile:true,timezoneId:'Asia/Kolkata'});
if(big) await ctx.addInitScript(()=>addEventListener('DOMContentLoaded',()=>{document.documentElement.style.fontSize='32px'}));
const errors=[];const page=async()=>{const p=await ctx.newPage();p.setDefaultTimeout(12000);p.on('pageerror',e=>errors.push(e.message));p.on('response',r=>{if(r.status()>=500)errors.push(r.status()+' '+r.url())});return p;};
let bad=0,p;
const see=async name=>{await p.waitForTimeout(700);await p.screenshot({path:`${OUT}/${name}.png`});const w=await p.evaluate(()=>[document.documentElement.scrollWidth>innerWidth+1,[...document.querySelectorAll('button,p,h1,h2,h3,input,select')].filter(x=>{const r=x.getBoundingClientRect();return r.width>0&&r.right>innerWidth+1}).map(x=>x.innerText||x.tagName).slice(0,4)]);if(w[0]||w[1].length)console.log('  WIDE',name,JSON.stringify(w));};
const step=async(name,f)=>{try{await f();console.log('pass',name)}catch(e){bad++;console.log('FAIL',name,String(e.message).slice(0,500));await p.screenshot({path:`${OUT}/fail-${bad}.png`}).catch(()=>{})}};
const link=async(kind,id)=>`${APP}/l/${(await api(`/${kind}/${id}/link`,'POST')).token}`;
const pub=async(url,q='')=>(await(await fetch(url.replace('/l/','/api/public/link/')+q)).json());
p=await page();
await step('admin signs in by typing',async()=>{await p.goto(APP+'/login');await p.getByLabel(/email/i).first().fill('admin@example.com');await p.getByLabel(/^password/i).first().fill('demo1234');await p.keyboard.press('Enter');await p.getByRole('button',{name:/^\d\d:\d\d/}).first().waitFor();await see('1-day');});
await step('admin writes the sentence in Settings',async()=>{await p.goto(APP+'/admin/settings');const f=p.locator('#before_treatment');if(!(await f.count())||!(await f.isVisible())){await p.getByText('Centre details').first().click();}
 await f.waitFor();await f.scrollIntoViewIfNeeded();await f.fill(SAY+(big?' ':''));await see('2-settings');await p.getByRole('button',{name:/^Save/}).last().click();await p.waitForTimeout(1500);assert.equal((await api('/settings')).before_treatment?.trim(),SAY);});
// Two therapists who treat one guest today.
const staff=(await api('/staff')).filter(s=>s.is_active), pages=[];
for(const s of staff.filter(s=>s.role!=='doctor')){const url=await link('staff',s.id),d=await pub(url,`?date=${today}`);pages.push({s,url,items:d.items});}
const list=pages.flatMap(x=>x.items.map(i=>({...i,who:x})));
const pairs=[];for(const a of list)for(const c of list)if(a.patient===c.patient&&a.who!==c.who&&!a.with.length&&!pairs.some(q=>q[0].patient===a.patient))pairs.push([a,c]);
const pats=await api('/patients'); let pair=pairs[n];
if(!pair){ // none in the seed: book the second one
 const used=new Set(pairs.map(q=>q[0].patient)); const a=list.filter(i=>!i.with.length&&!used.has(i.patient)).filter((x,k,l)=>l.findIndex(y=>y.patient===x.patient)===k)[n]; const g=pats.find(x=>x.name===a.patient), appts=await api('/appointments'); const mine=appts.find(x=>x.id===a.id);
 const o=pages.filter(x=>x!==a.who&&x.s.specializations?.includes(mine.therapy_id));let made;for(const x of o){for(const t of ['19:00','19:30','20:00','18:30','17:30','16:30','12:30']){try{made=await api('/appointments','POST',{patient_id:g.id,therapy_id:mine.therapy_id,staff_id:x.s.id,room_id:mine.room_id,scheduled_date:today,start_time:t,duration_minutes:30,session_number:1,total_sessions:1,status:'confirmed',assignment_type:'manual'});pair=[a,{...a,id:made.id,start_time:t,who:x}];break}catch(e){globalThis.last=e.message}}if(made)break;}
 if(!pair)console.log('  no pair:',globalThis.last);}
const guest=pair&&pats.find(x=>x.name===pair[0].patient);
if(pair)console.log(`  pairs in seed ${pairs.length}; reports ${pair[0].start_time}, later ${pair[1].start_time}`);
await step('therapist reports a guest unwell',async()=>{await p.goto(pair[0].who.url);await p.locator('body').getByText('Raise an issue').first().waitFor();await see('3-therapist');
 const row=p.getByLabel(`${pair[0].start_time} ${pair[0].therapy}`,{exact:true}).first();if(!(await row.count()))await p.getByRole('button',{name:new RegExp(`^${pair[0].start_time}`)}).first().click();
 await row.locator('xpath=ancestor::*[.//button[normalize-space()="Raise an issue"]][1]').getByRole('button',{name:'Raise an issue'}).first().click();
 await p.getByRole('dialog').getByText(/unwell$/).click();await p.getByLabel(/A few words/).fill('Dizzy after steam');await see('4-report');await p.getByRole('dialog').getByRole('button',{name:/^Send/}).click();await p.getByText(/on the admin's screen/).waitFor();});
await step('next therapist is told',async()=>{await p.goto(pair[1].who.url);await p.getByText(/Unwell today, said by .* at \d\d:\d\d · Dizzy after steam/).first().waitFor();await p.getByText(/Unwell today, said by/).first().scrollIntoViewIfNeeded();await see('5-handover');});
await step('guest link has the sentence and no report',async()=>{const u=await link('patients',guest.id);await p.goto(u);await p.getByText(SAY).first().waitFor();await see('6-guest');assert.doesNotMatch(await p.locator('body').innerText(),/Dizzy|Unwell today/);});
const doc=staff.filter(s=>s.role==='doctor');let durl;
await step('doctor sees the guest first',async()=>{let seen=false;for(const d of doc){durl=await link('staff',d.id);await p.goto(durl);await p.getByRole('region',{name:'Round'}).waitFor();if(await p.getByText(/Dizzy after steam/).first().waitFor({timeout:6000}).then(()=>true,()=>false)){seen=true;break}}await see('7-doctor');assert.ok(seen);assert.match(await p.locator('body').innerText(),/See first/i);});
await step('doctor leaves a discharge half typed, returns, saves',async()=>{const r=p.getByRole('region',{name:'Discharge summaries'}).getByRole('button').filter({hasText:'To write'}).nth(n);const nm=(await r.innerText()).split('\n')[0];await r.click();const f=p.getByLabel('Final diagnosis (optional)');await f.fill('Sciatica, much eased.');await see('8-discharge');await p.keyboard.press('Escape');await p.getByText(/Not sent yet/).waitFor();await see('9-kept');await p.waitForTimeout(500);await p.reload();
 await p.getByRole('region',{name:'Discharge summaries'}).getByRole('button',{name:nm}).first().click();await f.waitFor();assert.equal(await f.inputValue(),'Sciatica, much eased.');await p.getByRole('button',{name:'Save the summary'}).click();await p.waitForFunction(()=>!Object.keys(sessionStorage).some(k=>k.startsWith('draft:')));await see('10-saved');});
await step('admin sees it and goes offline',async()=>{await p.goto(APP+'/admin/schedule');await p.getByRole('button',{name:/^\d\d:\d\d/}).first().waitFor();await see('11-admin');const rows=await p.getByRole('button',{name:/^\d\d:\d\d/}).count();await ctx.setOffline(true);await p.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));await p.getByText(/Offline, showing as of \d\d:\d\d/).waitFor({timeout:20000});await see('12-offline');assert.equal(await p.getByRole('button',{name:/^\d\d:\d\d/}).count(),rows);await ctx.setOffline(false);await p.getByText(/Offline, showing as of/).waitFor({state:'detached',timeout:30000});});
console.log('page errors',JSON.stringify(errors),bad?`${bad} FAILED`:'all pass');await b.close();process.exit(bad?1:0);
