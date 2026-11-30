import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { PGlite } from '../.tmp-sb/pglite/node_modules/@electric-sql/pglite/dist/index.js';
import { buildUsageReport, localDay } from '../usage-diagnostic.mjs';
const db=new PGlite(), user=randomUUID(), peer=randomUUID();
try {
    await db.exec("create role anon; create role authenticated; create role service_role bypassrls; create schema auth; create table auth.users(id uuid primary key); create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('test.user',true),'')::uuid$$; grant usage on schema auth to authenticated;");
    await db.exec(await readFile(new URL('../supabase/migrations/20261130001117_personal_usage_diagnostic.sql',import.meta.url),'utf8'));
    await db.query('insert into auth.users values ($1),($2)',[user,peer]);
    await db.query("insert into public.usage_studies (user_id,cohort,started_at,ends_at) values($1,'qa',now()-interval '7 days',now()+interval '1 day')",[user]);
    let requests=0;
    async function send(id,stream,day,device,revision,uses) {
        requests++;
        const rows=[['quick:open_nutrition','hoy-section',uses,1],['id:privacy-lock-btn','global',0,1]];
        const result=await db.query('select public.save_usage_sample($1,$2,$3,$4,$5,$6) as ok',[id,stream,day,device,revision,JSON.stringify(rows)]);
        return result.rows[0].ok;
    }
    await db.exec('set role service_role');
    for(let offset=6;offset>=0;offset--) for(const device of ['pc','mobile']) {
        const stream=randomUUID(), day=localDay(new Date(Date.now()-offset*86400000));
        assert.equal(await send(user,stream,day,device,1,2),true);
        assert.equal(await send(user,stream,day,device,2,3),true);
        assert.equal(await send(user,stream,day,device,1,2),true); // Out-of-order replay.
    }
    const samples=(await db.query('select day::text,device,counters from public.usage_samples')).rows;
    assert.equal(samples.length,14);
    const report=buildUsageReport(samples);
    const action=report.find(r=>r.control==='quick:open_nutrition' && r.dispositivo==='todos');
    assert.deepEqual([action.usos,action.dias_usado,action.dias_visible],[42,7,7]);
    assert.equal(await send(peer,randomUUID(),localDay(),'pc',1,1),false);
    await db.exec('reset role; set role authenticated');
    await db.query("select set_config('test.user',$1,false)",[peer]);
    assert.equal((await db.query('select * from public.usage_samples')).rows.length,0);
    await assert.rejects(()=>send(user,randomUUID(),localDay(),'pc',1,1),/permission denied/);
    await db.query("select set_config('test.user',$1,false)",[user]);
    assert.equal((await db.query('select * from public.usage_samples')).rows.length,14);
    await db.exec('reset role; update public.usage_studies set paused=true; set role service_role');
    assert.equal(await send(user,randomUUID(),localDay(),'pc',1,1),false);
    await db.exec("reset role; update public.usage_studies set paused=false, ends_at=now()-interval '1 minute';set role service_role");
    assert.equal(await send(user,randomUUID(),localDay(),'pc',1,1),false);
    console.log(JSON.stringify({days:7,devices:2,requestsInWeek:42,inserted:14,updates:14,ignoredRetries:14,uses:action.usos,bytesOfCounters:Buffer.byteLength(JSON.stringify(samples.map(s=>s.counters))),isolation:true,pause:true,expiry:true}));
} finally {await db.close();}
