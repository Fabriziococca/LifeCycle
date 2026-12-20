const assert=require('node:assert/strict');
const express=require('express');
const {chromium}=require(process.env.LIFECYCLE_PLAYWRIGHT_MODULE || 'playwright');
const {installFakeCloud}=require('./qa-cloud.cjs');
const path=require('node:path');
(async()=>{
    const {validSample}=await import('../usage-diagnostic.mjs');
    const server=express().use(express.static(path.resolve(__dirname,'..'))).listen(0,'127.0.0.1');
    let browser;
    try {
        browser=await chromium.launch({channel:'chrome',headless:true});
        for(const mobile of [false,true]) {
            const context=await browser.newContext({viewport:{width:mobile?390:1440,height:850},isMobile:mobile,hasTouch:mobile,serviceWorkers:'block',...(mobile?{userAgent:'Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/135 Mobile Safari/537.36'}:{})});
            const samples=new Map(),errors=[];
            let fail=true;
            const fake='('+installFakeCloud.toString()+')(); const factory=window.supabase.createClient; window.supabase.createClient=()=>{const db=factory();const from=db.from; db.from=name=>name==="usage_studies"?{select(){return this},eq(){return this},async maybeSingle(){return {data:{started_at:new Date(Date.now()-60000).toISOString(),ends_at:new Date(Date.now()+86400000).toISOString(),paused:false}}}}:from(name);return db};';
            await context.route('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2',r=>r.fulfill({contentType:'application/javascript',body:fake}));
            await context.route('**/api/**',r=>{
                if(r.request().url().endsWith('/usage/sample')) {
                    const s=r.request().postDataJSON();
                    assert.ok(validSample(s)); assert.ok(!JSON.stringify(s).includes('privado-qa'));
                    assert.equal(r.request().headers().authorization,'Bearer qa-session');
                    if(!fail && (!samples.has(s.stream)||samples.get(s.stream).revision<s.revision)) samples.set(s.stream,s);
                    return r.fulfill({status:fail?503:204});
                }
                return r.fulfill({json:r.request().url().endsWith('/config')?{supabaseUrl:'https://qa.invalid',supabaseAnonKey:'qa'}:{devices:[],events:[],deliveries:[],entries:[]}});
            });
            const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));
            await page.goto('http://127.0.0.1:'+server.address().port);
            await page.waitForFunction(()=>window.lifecycle_controller?.usage?.session);
            const moreKey='more:gym-section';
            await page.waitForFunction(()=>window.lifecycle_controller.usage.chunk?.rows.size>0);
            if(mobile) assert.equal(await page.evaluate(k=>Array.from(window.lifecycle_controller.usage.chunk.rows.values()).some(r=>r[0]===k),moreKey),false);
            await page.evaluate(()=>window.lifecycle_controller.activateSection('higiene-section'));
            await page.waitForFunction(()=>[...window.lifecycle_controller.usage.chunk.rows.values()]
                .some(r=>r[0]==='custom-module-runtime-action:new-card' && r[3]===1));
            await page.locator('#higiene-section .runtime-new-card').click();
            await page.locator('#custom-tracker-name:focus').waitFor();
            await page.keyboard.press('Escape');
            await page.locator('#header-tools-btn').click();
            await page.locator('#global-search-btn').click();
            await page.locator('#global-search-input').fill('privado-qa');
            await page.locator('#global-search-input').fill('calorías');
            await page.getByRole('option',{name:/Editar una comida/}).click();
            assert.equal(await page.locator('[data-gym-tab=nutrition]').getAttribute('aria-pressed'),'true');
            await page.evaluate(()=>window.lifecycle_controller.usage.flush());
            await page.reload();
            fail=false;
            await page.waitForFunction(()=>window.lifecycle_controller?.usage?.session);
            await page.evaluate(()=>window.lifecycle_controller.usage.flush());
            await page.waitForFunction(()=>!window.lifecycle_controller.usage.flushing);
            const counters=[...samples.values()].flatMap(s=>s.counters);
            assert.equal(counters.filter(r=>r[0]==='visit:gym-tab:nutrition'&&r[1]==='search').reduce((n,r)=>n+r[2],0),1);
            assert.equal(counters.filter(r=>r[0]==='gym-tab:nutrition').reduce((n,r)=>n+r[2],0),0);
            assert.equal(counters.filter(r=>r[0]==='custom-module-runtime-action:new-card'&&r[1]==='higiene-section').reduce((n,r)=>n+r[2],0),1);
            assert.ok(!counters.some(r=>r[0]==='custom-bulk-action:enter'||r[0]==='visit:custom'&&r[2]));
            assert.equal(counters.filter(r=>r[0]==='id:global-search-btn').reduce((n,r)=>n+r[2],0),1);
            assert.ok([...samples.values()].every(s=>s.device===(mobile?'mobile':'pc')));
            assert.equal(await page.locator('.adaptive-nav-brand img').evaluate(e=>e.complete && e.naturalWidth===96),true);
            assert.deepEqual(errors,[]);
            console.log(JSON.stringify({mobile,streams:samples.size,counters:counters.length,restoredAfterFailure:true,searchDestinationCount:1}));
            await context.close();
        }
    } finally { await browser?.close(); await new Promise(resolve=>server.close(resolve));}
})().catch(e=>{console.error(e);process.exitCode=1;});
