// Generate identifiers from shipped sources only. Runtime labels, field values and record IDs
// never participate in this inventory. Both the browser and the API use the same allowlist.
import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { TODAY_QUICK_ACTIONS } from '../product-preferences.mjs';
import { CATEGORY_NAMES } from '../utils.js';

const allowed = /^[a-zA-Z][\w-]{0,75}$/;
export function retainPublishedControls(current, previous) {
    for(const key of Object.keys(previous).sort()) {
        if(!Object.hasOwn(current,key)) current[key]=previous[key];
    }
}
const helpers = { WorkModule:'work-action:', MaintenanceView:'work-action:maintenance-', RetainerView:'work-action:retainer-', AppointmentsModule:'appointment-action:', ChargingModule:'charge-action:', FinanceWorkspaceModule:'fw-action:', CardioModule:'cardio-action:' };
export async function inventory(root, html) {
    const catalog = {};
    const sources = new Map();
    const add = (key,label) => { catalog[key] ||= label || key; return key; };
    const text = s => s.replace(/\${[^}]*}/g,' ').replace(/<[^>]*>/g,' ').replace(/\s+/g,' ').trim();
    const pretty = s => s.replace(/([a-z])([A-Z])/g,'$1 $2').replace(/[-_]/g,' ');
    const known = (key, label) => add(key, label || pretty(key.split(':').at(-1)));
    const attr = (tag, name) => tag.match(new RegExp('(?:^|\\s)'+name+'="([^"]*)"'))?.[1];
    function transform(file, raw) {
        const name = path.basename(file).split('.')[0];
        const src = raw.replace(/ data-usage=u[0-9a-f]{12}/g,'').replace(/\r\n/g,'\n');
        for (const [,key,value] of src.matchAll(/\bdata-([\w-]+(?:-action|-tab|-choice)|tab|section)="([\w-]+)"/g)) {
            known(key+':'+value);
        }
        if (helpers[name]) for (const [,value,label] of src.matchAll(/\b(?:btn|button|menuAction)\('([\w-]+)',\s*(?:'([^']*)')?/g)) {
            known(helpers[name]+value,label);
        }
        const tags=/<(button|select|summary|input|a|form)(?=[\s>])(?:[^>"']|"[^"]*"|'[^']*')*>/gi;
        return src.replace(tags,(tag,kind,offset) => {
            kind=kind.toLowerCase();
            if (kind==='input' && !['checkbox','radio','button','submit','file','range'].includes(attr(tag,'type'))) return tag;
            if (kind==='a' && !/\bhref=/.test(tag)) return tag;
            const id=attr(tag,'id');
            if (/^(access-|privacy-(unlock|lock-(current|new|confirm)))/.test(id||'')) return tag;
            const after=src.slice(offset+tag.length,offset+tag.length+360);
            const ending=after.indexOf('</'+kind+'>');
            const caption=(['summary','button','a'].includes(kind) && ending>=0) ? text(after.slice(0,ending)) : '';
            const label=[attr(tag,'aria-label'),attr(tag,'title'),attr(tag,'data-tooltip'),caption]
                .find(s=>s && s.length<86 && !/[{}`$=<>]/.test(s));
            const semantic=tag.match(/\sdata-([\w-]+(?:-action|-tab|-choice)|tab|section)="([\w-]+)"/);
            if (semantic) {
                if(label) catalog[semantic[1]+':'+semantic[2]]=label;
                return tag;
            }
            if (id && allowed.test(id)) { known('id:'+id,label); return tag; }
            // When a template is shared, the semantic action below takes precedence.
            const signature=[name,kind,tag.replace(/\s+/g,' ').trim(),caption.slice(0,80)].join('|');
            const key='u'+createHash('sha256').update(signature).digest('hex').slice(0,12);
            const fallback = [attr(tag,'name'),attr(tag,'class')?.split(/\s+/).find(c=>allowed.test(c)&&!['btn','btn-secondary','btn-primary','icon-btn','text-input'].includes(c)),kind].find(s=>s && allowed.test(s));
            add(key, name+' · '+(label || pretty(fallback || kind)+' (grupo de plantilla)'));
            return file==='index.html' ? tag.replace(/>$/,' data-usage='+key+'>')
                : tag.replace(/^<\w+/,match=>match+' data-usage='+key);
        });
    }
    const taggedHtml=transform('index.html',html);
    for (const [,key,label] of html.matchAll(/<option [^>]*data-filter-key="(u[0-9a-f]{12})"[^>]*>([^<]+)<\/option>/g)) {
        add(key,'Suscripciones · '+label);
    }
    const modules=(await readdir(path.join(root,'modules'))).filter(f=>f.endsWith('.js') && f!=='UsageDiagnosticsModule.js');
    const roots=(await readdir(root)).filter(f=>f==='app.js'||f.endsWith('.mjs')&&!f.startsWith('usage-'));
    for (const file of [...modules.map(f=>'modules/'+f),...roots].sort()) {
        const absolute=path.join(root,file);
        const raw=await readFile(absolute,'utf8');
        sources.set(absolute,transform(file,raw));
    }
    for(const [key,def] of Object.entries(TODAY_QUICK_ACTIONS)) add('quick:'+key,def.description);
    for(const section of [...Object.keys(catalog).filter(k=>k.startsWith('section:')).map(k=>k.slice(8)),'custom','profile']) {
        known('visit:'+section,catalog['section:'+section]); known('more:'+section,catalog['section:'+section]);
    }
    for(const key of ['summary','reminders','retainers','subscriptions','projects','history']) known('client-tab:'+key);
    for(const key of ['summary','movements','accounts','budgets','cards']) known('fw-tab:'+key);
    for(const key of ['more','collapse','guide','search-result','search-shortcut','task-shortcut','unmapped']) known('ui:'+key);
    // Static destinations and controls built with createElement or dynamic template helpers.
    // Runtime titles, names, values and record identifiers never become catalogue entries.
    Object.assign(catalog,{
        'visit:profile':'Perfil',
        'id:profile-btn':'Abrir Perfil desde la esquina',
        'id:header-profile-btn':'Abrir Perfil desde el encabezado',
        'id:btn-new-custom-tracker':'Nueva tarjeta desde Perfil',
        'id:btn-new-recurring-reminder':'Nuevo recordatorio desde la configuración de avisos',
        'hub-action:new':'Nuevo recordatorio desde Recordatorios',
        'custom-manager-action:new':'Nueva tarjeta por sección desde Perfil',
        'custom-module-runtime-action:new-card':'Nueva tarjeta en la sección activa',
        'ui:custom-module':'Abrir una sección propia',
        'ui:task-folder':'Cambiar de carpeta de tareas',
        'ui:task-project':'Cambiar de proyecto en Tareas',
        'ui:task-detail':'Abrir el detalle desde el texto de la tarea',
        'ui:project-status':'Editar el estado de un proyecto',
        'ui:income-detail':'Desplegar el detalle de ingresos freelance',
        'ui:charging-manager':'Administrar cargas desde Perfil',
        'ui:icon-picker':'Explorar íconos',
        'ui:icon-choice':'Elegir un ícono del catálogo',
        'ui:time-add':'Agregar horario',
        'ui:time-remove':'Quitar horario',
        'ui:alert-time-remove':'Quitar horario en Recordatorios',
        'ui:card-time-remove':'Quitar horario de tarjeta',
        'ui:subscription-time-remove':'Quitar horario de suscripción',
        'ui:study-file':'Abrir archivo del estudio',
        'ui:study-portal':'Abrir portal del estudio',
        'ui:study-delete':'Eliminar registro de estudio',
        'faculty-action:view-overview':'Facultad · Resumen',
        'faculty-action:view-subjects':'Facultad · Materias',
        'faculty-action:view-agenda':'Facultad · Agenda',
        'faculty-action:view-tasks':'Facultad · Pendientes',
        'fw-action:new-card':'Finanzas · Nueva tarjeta de crédito',
        'fw-action:new-account':'Finanzas · Nueva cuenta',
        'fw-action:projects':'Finanzas · Abrir proyectos',
        'fw-action:saylor':'Finanzas · Abrir Saylor',
        'fw-action:retainer':'Finanzas · Abrir mantenimiento',
        'work-action:archive':'Archivar o reactivar cliente',
        'work-action:maintenance-history':'Ver historial de mantenimiento',
        'appointment-action:controls':'Salud · Controles',
        'appointment-action:turnos':'Salud · Turnos',
        'ui:unmapped':'Control sin identificar'
    });
    for (const [key,label] of Object.entries(CATEGORY_NAMES)) add('alert-category:'+key,'Avisos · '+label);
    for (const [key,label] of Object.entries({all:'Todas',hygiene:'Higiene',grooming:'Cuidado',lenses:'Lentes',
        health:'Salud',vehicle:'Vehículo',custom:'Sección propia'})) add('card-filter:'+key,'Tarjetas · '+label);
    for (const [key,label] of Object.entries({tecnologia:'Tecnología',cargas:'Cargas',dormitorio_bano:'Dormitorio y baño',
        cuidado_personal:'Cuidado personal'})) add('visit:hygiene:'+key,'Higiene · '+label);
    for (const key of Object.keys(catalog).filter(key=>/^(?:faculty-action:view-|appointment-action:(turnos|controls)$|alert-category:)/.test(key))) add('visit:'+key,catalog[key]);
    for(const key of Object.keys(catalog).filter(k=> /^(gym-tab|vehicle-tab|tab|fw-tab|trading-tab|client-tab):/.test(k))) known('visit:'+key,catalog[key]);
    return { catalog:Object.fromEntries(Object.entries(catalog).sort(([a],[b])=>a<b?-1:a>b?1:0)),sources,taggedHtml };
}
