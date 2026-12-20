import { DateUtils, getLocalISODate, parseDateLocal } from '../utils.js';
import { escapeHtml } from '../text-utils.mjs?v=20260727-safe-text';
import { formatProjectDeadline } from '../project-status-utils.mjs';
import { requestFinancialReceipt } from './FinancialReceiptDialog.js';
import { buildWorkspaceMovements } from '../finance-workspace-utils.mjs';
import { summarizeCurrency, financeValuationMode } from '../finance-currency-utils.mjs';
import {
    buildProjectTemplate,
    getProjectTemplatePayload,
    normalizeProjectTemplateRegistry,
    removeProjectTemplate,
    upsertProjectTemplate
} from '../project-template-utils.mjs?v=20260729-project-templates';
import {
    buildProjectIncomeMovements,
    calculateClosedMonthAverages,
    getMovementMonthKey,
    groupProjectIncomeMovementsByMonth
} from '../project-income-utils.mjs?v=20260808-project-income';
import { normalizeProjectSubscription } from '../project-subscription-utils.mjs?v=20260826-project-subscription';
import {
    RESOURCE_KEYS,
    getProjectResourceUsage,
    getTaskResourceUsage
} from '../resource-policy.mjs?v=20260829-all-limits';
import {
    appendResourceCapacityNotice,
    checkResourceCreationCapacity
} from '../resource-limit-ui.mjs?v=20260829-all-limits';

export class ProjectsModule {
    
    setupModalListeners() {
        document.getElementById('proj-partial-cancel')?.addEventListener('click', () => {
            document.getElementById('projects-partial-release-modal')?.classList.add('hidden');
        });
        document.getElementById('proj-partial-save')?.addEventListener('click', () => {
            this.confirmPartialRelease();
        });
        document.getElementById('proj-details-close')?.addEventListener('click', () => {
            document.getElementById('projects-details-modal')?.classList.add('hidden');
        });
    }

    constructor(appController) {
        this.app = appController;
        this.projects = [];
        this.history = [];
        this.currentProjectId = null;
        this.editingStatusNoteProjectId = null;
        this.selectedTemplateId = null;
        this.templateModalReturnFocus = null;
        this.planModalReturnFocus = null;
        this.activePlanTab = 'summary';
        this.FIXED_FEE = 0.0732; // Costo operativo retiro PayPal/Lemon (7.32%)

        window.projects = this;
        this.setupModalListeners();
        this.loadData();
        this.setupListeners();
        this.startTimersLoop();
        document.getElementById('btn-new-project')?.addEventListener('click', () => this.openCreateForm());
        document.getElementById('project-create-panel')?.addEventListener('toggle', event => {
            document.getElementById('btn-new-project')?.setAttribute('aria-expanded', String(event.target.open));
        });
    }

    openCreateForm() {
        const panel = document.getElementById('project-create-panel');
        if (!panel) return false;
        panel.open = true;
        panel.scrollIntoView({ block: 'start', behavior: 'instant' });
        document.getElementById('clientName')?.focus({ preventScroll: true });
        return true;
    }

    loadData() {
        try {
            const projects = localStorage.getItem('projectPulseData');
            if (projects) {
                const parsed = JSON.parse(projects);
                this.projects = Array.isArray(parsed) ? parsed : [];
            } else {
                this.projects = [];
            }

            const history = localStorage.getItem('projectPulseHistory');
            if (history) {
                const parsed = JSON.parse(history);
                this.history = Array.isArray(parsed) ? parsed : [];
            } else {
                this.history = [];
            }

            const subscription = localStorage.getItem('projectPulseSubscription');
            this.subscription = normalizeProjectSubscription(subscription);

            const templates = localStorage.getItem('projectPulseTemplates');
            this.templateRegistry = normalizeProjectTemplateRegistry(templates);
        } catch (err) {
            console.error('Error loading Projects data', err);
            this.projects = [];
            this.history = [];
            this.templateRegistry = normalizeProjectTemplateRegistry(null);
            this.subscription = null;
        }
    }

    saveData() {
        localStorage.setItem('projectPulseData', JSON.stringify(this.projects));
        localStorage.setItem('projectPulseHistory', JSON.stringify(this.history));
        if (this.subscription) {
            localStorage.setItem('projectPulseSubscription', JSON.stringify(this.subscription));
        } else {
            localStorage.removeItem('projectPulseSubscription');
        }
    }

    saveTemplateData() {
        this.templateRegistry = normalizeProjectTemplateRegistry(this.templateRegistry);
        localStorage.setItem('projectPulseTemplates', JSON.stringify(this.templateRegistry));
    }

    getProjectResourceCapacity(resourceKey, requestedCount = 1, errorElement = null) {
        const usage = getProjectResourceUsage({
            projects: this.projects,
            projectHistory: this.history,
            templateRegistry: this.templateRegistry
        });
        return checkResourceCreationCapacity({
            app: this.app,
            resourceKey,
            currentCount: usage[resourceKey],
            requestedCount,
            errorElement
        });
    }

    getTemplateTaskCapacity(requestedCount) {
        if (requestedCount <= 0) return { allowed: true, limit: null, remaining: null };
        const usage = getTaskResourceUsage({
            standaloneTasks: this.app.tareas?.tasks,
            projects: this.projects,
            projectHistory: this.history
        });
        return checkResourceCreationCapacity({
            app: this.app,
            resourceKey: RESOURCE_KEYS.TASKS,
            currentCount: usage[RESOURCE_KEYS.TASKS],
            requestedCount
        });
    }

    getProjectTemplateById(templateId) {
        const id = String(templateId || '');
        return this.templateRegistry?.templates?.find(template => template.id === id) || null;
    }

    getProjectTemplateDraftSource() {
        return {
            project: document.getElementById('projectName')?.value?.trim() || '',
            deliveryDays: document.getElementById('deliveryDays')?.value || null,
            budgetGross: document.getElementById('budgetGross')?.value || null,
            feeType: document.getElementById('workanaFeeSelect')?.value || '20',
            manualPercent: document.getElementById('customWorkanaFee')?.value || 0,
            source: document.getElementById('projectSourceSelect')?.value || 'workana',
            summary: '',
            phases: '',
            tasks: []
        };
    }

    resolveProjectTemplateSource(sourceValue) {
        if (!sourceValue || sourceValue === 'draft') {
            return this.getProjectTemplateDraftSource();
        }

        const separatorIndex = sourceValue.indexOf(':');
        if (separatorIndex < 0) return null;
        const collection = sourceValue.slice(0, separatorIndex);
        const projectId = sourceValue.slice(separatorIndex + 1);
        const sourceList = collection === 'history' ? this.history : this.projects;
        return sourceList.find(project => String(project.id) === projectId) || null;
    }

    renderProjectTemplateControls() {
        const select = document.getElementById('projectTemplateSelect');
        if (!select) return;

        const templatePicker = document.querySelector('.project-template-picker');
        const hideTemplates = localStorage.getItem('lifecycle_hide_project_templates') === 'true';
        if (templatePicker) {
            templatePicker.classList.toggle('hidden', hideTemplates);
        }

        const templates = this.templateRegistry?.templates || [];
        const selectedTemplate = this.getProjectTemplateById(this.selectedTemplateId);
        if (!selectedTemplate) this.selectedTemplateId = null;

        select.innerHTML = [
            '<option value="">Sin plantilla</option>',
            ...templates.map(template => (
                `<option value="${escapeHtml(template.id)}">${escapeHtml(template.name)}</option>`
            ))
        ].join('');
        select.value = this.selectedTemplateId || '';
        this.updateProjectTemplateSummary();
    }

    updateProjectTemplateSummary() {
        const summary = document.getElementById('projectTemplateSummary');
        if (!summary) return;
        const template = this.getProjectTemplateById(this.selectedTemplateId);

        if (!template) {
            summary.textContent = this.templateRegistry?.templates?.length
                ? 'Elegí una plantilla para completar la estructura repetitiva del proyecto.'
                : 'Todavía no hay plantillas. Podés crearlas desde un proyecto existente o desde este formulario.';
            return;
        }

        const details = [];
        if (template.deliveryDays !== null) details.push(`${template.deliveryDays} días`);
        if (template.tasks.length) {
            details.push(`${template.tasks.length} ${template.tasks.length === 1 ? 'tarea' : 'tareas'}`);
        }
        if (template.summary || template.phases) details.push('plan incluido');
        if (template.includeBudget && template.budgetGross !== null) details.push('presupuesto incluido');

        summary.textContent = details.length
            ? `${template.name}: ${details.join(' · ')}. Podés ajustar cualquier dato antes de guardar.`
            : `${template.name} aplicada. Podés ajustar cualquier dato antes de guardar.`;
    }

    applyProjectTemplate(templateId, { closeManager = false, announce = true } = {}) {
        const template = this.getProjectTemplateById(templateId);
        this.selectedTemplateId = template?.id || null;

        const select = document.getElementById('projectTemplateSelect');
        if (select) select.value = this.selectedTemplateId || '';

        if (!template) {
            this.updateProjectTemplateSummary();
            return;
        }
        document.getElementById('project-create-panel')?.setAttribute('open', '');

        const projectName = document.getElementById('projectName');
        const deliveryDays = document.getElementById('deliveryDays');
        const budgetGross = document.getElementById('budgetGross');
        const feeSelect = document.getElementById('workanaFeeSelect');
        const manualFee = document.getElementById('customWorkanaFee');
        const sourceSelect = document.getElementById('projectSourceSelect');
        const customContainer = document.getElementById('customFeeContainer');

        if (projectName && template.projectName) projectName.value = template.projectName;
        if (deliveryDays && template.deliveryDays !== null) {
            deliveryDays.value = String(template.deliveryDays);
        }
        if (budgetGross && template.includeBudget && template.budgetGross !== null) {
            budgetGross.value = String(template.budgetGross);
        }
        if (feeSelect) feeSelect.value = String(template.feeType);
        if (manualFee) manualFee.value = String(template.manualPercent || 0);
        if (sourceSelect) sourceSelect.value = template.source;
        customContainer?.classList.toggle('hidden', template.feeType !== 'custom');

        this.updateProjectTemplateSummary();
        if (closeManager) {
            this.templateModalReturnFocus = projectName || select;
            this.closeProjectTemplatesModal();
        }
        if (announce) this.app.showToast?.(`Plantilla ${template.name} aplicada.`);
        if (!closeManager) projectName?.focus();
    }

    renderProjectTemplateSourceOptions() {
        const select = document.getElementById('project-template-source');
        if (!select) return;
        const previousValue = select.value || 'draft';
        select.replaceChildren();

        const draftOption = document.createElement('option');
        draftOption.value = 'draft';
        draftOption.textContent = 'Formulario de Nuevo Proyecto';
        select.appendChild(draftOption);

        const appendProjectGroup = (label, collection, prefix) => {
            if (!collection.length) return;
            const group = document.createElement('optgroup');
            group.label = label;
            collection.forEach(project => {
                const option = document.createElement('option');
                option.value = `${prefix}:${project.id}`;
                option.textContent = project.client
                    ? `${project.client} — ${project.project}`
                    : project.project;
                group.appendChild(option);
            });
            select.appendChild(group);
        };

        appendProjectGroup('Proyectos activos', this.projects, 'active');
        appendProjectGroup(
            'Historial reciente',
            [...this.history].slice(-20).reverse(),
            'history'
        );

        const availableValues = Array.from(select.options).map(option => option.value);
        select.value = availableValues.includes(previousValue) ? previousValue : 'draft';
    }

    openProjectTemplatesModal(returnFocusElement = null) {
        const modal = document.getElementById('project-templates-modal');
        if (!modal) return;
        this.templateModalReturnFocus = returnFocusElement || document.activeElement;
        this.renderProjectTemplateSourceOptions();
        this.renderProjectTemplatesManager();
        modal.classList.remove('hidden');
        setTimeout(() => document.getElementById('project-template-name')?.focus(), 0);
    }

    closeProjectTemplatesModal() {
        const modal = document.getElementById('project-templates-modal');
        modal?.classList.add('hidden');
        const error = document.getElementById('project-template-form-error');
        error?.classList.add('hidden');
        if (error) error.textContent = '';
        const returnFocus = this.templateModalReturnFocus;
        this.templateModalReturnFocus = null;
        setTimeout(() => returnFocus?.focus?.(), 0);
    }

    createProjectTemplateFromManager() {
        const nameInput = document.getElementById('project-template-name');
        const sourceSelect = document.getElementById('project-template-source');
        const includeBudgetInput = document.getElementById('project-template-include-budget');
        const error = document.getElementById('project-template-form-error');
        const name = nameInput?.value?.trim() || '';
        const source = this.resolveProjectTemplateSource(sourceSelect?.value || 'draft');
        const includeBudget = includeBudgetInput?.checked === true;

        const showError = message => {
            if (!error) return;
            error.textContent = message;
            error.classList.remove('hidden');
        };

        error?.classList.add('hidden');
        if (error) error.textContent = '';
        if (!name) {
            showError('Escribí un nombre para identificar la plantilla.');
            nameInput?.focus();
            return;
        }
        if (!source) {
            showError('El proyecto elegido ya no está disponible.');
            return;
        }

        const hasUsefulDraft = sourceSelect?.value !== 'draft'
            || Boolean(source.project || source.deliveryDays);
        if (!hasUsefulDraft) {
            showError('Completá al menos el nombre del proyecto o los días de entrega en el formulario.');
            return;
        }
        if (includeBudget && !(Number(source.budgetGross) >= 0)) {
            showError('Completá un presupuesto válido o desactivá la opción de incluirlo.');
            return;
        }

        const capacity = this.getProjectResourceCapacity(
            RESOURCE_KEYS.PROJECT_TEMPLATES,
            1,
            error
        );
        if (!capacity) return;

        const now = new Date().toISOString();
        const template = buildProjectTemplate(source, {
            id: `project-template-${Date.now()}-${this.templateRegistry.templates.length + 1}`,
            name,
            includeBudget,
            now
        });

        this.templateRegistry = upsertProjectTemplate(this.templateRegistry, template);
        this.saveTemplateData();
        this.renderProjectTemplateControls();
        this.renderProjectTemplatesManager();
        this.app.auth?.syncToCloud(false).catch(() => {});
        this.app.showToast?.(appendResourceCapacityNotice(
            `Plantilla ${template.name} guardada.`,
            RESOURCE_KEYS.PROJECT_TEMPLATES,
            capacity
        ));

        if (nameInput) nameInput.value = '';
        if (includeBudgetInput) includeBudgetInput.checked = false;
        nameInput?.focus();
    }

    renderProjectTemplatesManager() {
        const list = document.getElementById('project-templates-list');
        const count = document.getElementById('project-template-count');
        if (!list || !count) return;

        const templates = this.templateRegistry?.templates || [];
        count.textContent = `${templates.length} ${templates.length === 1 ? 'guardada' : 'guardadas'}`;

        if (!templates.length) {
            list.innerHTML = `
                <div class="project-template-empty">
                    <i class="ph ph-stack-simple" style="font-size:1.5rem;"></i>
                    <p style="margin:0.45rem 0 0;">Todavía no guardaste ninguna plantilla.</p>
                </div>
            `;
            return;
        }

        list.innerHTML = templates.map(template => {
            const details = [];
            if (template.deliveryDays !== null) details.push(`${template.deliveryDays} días`);
            if (template.tasks.length) {
                details.push(`${template.tasks.length} ${template.tasks.length === 1 ? 'tarea' : 'tareas'}`);
            }
            if (template.summary || template.phases) details.push('con plan');
            details.push(
                template.includeBudget && template.budgetGross !== null
                    ? this.formatAmount(template.budgetGross)
                    : 'precio variable'
            );
            const subtitle = template.projectName
                ? `${template.projectName} · ${details.join(' · ')}`
                : details.join(' · ');

            return `
                <article class="project-template-list-item">
                    <div class="project-template-list-copy">
                        <strong>${escapeHtml(template.name)}</strong>
                        <span>${escapeHtml(subtitle)}</span>
                    </div>
                    <div class="project-template-list-actions">
                        <button
                            type="button"
                            class="project-template-apply"
                            data-template-id="${escapeHtml(template.id)}"
                        >
                            Aplicar
                        </button>
                        <button
                            type="button"
                            class="icon-action-button project-template-delete"
                            data-template-id="${escapeHtml(template.id)}"
                            aria-label="Eliminar plantilla ${escapeHtml(template.name)}"
                            data-tooltip="Eliminar plantilla"
                        >
                            <i class="ph ph-trash"></i>
                        </button>
                    </div>
                </article>
            `;
        }).join('');

        list.querySelectorAll('.project-template-apply').forEach(button => {
            button.addEventListener('click', () => {
                this.applyProjectTemplate(button.dataset.templateId, {
                    closeManager: true
                });
            });
        });

        list.querySelectorAll('.project-template-delete').forEach(button => {
            button.addEventListener('click', () => {
                const template = this.getProjectTemplateById(button.dataset.templateId);
                if (!template) return;

                this.templateRegistry = removeProjectTemplate(
                    this.templateRegistry,
                    template.id
                );
                if (this.selectedTemplateId === template.id) {
                    this.selectedTemplateId = null;
                }
                this.saveTemplateData();
                this.renderProjectTemplateControls();
                this.renderProjectTemplatesManager();
                this.app.auth?.syncToCloud(false).catch(() => {});
                this.app.showUndo(`Plantilla ${template.name} eliminada.`, () => {
                    this.templateRegistry = upsertProjectTemplate(
                        this.templateRegistry,
                        template
                    );
                    this.saveTemplateData();
                    this.renderProjectTemplateControls();
                    this.renderProjectTemplatesManager();
                    this.app.auth?.syncToCloud(false).catch(() => {});
                });
            });
        });
    }

    calculateNet(gross, feeType, manualPercent, isDelegated = false, isReceived = false) {
        let finalNet = 0;
        const feeVal = (feeType === null || feeType === undefined || feeType === '') ? 20 : feeType;
        if (feeVal === 'direct') {
            finalNet = gross;
        } else if (feeVal === 'paypal_direct') {
            const netAfterPayPal = (gross * (1 - 0.054)) - 0.30;
            finalNet = netAfterPayPal * 0.9457;
            if (finalNet < 0) finalNet = 0;
        } else {
            let pct = (feeVal === 'custom') ? (parseFloat(manualPercent) || 0) : parseFloat(feeVal);
            if (isNaN(pct)) pct = 20;
            const amountAfterWorkana = gross * (1 - (pct / 100));
            finalNet = amountAfterWorkana * (1 - this.FIXED_FEE);
        }

        if (isDelegated) {
            finalNet = finalNet * 0.30;
        } else if (isReceived) {
            finalNet = finalNet * 0.70;
        }

        return parseFloat(finalNet.toFixed(2));
    }

    formatDate(isoString) {
        return DateUtils.formatDateTime(isoString);
    }

    formatAmount(amount) {
        return this.app.formatFinancialAmount?.(amount)
            || this.app.formatCurrency(amount);
    }

    formatHistoricalIncome(movements) {
        if(this.app.financialAmountsHidden)return '••••••';
        const currency=localStorage.getItem('preferred_currency')==='ARS'?'ARS':'USD';
        const rows=buildWorkspaceMovements({workspace:this.app.finanzas?.data.workspace},movements);
        const mode=financeValuationMode(localStorage.getItem('finance_valuation_mode'));
        const report=summarizeCurrency(rows,currency,{mode,rate:this.app.getCachedExchangeRate?.()?.rate});
        const money=(minor,code)=>new Intl.NumberFormat('es-AR',{style:'currency',currency:code}).format(minor/100);
        if(report.missingCount) return `${report.totalMinor?money(report.totalMinor,currency)+' + ':''}${money(report.missingUsd*100,'USD')} eq. guardado · sin cambio ${mode==='current'?'actual':'histórico ARS'}`;
        return `${report.estimatedCount?'≈ ':''}${money(report.totalMinor,currency)}`;
    }

    getIncomeMovements({ includeZeroFinals = false } = {}) {
        return buildProjectIncomeMovements({
            activeProjects: this.projects,
            historyProjects: this.history,
            fallbackDate: getLocalISODate(),
            includeZeroFinals
        });
    }

    setupListeners() {
        // Workana Subscription Listeners
        const btnEditSub = document.getElementById('btn-edit-sub');
        const subForm = document.getElementById('sub-settings-form');
        const selectPlan = document.getElementById('sub-input-plan');
        const customPlanContainer = document.getElementById('sub-custom-plan-container');

        if (btnEditSub && subForm && selectPlan && customPlanContainer) {
            btnEditSub.addEventListener('click', () => {
                const isHidden = subForm.classList.toggle('hidden');
                if (!isHidden) {
                    // Prefill values
                    const sub = this.subscription || {
                        plan: 'Free',
                        cost: 0,
                        cycle: 1,
                        startDate: getLocalISODate()
                    };
                    const isStandard = ['Explorer', 'Profesional', 'Beginner', 'Free'].includes(sub.plan);
                    selectPlan.value = isStandard ? sub.plan : 'custom';
                    if (!isStandard) {
                        customPlanContainer.classList.remove('hidden');
                        document.getElementById('sub-input-plan-custom').value = sub.plan;
                    } else {
                        customPlanContainer.classList.add('hidden');
                    }
                    document.getElementById('sub-input-cost').value = sub.cost;
                    document.getElementById('sub-input-cycle').value = sub.cycle;
                    document.getElementById('sub-input-date').value = sub.startDate;
                }
            });

            selectPlan.addEventListener('change', () => {
                customPlanContainer.classList.toggle('hidden', selectPlan.value !== 'custom');
            });

            subForm.addEventListener('submit', (e) => {
                e.preventDefault();
                const selectedVal = selectPlan.value;
                const finalPlanName = selectedVal === 'custom' 
                    ? document.getElementById('sub-input-plan-custom').value.trim() 
                    : selectedVal;

                this.subscription = {
                    plan: finalPlanName || 'Explorer',
                    cost: parseFloat(document.getElementById('sub-input-cost').value) || 0,
                    cycle: parseInt(document.getElementById('sub-input-cycle').value) || 3,
                    startDate: document.getElementById('sub-input-date').value
                };

                this.saveData();
                this.render();
                subForm.classList.add('hidden');

                if (this.app.auth) {
                    if (navigator.vibrate) navigator.vibrate(50);
                    this.app.auth.syncToCloud(false).catch(() => {});
                }
            });
        }

        // Commission select custom percent toggle
        const feeSelect = document.getElementById('workanaFeeSelect');
        const customContainer = document.getElementById('customFeeContainer');
        if (feeSelect && customContainer) {
            feeSelect.addEventListener('change', () => {
                customContainer.classList.toggle('hidden', feeSelect.value !== 'custom');
            });
        }

        const templateSelect = document.getElementById('projectTemplateSelect');
        const templateManageButton = document.getElementById('btnManageProjectTemplates');
        const templateModal = document.getElementById('project-templates-modal');
        const templateCloseButton = document.getElementById('project-templates-close');
        const templateCreateForm = document.getElementById('project-template-create-form');

        templateSelect?.addEventListener('change', () => {
            this.applyProjectTemplate(templateSelect.value);
        });

        const prefHideTemplates = document.getElementById('pref-hide-project-templates');
        if (prefHideTemplates) {
            prefHideTemplates.checked = localStorage.getItem('lifecycle_hide_project_templates') === 'true';
            prefHideTemplates.addEventListener('change', (e) => {
                localStorage.setItem('lifecycle_hide_project_templates', String(e.target.checked));
                this.renderProjectTemplateControls();
            });
        }

        templateManageButton?.addEventListener('click', () => {
            this.openProjectTemplatesModal(templateManageButton);
        });

        templateCloseButton?.addEventListener('click', () => {
            this.closeProjectTemplatesModal();
        });

        templateModal?.addEventListener('click', event => {
            if (event.target === templateModal) {
                this.closeProjectTemplatesModal();
            }
        });

        templateModal?.addEventListener('keydown', event => {
            if (event.key === 'Escape') {
                event.preventDefault();
                this.closeProjectTemplatesModal();
            }
        });

        templateCreateForm?.addEventListener('submit', event => {
            event.preventDefault();
            this.createProjectTemplateFromManager();
        });

        // Quick Now Date/Time button for project acceptance
        const btnNowAccept = document.getElementById('btn-now-accept-date');
        if (btnNowAccept) {
            btnNowAccept.addEventListener('click', () => {
                const acceptInput = document.getElementById('acceptDate');
                if (acceptInput) {
                    const now = new Date();
                    const year = now.getFullYear();
                    const month = String(now.getMonth() + 1).padStart(2, '0');
                    const day = String(now.getDate()).padStart(2, '0');
                    const hours = String(now.getHours()).padStart(2, '0');
                    const minutes = String(now.getMinutes()).padStart(2, '0');
                    acceptInput.value = `${year}-${month}-${day}T${hours}:${minutes}`;
                }
            });
        }

        // New Project Form Submit
        const form = document.getElementById('projectForm');
        if (form) {
            form.addEventListener('submit', (e) => {
                e.preventDefault();
                const client = document.getElementById('clientName').value.trim();
                const project = document.getElementById('projectName').value.trim();
                const accepted = document.getElementById('acceptDate').value;
                const days = parseFloat(document.getElementById('deliveryDays').value);
                const gross = parseFloat(document.getElementById('budgetGross').value);
                const feeType = document.getElementById('workanaFeeSelect').value;
                const customPct = parseFloat(document.getElementById('customWorkanaFee').value) || 0;
                const source = document.getElementById('projectSourceSelect')?.value || 'workana';
                const clientSource = document.getElementById('projectClientSourceSelect')?.value || source;
                const isDel = false;
                const isRec = false;

                const template = this.getProjectTemplateById(this.selectedTemplateId);
                const projectId = Date.now();
                const templatePayload = getProjectTemplatePayload(
                    template,
                    (_, index) => projectId + index + 1
                );
                const projectCapacity = this.getProjectResourceCapacity(
                    RESOURCE_KEYS.PROJECTS
                );
                if (!projectCapacity) return;
                const taskCapacity = this.getTemplateTaskCapacity(
                    templatePayload.tasks.length
                );
                if (!taskCapacity) return;
                const timeTotal = days * 24 * 60 * 60 * 1000;
                const deadline = new Date(new Date(accepted).getTime() + timeTotal).toISOString();
                const net = this.calculateNet(gross, feeType, customPct, isDel, isRec);

                const newProj = {
                    id: projectId,
                    client,
                    project,
                    accepted,
                    days,
                    budgetGross: gross,
                    feeType,
                    manualPercent: customPct,
                    isDelegated: isDel,
                    isReceived: isRec,
                    budgetNet: net,
                    timeSpent: 0,
                    timerStart: null,
                    tasks: templatePayload.tasks,
                    summary: templatePayload.summary,
                    phases: templatePayload.phases,
                    isDelivered: false,
                    deliveredAt: null,
                    deadline,
                    source
                };

                this.projects.push(newProj);
                this.saveData();
                this.render();
                form.reset();
                this.selectedTemplateId = null;
                if (templateSelect) templateSelect.value = '';
                this.updateProjectTemplateSummary();
                customContainer?.classList.add('hidden');
                let successMessage = template
                    ? `Proyecto creado con la plantilla ${template.name}.`
                    : 'Proyecto creado.';
                successMessage = appendResourceCapacityNotice(
                    successMessage,
                    RESOURCE_KEYS.PROJECTS,
                    projectCapacity
                );
                if (templatePayload.tasks.length > 0) {
                    successMessage = appendResourceCapacityNotice(
                        successMessage,
                        RESOURCE_KEYS.TASKS,
                        taskCapacity,
                        templatePayload.tasks.length
                    );
                }
                this.app.showToast?.(successMessage);
                document.getElementById('project-create-panel')?.removeAttribute('open');
                document.getElementById('btn-new-project')?.focus({ preventScroll: true });
                document.querySelector('#projectsList')?.scrollIntoView({ block: 'start', behavior: 'instant' });
                void this.app.visual?.afterSync([`#projectsList [data-project-id="${projectId}"]`]);
            });
        }

        // Projects Edit (Gestionar) Modal Cancel/Save
        const editCancel = document.getElementById('proj-edit-cancel');
        const editSave = document.getElementById('proj-edit-save');
        const editModal = document.getElementById('projects-edit-modal');

        editCancel?.addEventListener('click', () => {
            editModal?.classList.add('hidden');
            this.currentProjectId = null;
        });

        editSave?.addEventListener('click', () => {
            if (!this.currentProjectId) return;
            const p = this.projects.find(proj => String(proj.id) === String(this.currentProjectId));
            if (!p) return;

            const newDeadlineVal = document.getElementById('proj-edit-deadline').value;
            const extraBudget = parseFloat(document.getElementById('proj-extraBudget').value) || 0;
            const manualHrs = parseFloat(document.getElementById('proj-manualHours').value) || 0;
            const manualMins = parseFloat(document.getElementById('proj-manualMinutes').value) || 0;

            // Ajustar plazos
            if (newDeadlineVal) {
                const newDeadlineDate = new Date(newDeadlineVal);
                p.deadline = newDeadlineDate.toISOString();
                const acceptedDate = new Date(p.accepted);
                const diffMs = newDeadlineDate.getTime() - acceptedDate.getTime();
                p.days = Math.max(0, parseFloat((diffMs / (24 * 60 * 60 * 1000)).toFixed(2)));
            }

            // Presupuesto extra
            const editClientSourceSelect = document.getElementById('proj-edit-clientSource');
        if (editClientSourceSelect) p.clientSource = editClientSourceSelect.value;
        const editSourceSelect = document.getElementById('proj-edit-source');
        if (editSourceSelect) p.source = editSourceSelect.value;
        if (extraBudget > 0) {
                p.budgetGross = (p.budgetGross || 0) + extraBudget;
                p.budgetNet = this.calculateNet(p.budgetGross, p.feeType, p.manualPercent, p.isDelegated, p.isReceived);
            }

            // Tiempo trabajado manual (Sobreescribir/Reemplazar)
            p.timeSpent = (manualHrs * 60 * 60 * 1000) + (manualMins * 60 * 1000);
            if (p.timerStart) {
                p.timerStart = new Date().toISOString();
            }

            // Arbitraje status
            const isArbitrationChecked = document.getElementById('proj-isArbitration')?.checked || false;
            if (isArbitrationChecked && !p.isArbitration) {
                // Entrando en arbitraje: pausar timer
                if (p.timerStart) {
                    const elapsed = new Date() - new Date(p.timerStart);
                    p.timeSpent = (p.timeSpent || 0) + elapsed;
                    p.timerStart = null;
                }
                p.isArbitration = true;
                p.isDelivered = false; // Congelado
            } else if (!isArbitrationChecked && p.isArbitration) {
                // Saliendo de arbitraje
                p.isArbitration = false;
            }

            this.saveData();
            this.render();
            editModal?.classList.add('hidden');
            this.currentProjectId = null;
        });

        // Checkbox visual change listener
        const isArbitrationCheckbox = document.getElementById('proj-isArbitration');
        isArbitrationCheckbox?.addEventListener('change', () => {
            const visual = document.getElementById('proj-isArbitration-visual');
            if (visual) {
                visual.innerHTML = isArbitrationCheckbox.checked ? '✓' : '';
                visual.style.background = isArbitrationCheckbox.checked ? 'var(--status-red)' : 'transparent';
            }
        });

        // Resolve Arbitration Modal Listeners
        const resolveCancel = document.getElementById('proj-resolve-cancel');
        const resolveConfirm = document.getElementById('proj-resolve-confirm');
        const resolveModal = document.getElementById('projects-resolve-arbitration-modal');
        const arbitrationPctInput = document.getElementById('proj-arbitration-pct');

        resolveCancel?.addEventListener('click', () => {
            resolveModal?.classList.add('hidden');
            this.currentProjectId = null;
        });

        arbitrationPctInput?.addEventListener('input', () => {
            let val = parseFloat(arbitrationPctInput.value);
            if (isNaN(val)) val = 0;
            if (val < 0) arbitrationPctInput.value = 0;
            if (val > 100) arbitrationPctInput.value = 100;
            this.updateArbitrationPreview();
        });

        resolveConfirm?.addEventListener('click', () => {
            this.confirmResolveArbitration();
        });

        // Plan Modal Save & Close
        const planClose = document.getElementById('proj-plan-modal-close');
        const planEdit = document.getElementById('proj-plan-modal-edit');
        const planCancelEdit = document.getElementById('proj-plan-modal-cancel-edit');
        const planSave = document.getElementById('proj-plan-modal-save');
        const planModal = document.getElementById('projects-plan-modal');
        const planSummaryTab = document.getElementById('proj-plan-tab-summary');
        const planPhasesTab = document.getElementById('proj-plan-tab-phases');

        planClose?.addEventListener('click', () => {
            this.closePlanModal();
        });

        planEdit?.addEventListener('click', () => {
            this.setPlanModalMode('edit');
        });

        planCancelEdit?.addEventListener('click', () => {
            const project = this.getCurrentPlanProject();
            if (project) this.populatePlanModal(project);
            this.setPlanModalMode('view');
        });

        planSummaryTab?.addEventListener('click', () => {
            this.setPlanModalTab('summary');
        });

        planPhasesTab?.addEventListener('click', () => {
            this.setPlanModalTab('phases');
        });

        planSave?.addEventListener('click', () => {
            const p = this.getCurrentPlanProject();
            if (!p) return;

            const summaryEl = document.getElementById('proj-summary-textarea');
            const phasesEl = document.getElementById('proj-phases-textarea');

            if (summaryEl) p.summary = summaryEl.value.trim();
            if (phasesEl) p.phases = phasesEl.value.trim();

            this.saveData();
            this.render();
            this.populatePlanModal(p);
            this.setPlanModalMode('view');
            this.app.showToast?.('Plan del proyecto actualizado.');
        });

        planModal?.addEventListener('click', (e) => {
            if (e.target === planModal) {
                this.closePlanModal();
            }
        });

        planModal?.addEventListener('keydown', event => {
            if (event.key === 'Escape') {
                event.preventDefault();
                this.closePlanModal();
            }
        });

        // History Modal click controls
        const btnOpenHistory = document.getElementById('btnOpenHistory');
        const btnOpenMonthDetails = document.getElementById('btnOpenMonthDetails');
        const btnOpenYearDetails = document.getElementById('btnOpenYearDetails');
        const historyModal = document.getElementById('projects-history-modal');
        const closeHistory = document.getElementById('proj-close-history-modal');

        btnOpenHistory?.addEventListener('click', () => {
            historyModal?.classList.remove('hidden');
            this.renderMonthlyHistory('all');
        });

        btnOpenMonthDetails?.addEventListener('click', () => {
            historyModal?.classList.remove('hidden');
            this.renderMonthlyHistory('month');
        });

        btnOpenYearDetails?.addEventListener('click', () => {
            historyModal?.classList.remove('hidden');
            this.renderMonthlyHistory('year');
        });

        closeHistory?.addEventListener('click', () => {
            historyModal?.classList.add('hidden');
        });

        // Past Income toggler
        const btnTogglePast = document.getElementById('proj-btnToggleAddPastIncome');
        const pastForm = document.getElementById('proj-add-past-income-form');
        const btnCancelPast = document.getElementById('proj-btnCancelPastIncome');
        const btnSavePast = document.getElementById('proj-btnSavePastIncome');

        btnTogglePast?.addEventListener('click', () => {
            const isHidden = pastForm?.classList.toggle('hidden') ?? true;
            btnTogglePast.setAttribute('aria-expanded', String(!isHidden));
            if (!isHidden) {
                requestAnimationFrame(() => {
                    document.getElementById('proj-pastClient')?.focus();
                });
            }
        });

        btnCancelPast?.addEventListener('click', () => {
            pastForm?.classList.add('hidden');
            btnTogglePast?.setAttribute('aria-expanded', 'false');
            this.resetPastForm();
            btnTogglePast?.focus();
        });

        btnSavePast?.addEventListener('click', () => {
            const client = document.getElementById('proj-pastClient').value.trim();
            const project = document.getElementById('proj-pastProject').value.trim();
            const date = document.getElementById('proj-pastDate').value;
            const hrs = parseFloat(document.getElementById('proj-pastHours').value) || 0;
            const gross = parseFloat(document.getElementById('proj-pastGross').value) || 0;
            const net = parseFloat(document.getElementById('proj-pastNet').value) || 0;

            if (!client || !project || !date || isNaN(gross) || isNaN(net)) {
                void this.app.showMessage({
                    title: 'Faltan datos del ingreso',
                    message: 'Completá todos los campos requeridos antes de guardar.',
                    tone: 'warning'
                });
                return;
            }

            const projectCapacity = this.getProjectResourceCapacity(
                RESOURCE_KEYS.PROJECTS
            );
            if (!projectCapacity) return;

            const pPast = {
                id: Date.now(),
                client,
                project,
                accepted: date,
                days: 0,
                budgetGross: gross,
                budgetNet: net,
                timeSpent: hrs * 60 * 60 * 1000,
                timerStart: null,
                tasks: [],
                summary: 'Ingreso cargado manualmente del historial pasado.',
                phases: '',
                isDelivered: true,
                deliveredAt: parseDateLocal(date).toISOString(),
                deliveredDate: date,
                deadline: date
            };

            this.history.unshift(pPast);
            this.history.sort((a, b) => new Date(b.deliveredAt) - new Date(a.deliveredAt));
            this.saveData();
            this.render();
            this.renderMonthlyHistory('all');
            pastForm?.classList.add('hidden');
            btnTogglePast?.setAttribute('aria-expanded', 'false');
            this.resetPastForm();
            this.app.showToast?.(appendResourceCapacityNotice(
                'Ingreso histórico guardado.',
                RESOURCE_KEYS.PROJECTS,
                projectCapacity
            ));
        });

        // Projects Status Note Modal Cancel/Save and Chips
        const statusModal = document.getElementById('projects-status-note-modal');
        const statusCancel = document.getElementById('proj-status-note-cancel');
        const statusSave = document.getElementById('proj-status-note-save');
        const statusInput = document.getElementById('proj-status-note-input');
        const statusChipsContainer = document.getElementById('status-note-chips');

        statusCancel?.addEventListener('click', () => {
            statusModal?.classList.add('hidden');
            this.editingStatusNoteProjectId = null;
        });

        statusSave?.addEventListener('click', () => {
            if (!this.editingStatusNoteProjectId) return;
            const noteVal = statusInput?.value.trim() || '';
            this.setStatusNote(this.editingStatusNoteProjectId, noteVal);
            statusModal?.classList.add('hidden');
            this.editingStatusNoteProjectId = null;
        });

        statusChipsContainer?.querySelectorAll('.chip-btn').forEach(btn => {
            btn.addEventListener('click', () => {
                const noteVal = btn.dataset.note || '';
                if (statusInput) statusInput.value = noteVal;
                if (!this.editingStatusNoteProjectId) return;
                this.setStatusNote(this.editingStatusNoteProjectId, noteVal);
                statusModal?.classList.add('hidden');
                this.editingStatusNoteProjectId = null;
            });
        });

    }

    
    openPartialReleaseModal(id) {
        const project = this.projects.find(p => String(p.id) === String(id));
        if (!project) return;
        this.selectedPartialProjectId = id;

        const totalNet = Number(project.budgetNet || 0);
        let sumPartialNet = 0;
        if (Array.isArray(project.partialReleases)) {
            project.partialReleases.forEach(r => { sumPartialNet += Number(r.netAmount || 0); });
        }
        const pendingNet = Math.max(0, totalNet - sumPartialNet);

        const modal = document.getElementById('projects-partial-release-modal');
        if (!modal) return;

        document.getElementById('proj-partial-desc').innerText = `Proyecto: ${project.client} - ${project.project}`;
        document.getElementById('proj-partial-total-net').innerText = this.formatAmount(totalNet);
        document.getElementById('proj-partial-pending-net').innerText = this.formatAmount(pendingNet);
        document.getElementById('proj-partial-payment-type').innerText = 'Pago parcial';
        document.getElementById('proj-partial-payment-date').innerText = DateUtils.formatInputDate(
            getLocalISODate(),
            '-'
        );

        const pctInput = document.getElementById('proj-partial-pct');
        if (pctInput) pctInput.value = 50;

        this.updatePartialReleasePreview(project, pendingNet);

        // Bind preset buttons
        modal.querySelectorAll('.btn-pct-preset').forEach(btn => {
            btn.onclick = () => {
                const pct = Number(btn.getAttribute('data-pct'));
                if (pctInput) pctInput.value = pct;
                this.updatePartialReleasePreview(project, pendingNet);
            };
        });

        if (pctInput) {
            pctInput.oninput = () => this.updatePartialReleasePreview(project, pendingNet);
        }

        modal.classList.remove('hidden');
    }

    updatePartialReleasePreview(project, pendingNet) {
        const pctInput = document.getElementById('proj-partial-pct');
        const pct = Math.max(1, Math.min(100, Number(pctInput?.value || 50)));
        const releaseNet = (pendingNet * pct) / 100;
        const totalNet = Number(project.budgetNet || 0);
        const totalGross = Number(project.budgetGross || 0);
        const releaseGross = totalNet > 0 ? (releaseNet * (totalGross / totalNet)) : releaseNet;

        const previewNet = document.getElementById('proj-partial-preview-net');
        const previewGross = document.getElementById('proj-partial-preview-gross');
        if (previewNet) previewNet.innerText = this.formatAmount(releaseNet);
        if (previewGross) previewGross.innerText = `(Bruto: ${this.formatAmount(releaseGross)})`;
    }

    async confirmPartialRelease() {
        const id = this.selectedPartialProjectId;
        const project = this.projects.find(p => String(p.id) === String(id));
        if (!project) return;

        const totalNet = Number(project.budgetNet || 0);
        const totalGross = Number(project.budgetGross || 0);
        let sumPartialNet = 0;
        if (Array.isArray(project.partialReleases)) {
            project.partialReleases.forEach(r => { sumPartialNet += Number(r.netAmount || 0); });
        }
        const pendingNet = Math.max(0, totalNet - sumPartialNet);

        const pctInput = document.getElementById('proj-partial-pct');
        const pct = Math.max(1, Math.min(100, Number(pctInput?.value || 50)));
        const releaseNet = (pendingNet * pct) / 100;
        const releaseGross = totalNet > 0 ? (releaseNet * (totalGross / totalNet)) : releaseNet;

        const dateStr = getLocalISODate();
        const owner=this.app.auth?.readyUserId, fingerprint=JSON.stringify(project);
        const receipt=await requestFinancialReceipt(this.app,{title:'Confirmar cobro parcial',description:`${project.client} · ${project.project} · ${pct}% del pendiente`,amountUsd:releaseNet,date:dateStr});
        if(!receipt)return;
        if(owner!==this.app.auth?.readyUserId || JSON.stringify(this.projects.find(p=>String(p.id)===String(id)))!==fingerprint) {
            this.app.showToast?.('El proyecto o la sesión cambió. Revisá el cobro antes de reintentar.');return;
        }
        const currentProject=this.projects.find(p=>String(p.id)===String(id));
        if (!Array.isArray(currentProject.partialReleases)) currentProject.partialReleases = [];

        currentProject.partialReleases.push({
            id: Date.now(),
            date: dateStr,
            percent: pct,
            grossAmount: releaseGross,
            netAmount: releaseNet,
            receipt
        });

        this.saveData();
        document.getElementById('projects-partial-release-modal')?.classList.add('hidden');
        if (this.app.finanzas) this.app.finanzas.render();
        this.render();
        this.app.showToast?.(
            `Liberación parcial de ${this.formatAmount(releaseNet)} registrada.`,
            { tone: 'success' }
        );
    }

    openDetailsModal(id) {
        const p = this.projects.find(item => String(item.id) === String(id)) || this.history.find(item => String(item.id) === String(id));
        if (!p) return;

        const modal = document.getElementById('projects-details-modal');
        if (!modal) return;

        document.getElementById('proj-details-title').innerText = `${p.client} - ${p.project}`;
        document.getElementById('proj-details-subtitle').innerText = 'Detalles completos, tiempos y origen del proyecto';

        const now = new Date();
        let initialMs = p.timeSpent || 0;
        if (p.timerStart) {
            initialMs += (now - new Date(p.timerStart));
        }
        const initialSecs = Math.floor(initialMs / 1000);
        const h = Math.floor(initialSecs / 3600);
        const m = Math.floor((initialSecs % 3600) / 60);
        const s = initialSecs % 60;
        const formattedTime = `${h}h ${String(m).padStart(2, '0')}m ${String(s).padStart(2, '0')}s`;

        let rateText = '--/h';
        const totalHours = initialMs / (3600 * 1000);
        if (totalHours > 0) {
            const rate = (p.budgetNet || 0) / totalHours;
            rateText = `${this.formatAmount(rate)}/h`;
        }

        const clientSourceLabels = {
            workana: '🎯 Workana',
            linkedin: '🎯 LinkedIn',
            direct: '🎯 Contacto Directo / Recomendación',
            social: '🎯 Redes Sociales / Web',
            other: '🎯 Otro'
        };
        const sourceLabels = {
            workana: '💼 Workana (Plataforma)',
            external: '💼 Directo / Por afuera'
        };

        const clientSourceText = clientSourceLabels[p.clientSource || (p.source === 'external' ? 'direct' : 'workana')] || p.clientSource;
        const sourceText = sourceLabels[p.source || 'workana'] || p.source;

        let partialsHTML = '';
        if (Array.isArray(p.partialReleases) && p.partialReleases.length > 0) {
            partialsHTML = `
                <div style="background: rgba(16, 185, 129, 0.08); border: 1px solid rgba(16, 185, 129, 0.25); padding: 10px; border-radius: 8px;">
                    <strong style="color: var(--status-green); font-size: 0.85rem; display: block; margin-bottom: 6px;">Historial de Liberaciones Parciales:</strong>
                    ${p.partialReleases.map(r => `
                        <div style="display: flex; justify-content: space-between; font-size: 0.8rem; color: var(--text-secondary); margin-bottom: 3px;">
                            <span>${r.date} (${r.percent}%):</span>
                            <strong style="color: var(--text-primary);">${this.formatAmount(r.netAmount)}</strong>
                        </div>
                    `).join('')}
                </div>`;
        }

        const body = document.getElementById('proj-details-body');
        if (body) {
            body.innerHTML = `
                <div style="display: flex; flex-direction: column; gap: 8px; font-size: 0.88rem;">
                    <div style="display:flex; justify-content:space-between; border-bottom: 1px solid var(--surface-border); padding-bottom: 6px;">
                        <span style="color:var(--text-secondary);">Origen del Cliente:</span>
                        <strong>${clientSourceText}</strong>
                    </div>
                    <div style="display:flex; justify-content:space-between; border-bottom: 1px solid var(--surface-border); padding-bottom: 6px;">
                        <span style="color:var(--text-secondary);">Vía de Trabajo / Cobro:</span>
                        <strong>${sourceText}</strong>
                    </div>
                    <div style="display:flex; justify-content:space-between; border-bottom: 1px solid var(--surface-border); padding-bottom: 6px;">
                        <span style="color:var(--text-secondary);">Tiempo Dedicado:</span>
                        <strong>${formattedTime}</strong>
                    </div>
                    <div style="display:flex; justify-content:space-between; border-bottom: 1px solid var(--surface-border); padding-bottom: 6px;">
                        <span style="color:var(--text-secondary);">Valor Hora Estimado:</span>
                        <strong>${rateText}</strong>
                    </div>
                    <div style="display:flex; justify-content:space-between; border-bottom: 1px solid var(--surface-border); padding-bottom: 6px;">
                        <span style="color:var(--text-secondary);">Fecha de Aceptación:</span>
                        <strong>${this.formatDate(p.accepted)}</strong>
                    </div>
                    <div style="display:flex; justify-content:space-between; border-bottom: 1px solid var(--surface-border); padding-bottom: 6px;">
                        <span style="color:var(--text-secondary);">Fecha Límite:</span>
                        <strong>${this.formatDate(p.deadline)}</strong>
                    </div>
                    ${partialsHTML}
                </div>`;
        }

        modal.classList.remove('hidden');
    }

    openStatusNoteModal(id) {
        this.editingStatusNoteProjectId = id;
        const p = this.projects.find(proj => String(proj.id) === String(id));
        const modal = document.getElementById('projects-status-note-modal');
        const input = document.getElementById('proj-status-note-input');
        if (modal && p) {
            if (input) input.value = p.statusNote || '';
            modal.classList.remove('hidden');
        }
    }

    setStatusNote(id, note) {
        const p = this.projects.find(proj => String(proj.id) === String(id));
        if (p) {
            p.statusNote = note;
            this.saveData();
            this.render();
            if (this.app.auth) {
                this.app.auth.syncToCloud(false).catch(() => {});
            }
        }
    }

    async requestChanges(id) {
        const p = this.projects.find(proj => String(proj.id) === String(id));
        if (!p) return;
        const confirmed = await this.app.confirmAction({
            title: 'Registrar solicitud de cambios',
            message: `El plazo de 15 días de "${p.project}" se pausará hasta que vuelvas a entregar el trabajo.`,
            tone: 'warning',
            confirmLabel: 'Registrar cambios'
        });
        if (confirmed) {
            p.isDelivered = false;
            p.hasChangesRequested = true;
            p.changesRequestedAt = new Date().toISOString();
            this.saveData();
            this.render();
            if (this.app.auth) {
                this.app.auth.syncToCloud(false).catch(() => {});
            }
        }
    }

    async reDeliverWork(id) {
        const p = this.projects.find(proj => String(proj.id) === String(id));
        if (!p) return;
        const confirmed = await this.app.confirmAction({
            title: 'Reentregar trabajo',
            message: `Se actualizará la fecha de entrega de "${p.project}" y se reiniciará el plazo de 15 días.`,
            tone: 'warning',
            confirmLabel: 'Reentregar'
        });
        if (confirmed) {
            p.isDelivered = true;
            p.hasChangesRequested = false;
            p.deliveredAt = new Date().toISOString();
            this.saveData();
            this.render();
            if (this.app.auth) {
                this.app.auth.syncToCloud(false).catch(() => {});
            }
        }
    }

    resetPastForm() {
        document.getElementById('proj-pastClient').value = '';
        document.getElementById('proj-pastProject').value = '';
        document.getElementById('proj-pastDate').value = '';
        document.getElementById('proj-pastHours').value = '';
        document.getElementById('proj-pastGross').value = '';
        document.getElementById('proj-pastNet').value = '';
    }

    renderSubscription() {
        const subNameEl = document.getElementById('sub-plan-name');
        const startDateEl = document.getElementById('sub-start-date');
        const endDateEl = document.getElementById('sub-end-date');
        const costValEl = document.getElementById('sub-cost-val');
        const daysCountEl = document.getElementById('sub-days-count');
        const badgeEl = document.getElementById('sub-badge');
        const cardEl = document.getElementById('workana-subscription-card');

        if (!subNameEl || !startDateEl || !endDateEl || !costValEl || !daysCountEl || !badgeEl || !cardEl) return;

        const titleEl = cardEl.querySelector('.card-header h3');
        const editButton = document.getElementById('btn-edit-sub');
        const sub = normalizeProjectSubscription(this.subscription);

        if (!sub) {
            this.subscription = null;
            if (titleEl) {
                titleEl.textContent = 'Suscripción de plataforma';
                titleEl.style.color = 'var(--text-primary)';
            }
            subNameEl.textContent = 'Sin configurar';
            startDateEl.textContent = '—';
            endDateEl.textContent = '—';
            costValEl.textContent = '—';
            daysCountEl.textContent = '—';
            daysCountEl.style.color = 'var(--text-secondary)';
            badgeEl.textContent = 'Opcional';
            badgeEl.className = 'badge';
            cardEl.style.borderColor = '';
            if (editButton) {
                editButton.innerHTML = '<i class="ph ph-gear"></i> Configurar suscripción';
            }
            this.app.notificationsCenter?.updateBadge();
            return;
        }

        if (titleEl) {
            titleEl.textContent = 'Plan Workana';
            titleEl.style.color = 'var(--text-primary)';
        }
        if (editButton) {
            editButton.innerHTML = '<i class="ph ph-gear"></i> Ajustar suscripción';
        }
        this.subscription = sub;
        const start = new Date(sub.startDate + 'T12:00:00');
        const expiry = new Date(start);
        expiry.setMonth(expiry.getMonth() + parseInt(sub.cycle));

        const today = new Date();
        today.setHours(0,0,0,0);
        const expiryDay = new Date(expiry);
        expiryDay.setHours(0,0,0,0);

        const diffTime = expiryDay - today;
        const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));

        subNameEl.textContent = `Plan ${sub.plan} (${sub.cycle} ${sub.cycle == 1 ? 'mes' : 'meses'})`;
        startDateEl.textContent = start.toLocaleDateString('es-AR');
        endDateEl.textContent = expiry.toLocaleDateString('es-AR');
        costValEl.textContent = this.formatAmount(sub.cost);
        daysCountEl.textContent = diffDays;

        // Reset class and styling
        badgeEl.className = 'badge';
        cardEl.style.borderColor = '';

        if (diffDays > 15) {
            badgeEl.textContent = 'Activa';
            badgeEl.className = 'badge green';
            daysCountEl.style.color = 'var(--status-green)';
            cardEl.style.borderColor = 'var(--status-green)';
        } else if (diffDays > 7) {
            badgeEl.textContent = 'Por vencer';
            badgeEl.className = 'badge yellow';
            daysCountEl.style.color = 'var(--status-yellow)';
            cardEl.style.borderColor = 'var(--status-yellow)';
        } else if (diffDays > 2) {
            badgeEl.textContent = 'Vence pronto';
            badgeEl.className = 'badge orange';
            daysCountEl.style.color = 'var(--status-orange)';
            cardEl.style.borderColor = 'var(--status-orange)';
        } else {
            badgeEl.textContent = diffDays < 0 ? 'Vencida' : 'Crítico';
            badgeEl.className = 'badge red';
            daysCountEl.style.color = 'var(--status-red)';
            cardEl.style.borderColor = 'var(--status-red)';
        }
        this.app.notificationsCenter?.updateBadge();
    }

    render() {
        this.renderSubscription();
        this.renderProjectTemplateControls();
        const list = document.getElementById('projectsList');
        const activeCount = document.getElementById('activeCount');
        if (!list || !activeCount) return;

        list.innerHTML = '';
        activeCount.innerText = this.projects.length;

        // 1. Calcular Finanzas del Dashboard con Liberaciones Parciales
        let activeNetSum = 0;
        this.projects.forEach(p => {
            let sumPartials = 0;
            if (Array.isArray(p.partialReleases)) {
                p.partialReleases.forEach(r => { sumPartials += Number(r.netAmount || 0); });
            }
            activeNetSum += Math.max(0, Number(p.budgetNet || 0) - sumPartials);
        });
        document.getElementById('activeUSD').innerText = this.formatAmount(activeNetSum);

        const now = new Date();
        const currYear = now.getFullYear();
        const currMonthKey = getMovementMonthKey(now);

        const incomeMovements=this.getIncomeMovements();
        document.getElementById('monthUSD').innerText = this.formatHistoricalIncome(incomeMovements.filter(m=>getMovementMonthKey(m.date)===currMonthKey));
        document.getElementById('yearUSD').innerText = this.formatHistoricalIncome(incomeMovements.filter(m=>parseDateLocal(m.date)?.getFullYear()===currYear));
        document.getElementById('totalUSD').innerText = this.formatHistoricalIncome(incomeMovements);
        const valuationNote = document.getElementById('projects-valuation-note');
        if (valuationNote) valuationNote.textContent = financeValuationMode(localStorage.getItem('finance_valuation_mode')) === 'current'
            ? 'Mes, Año e Histórico se convierten automáticamente al cambio de referencia actual, igual que Finanzas. Los cobros antiguos sin moneda original usan su equivalente USD guardado. Podés elegir el cambio de cada cobro desde Finanzas → Cotización. Activos muestra lo pendiente al cambio actual.'
            : 'Mes, Año e Histórico usan el cambio guardado de cada cobro. Si falta una cotización antigua, se indica el equivalente USD guardado. Para verlos sin completar cotizaciones, elegí Actual · automática desde Finanzas. Activos muestra lo pendiente al cambio actual.';

        if (this.projects.length === 0) {
            list.innerHTML = '<p style="color:var(--text-secondary); text-align:center; padding: 25px;">No hay proyectos activos.</p>';
            return;
        }

        // 2. Renderizado de Tarjetas Ultra-Compactas
        this.projects.forEach(p => {
            const deadline = new Date(p.deadline);
            let remainingMs = deadline - now;
            let totalMs = deadline - new Date(p.accepted);

            let progress = ((totalMs - remainingMs) / totalMs) * 100;
            progress = Math.max(0, Math.min(100, progress));

            let colorVar = "var(--status-green)";
            let countdownText = "";

            if (p.isArbitration) {
                progress = 100;
                colorVar = "var(--status-red)";
                countdownText = "⚠️ ARBITRAJE";
            } else if (p.hasChangesRequested) {
                progress = 100;
                colorVar = "var(--status-orange)";
                countdownText = "⚠️ CAMBIOS";
            } else if (p.isDelivered) {
                if (!p.deliveredAt) p.deliveredAt = now.toISOString();
                const del = new Date(p.deliveredAt);
                const isOver300 = (p.budgetGross || 0) >= 300;

                if (isOver300) {
                    progress = 100;
                    colorVar = "var(--text-link)";
                    countdownText = "🔒 MANUAL (> $300)";
                } else {
                    const releaseDate = new Date(del.getTime() + 15 * 24 * 60 * 60 * 1000);
                    const relRemainingMs = releaseDate - now;
                    const relTotalMs = 15 * 24 * 60 * 60 * 1000;

                    progress = ((relTotalMs - relRemainingMs) / relTotalMs) * 100;
                    progress = Math.max(0, Math.min(100, progress));

                    if (relRemainingMs <= 0) {
                        countdownText = "LISTO PARA LIBERAR";
                        colorVar = "var(--status-green)";
                        progress = 100;
                    } else {
                        const d = Math.floor(relRemainingMs / 86400000);
                        const h = Math.floor((relRemainingMs % 86400000) / 3600000);
                        countdownText = `Fondos en ${d}d ${h}h`;

                        const remPct = (relRemainingMs / relTotalMs) * 100;
                        if (remPct <= 10) colorVar = "var(--status-green)";
                        else if (remPct <= 50) colorVar = "var(--status-orange)";
                        else colorVar = "var(--status-yellow)";
                    }
                }
            } else {
                if (remainingMs <= 0) {
                    countdownText = "ENTREGA DEMORADA";
                    colorVar = "var(--status-red)";
                } else {
                    const d = Math.floor(remainingMs / 86400000);
                    const h = Math.floor((remainingMs % 86400000) / 3600000);
                    countdownText = `Faltan ${d}d ${h}h`;

                    const remPct = (remainingMs / totalMs) * 100;
                    if (remPct <= 10) colorVar = "var(--status-red)";
                    else if (remPct <= 30) colorVar = "var(--status-orange)";
                    else if (remPct <= 50) colorVar = "var(--status-yellow)";
                }
            }

            // Cálculos de liberaciones parciales existentes
            let sumPartialNet = 0;
            let sumPartialGross = 0;
            if (Array.isArray(p.partialReleases) && p.partialReleases.length > 0) {
                p.partialReleases.forEach(r => {
                    sumPartialNet += Number(r.netAmount || 0);
                    sumPartialGross += Number(r.grossAmount || 0);
                });
            }
            // Each release is a percentage of the remaining balance, so those
            // percentages cannot be added (50% + 50% of the remainder = 75%).
            const partialPctTotal = Number(p.budgetNet) > 0
                ? Number(Math.min(100, sumPartialNet / Number(p.budgetNet) * 100).toFixed(2))
                : 0;
            const pendingNet = Math.max(0, Number(p.budgetNet || 0) - sumPartialNet);

            const safeClient = escapeHtml(p.client || '');
            const safeProjectName = escapeHtml(p.project || '');
            const safeStatusNote = escapeHtml(
                p.statusNote || '+ Asignar estado (ej: Esperando credenciales)'
            );
            const safeCountdownText = escapeHtml(countdownText);

            let partialReleaseHTML = '';
            if (sumPartialNet > 0) {
                partialReleaseHTML = `
                    <div class="partial-release-badge">
                        <span style="color: var(--status-green); font-weight: 600;">💰 Liberado: ${this.formatAmount(sumPartialNet)} (${partialPctTotal}%)</span>
                        <span style="color: var(--status-yellow); font-size: 0.8rem;">Pendiente: ${this.formatAmount(pendingNet)}</span>
                    </div>`;
            }

            const isRunning = p.timerStart !== null;
            const btnTimerIcon = p.isArbitration ? '🔒' : (isRunning ? '⏸️' : '▶️');
            const btnTimerBg = p.isArbitration ? 'var(--surface-subtle)' : (isRunning ? 'var(--status-red)' : 'var(--primary-color)');
            const btnTimerColor = p.isArbitration ? 'var(--text-secondary)' : 'var(--text-on-accent)';
            const timerButtonLabel = p.isArbitration
                ? 'Temporizador bloqueado durante el arbitraje'
                : (isRunning ? 'Pausar temporizador' : 'Iniciar temporizador');

            const card = document.createElement('div');
            card.className = 'card';
            card.setAttribute('data-project-id', p.id);
            card.style.background = p.isDelivered ? 'rgba(16, 185, 129, 0.05)' : 'var(--surface-color)';
            card.style.borderColor = colorVar;

            card.innerHTML = `
                <div class="project-state-line" aria-label="Estado del proyecto">
                    <span class="project-state-chip ${!p.isDelivered ? 'is-current' : 'is-done'}"><i class="ph ${p.isDelivered ? 'ph-check' : 'ph-circle-half'}" aria-hidden="true"></i> ${p.isArbitration ? 'En arbitraje' : 'En curso'}</span>
                    <i class="ph ph-arrow-right" aria-hidden="true"></i>
                    <span class="project-state-chip ${p.isDelivered ? 'is-done is-current' : ''}"><i class="ph ${p.isDelivered ? 'ph-check-circle' : 'ph-circle'}" aria-hidden="true"></i> ${p.isDelivered ? 'Entregado' : 'Entrega pendiente'}</span>
                </div>
                <div class="project-card-header" style="margin-bottom: 0.5rem; display:flex; justify-content:space-between; align-items:flex-start;">
                    <div class="project-card-info" style="min-width:0; flex:1;">
                        <h3 class="project-client" style="color:var(--text-primary); font-size:1.15rem; margin:0; font-weight:700; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">
                            ${safeClient}
                        </h3>
                        <p class="project-name" style="color:var(--text-secondary); font-size:0.85rem; margin: 2px 0 6px 0; font-weight: 500; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">${safeProjectName}</p>
                    </div>
                    <div class="countdown-badge-wrapper" style="flex-shrink:0; margin-left:10px;">
                        <div class="countdown-badge" style="background: var(--surface-inset); border: 1.5px solid ${colorVar}; color: ${colorVar}; padding: 4px 10px; border-radius: 10px; font-weight: 800; font-size: 0.95rem; font-variant-numeric: tabular-nums;">
                            ${safeCountdownText}
                        </div>
                    </div>
                </div>

                <p class="project-exact-deadline">${p.isArbitration ? 'Plazo original (en arbitraje)' : p.isDelivered ? 'Plazo original de entrega' : 'Entrega'}: <strong>${escapeHtml(formatProjectDeadline(p.deadline))}</strong></p>
                <div class="pulse-bar" style="margin-bottom: 0.6rem;">
                    <div class="pulse-progress" style="width:${progress}%; background:${colorVar}"></div>
                </div>

                <div style="margin-bottom: 0.6rem;">
                    <span data-usage-control="project-status" class="project-status-pill ${!p.statusNote ? 'empty-status' : ''}" title="Haz clic para cambiar el estado de seguimiento" style="display: inline-flex; align-items: center; gap: 6px; padding: 4px 10px; border-radius: 16px; font-size: 0.8rem; font-weight: 600; cursor: pointer; width: 100%; box-sizing: border-box;">
                        <i class="ph ph-push-pin"></i> 
                        <span class="status-note-text" style="white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">${safeStatusNote}</span>
                    </span>
                </div>

                ${partialReleaseHTML}

                <div class="finance-block" style="display: flex; justify-content: space-between; align-items: center; background: var(--surface-inset); border: 1px solid var(--surface-border); padding: 6px 10px; border-radius: 8px; margin-bottom: 0.6rem;">
                    <span class="gross-amount" style="font-size: 0.78rem; color: var(--text-secondary);">Bruto: ${this.formatAmount(p.budgetGross || 0)}</span>
                    <strong class="net-amount" style="font-size: 0.9rem; color: var(--status-green);">Neto Pendiente: ${this.formatAmount(pendingNet)}</strong>
                </div>

                <div class="save-feedback-slot" data-save-feedback></div>
                <div class="project-actions-compact-row">
                    <button class="btn btn-timer project-btn-icon" data-tooltip="${timerButtonLabel}" aria-label="${timerButtonLabel}" style="background:${btnTimerBg}; color:${btnTimerColor}; border:none;">
                        ${btnTimerIcon}
                    </button>
                    <button class="btn btn-secondary btn-plan project-plan-view-button" data-tooltip="Ver plan del proyecto" aria-label="Ver plan del proyecto">
                        <i class="ph ph-clipboard-text"></i>
                        <span>Ver plan</span>
                    </button>
                    <button class="btn btn-secondary btn-manage project-btn-icon" data-tooltip="Gestionar Proyecto (Editar / Fases)" aria-label="Gestionar Proyecto">
                        <i class="ph ph-gear"></i>
                    </button>
                    ${p.isArbitration ? `
                        <button class="btn btn-primary btn-resolve" style="margin:0; background: var(--status-red); color: white; padding: 0 14px; height: 38px; font-size: 0.85rem;" data-tooltip="Resolver Arbitraje" aria-label="Resolver Arbitraje"><i class="ph ph-scales"></i> Resolver</button>
                    ` : (p.hasChangesRequested ? `
                        <button class="btn btn-primary btn-redeliver" style="margin:0; background: var(--status-green); color: white; padding: 0 14px; height: 38px; font-size: 0.85rem;" data-tooltip="Reentregar Trabajo" aria-label="Reentregar Trabajo"><i class="ph ph-arrow-clockwise"></i> Reentregar</button>
                    ` : (!p.isDelivered ? `
                        <button class="btn btn-primary btn-deliver" style="margin:0; background: var(--status-green); color: white; padding: 0 14px; height: 38px; font-size: 0.85rem; display: inline-flex; align-items: center; gap: 4px;" data-tooltip="Marcar como Entregado" aria-label="Marcar como Entregado"><i class="ph ph-check"></i> Entregado</button>
                    ` : `
                        <button class="btn btn-primary btn-confirm" style="margin:0; background: var(--status-green); color: white; padding: 0 14px; height: 38px; font-size: 0.85rem;" data-tooltip="Confirmar Pago y Finalizar" aria-label="Confirmar Pago"><i class="ph ph-coins"></i> Confirmar Pago</button>
                    `)) }

                    <div class="dropdown-menu-container">
                        <button class="btn btn-secondary btn-options project-btn-icon" data-tooltip="Más opciones" aria-label="Más opciones">
                            <i class="ph ph-dots-three-vertical"></i>
                        </button>
                        <div class="dropdown-menu-content hidden">
                            <button class="dropdown-menu-item btn-partial-release">
                                <i class="ph ph-hand-coins" style="color: var(--status-green);"></i> Liberar Parcialmente
                            </button>
                            <button class="dropdown-menu-item btn-show-details">
                                <i class="ph ph-info" style="color: var(--primary-color);"></i> Ver Detalles & Tiempos
                            </button>
                            <button class="dropdown-menu-item btn-history-delete" style="color: var(--status-red);">
                                <i class="ph ph-trash"></i> Eliminar Proyecto
                            </button>
                        </div>
                    </div>
                </div>
            `;

            const maintenance=this.app.work?.retainers?.projectSection(String(p.id));
            if(maintenance)card.insertAdjacentHTML('beforeend',maintenance);
            // Event Listeners
            card.querySelector('.btn-timer')?.addEventListener('click', (e) => {
                this.toggleTimer(p.id, e);
            });
            card.querySelector('.project-status-pill')?.addEventListener('click', () => {
                this.openStatusNoteModal(p.id);
            });
            card.querySelector('.btn-plan')?.addEventListener('click', () => {
                this.openPlanModal(p.id);
            });
            card.querySelector('.btn-manage')?.addEventListener('click', () => {
                this.openEditModal(p.id);
            });

            // Toggle Dropdown Menu
            const btnOptions = card.querySelector('.btn-options');
            const dropdownContent = card.querySelector('.dropdown-menu-content');
            if (btnOptions && dropdownContent) {
                btnOptions.addEventListener('click', (e) => {
                    e.stopPropagation();
                    document.querySelectorAll('.dropdown-menu-content').forEach(el => {
                        if (el !== dropdownContent) el.classList.add('hidden');
                    });
                    dropdownContent.classList.toggle('hidden');
                });
            }

            card.querySelector('.btn-partial-release')?.addEventListener('click', (e) => {
                e.stopPropagation();
                dropdownContent?.classList.add('hidden');
                this.openPartialReleaseModal(p.id);
            });
            card.querySelector('.btn-show-details')?.addEventListener('click', (e) => {
                e.stopPropagation();
                dropdownContent?.classList.add('hidden');
                this.openDetailsModal(p.id);
            });
            card.querySelector('.btn-history-delete')?.addEventListener('click', (e) => {
                e.stopPropagation();
                dropdownContent?.classList.add('hidden');
                this.deleteActiveProject(p.id);
            });

            if (p.isArbitration) {
                card.querySelector('.btn-resolve')?.addEventListener('click', () => {
                    this.openResolveArbitrationModal(p.id);
                });
            } else if (p.hasChangesRequested) {
                card.querySelector('.btn-redeliver')?.addEventListener('click', () => {
                    this.reDeliverWork(p.id);
                });
            } else if (!p.isDelivered) {
                card.querySelector('.btn-deliver')?.addEventListener('click', () => {
                    this.markAsDelivered(p.id);
                });
            } else {
                card.querySelector('.btn-confirm')?.addEventListener('click', () => {
                    this.confirmPayment(p.id);
                });
            }

            list.appendChild(card);
        });

        this.app.visual?.restore();
        // Close dropdowns on outside click
        document.addEventListener('click', () => {
            document.querySelectorAll('.dropdown-menu-content').forEach(el => el.classList.add('hidden'));
        }, { once: true });
    }

    async deleteActiveProject(id) {
        const project = this.projects.find(item => String(item.id) === String(id));
        if (!project) return;
        const confirmed = await this.app.confirmAction({
            title: `Eliminar proyecto "${project.project}"`,
            message: 'Se eliminarán su información, tareas y seguimiento activo. Esta acción no se puede deshacer.',
            tone: 'danger',
            confirmLabel: 'Eliminar proyecto',
            closeOnBackdrop: false
        });
        if (confirmed) {
            const idStr = String(id);
            this.projects = this.projects.filter(p => String(p.id) !== idStr);
            this.saveData();
            this.render();
            this.app.auth?.syncToCloud(false).catch(() => {});
        }
    }

    toggleTimer(id, event) {
        if (event) event.stopPropagation();

        const now = new Date();
        const p = this.projects.find(proj => proj.id == id);
        if (!p) return;

        if (p.isArbitration) {
            void this.app.showMessage({
                title: 'Temporizador bloqueado',
                message: 'No se puede iniciar el temporizador mientras el proyecto está en arbitraje.',
                tone: 'warning'
            });
            return;
        }

        if (p.timerStart) {
            // Pausar timer
            const elapsed = now - new Date(p.timerStart);
            p.timeSpent = (p.timeSpent || 0) + elapsed;
            p.timerStart = null;
        } else {
            // Iniciar timer (Pausar todos los demás activos)
            this.projects.forEach(other => {
                if (other.timerStart && other.id !== p.id) {
                    const elapsed = now - new Date(other.timerStart);
                    other.timeSpent = (other.timeSpent || 0) + elapsed;
                    other.timerStart = null;
                }
            });
            p.timerStart = now.toISOString();
        }

        this.saveData();
        this.render();
    }

    getCurrentPlanProject() {
        if (this.currentProjectId === null || this.currentProjectId === undefined) {
            return null;
        }
        return this.projects.find(
            project => String(project.id) === String(this.currentProjectId)
        ) || this.history.find(
            project => String(project.id) === String(this.currentProjectId)
        ) || null;
    }

    populatePlanModal(project) {
        const summary = String(project?.summary || '').trim();
        const phases = String(project?.phases || '').trim();
        const summaryInput = document.getElementById('proj-summary-textarea');
        const phasesInput = document.getElementById('proj-phases-textarea');
        const summaryView = document.getElementById('proj-plan-summary-view');
        const phasesView = document.getElementById('proj-plan-phases-view');

        if (summaryInput) summaryInput.value = summary;
        if (phasesInput) phasesInput.value = phases;
        if (summaryView) {
            summaryView.textContent = summary || 'Todavía no hay un resumen cargado para este proyecto.';
            summaryView.classList.toggle('is-empty', !summary);
        }
        if (phasesView) {
            phasesView.textContent = phases || 'Todavía no hay fases cargadas para este proyecto.';
            phasesView.classList.toggle('is-empty', !phases);
        }
    }

    setPlanModalTab(tab) {
        const nextTab = tab === 'phases' ? 'phases' : 'summary';
        this.activePlanTab = nextTab;
        ['summary', 'phases'].forEach(tabName => {
            const button = document.getElementById(`proj-plan-tab-${tabName}`);
            const panel = document.getElementById(`proj-plan-panel-${tabName}`);
            const isActive = tabName === nextTab;
            button?.classList.toggle('active', isActive);
            button?.setAttribute('aria-selected', String(isActive));
            button?.setAttribute('tabindex', isActive ? '0' : '-1');
            panel?.classList.toggle('hidden', !isActive);
        });
    }

    setPlanModalMode(mode) {
        const isEditing = mode === 'edit';
        document.getElementById('proj-plan-viewer')?.classList.toggle('hidden', isEditing);
        document.getElementById('proj-plan-editor')?.classList.toggle('hidden', !isEditing);
        document.getElementById('proj-plan-edit-actions')?.classList.toggle('hidden', !isEditing);
        document.getElementById('proj-plan-modal-edit')?.classList.toggle('hidden', isEditing);

        if (isEditing) {
            requestAnimationFrame(() => {
                document.getElementById('proj-summary-textarea')?.focus();
            });
        } else {
            this.setPlanModalTab(this.activePlanTab);
        }
    }

    closePlanModal() {
        document.getElementById('projects-plan-modal')?.classList.add('hidden');
        const returnFocus = this.planModalReturnFocus;
        const projectId = this.currentProjectId;
        const fallbackFocus = document.querySelector(
            `.card[data-project-id="${CSS.escape(String(projectId ?? ''))}"] .btn-plan`
        );
        this.planModalReturnFocus = null;
        this.currentProjectId = null;
        setTimeout(() => {
            const target = returnFocus?.isConnected ? returnFocus : fallbackFocus;
            target?.focus?.();
        }, 0);
    }

    openPlanModal(id) {
        const project = this.projects.find(
            item => String(item.id) === String(id)
        ) || this.history.find(
            item => String(item.id) === String(id)
        );
        if (!project) return;

        this.currentProjectId = id;
        this.planModalReturnFocus = document.activeElement;
        const titleEl = document.getElementById('proj-plan-modal-title');
        if (titleEl) {
            titleEl.textContent = project.client
                ? `${project.client}: ${project.project}`
                : project.project;
        }

        this.populatePlanModal(project);
        this.activePlanTab = 'summary';
        this.setPlanModalMode('view');
        this.setPlanModalTab('summary');

        const modal = document.getElementById('projects-plan-modal');
        modal?.classList.remove('hidden');
        requestAnimationFrame(() => {
            document.getElementById('proj-plan-tab-summary')?.focus();
        });
    }



    openEditModal(id) {
        this.currentProjectId = id;
        const p = this.projects.find(proj => String(proj.id) === String(id));
        const modal = document.getElementById('projects-edit-modal');
        if (modal && p) {
            let deadlineStr = '';
            if (p.deadline) {
                const date = new Date(p.deadline);
                const year = date.getFullYear();
                const month = String(date.getMonth() + 1).padStart(2, '0');
                const day = String(date.getDate()).padStart(2, '0');
                const hours = String(date.getHours()).padStart(2, '0');
                const minutes = String(date.getMinutes()).padStart(2, '0');
                deadlineStr = `${year}-${month}-${day}T${hours}:${minutes}`;
            } else {
                const date = new Date();
                const year = date.getFullYear();
                const month = String(date.getMonth() + 1).padStart(2, '0');
                const day = String(date.getDate()).padStart(2, '0');
                const hours = String(date.getHours()).padStart(2, '0');
                const minutes = String(date.getMinutes()).padStart(2, '0');
                deadlineStr = `${year}-${month}-${day}T${hours}:${minutes}`;
            }
            document.getElementById('proj-edit-deadline').value = deadlineStr;
            const editClientSourceSelect = document.getElementById('proj-edit-clientSource');
            if (editClientSourceSelect) editClientSourceSelect.value = p.clientSource || p.source || 'workana';
            const editSourceSelect = document.getElementById('proj-edit-source');
            if (editSourceSelect) editSourceSelect.value = p.source || 'workana';
            document.getElementById('proj-extraBudget').value = 0;
            
            // Calcular horas y minutos acumulados actuales
            const totalSecs = Math.floor((p.timeSpent || 0) / 1000);
            const totalMins = Math.floor(totalSecs / 60);
            const hrs = Math.floor(totalMins / 60);
            const mins = totalMins % 60;
            
            document.getElementById('proj-manualHours').value = hrs;
            document.getElementById('proj-manualMinutes').value = mins;
            
            const isArbitrationCheckbox = document.getElementById('proj-isArbitration');
            if (isArbitrationCheckbox) {
                isArbitrationCheckbox.checked = !!p.isArbitration;
                const visual = document.getElementById('proj-isArbitration-visual');
                if (visual) {
                    visual.innerHTML = isArbitrationCheckbox.checked ? '✓' : '';
                    visual.style.background = isArbitrationCheckbox.checked ? 'var(--status-red)' : 'transparent';
                }
            }
            
            modal.classList.remove('hidden');
        }
    }

    markAsDelivered(id) {
        const p = this.projects.find(proj => proj.id == id);
        if (p) {
            // Pausar timer si está activo
            if (p.timerStart) {
                const elapsed = new Date() - new Date(p.timerStart);
                p.timeSpent = (p.timeSpent || 0) + elapsed;
                p.timerStart = null;
            }
            p.isDelivered = true;
            p.hasChangesRequested = false;
            p.deliveredAt = new Date().toISOString();
            this.saveData();
            this.render();
        }
    }

    async confirmPayment(id) {
        const pIndex = this.projects.findIndex(proj => proj.id == id);
        if (pIndex === -1) return;

        const project = this.projects[pIndex];
        const partialReleases = Array.isArray(project.partialReleases)
            ? project.partialReleases
            : [];
        const releasedNet = partialReleases.reduce(
            (sum, release) => sum + Number(release.netAmount || 0),
            0
        );
        const paymentAmount = Math.max(0, Number(project.budgetNet || 0) - releasedNet);
        const paymentDate = getLocalISODate();
        const paymentType = partialReleases.length > 0
            ? `Pago final restante (${partialReleases.length} parcial${partialReleases.length === 1 ? '' : 'es'} previa${partialReleases.length === 1 ? '' : 's'})`
            : 'Pago total';
        const owner=this.app.auth?.readyUserId, fingerprint=JSON.stringify(project);
        const receipt = paymentAmount > 0 ? await requestFinancialReceipt(this.app, {
            title: 'Confirmar pago', description:`${project.client} · ${project.project} · ${paymentType}`, amountUsd:paymentAmount, date:paymentDate
        }) : await this.app.confirmAction({
            title: 'Confirmar pago',
            message: 'Revisá el movimiento antes de finalizar el proyecto y registrarlo como ingreso.',
            tone: 'warning',
            details: [
                {
                    label: 'Proyecto',
                    value: `${project.client} - ${project.project}`
                },
                {
                    label: 'Monto',
                    value: this.formatAmount(paymentAmount)
                },
                {
                    label: 'Fecha',
                    value: DateUtils.formatInputDate(paymentDate, paymentDate)
                },
                {
                    label: 'Tipo',
                    value: paymentType
                }
            ],
            cancelLabel: 'Cancelar',
            confirmLabel: 'Confirmar pago',
            closeOnBackdrop: false
        });
        if (!receipt) return;

        const currentIndex = this.projects.findIndex(proj => proj.id == id);
        if (currentIndex === -1) return;
        const currentProject = this.projects[currentIndex];
        if(owner!==this.app.auth?.readyUserId || JSON.stringify(currentProject)!==fingerprint) {
            this.app.showToast?.('El proyecto o la sesión cambió. Revisá el cobro antes de reintentar.');return;
        }
        currentProject.deliveredDate = paymentDate;
        if (paymentAmount > 0) currentProject.paymentReceipt = receipt;

        this.history.unshift(currentProject);
        this.projects.splice(currentIndex, 1);
        this.saveData();
        this.render();
        this.app.finanzas?.render();
        this.app.auth?.syncToCloud(false).catch(() => {});
    }

    openResolveArbitrationModal(id) {
        this.currentProjectId = id;
        const p = this.projects.find(proj => String(proj.id) === String(id));
        const modal = document.getElementById('projects-resolve-arbitration-modal');
        if (modal && p) {
            document.getElementById('proj-resolve-desc').innerText = `Proyecto de ${p.client} - ${p.project}. Se recalculará el presupuesto final según el porcentaje que decida el arbitraje.`;
            document.getElementById('proj-resolve-orig-gross').innerText = this.formatAmount(p.budgetGross || 0);
            document.getElementById('proj-arbitration-pct').value = 70; // 70% por defecto
            
            modal.classList.remove('hidden');
            this.updateArbitrationPreview();
        }
    }

    updateArbitrationPreview() {
        if (!this.currentProjectId) return;
        const p = this.projects.find(proj => String(proj.id) === String(this.currentProjectId));
        if (!p) return;

        let pct = parseFloat(document.getElementById('proj-arbitration-pct').value);
        if (isNaN(pct)) pct = 0;
        if (pct < 0) pct = 0;
        if (pct > 100) pct = 100;

        const targetGross = p.budgetGross * (pct / 100);
        const targetNet = this.calculateNet(targetGross, p.feeType, p.manualPercent, p.isDelegated, p.isReceived);

        document.getElementById('proj-resolve-new-gross').innerText = this.formatAmount(targetGross);
        document.getElementById('proj-resolve-new-net').innerText = this.formatAmount(targetNet);
    }

    confirmResolveArbitration() {
        if (!this.currentProjectId) return;
        const pIndex = this.projects.findIndex(proj => String(proj.id) === String(this.currentProjectId));
        if (pIndex === -1) return;

        const p = this.projects[pIndex];
        let pct = parseFloat(document.getElementById('proj-arbitration-pct').value);
        if (isNaN(pct)) pct = 0;
        if (pct < 0) pct = 0;
        if (pct > 100) pct = 100;

        const targetGross = p.budgetGross * (pct / 100);
        const targetNet = this.calculateNet(targetGross, p.feeType, p.manualPercent, p.isDelegated, p.isReceived);

        // Guardar valores resueltos
        p.budgetGross = parseFloat(targetGross.toFixed(2));
        p.budgetNet = parseFloat(targetNet.toFixed(2));
        p.isArbitration = false;
        p.resolvedViaArbitration = true;
        p.arbitrationPercent = pct;
        p.deliveredDate = getLocalISODate();

        // Mover al historial
        this.history.unshift(p);
        this.projects.splice(pIndex, 1);

        this.saveData();
        this.render();
        this.app.finanzas?.render();

        const modal = document.getElementById('projects-resolve-arbitration-modal');
        modal?.classList.add('hidden');
        this.currentProjectId = null;
    }

    renderMonthlyHistory(filterType = 'all') {
        const list = document.getElementById('proj-monthlyHistoryList');
        if (!list) return;
        list.innerHTML = '';

        const modalTitle = document.getElementById('proj-history-modal-title');
        if (modalTitle) {
            modalTitle.textContent = filterType === 'month'
                ? 'Mes en curso'
                : (filterType === 'year' ? 'Historial del año' : 'Historial mensual');
        }

        const averages = this.calculateAverages();
        const usdAverage=value=>this.app.financialAmountsHidden?'••••••':new Intl.NumberFormat('es-AR',{style:'currency',currency:'USD'}).format(value);
        document.getElementById('proj-avgHistorical').innerText = usdAverage(averages.historical);
        document.getElementById('proj-avg6Months').innerText = usdAverage(averages.last6);
        document.getElementById('proj-avg3Months').innerText = usdAverage(averages.last3);

        const movements = this.getIncomeMovements({ includeZeroFinals: true });
        const monthsMap = groupProjectIncomeMovementsByMonth(movements);
        const currentMonthKey = getMovementMonthKey(new Date());
        const currentYear = currentMonthKey.slice(0, 4);
        const currentMonth = monthsMap[currentMonthKey] || {
            movements: [],
            totalNet: 0
        };

        const formatMonthTitle = monthKey => {
            const date = parseDateLocal(`${monthKey}-01`);
            if (!date) return monthKey;
            const title = date.toLocaleDateString('es-AR', {
                month: 'long',
                year: 'numeric'
            });
            return title.charAt(0).toUpperCase() + title.slice(1);
        };

        const formatMovementDate = value => {
            const date = parseDateLocal(value);
            return date
                ? date.toLocaleDateString('es-AR', {
                    day: '2-digit',
                    month: '2-digit',
                    year: 'numeric'
                })
                : '-';
        };

        const movementTypeLabel = movement => {
            if (movement.kind === 'partial') return `Pago parcial ${movement.percent}%`;
            if (movement.kind === 'final') return 'Pago final';
            return 'Pago total';
        };

        const createMonthCard = (monthKey, month, { isCurrent = false } = {}) => {
            const card = document.createElement('details');
            card.className = `history-month-card${isCurrent ? ' is-current' : ''}`;
            card.open = isCurrent;

            const movementItems = month.movements.length > 0
                ? month.movements.map(movement => {
                    const safeClient = escapeHtml(movement.client || '');
                    const safeProjectName = escapeHtml(movement.project || '');
                    const safeProjectId = escapeHtml(movement.projectId);
                    const safeDate = escapeHtml(formatMovementDate(movement.date));
                    const safeType = escapeHtml(movementTypeLabel(movement));
                    const reversalButton = movement.canReverse
                        ? `<button type="button" class="btn-delete-history-project icon-btn icon-btn-sm is-danger" data-id="${safeProjectId}" data-tooltip="Desconfirmar pago" aria-label="Desconfirmar pago de ${safeProjectName}"><i class="ph ph-arrow-counter-clockwise" aria-hidden="true"></i></button>`
                        : '<span class="history-payment-kind-badge">Registrado</span>';
                    return `
                        <div class="history-project-item" data-history-project-id="${safeProjectId}">
                            <div class="history-project-info">
                                <span class="history-project-title">${safeClient} - ${safeProjectName}</span>
                                <span class="history-project-date">${safeType} · ${safeDate}</span>
                            </div>
                            <div class="history-project-actions">
                                <span class="history-project-net">+ ${this.formatHistoricalIncome([movement])}</span>
                                ${reversalButton}
                            </div>
                        </div>
                    `;
                }).join('')
                : '<p class="history-month-empty">Todavía no hay cobros registrados en este mes.</p>';

            card.innerHTML = `
                <summary class="history-month-header">
                    <span class="history-month-title-group">
                        <strong>${escapeHtml(formatMonthTitle(monthKey))}</strong>
                        ${isCurrent ? '<span class="badge yellow">En curso</span>' : ''}
                    </span>
                    <span class="history-month-total">
                        <strong>+ ${this.formatHistoricalIncome(month.movements)}</strong>
                        <i class="ph ph-caret-down toggle-icon" aria-hidden="true"></i>
                    </span>
                </summary>
                <div class="history-month-details">
                    ${movementItems}
                </div>
            `;

            card.querySelectorAll('.btn-delete-history-project').forEach(button => {
                button.addEventListener('click', event => {
                    event.preventDefault();
                    event.stopPropagation();
                    this.deleteHistoryProject(button.dataset.id, filterType);
                });
            });
            return card;
        };

        const currentHeading = document.createElement('div');
        currentHeading.className = 'project-history-section-heading';
        currentHeading.innerHTML = `
            <div>
                <span>Mes en curso</span>
                <small>Visible ahora, excluido de los promedios hasta que cierre.</small>
            </div>
        `;
        list.append(currentHeading, createMonthCard(currentMonthKey, currentMonth, {
            isCurrent: true
        }));

        if (filterType === 'month') return;

        const closedHeading = document.createElement('div');
        closedHeading.className = 'project-history-section-heading is-closed';
        closedHeading.innerHTML = `
            <div>
                <span>Meses cerrados</span>
                <small>Base de los promedios históricos.</small>
            </div>
        `;
        list.appendChild(closedHeading);

        const closedKeys = Object.keys(monthsMap)
            .filter(monthKey => monthKey < currentMonthKey)
            .filter(monthKey => filterType !== 'year' || monthKey.startsWith(currentYear))
            .sort((a, b) => b.localeCompare(a));

        if (closedKeys.length === 0) {
            const empty = document.createElement('p');
            empty.className = 'project-history-closed-empty';
            empty.textContent = filterType === 'year'
                ? 'Todavía no hay meses cerrados con cobros en este año.'
                : 'Todavía no hay meses cerrados con cobros.';
            list.appendChild(empty);
            return;
        }

        closedKeys.forEach(monthKey => {
            list.appendChild(createMonthCard(monthKey, monthsMap[monthKey]));
        });
    }

    async deleteHistoryProject(id, filterType) {
        const idStr = String(id);
        const p = this.history.find(proj => String(proj.id) === idStr);
        if (!p) return;

        const confirmed = await this.app.confirmAction({
            title: 'Desconfirmar pago',
            message: `"${p.project}" de ${p.client} se quitará de los ingresos y volverá a la lista de proyectos activos.`,
            tone: 'warning',
            details: [
                { label: 'Proyecto', value: `${p.client} - ${p.project}` },
                { label: 'Monto total', value: this.formatAmount(p.budgetNet || 0) },
                {
                    label: 'Fecha registrada',
                    value: DateUtils.formatInputDate(
                        p.deliveredDate || getLocalISODate(p.deliveredAt),
                        '-'
                    )
                }
            ],
            cancelLabel: 'Conservar pago',
            confirmLabel: 'Desconfirmar pago'
        });
        if (confirmed) {
            this.history = this.history.filter(proj => String(proj.id) !== idStr);
            p.deliveredDate = null;
            p.isDelivered = false;
            p.deliveredAt = null;
            this.projects.push(p);
            this.saveData();
            this.render();
            this.renderMonthlyHistory(filterType);
            this.app.auth?.syncToCloud(false).catch(() => {});
        }
    }

    calculateAverages() {
        return calculateClosedMonthAverages(this.getIncomeMovements(), {
            today: new Date()
        });
    }

    startTimersLoop() {
        setInterval(() => {
            const now = new Date();
            this.projects.forEach(p => {
                if (p.timerStart) {
                    const cardEl = document.querySelector(`.card[data-project-id="${p.id}"]`);
                    if (cardEl) {
                        let totalMs = p.timeSpent || 0;
                        totalMs += (now - new Date(p.timerStart));

                        const totalSecs = Math.floor(totalMs / 1000);
                        const hrs = Math.floor(totalSecs / 3600);
                        const mins = Math.floor((totalSecs % 3600) / 60);
                        const secs = totalSecs % 60;

                        const timerDisplay = cardEl.querySelector('.timer-display');
                        if (timerDisplay) {
                            timerDisplay.innerText = `${hrs}h ${String(mins).padStart(2, '0')}m ${String(secs).padStart(2, '0')}s`;
                        }

                        // Recalcular valor hora
                        const rateValue = cardEl.querySelector('.rate-value');
                        if (rateValue) {
                            const totalHours = totalMs / (3600 * 1000);
                            if (totalHours > 0) {
                                const rate = (p.budgetNet || 0) / totalHours;
                                rateValue.innerText = `${this.formatAmount(rate)}/h`;

                                let rateColor = 'var(--text-secondary)';
                                if (rate >= 25) rateColor = 'var(--status-green)';
                                else if (rate >= 20) rateColor = 'var(--primary-color)';
                                else if (rate >= 10) rateColor = 'var(--status-yellow)';
                                else rateColor = 'var(--status-red)';
                                rateValue.style.color = rateColor;
                            }
                        }
                    }
                }
            });
        }, 1000);
    }
}
