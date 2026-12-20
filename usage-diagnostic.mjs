import catalog from './usage-catalog.json' with { type: 'json' };
export { catalog };
export const known = key => typeof key === 'string' && Object.hasOwn(catalog,key);
const sources = new Set(['global','nav','more','search','shortcut','dialog','profile','custom',
    ...Object.keys(catalog).filter(key=>key.startsWith('section:')).map(key=>key.slice(8))]);
for (const name of [...sources]) if(name==='profile'||name.endsWith('-section')) sources.add('dialog:'+name);
export function validSample(sample) {
    if (!sample || Object.keys(sample).length!==5 || !/^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(sample.stream)
        || !/^\d{4}-\d{2}-\d{2}$/.test(sample.day) || !['pc','mobile'].includes(sample.device)
        || !Number.isSafeInteger(sample.revision) || sample.revision<1 || sample.revision>2147483647
        || !Array.isArray(sample.counters) || !sample.counters.length || sample.counters.length>128) return false;
    const unique=new Set();
    for(const row of sample.counters) {
        if (!Array.isArray(row) || row.length!==4) return false;
        const [control,source,uses,seen]=row;
        if (!known(control) || !sources.has(source) || !Number.isSafeInteger(uses) || uses<0 || uses>1000000
            || ![0,1].includes(seen) || (!uses && !seen)) return false;
        const key=control+'|'+source;
        if(unique.has(key)) return false;
        unique.add(key);
    }
    return true;
}
const dayFormat=new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Argentina/Buenos_Aires',year:'numeric',month:'2-digit',day:'2-digit'});
export const localDay = (now=new Date())=>dayFormat.format(now);
export function buildUsageReport(samples, {minDays=7}={}) {
    const summary = new Map();
    function add(key,source,device,day,uses,seen) {
        const identity=JSON.stringify([key,source,device]);
        let row=summary.get(identity);
        if (!row) {
            row={key,source,device,uses:0,visible:new Set(),active:new Set(),last:null};
            summary.set(identity,row);
        }
        row.uses+=uses;
        if(seen) row.visible.add(day);
        if(uses) {row.active.add(day); if(!row.last||row.last<day) row.last=day;}
    }
    for(const key of Object.keys(catalog)) add(key,'todos','todos','',0,0);
    for(const {day,device,counters} of samples) for(const [key,source,uses,seen] of counters) {
        add(key,source,device,day,uses,seen);
        add(key,'todos','todos',day,uses,seen);
    }
    return Array.from(summary.values(), r=>({
        control:r.key, finalidad:catalog[r.key] || r.key, origen:r.source, dispositivo:r.device,
        dias_visible:r.visible.size,dias_usado:r.active.size,usos:r.uses,ultimo_uso:r.last,
        lectura:r.key==='id:privacy-lock-btn'?'Conservar por decisión personal':
            /backup|recover|respaldo|recuperaci[oó]n|restaur/i.test(r.key+' '+catalog[r.key])?'Revisión individual por protección':
            r.key==='ui:unmapped'?'Cobertura parcial, sin identificar':
            r.uses?'Usado':r.key.startsWith('visit:') && r.visible.size?'Pantalla visible, sin apertura intencional':
            catalog[r.key]?.includes('(grupo de plantilla)')?'Grupo de controles, revisar cobertura':
            r.visible.size>=minDays?'Visible sin uso, revisar':
            r.visible.size?'Poca exposición':'Sin oportunidad registrada'
    }));
}
