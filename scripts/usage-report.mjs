// Retrieve only the diagnostic counters through the project's read-only SQL connector.
import {readFile} from 'node:fs/promises';
import {buildUsageReport} from '../usage-diagnostic.mjs';
const [file,days='90',cohort='owner']=process.argv.slice(2);
if(!['owner','qa'].includes(cohort)||!/^([1-9]|[1-8]\d|90)$/.test(days)) throw new Error('Elegí entre 1 y 90 días, y owner o qa.');
if(file==='--sql') {
    // The date range starts at enrollment. A report requested after the end still works.
    console.log(`select s.day::text,s.device,s.counters
from public.usage_samples s join public.usage_studies u using(user_id)
where u.cohort='${cohort}' and s.day >= (u.started_at at time zone 'America/Argentina/Buenos_Aires')::date
and (u.ends_at at time zone 'America/Argentina/Buenos_Aires')::date >= s.day
and (${days}=90 or s.day < (u.started_at at time zone 'America/Argentina/Buenos_Aires')::date + ${days})
order by s.day,s.device,s.stream;`);
} else if(file) {
    // Input is the complete array of rows returned by --sql, paginated if necessary.
    const samples=JSON.parse(await readFile(file,'utf8'));
    if(!Array.isArray(samples)) throw new Error('Se esperaba una lista de filas del diagnóstico.');
    console.log(JSON.stringify(buildUsageReport(samples),null,2));
} else throw new Error('Usá --sql [días] [owner|qa] o la ruta al JSON privado.');
