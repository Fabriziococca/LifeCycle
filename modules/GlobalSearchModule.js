import {
    CUSTOM_TRACKER_SECTIONS
} from '../custom-tracker-utils.mjs?v=20260730-global-search';
import {
    searchLifeCycleItems
} from '../search-utils.mjs?v=20260730-global-search';
import { matchesKeyboardShortcut } from '../keyboard-shortcuts.mjs?v=20260801-shortcuts';

const GROUP_META = Object.freeze({
    guide: Object.freeze({label:'Guía de LifeCycle',icon:'ph-book-open'}),
    charging: Object.freeze({label:'Cargas',icon:'ph-plug'}),
    work: Object.freeze({label:'Trabajo',icon:'ph-briefcase'}),
    command: Object.freeze({ label: 'Acciones', icon: 'ph-lightning' }),
    planning: Object.freeze({ label: 'Agenda y planificación', icon: 'ph-calendar-check' }),
    tracker: Object.freeze({ label: 'Tarjetas', icon: 'ph-stack' }),
    task: Object.freeze({ label: 'Tareas', icon: 'ph-check-square' }),
    project: Object.freeze({ label: 'Proyectos', icon: 'ph-briefcase' }),
    subscription: Object.freeze({ label: 'Suscripciones', icon: 'ph-credit-card' }),
    transcription: Object.freeze({ label: 'Transcripciones', icon: 'ph-microphone' })
});

const URGENCY_LABELS = Object.freeze({
    muy_urgente: 'Muy urgente',
    urgente: 'Urgente',
    no_urgente: 'No urgente'
});

const GUIDE = [
    { title:'Entrenar cardio en cinta', path:'Personal → Gimnasio → Cardio. Elegí una etapa y cómo llegaste. Al finalizar podés guardar el entrenamiento en Sesiones.', keywords:'correr trotar cinta intervalos cardio temporizador hiit', section:'gym-section', view:'cardio' },
    { title:'Cobrar un mantenimiento', path:'Trabajo → Clientes → Abrir ficha → Mantenimiento. Si el período está pendiente, elegí «Sí, recibí el pago».', keywords:'cobrar mantenimiento mensual registrar cobro pago cliente', section:'work-clients-section', view:'retainers' },
    { title:'Registrar una revisión de cliente', path:'Trabajo → Clientes → Abrir ficha → Tarjetas y avisos. Abrí la tarjeta que revisaste.', keywords:'registrar revisión control recordatorio rutina cliente', section:'work-clients-section', view:'reminders' },
    { title:'Agregar un servicio del cliente', path:'Trabajo → Clientes → Abrir ficha → Suscripciones → Nueva suscripción. El importe lo paga el cliente.', keywords:'servicio del cliente dominio hosting renovación suscripción', section:'work-clients-section', view:'subscriptions' },
    { title:'Crear un turno médico', path:'Personal → Salud → Turnos → Nuevo turno. Elegí la fecha, la hora y los avisos.', keywords:'crear turno cita consulta médico salud', section:'salud-section', view:'turnos' },
    { title:'Editar una comida', path:'Personal → Gimnasio → Nutrición. Elegí una comida fija y tocá Editar para cambiar sus cantidades o valores.', keywords:'nutrición comida alimentos calorías kcal modificar', section:'gym-section', view:'nutrition' },
    { title:'Anotar una tarea', path:'Tocá Nueva tarea en la barra superior. Elegí la carpeta y guardá. Después la encontrás desde Buscar.', keywords:'crear nueva tarea rápida carpetas pendientes', command:'new-task' },
    { title:'Ver mis dispositivos y avisos', path:'Cuenta y ajustes → Notificaciones. Ahí podés revisar los dispositivos registrados y el historial de avisos.', keywords:'dispositivos celular teléfono push notificaciones historial', command:'notification-settings' }
];

function uniqueSearchId(kind, ...parts) {
    return [kind, ...parts.map(part => String(part ?? ''))].join(':');
}

function getProjectDisplayName(project) {
    const client = String(project?.client || '').trim();
    const name = String(project?.project || '').trim();
    return client && name ? `${client} — ${name}` : (name || client || 'Proyecto sin nombre');
}

export class GlobalSearchModule {
    constructor(appController) {
        this.app = appController;
        this.modal = document.getElementById('global-search-modal');
        this.input = document.getElementById('global-search-input');
        this.resultsRoot = document.getElementById('global-search-results');
        this.openButton = document.getElementById('global-search-btn');
        this.closeButton = document.getElementById('global-search-close');
        this.returnFocus = null;
        this.results = [];
        this.activeIndex = -1;

        this.handleGlobalKeydown = this.handleGlobalKeydown.bind(this);
        this.handleInputKeydown = this.handleInputKeydown.bind(this);
        this.handleInput = this.handleInput.bind(this);
        this.handleResultsClick = this.handleResultsClick.bind(this);
        this.init();
    }

    init() {
        if (!this.modal || !this.input || !this.resultsRoot || !this.openButton) return;

        this.openButton.addEventListener('click', () => this.open());
        this.closeButton?.addEventListener('click', () => this.close());
        this.input.addEventListener('input', this.handleInput);
        this.input.addEventListener('keydown', this.handleInputKeydown);
        this.resultsRoot.addEventListener('click', this.handleResultsClick);
        this.modal.addEventListener('click', event => {
            if (event.target === this.modal) this.close();
        });
        document.addEventListener('keydown', this.handleGlobalKeydown);
        this.renderIdleState();
    }

    open() {
        if (!this.modal) return;
        this.returnFocus = document.activeElement instanceof HTMLElement
            ? document.activeElement
            : this.openButton;
        this.modal.classList.remove('hidden');
        document.body.classList.add('global-search-open');
        this.input.value = '';
        this.results = [];
        this.activeIndex = -1;
        this.renderIdleState();
        requestAnimationFrame(() => this.input.focus());
    }

    close({ restoreFocus = true } = {}) {
        if (!this.modal || this.modal.classList.contains('hidden')) return;
        this.modal.classList.add('hidden');
        document.body.classList.remove('global-search-open');
        this.input.value = '';
        this.results = [];
        this.activeIndex = -1;
        if (restoreFocus) {
            const target = this.returnFocus?.isConnected
                ? this.returnFocus
                : this.openButton;
            requestAnimationFrame(() => target?.focus());
        }
        this.returnFocus = null;
    }

    handleGlobalKeydown(event) {
        const isShortcut = matchesKeyboardShortcut(event, 'command-palette');
        if (isShortcut) {
            if(event.isTrusted) this.app.usage?.shortcut('ui:search-shortcut');
            event.preventDefault();
            this.modal?.classList.contains('hidden') ? this.open() : this.close();
            return;
        }
        if (event.key === 'Escape' && !this.modal?.classList.contains('hidden')) {
            event.preventDefault();
            this.close();
        }
    }

    handleInput() {
        const query = this.input.value.trim();
        if (!query) {
            this.results = [];
            this.activeIndex = -1;
            this.renderIdleState();
            return;
        }

        this.results = searchLifeCycleItems(this.buildIndex(), query, { limit: 36 });
        this.activeIndex = this.results.length > 0 ? 0 : -1;
        this.renderResults(query);
    }

    handleInputKeydown(event) {
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            if (this.results.length === 0) return;
            event.preventDefault();
            const direction = event.key === 'ArrowDown' ? 1 : -1;
            this.activeIndex = (
                this.activeIndex + direction + this.results.length
            ) % this.results.length;
            this.updateActiveResult();
            return;
        }

        if (event.key === 'Enter' && this.activeIndex >= 0) {
            if(event.isTrusted) this.app.usage?.shortcut('ui:search-result');
            event.preventDefault();
            this.activateResult(this.results[this.activeIndex]);
        }
    }

    handleResultsClick(event) {
        if (event.target.closest('[data-open-guide]')) {
            this.showGuide();
            return;
        }
        const button = event.target.closest('[data-search-result-index]');
        if (!button) return;
        const result = this.results[Number(button.dataset.searchResultIndex)];
        if (result) this.activateResult(result);
    }

    buildIndex() {
        return [
            ...this.getGuideItems(),
            ...(this.app.charging?.store.value.devices||[]).filter(d=>!d.deleted).map(d=>({id:`charging:${d.id}`,kind:'charging',title:d.name,subtitle:`Control de cargas${d.archived?' · Archivado':''}`,keywords:['cargar bateria tecnología'],target:{id:d.id}})),
            ...this.getWorkItems(),
            ...this.getCommandItems(),
            ...this.getPlanningItems(),
            ...this.getTrackerItems(),
            ...this.getVehicleItems(),
            ...this.getTaskItems(),
            ...this.getProjectItems(),
            ...this.getSubscriptionItems(),
            ...this.getTranscriptionItems()
        ];
    }

    getGuideItems() {
        return GUIDE.map(entry => ({
            id: 'guide:' + (entry.view || entry.command), kind: 'guide',
            title: entry.title, subtitle: entry.path,
            keywords: ['guía ayuda dónde cómo', entry.keywords], target:entry
        }));
    }

    showGuide() {
        if (this.modal.classList.contains('hidden')) this.open();
        this.input.value = 'Guía';
        this.results = this.getGuideItems();
        this.activeIndex = 0;
        this.renderResults('Guía');
        this.input.focus();
        this.input.select();
    }

    openGuideTarget(entry) {
        if (entry.command) { this.executeCommand(entry.command); return; }
        if (!this.app.activateSection(entry.section)) {
            this.app.openProfileTab('modulos');
            this.app.showToast('Activá el módulo en esta pantalla para usarlo.');
            return;
        }
        if (entry.section === 'work-clients-section') {
            const work = this.app.work;
            work.openClientGuide(entry.view);
        } else if (entry.section === 'salud-section') this.app.appointments.activate(entry.view);
        else if (entry.section === 'gym-section') this.app.gym.activateGymTab(entry.view);
    }

    getCommandItems() {
        return [
            {
                id: 'command:new-task',
                kind: 'command',
                title: 'Nueva tarea rápida',
                subtitle: 'Crear · Tareas',
                keywords: ['anotar pendiente agregar tarea urgente'],
                target: { command: 'new-task' }
            },
            {
                id: 'command:new-card',
                kind: 'command',
                title: 'Nueva tarjeta',
                subtitle: 'Crear · Seguimiento',
                keywords: ['agregar seguimiento higiene cuidado salud vehículo'],
                target: { command: 'new-card' }
            },
            {
                id: 'command:new-reminder',
                kind: 'command',
                title: 'Nuevo recordatorio',
                subtitle: 'Crear · Aviso programado',
                keywords: ['alerta push horario semanal notificación'],
                target: { command: 'new-reminder' }
            },
            {
                id: 'command:register-income',
                kind: 'command',
                title: 'Registrar ingreso',
                subtitle: 'Crear · Finanzas',
                keywords: ['dinero cobro entrada finanzas'],
                target: { command: 'register-income' }
            },
            {
                id: 'command:register-expense',
                kind: 'command',
                title: 'Registrar gasto',
                subtitle: 'Crear · Finanzas',
                keywords: ['dinero compra salida finanzas'],
                target: { command: 'register-expense' }
            },
            {
                id: 'command:transcripciones',
                kind: 'command',
                title: 'Notas de voz y Transcripciones',
                subtitle: 'Abrir · Transcripciones',
                keywords: ['transcripcion transcripciones audio voz grabar gemini microfono'],
                target: { command: 'transcripciones' }
            },
            {
                id: 'command:suscripciones',
                kind: 'command',
                title: 'Suscripciones y servicios',
                subtitle: 'Abrir · Suscripciones',
                keywords: ['suscripcion suscripciones servicios workana cuota renovacion recurrente'],
                target: { command: 'suscripciones' }
            },
            {
                id: 'command:notification-settings',
                kind: 'command',
                title: 'Dispositivos e historial Push',
                subtitle: 'Abrir · Notificaciones',
                keywords: ['diagnóstico historial avisos celular computadora'],
                target: { command: 'notification-settings' }
            }
        ].filter(item => item.id !== 'command:transcripciones' || this.app.transcriptions);
    }

    getWorkItems() {
        let data;try{data=this.app.work?.store.value;}catch{return [];}
        if(!data)return [];
        return [...data.clients.map(c=>({id:'work-client:'+c.id,kind:'work',title:c.name,subtitle:c.archived?'Cliente archivado':'Cliente',keywords:[c.contact,c.context],target:{clientId:c.id}})),
            ...data.followups.map(f=>({id:'work-followup:'+f.id,kind:'work',title:f.title,subtitle:'Seguimiento · '+(data.clients.find(c=>c.id===f.clientId)?.name||''),keywords:[f.actor,f.status],target:{clientId:f.clientId}}))];
    }

    getPlanningItems() {
        const faculty = this.app.faculty?.store?.value;
        const saylor = this.app.saylor?.store?.value;
        return [
            ...(this.app.appointments?.store.value.events || []).map(e=>({id:'appointment:'+e.id,kind:'planning',title:e.name,subtitle:'Turno de Salud · '+e.date+' '+e.time,keywords:[e.professional,e.location],target:{section:'salud-section',appointmentId:e.id}})),
            ...(faculty?.subjects || []).map(s => ({ id:`subject:${s.id}`,kind:'planning',title:s.name,subtitle:'Materia · Facultad',keywords:[s.teacher,s.term],target:{section:'faculty-section',view:'subjects',subjectId:s.id} })),
            ...(faculty?.events || []).map(e => ({ id:`faculty:${e.id}`,kind:'planning',title:e.name,subtitle:`Facultad · ${e.date} ${e.time}`,keywords:[faculty.subjects.find(s=>s.id===e.subjectId)?.name],target:{section:'faculty-section',view:'agenda',eventId:e.id} })),
            ...(faculty?.tasks || []).map(t => ({id:`faculty-task:${t.id}`,kind:'planning',title:t.name,subtitle:'Pendiente · Facultad',keywords:[],target:{section:'faculty-section',view:'tasks',subjectId:t.subjectId}})),
            ...(saylor?.campaigns || []).map(c => ({id:`saylor:${c.id}`,kind:'planning',title:c.name,subtitle:`Saylor · ${c.status==='active'?'En curso':'Finalizada'}`,keywords:[c.exchange],target:{section:'trading-section'}}))
        ];
    }

    getTrackerItems() {
        const trackers = this.app.customTrackers?.registry?.trackers || [];
        return trackers
            .filter(tracker => !tracker.deleted)
            .map(tracker => {
                const section = CUSTOM_TRACKER_SECTIONS[tracker.section];
                const subsection = section?.subsections?.[tracker.subsection];
                return {
                    id: uniqueSearchId('tracker', tracker.id),
                    kind: 'tracker',
                    title: tracker.name,
                    subtitle: `${section?.label || 'Tarjeta'} · ${subsection?.label || 'General'}${tracker.archived ? ' · Archivada' : ''}`,
                    keywords: [
                        section?.label,
                        subsection?.label,
                        tracker.actionLabel,
                        tracker.archived ? 'archivada' : 'activa'
                    ],
                    target: {
                        trackerId: tracker.id,
                        sectionKey: tracker.section,
                        subsection: tracker.subsection,
                        sectionId: section?.mainSectionId,
                        archived: tracker.archived === true
                    }
                };
            });
    }

    getTaskItems() {
        const tasksModule = this.app.tareas;
        const regularTasks = (tasksModule?.tasks || []).map(task => ({
            id: uniqueSearchId('task', 'regular', task.id),
            kind: 'task',
            title: task.text || 'Tarea sin descripción',
            subtitle: `${task.category || 'Sin carpeta'} · ${task.completed ? 'Completada' : 'Pendiente'}`,
            keywords: [
                task.category,
                task.completed ? 'completada' : 'pendiente',
                URGENCY_LABELS[task.urgency] || task.urgency
            ],
            target: {
                taskId: task.id,
                category: task.category,
                projectId: null
            }
        }));

        const freelanceTasks = [];
        const seenProjects = new Set();
        for (const project of tasksModule?.getFreelanceProjects?.() || []) {
            const projectId = String(project.id);
            if (seenProjects.has(projectId)) continue;
            seenProjects.add(projectId);
            for (const task of project.tasks || []) {
                freelanceTasks.push({
                    id: uniqueSearchId('task', 'freelance', projectId, task.id),
                    kind: 'task',
                    title: task.text || 'Tarea sin descripción',
                    subtitle: `Freelance · ${getProjectDisplayName(project)} · ${task.completed ? 'Completada' : 'Pendiente'}`,
                    keywords: [
                        'Freelance',
                        project.client,
                        project.project,
                        task.completed ? 'completada' : 'pendiente',
                        URGENCY_LABELS[task.urgency] || task.urgency
                    ],
                    target: {
                        taskId: task.id,
                        category: 'Freelance',
                        projectId: project.id
                    }
                });
            }
        }
        return [...regularTasks, ...freelanceTasks];
    }

    getVehicleItems() {
        return (this.app.vehicle?.cards?.getCards?.() || []).map(card => ({
            id: uniqueSearchId('tracker', 'vehicle', card.id),
            kind: 'tracker',
            title: card.name,
            subtitle: `Vehículo · ${card.section === 'documents' ? 'Documentación' : 'Mantenimiento'}${card.archived ? ' · Archivada' : ''}`,
            keywords: [
                'vehículo',
                card.type,
                card.actionLabel,
                card.archived ? 'archivada' : 'activa'
            ],
            target: {
                vehicleCardId: card.id,
                vehicleTab: card.section === 'documents' ? 'docs' : 'maint',
                archived: card.archived === true
            }
        }));
    }

    getProjectItems() {
        const projectsModule = this.app.projects;
        const mapProject = (project, collection) => ({
            id: uniqueSearchId('project', collection, project.id),
            kind: 'project',
            title: getProjectDisplayName(project),
            subtitle: collection === 'history'
                ? 'Proyecto histórico · Cobrado'
                : 'Proyecto activo',
            keywords: [
                project.client,
                project.project,
                project.statusNote,
                project.source,
                collection === 'history' ? 'historial cobrado' : 'activo'
            ],
            target: {
                projectId: project.id,
                collection
            }
        });

        return [
            ...(projectsModule?.projects || []).map(project => mapProject(project, 'active')),
            ...(projectsModule?.history || []).map(project => mapProject(project, 'history'))
        ];
    }

    getTranscriptionItems() {
        const transModule = this.app.transcriptions;
        return (transModule?.sessions || []).map(item => ({
            id: uniqueSearchId('transcription', item.id),
            kind: 'transcription',
            title: item.title,
            subtitle: `Transcripción · ${String(item.transcript || '').slice(0, 70) || 'Pendiente de procesar'}`,
            keywords: [
                'transcripción',
                'transcripcion',
                'audio',
                'voz',
                item.title,
                item.context,
                item.transcript
            ],
            target: {
                transcriptionId: item.id,
                sectionId: 'transcripciones-section'
            }
        }));
    }

    getSubscriptionItems() {
        const subsModule = this.app.subscriptions;
        return (subsModule?.subscriptions || []).map(sub => ({
            id: uniqueSearchId('subscription', sub.id),
            kind: 'subscription',
            title: sub.name,
            subtitle: `Suscripción · ${sub.status === 'active' ? 'Activa' : sub.status === 'paused' ? 'Pausada' : 'Cancelada'}`,
            keywords: ['suscripción', sub.category, sub.notes],
            target: { subscriptionId: sub.id, sectionId: 'suscripciones-section' }
        }));
    }

    renderIdleState() {
        const fullIndex = this.buildIndex();
        const counts = fullIndex.reduce((result, item) => {
            result[item.kind] = (result[item.kind] || 0) + 1;
            return result;
        }, {});
        this.results = this.getCommandItems().slice(0, 5);
        this.activeIndex = this.results.length > 0 ? 0 : -1;
        this.resultsRoot.innerHTML = '';

        const state = document.createElement('div');
        state.className = 'global-search-state';
        const icon = document.createElement('i');
        icon.className = 'ph ph-magnifying-glass';
        const title = document.createElement('strong');
        title.textContent = 'Buscá sin salir de lo que estabas haciendo';
        const help = document.createElement('p');
        help.textContent = 'Encontrá información o ejecutá una acción frecuente sin recorrer menús.';
        const summary = document.createElement('div');
        summary.className = 'global-search-counts';
        [
            ['tracker', 'tarjetas'],
            ['task', 'tareas'],
            ['project', 'proyectos']
        ].forEach(([kind, label]) => {
            const badge = document.createElement('span');
            badge.textContent = `${counts[kind] || 0} ${label}`;
            summary.appendChild(badge);
        });
        state.append(icon, title, help, summary);
        const quickActions = document.createElement('div');
        quickActions.className = 'global-search-quick-actions';
        this.results.forEach((result, index) => {
            const button = document.createElement('button');
            button.type = 'button';
            button.id = `global-search-result-${index}`;
            button.className = 'global-search-quick-action';
            button.dataset.searchResultIndex = String(index);
            button.setAttribute('role', 'option');
            button.setAttribute('aria-selected', String(index === this.activeIndex));
            const icon = document.createElement('i');
            icon.className = 'ph ph-lightning';
            const copy = document.createElement('span');
            copy.textContent = result.title;
            button.append(icon, copy);
            quickActions.appendChild(button);
        });
        state.appendChild(quickActions);
        const guideButton = document.createElement('button');
        guideButton.type = 'button';
        guideButton.className = 'btn btn-secondary';
        guideButton.dataset.openGuide = '';
        guideButton.textContent = 'Guía · ¿Dónde hago esto?';
        state.appendChild(guideButton);
        this.resultsRoot.appendChild(state);
        this.updateActiveResult({ scroll: false });
    }

    renderResults(query) {
        this.resultsRoot.innerHTML = '';
        if (this.results.length === 0) {
            const state = document.createElement('div');
            state.className = 'global-search-state';
            const icon = document.createElement('i');
            icon.className = 'ph ph-magnifying-glass-minus';
            const title = document.createElement('strong');
            title.textContent = `No encontramos “${query}”`;
            const help = document.createElement('p');
            help.textContent = 'Probá con el nombre de una tarjeta, una tarea, un cliente o un proyecto.';
            state.append(icon, title, help);
            this.resultsRoot.appendChild(state);
            this.input.removeAttribute('aria-activedescendant');
            return;
        }

        for (const kind of Object.keys(GROUP_META)) {
            const groupedResults = this.results
                .map((result, index) => ({ result, index }))
                .filter(entry => entry.result.kind === kind);
            if (groupedResults.length === 0) continue;

            const group = document.createElement('section');
            group.className = 'global-search-group';
            if (kind === 'guide') group.classList.add('global-search-guide');
            const heading = document.createElement('h3');
            const headingIcon = document.createElement('i');
            headingIcon.className = `ph ${GROUP_META[kind].icon}`;
            const headingText = document.createElement('span');
            headingText.textContent = GROUP_META[kind].label;
            const count = document.createElement('span');
            count.className = 'global-search-group-count';
            count.textContent = String(groupedResults.length);
            heading.append(headingIcon, headingText, count);
            group.appendChild(heading);

            groupedResults.forEach(({ result, index }) => {
                const button = document.createElement('button');
                button.type = 'button';
                button.id = `global-search-result-${index}`;
                button.className = 'global-search-result';
                button.dataset.searchResultIndex = String(index);
                button.setAttribute('role', 'option');
                button.setAttribute('aria-selected', String(index === this.activeIndex));

                const text = document.createElement('span');
                text.className = 'global-search-result-copy';
                const title = document.createElement('strong');
                title.textContent = result.title;
                const subtitle = document.createElement('span');
                subtitle.textContent = result.subtitle;
                text.append(title, subtitle);

                const arrow = document.createElement('i');
                arrow.className = 'ph ph-arrow-right';
                button.append(text, arrow);
                group.appendChild(button);
            });
            this.resultsRoot.appendChild(group);
        }
        this.updateActiveResult({ scroll: false });
    }

    updateActiveResult({ scroll = true } = {}) {
        this.resultsRoot.querySelectorAll('[data-search-result-index]').forEach(button => {
            const selected = Number(button.dataset.searchResultIndex) === this.activeIndex;
            button.classList.toggle('is-active', selected);
            button.setAttribute('aria-selected', String(selected));
            if (selected) {
                this.input.setAttribute('aria-activedescendant', button.id);
                if (scroll) button.scrollIntoView({ block: 'nearest' });
            }
        });
    }

    activateResult(result) {
        if (!result) return;
        this.close({ restoreFocus: false });

        if (result.kind === 'guide') {
            this.openGuideTarget(result.target);
        } else if(result.kind==='charging') {
            this.app.notificationsCenter?.openItem({module:'charging',id:result.target.id});
        } else if(result.kind==='work') {
            this.app.work.clientId=result.target.clientId;this.app.activateSection('work-clients-section');
        } else if (result.kind === 'planning') {
            if(result.target.appointmentId) this.app.notificationsCenter?.openItem({module:'appointment',id:result.target.appointmentId});
            else if(result.target.section==='trading-section') { this.app.saylor?.activate('saylor'); this.app.activateSection?.('trading-section'); }
            else if(result.target.eventId) this.app.notificationsCenter?.openItem({module:'faculty',id:result.target.eventId});
            else { const f=this.app.faculty; if(f){f.view=result.target.view;f.subject=result.target.subjectId||'';f.month='';}this.app.activateSection?.('faculty-section'); }
        } else if (result.kind === 'tracker') {
            this.openTracker(result.target);
        } else if (result.kind === 'task') {
            this.openTask(result.target);
        } else if (result.kind === 'project') {
            this.openProject(result.target);
        } else if (result.kind === 'subscription') {
            this.app.activateSection?.('suscripciones-section', { render: true });
            this.app.subscriptions?.openModal?.(result.target.subscriptionId);
        } else if (result.kind === 'transcription') {
            this.app.activateSection?.('transcripciones-section', { render: true });
            this.app.transcriptions?.openDetailModal?.(result.target.transcriptionId);
        } else if (result.kind === 'command') {
            this.executeCommand(result.target?.command);
        }
    }

    executeCommand(command) {
        if (command === 'suscripciones' || command === 'transcripciones') {
            this.app.activateSection?.(`${command}-section`, { render: true });
            return;
        }
        if (command === 'new-task') {
            this.app.tareas?.openTaskCapture?.({ quick: true });
            return;
        }
        if (command === 'new-card') {
            this.app.openProfileTab?.('seguimientos');
            requestAnimationFrame(() => this.app.customTrackers?.openEditor?.('hygiene'));
            return;
        }
        if (command === 'new-reminder') {
            this.app.openProfileTab?.('alertas');
            requestAnimationFrame(() => this.app.alerts?.openRecurringReminderEditor?.());
            return;
        }
        if (command === 'notification-settings') {
            this.app.openProfileTab?.('notificaciones');
            return;
        }
        if (command === 'register-income' || command === 'register-expense') {
            const isExpense = command === 'register-expense';
            this.app.finanzas?.activateFinanceTab?.(isExpense ? 'expense' : 'income', {
                persist: true,
                render: false
            });
            this.app.activateSection?.('finanzas-section', { render: true });
            requestAnimationFrame(() => {
                document.getElementById(
                    isExpense ? 'btnOpenFinanzasExpenseModal' : 'btnOpenFinanzasModal'
                )?.click();
            });
        }
    }

    openTracker(target) {
        if (target.vehicleCardId) {
            if (target.archived) {
                if (this.app.customTrackers) {
                    this.app.customTrackers.activeCategoryFilter = 'vehicle';
                }
                this.app.saveUiState?.({ trackerManagerFilter: 'vehicle' });
                this.app.openProfileTab?.('seguimientos');
                this.deferHighlight('vehicleCardId', target.vehicleCardId);
                return;
            }
            this.app.vehicle?.activateVehicleTab?.(target.vehicleTab, {
                persist: true,
                render: false
            });
            this.app.activateSection?.('vehiculo-section', { render: true });
            this.deferHighlight('vehicleCardId', target.vehicleCardId);
            return;
        }
        if (target.archived) {
            this.app.openProfileTab?.('seguimientos');
            this.deferHighlight('trackerId', target.trackerId);
            return;
        }

        if (target.sectionKey === 'hygiene' && this.app.hygiene) {
            this.app.hygiene.currentCategory = target.subsection;
            this.app.saveUiState?.({ hygieneCategory: target.subsection });
        }
        this.app.activateSection?.(target.sectionId, { render: true });
        this.deferHighlight('trackerId', target.trackerId);
    }

    openTask(target) {
        if (!this.app.tareas) return;
        this.app.tareas.currentCategory = target.category;
        this.app.tareas.activeProjectId = target.projectId;
        this.app.tareas.rememberNavigationContext?.();
        this.app.activateSection?.('tareas-section', { render: true });
        this.app.tareas.render?.();
        this.deferHighlight('taskId', target.taskId);
    }

    openProject(target) {
        if (!this.app.projects) return;
        this.app.activateSection?.('projects-section', { render: true });
        this.app.projects.render?.();

        if (target.collection === 'history') {
            const modal = document.getElementById('projects-history-modal');
            modal?.classList.remove('hidden');
            this.app.projects.renderMonthlyHistory?.('all');
            requestAnimationFrame(() => {
                const item = this.findByData('historyProjectId', target.projectId);
                item?.closest('.history-month-details')?.classList.remove('hidden');
                this.highlightElement(item);
            });
            return;
        }
        this.deferHighlight('projectId', target.projectId);
    }

    deferHighlight(datasetKey, value) {
        requestAnimationFrame(() => requestAnimationFrame(() => {
            this.highlightElement(this.findByData(datasetKey, value));
        }));
    }

    findByData(datasetKey, value) {
        const expected = String(value);
        const attribute = datasetKey.replace(/[A-Z]/g, letter => `-${letter.toLowerCase()}`);
        return [...document.querySelectorAll(`[data-${attribute}]`)]
            .find(element => String(element.dataset[datasetKey]) === expected) || null;
    }

    highlightElement(element) {
        if (!element) {
            this.app.showToast?.('Abrimos la sección, pero el elemento ya no está visible.', {
                tone: 'warning'
            });
            return;
        }
        element.scrollIntoView({ behavior: 'smooth', block: 'center' });
        element.classList.remove('search-target-highlight');
        void element.offsetWidth;
        element.classList.add('search-target-highlight');
        window.setTimeout(() => {
            element.classList.remove('search-target-highlight');
        }, 2200);
    }
}
