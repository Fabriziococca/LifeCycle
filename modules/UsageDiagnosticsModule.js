import { known, localDay } from '../usage-diagnostic.mjs';

const controls='button,select,summary,a[href],input:is([type=checkbox],[type=radio],[type=file],[type=range],[type=button],[type=submit]),[role=button],[role=option],[role=tab],[role=menuitem],[role=switch],[onclick],[data-usage-control]';
const field='select,input:is([type=checkbox],[type=radio],[type=file],[type=range])';
const queuePrefix='lc-usage-v1/';
function controlKey(el) {
    // Keep the five historical button keys. Only the displayed choice is exposed.
    // Never read the option value or label into a sample.
    if(el.id==='sub-status-filter') {
        const choice=el.selectedOptions?.[0]?.dataset.filterKey;
        if(choice && known(choice)) return choice;
    }
    const d=el.dataset;
    const special=[
        d.usageControl && 'ui:'+d.usageControl,
        d.trackerCategoryFilter && (known('card-filter:'+d.trackerCategoryFilter)?'card-filter:'+d.trackerCategoryFilter:'card-filter:custom'),
        d.category && el.classList.contains('alerts-tab-btn') && 'alert-category:'+d.category,
        d.quickActionId && 'quick:'+d.quickActionId,
        d.workAction==='client-tab' && 'client-tab:'+d.id,
        d.adaptiveNavModule && (known('more:'+d.adaptiveNavModule)?'more:'+d.adaptiveNavModule:'more:custom'),
        el.classList.contains('nav-btn') && d.section && (known('section:'+d.section)?'section:'+d.section:'ui:custom-module'),
        el.hasAttribute('data-search-result-index') && 'ui:search-result',
        el.hasAttribute('data-open-guide') && 'ui:guide',
        el.classList.contains('adaptive-nav-more') && 'ui:more',
        el.classList.contains('adaptive-nav-collapse') && 'ui:collapse'
    ];
    for(const key of special) if(known(key)) return key;
    for(const attr of el.attributes) {
        if(!/^data-(?:[\w-]+-(?:action|tab|choice)|tab)$/.test(attr.name)) continue;
        const key=attr.name.slice(5)+':'+attr.value;
        if(known(key)) return key;
    }
    return known('id:'+el.id)?'id:'+el.id:known(d.usage)?d.usage:'ui:unmapped';
}
function contextOf(el) {
    if(el.closest('#adaptive-navigation-more')) return 'more';
    if(el.closest('#global-search-modal,[data-search-result-index]')) return 'search';
    if(el.closest('#main-nav')) return 'nav';
    if(el.closest('.modal,[role=dialog],dialog')) {
        // Shared editors (e.g. Guardar in planningDialog) can serve several modules.
        const owner=document.querySelector('.main-section:not(.hidden)')?.id;
        if(owner==='perfil-section') return 'dialog:profile';
        return known('section:'+owner)?'dialog:'+owner:'dialog';
    }
    if(el.closest('#perfil-section')) return 'profile';
    const section=el.closest('.main-section');
    return section ? (known('section:'+section.id)?section.id:'custom'):'global';
}
function available(el) {
    return !el.closest('[inert],[aria-hidden=true],[aria-disabled=true],#access-gate,#privacy-lock-gate,#privacy-lock-settings') && !el.matches(':disabled');
}
// A point on the portion inside the viewport must actually reach the control.
// This excludes background controls behind dialogs, cropped lists and closed menus.
function exposed(el) {
    if(!available(el)) return false;
    const r=el.getBoundingClientRect(), left=Math.max(0,r.left), top=Math.max(0,r.top);
    const right=Math.min(innerWidth,r.right), bottom=Math.min(innerHeight,r.bottom);
    if(right<=left || bottom<=top) return false;
    return el.contains(document.elementFromPoint((left+right)/2,(top+bottom)/2));
}
export { controls, available, controlKey };

export class UsageDiagnosticsModule {
    constructor(app) {
        this.app=app;
        this.generation=0;
        window.addEventListener('lifecycle:auth-ready',()=>this.connect());
        window.addEventListener('online',()=>this.session ? void this.flush() : this.connect());
        document.addEventListener('visibilitychange',()=>{
            if(document.hidden) void this.flush();
            else if(this.session) this.scheduleScan();
            else if(!this.checked) this.connect();
        });
    }
    disconnect() {
        this.generation++;
        this.session=null; this.checked=false; this.chunk=null; this.intent=null;
        this.listeners?.abort(); this.intersections?.disconnect(); this.mutations?.disconnect();
        this.visible=new Set(); this.seen=new Set();
        clearInterval(this.timer); clearTimeout(this.retry); clearTimeout(this.scan); clearTimeout(this.earlyFlush);
        this.scan=null; this.earlyFlush=null;
    }
    async connect() {
        this.disconnect();
        const auth=this.app.auth, user=auth?.readyUserId;
        if(!user || auth.user?.id!==user) return;
        const generation=this.generation;
        try {
            const {data,error}=await auth.supabase.from('usage_studies').select('started_at,ends_at,paused').eq('user_id',user).maybeSingle();
            if(error) throw error;
            if(generation!==this.generation || auth.readyUserId!==user) return;
            this.checked=true;
            if(!data || data.paused || Date.now()<Date.parse(data.started_at) || Date.now()>=Date.parse(data.ends_at)) { this.clearQueue(user); return; }
            this.session={user,end:Date.parse(data.ends_at)};
            this.listen();
            void this.flush();
        } catch {
            if(this.generation===generation) this.retry=setTimeout(()=>this.connect(),60000);
        }
    }
    clearQueue(user) {
        for(const key of Object.keys(localStorage)) if(key.startsWith(queuePrefix+user+'/')) localStorage.removeItem(key);
    }
    active() {
        const session=this.session;
        return session && this.app.auth?.readyUserId===session.user && this.app.auth.user?.id===session.user
            && Date.now()<session.end && !document.hidden && !document.body.matches('.access-locked,.privacy-locked');
    }
    listen() {
        this.listeners=new AbortController();
        const options={capture:true,signal:this.listeners.signal};
        const interact=(event) => {
            if(!event.isTrusted || !this.active()) return;
            const el=event.type==='submit' ? (event.submitter || event.target) : event.target.closest?.(controls);
            if(!el || !available(el)) return;
            if(event.type==='click' && el.matches(field)) return;
            if(event.type==='change' && !el.matches(field)) return;
            if(event.type==='submit' && event.submitter && this.clicked===event.submitter) return;
            if(event.type==='click') { this.clicked=el; setTimeout(()=>{if(this.clicked===el)this.clicked=null;},0); }
            const key=controlKey(el), source=contextOf(el);
            this.begin(source);
            this.record(key,source,true,true);
            if(/^(?:fw-tab:|trading-tab:|client-tab:|faculty-action:view-|alert-category:)/.test(key)) this.visit(key);
        };
        for(const type of ['click','change','submit']) document.addEventListener(type,interact,options);
        this.intersections=new IntersectionObserver(entries=>{
            for(const e of entries) {
                if(e.isIntersecting) this.visible.add(e.target); else this.visible.delete(e.target);
            }
            this.scheduleScan();
        });
        const observe=root=>{
            if(root.nodeType!==1) return;
            if(root.matches(controls)) this.intersections.observe(root);
            root.querySelectorAll(controls).forEach(el=>this.intersections.observe(el));
        };
        observe(document.body);
        this.mutations=new MutationObserver(records=>{
            for(const r of records) {
                for(const el of r.removedNodes) {
                    if(el.nodeType!==1 || el.isConnected) continue;
                    for(const child of [el,...el.querySelectorAll(controls)]) {
                        this.intersections.unobserve(child); this.visible.delete(child);
                    }
                }
                r.addedNodes.forEach(observe);
            }
            this.scheduleScan();
        });
        this.mutations.observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:['class','style','open','disabled','aria-hidden','aria-disabled','inert']});
        this.timer=setInterval(()=>{
            if(Date.now()>=this.session?.end) {const user=this.session.user; this.disconnect(); this.clearQueue(user); return;}
            this.scheduleScan(); void this.flush();
        },60000);
    }
    begin(source) {
        this.intent={source,visits:new Set()};
        const intent=this.intent;
        setTimeout(()=>{if(this.intent===intent)this.intent=null;},0);
    }
    shortcut(key) {
        if(!this.active()) return;
        this.begin('shortcut');
        this.record(key,'shortcut',true);
    }
    visit(destination) {
        const key='visit:'+destination;
        if(!this.intent || !this.active() || !known(key) || this.intent.visits.has(key)) return;
        this.intent.visits.add(key);
        this.record(key,this.intent.source,true);
    }
    scheduleScan() {
        if(this.scan || !this.active()) return;
        this.scan=setTimeout(()=>{
            this.scan=null;
            if(!this.active()) return;
            const section=document.querySelector('.main-section:not(.hidden)');
            if(section && exposed(section)) {
                const source=section.id==='perfil-section'?'profile':known('section:'+section.id)?section.id:'custom';
                this.record('visit:'+source,source,false);
                const selected=section.querySelectorAll('[aria-pressed=true],[aria-selected=true],.tab-btn.active,.profile-menu-item.active');
                for(const el of selected) {
                    if(el.closest('[hidden],.hidden,details:not([open])')) continue;
                    const key=el.matches('#tabs-container [data-category]')?'visit:hygiene:'+el.dataset.category:'visit:'+controlKey(el);
                    if(known(key)) this.record(key,source,false);
                }
            }
            for(const el of this.visible) {
                if(!el.isConnected) {this.visible.delete(el);continue;}
                if(exposed(el)) this.record(controlKey(el),contextOf(el),false);
            }
            this.persist();
        },180);
    }
    record(key,source,use,shown=false) {
        const day=localDay();
        const mobile=navigator.userAgentData?.mobile || /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent)
            || (navigator.platform==='MacIntel' && navigator.maxTouchPoints>1);
        const device=mobile?'mobile':'pc';
        const id=key+'|'+source, dayKey=day+'/'+device;
        if(this.dayKey!==dayKey) { this.seen.clear(); this.dayKey=dayKey; }
        if(!use && this.seen.has(id)) return;
        const visible=shown || key.startsWith('visit:') || !use;
        if(visible) this.seen.add(id);
        if(!this.chunk || this.chunk.dayKey!==dayKey || (this.chunk.rows.size>=128 && !this.chunk.rows.has(id))) {
            this.persist();
            this.chunk={dayKey,rows:new Map(),sample:{stream:crypto.randomUUID(),day,device,revision:0}};
        }
        const {rows,sample}=this.chunk;
        const row=rows.get(id)||[key,source,0,0];
        if(use) row[2]++;
        if(visible) row[3]=1;
        rows.set(id,row); sample.revision++;
        this.chunk.dirty=true;
        if(use) this.persist();
    }
    persist() {
        if(!this.session || !this.chunk?.dirty) return;
        const {sample,rows}=this.chunk;
        // One writer per random page stream. Other tabs may safely replay an older revision.
        const key=queuePrefix+this.session.user+'/'+sample.stream+'/'+sample.revision;
        try {
            localStorage.setItem(key,JSON.stringify({...sample,counters:[...rows.values()]}));
            if(this.chunk.previousKey) localStorage.removeItem(this.chunk.previousKey);
            this.chunk.previousKey=key;
        } catch {return;}
        this.chunk.dirty=false;
        if(!this.earlyFlush) this.earlyFlush=setTimeout(()=>{this.earlyFlush=null;void this.flush();},12000);
    }
    async flush() {
        const session=this.session, auth=this.app.auth;
        if(!session || this.flushing || auth?.readyUserId!==session.user || Date.now()>=session.end) return;
        this.flushing=true;
        try {
            const prefix=queuePrefix+session.user+'/';
            const keys=Object.keys(localStorage).filter(key=>key.startsWith(prefix));
            if(!keys.length) return;
            const {data}=await auth.supabase.auth.getSession();
            if(data.session?.user?.id!==session.user || this.session!==session) return;
            for(const key of keys) {
                const raw=localStorage.getItem(key);
                if(!raw || this.session!==session || auth.readyUserId!==session.user) continue;
                const response=await fetch('/api/usage/sample',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+data.session.access_token},body:raw,signal:AbortSignal.timeout(12000),keepalive:true});
                if(response.status===403 && this.session===session) {this.disconnect();this.checked=true;this.clearQueue(session.user);break;}
                // An invalid saved snapshot must not starve other streams or the next day.
                if(response.status===400 || response.status===413) {localStorage.removeItem(key);continue;}
                if(!response.ok) break;
                if(localStorage.getItem(key)===raw) localStorage.removeItem(key);
            }
        } catch { /* Retry the same snapshots on reconnect or while the app is open. */ }
        finally {this.flushing=false;}
    }
}
