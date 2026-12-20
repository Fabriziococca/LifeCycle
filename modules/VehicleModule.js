import { DateUtils, getLocalISODate } from '../utils.js';
import { escapeHtml } from '../text-utils.mjs?v=20260727-safe-text';
import { VehicleCatalogModule } from './VehicleCatalogModule.js?v=20260828-permanent-delete';
import {
    RESOURCE_KEYS,
    getVehicleResourceUsage
} from '../resource-policy.mjs?v=20260829-all-limits';
import {
    appendResourceCapacityNotice,
    checkResourceCreationCapacity
} from '../resource-limit-ui.mjs?v=20260829-all-limits';

export class VehicleModule {
    constructor(controller) {
        this.controller = controller;
        this.activeTab = this.controller.uiState?.vehicleTab || 'maint';
        window.vehicle = this;

        this.odometerInput = document.getElementById('vehicle-odometer-input');
        
        this.oilRemainingTime = document.getElementById('oil-remaining-time');
        this.oilRemainingTimeLabel = document.getElementById('oil-remaining-time-label');
        this.oilRemainingKmInfo = document.getElementById('oil-remaining-km-info');
        this.oilLastService = document.getElementById('oil-last-service');
        this.oilNextService = document.getElementById('oil-next-service');
        
        this.btnNewOil = document.getElementById('btn-add-oil-service');
        this.oilForm = document.getElementById('oil-service-form');
        this.oilFormDate = document.getElementById('oil-form-date');
        this.oilFormKm = document.getElementById('oil-form-km');
        this.oilFormCancel = document.getElementById('oil-form-cancel');
        this.oilFormSave = document.getElementById('oil-form-save');
        this.btnToggleOilHist = document.getElementById('btn-toggle-oil-history');
        this.oilHistoryLog = document.getElementById('oil-service-history');

        this.alignLast = document.getElementById('align-last');
        this.alignRemaining = document.getElementById('align-remaining');
        this.btnRecordAlign = document.getElementById('btn-record-align');

        this.rotLast = document.getElementById('rot-last');
        this.rotRemaining = document.getElementById('rot-remaining');
        this.btnRecordRot = document.getElementById('btn-record-rot');

        this.replaceLast = document.getElementById('replace-last');
        this.replaceRemaining = document.getElementById('replace-remaining');
        
        this.btnNewReplace = document.getElementById('btn-add-replace-service');
        this.replaceForm = document.getElementById('replace-service-form');
        this.replaceFormDate = document.getElementById('replace-form-date');
        this.replaceFormKm = document.getElementById('replace-form-km');
        this.replaceFormPos = document.getElementById('replace-form-pos');
        this.replaceFormCancel = document.getElementById('replace-form-cancel');
        this.replaceFormSave = document.getElementById('replace-form-save');
        this.btnToggleTiresHist = document.getElementById('btn-toggle-tires-history');
        this.tiresHistoryLog = document.getElementById('tires-service-history');

        // Fluids UI Elements
        this.refrigeranteElapsed = document.getElementById('fluid-refrigerante-elapsed');
        this.refrigeranteBadge = document.getElementById('fluid-refrigerante-badge');
        this.btnCheckRefrigerante = document.getElementById('btn-check-refrigerante');

        this.sapitoElapsed = document.getElementById('fluid-sapito-elapsed');
        this.sapitoBadge = document.getElementById('fluid-sapito-badge');
        this.btnCheckSapito = document.getElementById('btn-check-sapito');

        this.escobillasElapsed = document.getElementById('fluid-escobillas-elapsed');
        this.escobillasBadge = document.getElementById('fluid-escobillas-badge');
        this.btnCheckEscobillas = document.getElementById('btn-check-escobillas');

        this.extintorExpDate = document.getElementById('extintor-exp-date');
        this.extintorRemaining = document.getElementById('extintor-remaining');
        this.extintorDateInput = document.getElementById('extintor-date-input');
        this.btnSaveExtintor = document.getElementById('btn-save-extintor');

        // Docs UI Elements
        this.docDniDate = document.getElementById('doc-dni-date');
        this.docDniDays = document.getElementById('doc-dni-days');
        this.docDniInput = document.getElementById('doc-dni-input');

        this.docLicenseDate = document.getElementById('doc-license-date');
        this.docLicenseDays = document.getElementById('doc-license-days');
        this.docLicenseInput = document.getElementById('doc-license-input');

        this.docInsuranceDate = document.getElementById('doc-insurance-date');
        this.docInsuranceDays = document.getElementById('doc-insurance-days');
        this.docInsuranceInput = document.getElementById('doc-insurance-input');

        this.docVtvDate = document.getElementById('doc-vtv-date');
        this.docVtvDays = document.getElementById('doc-vtv-days');
        this.docVtvInput = document.getElementById('doc-vtv-input');

        // Issues UI Elements
        this.addIssueForm = document.getElementById('vehicle-add-issue-form');
        this.issueComposer = document.getElementById('vehicle-issue-composer');
        this.issueTitleInput = document.getElementById('issue-title-input');
        this.issueUrgencySelect = document.getElementById('issue-urgency-select');
        this.issuesListContainer = document.getElementById('vehicle-issues-list');
        this.issuesCount = document.getElementById('vehicle-issues-count');

        // Load data
        this.odometer = Number(localStorage.getItem('vehicle_odometer')) || 0;
        try {
            const rawLog = localStorage.getItem('vehicle_maintenance_log');
            this.maintenanceLog = rawLog ? JSON.parse(rawLog) : null;
        } catch (e) {
            console.error("Error parsing vehicle_maintenance_log:", e);
        }
        this.maintenanceLog = this.maintenanceLog || [];

        // Load documents tracker data
        try {
            const rawTracker = localStorage.getItem('vehicle_tracker_data');
            this.trackerData = rawTracker ? JSON.parse(rawTracker) : {};
        } catch (e) {
            console.error("Error parsing vehicle_tracker_data:", e);
            this.trackerData = {};
        }
        this.trackerData = Object.assign({
            dniExpDate: "",
            licenseExpDate: "",
            insuranceExpDate: "",
            vtvExpDate: "",
            extintorDate: "",
            refrigeranteDate: "",
            sapitoDate: "",
            escobillasDate: ""
        }, this.trackerData);

        this.cards = new VehicleCatalogModule(this);

        // Load issues checklist
        try {
            const rawIssues = localStorage.getItem('vehicle_issues');
            this.issues = rawIssues ? JSON.parse(rawIssues) : [];
        } catch (e) {
            console.error("Error parsing vehicle_issues:", e);
            this.issues = [];
        }
        
        this.init();
        this.activateVehicleTab(this.activeTab, {
            persist: false,
            render: false
        });
    }

    saveOdometer() {
        localStorage.setItem('vehicle_odometer', this.odometer.toString());
        this.controller.triggerDataSync?.('vehicle_odometer');
    }

    saveMaintenanceLog() {
        localStorage.setItem('vehicle_maintenance_log', JSON.stringify(this.maintenanceLog));
        this.controller.triggerDataSync?.('vehicle_maintenance_log');
    }

    getAlertDefinitions() {
        return this.cards?.getAlertDefinitions?.() || [];
    }

    getManagedAlertKeys() {
        return this.cards?.getManagedAlertKeys?.() || new Set();
    }

    migrateAlertConfigs(configs) {
        return this.cards?.migrateAlertConfigs?.(configs) || configs;
    }

    reloadDataFromStorage() {
        this.odometer = Number(localStorage.getItem('vehicle_odometer')) || 0;
        try {
            this.maintenanceLog = JSON.parse(
                localStorage.getItem('vehicle_maintenance_log') || '[]'
            );
            this.trackerData = JSON.parse(
                localStorage.getItem('vehicle_tracker_data') || '{}'
            );
            this.issues = JSON.parse(
                localStorage.getItem('vehicle_issues') || '[]'
            );
        } catch (error) {
            console.error('No se pudieron recargar los datos de Vehículo:', error);
        }
        if (!Array.isArray(this.maintenanceLog)) this.maintenanceLog = [];
        if (!this.trackerData || typeof this.trackerData !== 'object' || Array.isArray(this.trackerData)) {
            this.trackerData = {};
        }
        if (!Array.isArray(this.issues)) this.issues = [];
        this.cards?.reload?.();
        if (this.odometerInput) this.odometerInput.value = String(this.odometer);
        this.render();
    }

    activateVehicleTab(tabId, { persist = true, render = true } = {}) {
        const nextTab = ['maint', 'docs', 'issues'].includes(tabId)
            ? tabId
            : 'maint';
        const tabsContainer = document.getElementById('vehicle-tabs-container');
        const targetButton = tabsContainer?.querySelector(
            `.tab-btn[data-vehicle-tab="${nextTab}"]`
        );
        if (!targetButton) return false;

        tabsContainer.querySelectorAll('.tab-btn').forEach(button => {
            const isActive = button === targetButton;
            button.classList.toggle('active', isActive);
            button.setAttribute('aria-pressed', String(isActive));
        });
        document.querySelectorAll('.vehicle-tab-content').forEach(content => {
            content.classList.toggle('hidden', content.id !== `vehicle-${nextTab}-content`);
        });
        document.getElementById('vehicle-new-card').hidden = nextTab === 'issues';
        this.activeTab = nextTab;
        if (persist) this.controller.saveUiState?.({ vehicleTab: nextTab });
        if (persist) this.controller.usage?.visit('vehicle-tab:'+nextTab);
        if (render) this.render();
        return true;
    }

    init() {
        // Navigation (sub-tabs)
        const tabsContainer = document.getElementById('vehicle-tabs-container');
        if (tabsContainer) {
            tabsContainer.addEventListener('click', (e) => {
                const btn = e.target.closest('.tab-btn');
                if (!btn) return;
                this.activateVehicleTab(btn.dataset.vehicleTab);
            });
        }

        if (this.odometerInput) {
            this.odometerInput.value = this.odometer;
            this.odometerInput.addEventListener('change', (e) => {
                const val = parseInt(e.target.value) || 0;
                this.odometer = val;
                this.saveOdometer();
                this.render();
            });
        }

        this.btnNewOil?.addEventListener('click', () => {
            if (this.oilForm) this.oilForm.classList.remove('hidden');
            if (this.oilFormDate) this.oilFormDate.value = getLocalISODate();
            if (this.oilFormKm) this.oilFormKm.value = this.odometer;
        });
        
        this.oilFormCancel?.addEventListener('click', () => {
            this.clearOilForm();
        });

        this.oilFormSave?.addEventListener('click', () => {
            this.saveOilService();
        });

        this.btnToggleOilHist?.addEventListener('click', () => {
            if (this.oilHistoryLog) {
                if (this.oilHistoryLog.classList.contains('hidden')) {
                    this.oilHistoryLog.classList.remove('hidden');
                    this.btnToggleOilHist.innerText = 'Ocultar historial de servicios';
                } else {
                    this.oilHistoryLog.classList.add('hidden');
                    this.btnToggleOilHist.innerText = 'Ver historial de servicios';
                }
            }
        });

        this.btnRecordAlign?.addEventListener('click', () => {
            this.recordQuickGeometry('Alineación & Balanceo');
        });

        this.btnRecordRot?.addEventListener('click', () => {
            this.recordQuickGeometry('Rotación de Neumáticos');
        });

        this.btnNewReplace?.addEventListener('click', () => {
            if (this.replaceForm) this.replaceForm.classList.remove('hidden');
            if (this.replaceFormDate) this.replaceFormDate.value = getLocalISODate();
            if (this.replaceFormKm) this.replaceFormKm.value = this.odometer;
        });

        this.replaceFormCancel?.addEventListener('click', () => {
            this.clearReplaceForm();
        });

        this.replaceFormSave?.addEventListener('click', () => {
            this.saveReplaceService();
        });

        this.btnToggleTiresHist?.addEventListener('click', () => {
            if (this.tiresHistoryLog) {
                if (this.tiresHistoryLog.classList.contains('hidden')) {
                    this.tiresHistoryLog.classList.remove('hidden');
                    this.btnToggleTiresHist.innerText = 'Ocultar historial mecánico';
                } else {
                    this.tiresHistoryLog.classList.add('hidden');
                    this.btnToggleTiresHist.innerText = 'Ver historial mecánico';
                }
            }
        });

        // Fluidos
        this.btnCheckRefrigerante?.addEventListener('click', () => {
            this.updateFluidCheck('refrigeranteDate');
        });

        this.btnCheckSapito?.addEventListener('click', () => {
            this.updateFluidCheck('sapitoDate');
        });

        this.btnCheckEscobillas?.addEventListener('click', () => {
            this.updateFluidCheck('escobillasDate');
        });

        this.btnSaveExtintor?.addEventListener('click', () => {
            const dateVal = this.extintorDateInput?.value;
            if (!dateVal) {
                void this.controller.showMessage({
                    title: 'Falta la fecha',
                    message: 'Seleccioná una fecha de vencimiento para el matafuego.',
                    tone: 'warning'
                });
                return;
            }
            this.updateDocDate('extintorDate', dateVal);
        });

        // Documentos
        document.querySelectorAll('.btn-save-doc').forEach(btn => {
            btn.addEventListener('click', (e) => {
                const docType = btn.getAttribute('data-doc');
                let inputEl = null;
                let key = '';

                if (docType === 'dni') {
                    inputEl = this.docDniInput;
                    key = 'dniExpDate';
                } else if (docType === 'license') {
                    inputEl = this.docLicenseInput;
                    key = 'licenseExpDate';
                } else if (docType === 'insurance') {
                    inputEl = this.docInsuranceInput;
                    key = 'insuranceExpDate';
                } else if (docType === 'vtv') {
                    inputEl = this.docVtvInput;
                    key = 'vtvExpDate';
                }

                if (inputEl && inputEl.value) {
                    this.updateDocDate(key, inputEl.value);
                } else {
                    void this.controller.showMessage({
                        title: 'Fecha inválida',
                        message: 'Seleccioná una fecha válida antes de guardar.',
                        tone: 'warning'
                    });
                }
            });
        });

        // Fallas
        this.addIssueForm?.addEventListener('submit', (e) => {
            e.preventDefault();
            const title = this.issueTitleInput?.value.trim();
            const urgency = this.issueUrgencySelect?.value || 'baja';
            if (title && this.addIssue(title, urgency)) {
                if (this.issueTitleInput) this.issueTitleInput.value = '';
                if (this.issueUrgencySelect) this.issueUrgencySelect.value = 'baja';
                if (this.issueComposer) {
                    this.issueComposer.open = false;
                    this.issueComposer.querySelector('summary')?.focus();
                }
            }
        });

        this.issueComposer?.addEventListener('toggle', () => {
            this.issueComposer.querySelector('summary')?.setAttribute(
                'aria-expanded',
                String(this.issueComposer.open)
            );
        });

        this.render();
    }

    clearOilForm() {
        this.oilForm?.classList.add('hidden');
        if (this.oilFormDate) this.oilFormDate.value = '';
        if (this.oilFormKm) this.oilFormKm.value = '';
    }

    clearReplaceForm() {
        this.replaceForm?.classList.add('hidden');
        if (this.replaceFormDate) this.replaceFormDate.value = '';
        if (this.replaceFormKm) this.replaceFormKm.value = '';
    }

    saveOilService() {
        const dateVal = this.oilFormDate?.value;
        const kmVal = parseInt(this.oilFormKm?.value) || 0;

        if (!dateVal) {
            void this.controller.showMessage({
                title: 'Falta la fecha',
                message: 'Seleccioná la fecha del servicio.',
                tone: 'warning'
            });
            return;
        }

        if (kmVal <= 0) {
            void this.controller.showMessage({
                title: 'Kilometraje inválido',
                message: 'Ingresá un kilometraje mayor que cero.',
                tone: 'warning'
            });
            return;
        }

        const chkOil = document.getElementById('oil-chk-oil')?.checked || false;
        const chkFilOil = document.getElementById('oil-chk-fil-oil')?.checked || false;
        const chkFilAir = document.getElementById('oil-chk-fil-air')?.checked || false;
        const chkFilCab = document.getElementById('oil-chk-fil-cab')?.checked || false;

        const entry = {
            id: 'maint_' + Date.now(),
            type: 'Aceite y Filtros',
            date: dateVal,
            km: kmVal,
            details: {
                oil: chkOil,
                filterOil: chkFilOil,
                filterAir: chkFilAir,
                filterCabin: chkFilCab
            }
        };

        this.maintenanceLog.push(entry);
        this.maintenanceLog.sort((a, b) => b.km - a.km || new Date(b.date) - new Date(a.date));

        if (kmVal > this.odometer) {
            this.odometer = kmVal;
            this.saveOdometer();
            if (this.odometerInput) this.odometerInput.value = this.odometer;
        }

        this.saveMaintenanceLog();
        this.cards?.mirrorLegacyRecord?.('oil', entry);
        this.clearOilForm();
        this.render();
    }

    recordQuickGeometry(type) {
        const dateVal = getLocalISODate();
        const kmVal = this.odometer;

        const entry = {
            id: 'maint_' + Date.now(),
            type: type,
            date: dateVal,
            km: kmVal,
            details: {}
        };

        this.maintenanceLog.push(entry);
        this.maintenanceLog.sort((a, b) => b.km - a.km || new Date(b.date) - new Date(a.date));
        this.saveMaintenanceLog();
        const legacyId = type === 'Alineación & Balanceo' ? 'align' : 'rot';
        this.cards?.mirrorLegacyRecord?.(legacyId, entry);
        this.render();
    }

    saveReplaceService() {
        const dateVal = this.replaceFormDate?.value;
        const kmVal = parseInt(this.replaceFormKm?.value) || 0;
        const posVal = this.replaceFormPos?.value || '4';

        if (!dateVal) {
            void this.controller.showMessage({
                title: 'Falta la fecha',
                message: 'Seleccioná la fecha del servicio.',
                tone: 'warning'
            });
            return;
        }

        if (kmVal <= 0) {
            void this.controller.showMessage({
                title: 'Kilometraje inválido',
                message: 'Ingresá un kilometraje mayor que cero.',
                tone: 'warning'
            });
            return;
        }

        let posText = 'Las 4 Ruedas';
        if (posVal === '2-del') posText = 'Las 2 Delanteras';
        else if (posVal === '2-tras') posText = 'Las 2 Traseras';

        const entry = {
            id: 'maint_' + Date.now(),
            type: 'Reemplazo de Neumáticos',
            date: dateVal,
            km: kmVal,
            details: {
                position: posText
            }
        };

        this.maintenanceLog.push(entry);
        this.maintenanceLog.sort((a, b) => b.km - a.km || new Date(b.date) - new Date(a.date));

        if (kmVal > this.odometer) {
            this.odometer = kmVal;
            this.saveOdometer();
            if (this.odometerInput) this.odometerInput.value = this.odometer;
        }

        this.saveMaintenanceLog();
        this.cards?.mirrorLegacyRecord?.('replace', entry);
        this.clearReplaceForm();
        this.render();
    }

    deleteMaintenance(id) {
        const index = this.maintenanceLog.findIndex(entry => entry.id === id);
        if (index < 0) return;
        const deletedEntry = this.maintenanceLog[index];
        this.maintenanceLog.splice(index, 1);
        this.saveMaintenanceLog();
        this.cards?.removeMirroredRecord?.(id);
        this.render();
        this.controller.showUndo('Servicio eliminado del historial.', () => {
            this.maintenanceLog.splice(index, 0, deletedEntry);
            this.maintenanceLog.sort((a, b) => b.km - a.km || new Date(b.date) - new Date(a.date));
            this.saveMaintenanceLog();
            const legacyMap = {
                'Aceite y Filtros': 'oil',
                'Alineación & Balanceo': 'align',
                'Rotación de Neumáticos': 'rot',
                'Reemplazo de Neumáticos': 'replace'
            };
            this.cards?.mirrorLegacyRecord?.(legacyMap[deletedEntry.type], deletedEntry);
            this.render();
        });
    }

    formatDate(dateStr) {
        return DateUtils.formatInputDate(dateStr);
    }

    calculateDaysElapsed(dateStr) {
        return DateUtils.getDaysElapsed(dateStr);
    }

    calculateDaysUntil(dateStr) {
        return DateUtils.getDaysUntil(dateStr);
    }

    render() {
        const tab = this.activeTab || 'maint';

        if (tab === 'maint') {
            this.renderOilCard();
            this.renderTiresCard();
            this.renderFluidsCard();
            this.renderHistories();
        } else if (tab === 'docs') {
            this.renderDocs();
        } else if (tab === 'issues') {
            this.renderIssues();
        }

        this.cards?.renderRuntime?.();

        this.controller.notificationsCenter?.updateBadge();
    }

    renderFluidsCard() {
        const elCard = document.getElementById('vehicle-fluids-card');
        if (!elCard) return;

        const coolantCard = this.cards?.getLegacyCard?.('refrigerante');
        const washerCard = this.cards?.getLegacyCard?.('sapito');
        const wipersCard = this.cards?.getLegacyCard?.('escobillas');
        const extinguisherCard = this.cards?.getLegacyCard?.('extintor');

        // Refrigerante
        const refDate = this.trackerData.refrigeranteDate;
        const refDays = coolantCard ? this.cards.getState(coolantCard)?.elapsedDays ?? null : refDate ? this.calculateDaysElapsed(refDate) : null;
        const cardRef = document.getElementById('fluid-card-refrigerante');
        if (this.refrigeranteElapsed) {
            this.refrigeranteElapsed.innerText = refDays !== null ? `${refDays} días desde última revisión` : 'Sin registros de revisión';
        }
        if (this.refrigeranteBadge) {
            this.refrigeranteBadge.className = 'badge';
            const limit = coolantCard?.intervalDays || 90;
            const warningDays = coolantCard?.warningDays || 15;
            if (refDays === null) {
                this.refrigeranteBadge.innerText = 'N/A';
                this.refrigeranteBadge.classList.add('gray');
                if (cardRef) cardRef.style.borderLeftColor = 'var(--surface-border)';
            } else if (refDays >= limit) {
                this.refrigeranteBadge.innerText = 'REVISAR';
                this.refrigeranteBadge.classList.add('red');
                if (cardRef) cardRef.style.borderLeftColor = 'var(--status-red)';
            } else if (refDays >= limit - warningDays) {
                this.refrigeranteBadge.innerText = 'PRONTO';
                this.refrigeranteBadge.classList.add('orange');
                if (cardRef) cardRef.style.borderLeftColor = 'var(--status-orange)';
            } else {
                this.refrigeranteBadge.innerText = 'OK';
                this.refrigeranteBadge.classList.add('green');
                if (cardRef) cardRef.style.borderLeftColor = 'var(--status-green)';
            }
        }

        // Sapito
        const sapDate = this.trackerData.sapitoDate;
        const sapDays = washerCard ? this.cards.getState(washerCard)?.elapsedDays ?? null : sapDate ? this.calculateDaysElapsed(sapDate) : null;
        const cardSap = document.getElementById('fluid-card-sapito');
        if (this.sapitoElapsed) {
            this.sapitoElapsed.innerText = sapDays !== null ? `${sapDays} días desde última revisión` : 'Sin registros de revisión';
        }
        if (this.sapitoBadge) {
            this.sapitoBadge.className = 'badge';
            const limit = washerCard?.intervalDays || 45;
            const warningDays = washerCard?.warningDays || 10;
            if (sapDays === null) {
                this.sapitoBadge.innerText = 'N/A';
                this.sapitoBadge.classList.add('gray');
                if (cardSap) cardSap.style.borderLeftColor = 'var(--surface-border)';
            } else if (sapDays >= limit) {
                this.sapitoBadge.innerText = 'REVISAR';
                this.sapitoBadge.classList.add('red');
                if (cardSap) cardSap.style.borderLeftColor = 'var(--status-red)';
            } else if (sapDays >= limit - warningDays) {
                this.sapitoBadge.innerText = 'PRONTO';
                this.sapitoBadge.classList.add('orange');
                if (cardSap) cardSap.style.borderLeftColor = 'var(--status-orange)';
            } else {
                this.sapitoBadge.innerText = 'OK';
                this.sapitoBadge.classList.add('green');
                if (cardSap) cardSap.style.borderLeftColor = 'var(--status-green)';
            }
        }

        // Escobillas
        const escDate = this.trackerData.escobillasDate;
        const escDays = wipersCard ? this.cards.getState(wipersCard)?.elapsedDays ?? null : escDate ? this.calculateDaysElapsed(escDate) : null;
        const cardEsc = document.getElementById('fluid-card-escobillas');
        if (this.escobillasElapsed) {
            this.escobillasElapsed.innerText = escDays !== null ? `${escDays} días desde último cambio` : 'Sin registros de cambio';
        }
        if (this.escobillasBadge) {
            this.escobillasBadge.className = 'badge';
            const limit = wipersCard?.intervalDays || 240;
            const warningDays = wipersCard?.warningDays || 60;
            if (escDays === null) {
                this.escobillasBadge.innerText = 'N/A';
                this.escobillasBadge.classList.add('gray');
                if (cardEsc) cardEsc.style.borderLeftColor = 'var(--surface-border)';
            } else if (escDays >= limit) {
                this.escobillasBadge.innerText = 'CAMBIAR YA';
                this.escobillasBadge.classList.add('red');
                if (cardEsc) cardEsc.style.borderLeftColor = 'var(--status-red)';
            } else if (escDays >= limit - warningDays) {
                this.escobillasBadge.innerText = 'RECOMENDADO';
                this.escobillasBadge.classList.add('orange');
                if (cardEsc) cardEsc.style.borderLeftColor = 'var(--status-orange)';
            } else {
                this.escobillasBadge.innerText = 'OK';
                this.escobillasBadge.classList.add('green');
                if (cardEsc) cardEsc.style.borderLeftColor = 'var(--status-green)';
            }
        }

        // Extintor
        const extDate = this.trackerData.extintorDate;
        const extRemaining = extinguisherCard ? this.cards.getState(extinguisherCard)?.remainingDays ?? null : extDate ? this.calculateDaysUntil(extDate) : null;
        const cardExt = document.getElementById('fluid-card-extintor');
        if (this.extintorExpDate) {
            this.extintorExpDate.innerText = extDate ? this.formatDate(extDate) : 'No registrado';
        }
        if (this.extintorRemaining) {
            const limit = extinguisherCard?.warningDays || 30;
            if (extRemaining === null) {
                this.extintorRemaining.innerText = '--';
                this.extintorRemaining.style.color = 'var(--text-secondary)';
                if (cardExt) cardExt.style.borderLeftColor = 'var(--surface-border)';
            } else if (extRemaining <= 0) {
                this.extintorRemaining.innerText = `⚠️ Vencido (hace ${Math.abs(extRemaining)} días)`;
                this.extintorRemaining.style.color = 'var(--status-red)';
                if (cardExt) cardExt.style.borderLeftColor = 'var(--status-red)';
            } else if (extRemaining <= limit) {
                this.extintorRemaining.innerText = `⚠️ Vence en ${extRemaining} días`;
                this.extintorRemaining.style.color = 'var(--status-orange)';
                if (cardExt) cardExt.style.borderLeftColor = 'var(--status-orange)';
            } else {
                this.extintorRemaining.innerText = `${extRemaining} días restantes`;
                this.extintorRemaining.style.color = 'var(--status-green)';
                if (cardExt) cardExt.style.borderLeftColor = 'var(--status-green)';
            }
        }
        if (this.extintorDateInput) {
            this.extintorDateInput.value = extDate || '';
        }
    }

    renderDocs() {
        const docs = [
            { legacyId: 'dni', key: 'dniExpDate', dateEl: this.docDniDate, daysEl: this.docDniDays, inputEl: this.docDniInput, label: 'DNI', cardId: 'doc-card-dni' },
            { legacyId: 'license', key: 'licenseExpDate', dateEl: this.docLicenseDate, daysEl: this.docLicenseDays, inputEl: this.docLicenseInput, label: 'Registro de Conducir', cardId: 'doc-card-license' },
            { legacyId: 'insurance', key: 'insuranceExpDate', dateEl: this.docInsuranceDate, daysEl: this.docInsuranceDays, inputEl: this.docInsuranceInput, label: 'Seguro', cardId: 'doc-card-insurance' },
            { legacyId: 'vtv', key: 'vtvExpDate', dateEl: this.docVtvDate, daysEl: this.docVtvDays, inputEl: this.docVtvInput, label: 'VTV', cardId: 'doc-card-vtv' }
        ];

        docs.forEach(d => {
            const catalogCard = this.cards?.getLegacyCard?.(d.legacyId);
            const expDate = this.cards?.getLastRecord?.(catalogCard?.id)?.date
                || this.trackerData[d.key];
            const remaining = catalogCard ? this.cards.getState(catalogCard)?.remainingDays ?? null : expDate ? this.calculateDaysUntil(expDate) : null;
            const cardEl = document.getElementById(d.cardId);
            const warningDays = catalogCard?.warningDays || (d.legacyId === 'insurance' ? 7 : 30);

            if (d.dateEl) {
                d.dateEl.innerText = expDate ? this.formatDate(expDate) : 'No registrado';
            }
            if (d.inputEl) {
                d.inputEl.value = expDate || '';
            }

            if (d.daysEl) {
                if (remaining === null) {
                    d.daysEl.innerText = 'Sin registrar fecha de vencimiento.';
                    d.daysEl.style.color = 'var(--text-secondary)';
                    if (cardEl) cardEl.style.borderLeftColor = 'var(--surface-border)';
                } else if (remaining <= 0) {
                    d.daysEl.innerText = `⚠️ VENCIDO (hace ${Math.abs(remaining)} días). Renovar urgente.`;
                    d.daysEl.style.color = 'var(--status-red)';
                    if (cardEl) cardEl.style.borderLeftColor = 'var(--status-red)';
                } else if (remaining <= warningDays) {
                    d.daysEl.innerText = `⚠️ Vence en ${remaining} días. Recordar renovar.`;
                    d.daysEl.style.color = 'var(--status-orange)';
                    if (cardEl) cardEl.style.borderLeftColor = 'var(--status-orange)';
                } else {
                    d.daysEl.innerText = `Vence en ${remaining} días. Todo OK.`;
                    d.daysEl.style.color = 'var(--status-green)';
                    if (cardEl) cardEl.style.borderLeftColor = 'var(--status-green)';
                }
            }
        });
    }

    renderIssues() {
        if (!this.issuesListContainer) return;
        this.issuesListContainer.innerHTML = '';

        const activeIssues = this.issues.filter(i => !i.resolvedAt);
        if (this.issuesCount) {
            this.issuesCount.textContent = String(activeIssues.length);
            this.issuesCount.className = `badge ${activeIssues.some(issue => issue.urgency === 'alta') ? 'red' : 'gray'}`;
        }

        if (activeIssues.length === 0) {
            this.issuesListContainer.innerHTML = '<p class="vehicle-issues-empty">No hay fallas ni pendientes registrados.</p>';
            return;
        }

        activeIssues.forEach(issue => {
            const div = document.createElement('div');
            div.className = 'vehicle-issue-item';

            const urgencyBadge = issue.urgency === 'alta' 
                ? '<span class="badge red">Urgencia Alta</span>' 
                : '<span class="badge gray">Baja Urgencia</span>';

            const dateStr = this.formatDate(issue.createdAt);
            const safeTitle = escapeHtml(issue.title || 'Pendiente sin título');
            const safeDate = escapeHtml(dateStr || '-');

            div.innerHTML = `
                <div class="vehicle-issue-content">
                    <div class="vehicle-issue-title-row">
                        <strong style="color:var(--text-primary); font-size:0.95rem;">${safeTitle}</strong>
                        ${urgencyBadge}
                    </div>
                    <div class="vehicle-issue-meta">
                        <span><i class="ph ph-calendar-blank" style="vertical-align: middle; margin-right: 4px;"></i>Reportado el: ${safeDate}</span>
                    </div>
                </div>
                <button type="button" class="btn-solve" aria-label="Marcar como solucionado: ${safeTitle}">
                    <i class="ph ph-check-circle"></i> Solucionar
                </button>
            `;
            
            div.querySelector('.btn-solve').addEventListener('click', () => {
                this.resolveIssue(issue.id);
            });

            this.issuesListContainer.appendChild(div);
        });
    }

    updateFluidCheck(key) {
        this.trackerData[key] = getLocalISODate();
        const legacyMap = {
            refrigeranteDate: 'refrigerante',
            sapitoDate: 'sapito',
            escobillasDate: 'escobillas'
        };
        const legacyId = legacyMap[key];
        if (legacyId) {
            this.cards?.mirrorLegacyRecord?.(legacyId, {
                id: `vcr_${legacyId}_${Date.now().toString(36)}`,
                date: this.trackerData[key],
                details: {}
            });
        }
        this.saveTrackerData();
        this.render();
    }

    updateDocDate(key, value) {
        this.trackerData[key] = value;
        const legacyMap = {
            extintorDate: 'extintor',
            dniExpDate: 'dni',
            licenseExpDate: 'license',
            insuranceExpDate: 'insurance',
            vtvExpDate: 'vtv'
        };
        const legacyId = legacyMap[key];
        if (legacyId) {
            this.cards?.mirrorLegacyRecord?.(legacyId, {
                id: `vcr_${legacyId}_${Date.now().toString(36)}`,
                date: value,
                details: {}
            });
        }
        this.saveTrackerData();
        this.render();
    }

    addIssue(title, urgency) {
        const usage = getVehicleResourceUsage(this.issues);
        const capacity = checkResourceCreationCapacity({
            app: this.controller,
            resourceKey: RESOURCE_KEYS.VEHICLE_ISSUES,
            currentCount: usage[RESOURCE_KEYS.VEHICLE_ISSUES]
        });
        if (!capacity) return false;

        const issue = {
            id: 'issue_' + Date.now(),
            title,
            urgency,
            createdAt: getLocalISODate(),
            resolvedAt: null
        };
        this.issues.push(issue);
        this.saveIssues();
        this.render();
        this.controller.showToast?.(appendResourceCapacityNotice(
            'Falla registrada.',
            RESOURCE_KEYS.VEHICLE_ISSUES,
            capacity
        ));
        return true;
    }

    resolveIssue(id) {
        const index = this.issues.findIndex(issue => issue.id === id);
        if (index < 0) return;
        const resolvedIssue = {
            ...this.issues[index],
            resolvedAt: getLocalISODate()
        };
        this.issues.splice(index, 1);
        this.saveIssues();
        this.render();
        this.controller.showUndo('Falla marcada como solucionada.', () => {
            this.issues.splice(index, 0, {
                ...resolvedIssue,
                resolvedAt: null
            });
            this.saveIssues();
            this.render();
        });
    }

    saveTrackerData() {
        localStorage.setItem('vehicle_tracker_data', JSON.stringify(this.trackerData));
        this.controller.triggerDataSync('vehicle_tracker_data');
    }

    saveIssues() {
        localStorage.setItem('vehicle_issues', JSON.stringify(this.issues));
        this.controller.triggerDataSync('vehicle_issues');
    }

    renderOilCard() {
        const catalogCard = this.cards?.getLegacyCard?.('oil');
        const lastOil = this.cards?.getLastRecord?.(catalogCard?.id)
            || this.maintenanceLog.find(m => m.type === 'Aceite y Filtros');
        const elCard = document.getElementById('vehicle-oil-card');
        
        const vRules = {
            km: catalogCard?.intervalKm || 10000,
            days: catalogCard?.intervalDays || 365,
            warningKm: catalogCard?.warningKm || 1000,
            warningDays: catalogCard?.warningDays || 30
        };

        if (lastOil) {
            const nextKm = lastOil.km + vRules.km;
            const trackingState = catalogCard ? this.cards.getState(catalogCard) : null;
            const remainingKm = trackingState?.remainingKm ?? nextKm - this.odometer;
            const daysElapsed = trackingState?.elapsedDays ?? this.calculateDaysElapsed(lastOil.date);
            const remainingDays = trackingState?.remainingDays ?? vRules.days - (daysElapsed || 0);

            let colorVar = 'var(--status-green)';
            if ((this.odometer > 0 && remainingKm <= 0) || remainingDays <= 0) {
                colorVar = 'var(--status-red)';
            } else if ((this.odometer > 0 && remainingKm <= vRules.warningKm) || remainingDays <= vRules.warningDays) {
                colorVar = 'var(--status-orange)';
            }

            if (elCard) elCard.style.borderColor = colorVar;

            if (this.oilRemainingTime) {
                this.oilRemainingTime.style.color = colorVar;
                if (remainingDays <= 0) {
                    this.oilRemainingTime.innerText = 'Vencido';
                    if (this.oilRemainingTimeLabel) {
                        this.oilRemainingTimeLabel.innerText = `hace ${Math.abs(remainingDays)} días (${vRules.days} días máx.)`;
                    }
                } else {
                    this.oilRemainingTime.innerText = `${remainingDays}`;
                    if (this.oilRemainingTimeLabel) {
                        this.oilRemainingTimeLabel.innerText = `días restantes (${vRules.days} días máx.)`;
                    }
                }
            }

            if (this.oilRemainingKmInfo) {
                if (this.odometer > 0 && remainingKm <= 0) {
                    this.oilRemainingKmInfo.innerHTML = `⚠️ Km excedido por <strong>${Math.abs(remainingKm).toLocaleString('es-AR')} km</strong>`;
                    this.oilRemainingKmInfo.style.color = 'var(--status-red)';
                } else if (this.odometer > 0) {
                    this.oilRemainingKmInfo.innerHTML = `Equivale a <strong>${remainingKm.toLocaleString('es-AR')} km</strong> restantes (límite ${vRules.km.toLocaleString('es-AR')} km)`;
                    this.oilRemainingKmInfo.style.color = 'var(--text-secondary)';
                } else {
                    this.oilRemainingKmInfo.innerHTML = `Próximo cambio a los <strong>${nextKm.toLocaleString('es-AR')} km</strong> (límite ${vRules.km.toLocaleString('es-AR')} km)`;
                    this.oilRemainingKmInfo.style.color = 'var(--text-secondary)';
                }
            }

            if (this.oilLastService) {
                this.oilLastService.innerText = `${lastOil.km.toLocaleString('es-AR')} km (${this.formatDate(lastOil.date)})`;
            }

            if (this.oilNextService) {
                this.oilNextService.innerText = `${nextKm.toLocaleString('es-AR')} km`;
            }
        } else {
            if (elCard) elCard.style.borderColor = 'var(--surface-border)';
            if (this.oilRemainingTime) {
                this.oilRemainingTime.innerText = '--';
                this.oilRemainingTime.style.color = 'var(--status-green)';
            }
            if (this.oilRemainingTimeLabel) this.oilRemainingTimeLabel.innerText = 'días restantes';
            if (this.oilRemainingKmInfo) {
                this.oilRemainingKmInfo.innerText = '-- km restantes';
                this.oilRemainingKmInfo.style.color = 'var(--text-secondary)';
            }
            if (this.oilLastService) this.oilLastService.innerText = 'Nunca';
            if (this.oilNextService) this.oilNextService.innerText = 'N/A';
        }
    }

    renderTiresCard() {
        const alignCard = this.cards?.getLegacyCard?.('align');
        const rotationCard = this.cards?.getLegacyCard?.('rot');
        const replaceCard = this.cards?.getLegacyCard?.('replace');
        const lastAlign = this.cards?.getLastRecord?.(alignCard?.id)
            || this.maintenanceLog.find(m => m.type === 'Alineación & Balanceo');
        const lastRot = this.cards?.getLastRecord?.(rotationCard?.id)
            || this.maintenanceLog.find(m => m.type === 'Rotación de Neumáticos');
        const lastReplace = this.cards?.getLastRecord?.(replaceCard?.id)
            || this.maintenanceLog.find(m => m.type === 'Reemplazo de Neumáticos');

        let worstColor = 'var(--status-green)';
        let hasAnyRecord = false;

        // Get limits from rulesConfig
        const vRules = {
            align: { km: alignCard?.intervalKm || 10000, warningKm: alignCard?.warningKm || 1000 },
            rot: { km: rotationCard?.intervalKm || 10000, warningKm: rotationCard?.warningKm || 1000 },
            replace: { km: replaceCard?.intervalKm || 60000, warningKm: replaceCard?.warningKm || 1000 }
        };

        const checkStatus = (lastRecord, limit, warningKm, card) => {
            if (!lastRecord) return;
            if (card?.paused) return;
            hasAnyRecord = true;
            const remaining = (card ? this.cards.getState(card)?.remainingKm : null) ?? (lastRecord.km + limit) - this.odometer;
            if (remaining <= 0) {
                worstColor = 'var(--status-red)';
            } else if (remaining <= warningKm && worstColor !== 'var(--status-red)') {
                worstColor = 'var(--status-orange)';
            }
        };

        checkStatus(lastAlign, vRules.align.km, vRules.align.warningKm, alignCard);
        checkStatus(lastRot, vRules.rot.km, vRules.rot.warningKm, rotationCard);
        checkStatus(lastReplace, vRules.replace.km, vRules.replace.warningKm, replaceCard);

        const elTiresCard = document.getElementById('vehicle-tires-card');
        if (elTiresCard) {
            elTiresCard.style.borderColor = hasAnyRecord ? worstColor : 'var(--surface-border)';
        }

        if (lastAlign) {
            const nextKm = lastAlign.km + vRules.align.km;
            const remaining = (alignCard ? this.cards.getState(alignCard)?.remainingKm : null) ?? nextKm - this.odometer;
            if (this.alignLast) this.alignLast.innerText = `${lastAlign.km.toLocaleString('es-AR')} km (${this.formatDate(lastAlign.date)})`;
            if (this.alignRemaining) {
                this.alignRemaining.innerText = remaining <= 0 ? 'Vencido' : `${remaining.toLocaleString('es-AR')} km rest.`;
                this.alignRemaining.style.color = remaining <= 0 ? 'var(--status-red)' : 'var(--text-secondary)';
            }
        } else {
            if (this.alignLast) this.alignLast.innerText = 'Nunca';
            if (this.alignRemaining) this.alignRemaining.innerText = '-- km rest.';
        }

        if (lastRot) {
            const nextKm = lastRot.km + vRules.rot.km;
            const remaining = (rotationCard ? this.cards.getState(rotationCard)?.remainingKm : null) ?? nextKm - this.odometer;
            if (this.rotLast) this.rotLast.innerText = `${lastRot.km.toLocaleString('es-AR')} km (${this.formatDate(lastRot.date)})`;
            if (this.rotRemaining) {
                this.rotRemaining.innerText = remaining <= 0 ? 'Vencido' : `${remaining.toLocaleString('es-AR')} km rest.`;
                this.rotRemaining.style.color = remaining <= 0 ? 'var(--status-red)' : 'var(--text-secondary)';
            }
        } else {
            if (this.rotLast) this.rotLast.innerText = 'Nunca';
            if (this.rotRemaining) this.rotRemaining.innerText = '-- km rest.';
        }

        if (lastReplace) {
            const nextKm = lastReplace.km + vRules.replace.km;
            const remaining = (replaceCard ? this.cards.getState(replaceCard)?.remainingKm : null) ?? nextKm - this.odometer;
            if (this.replaceLast) this.replaceLast.innerText = `${lastReplace.km.toLocaleString('es-AR')} km (${this.formatDate(lastReplace.date)})`;
            if (this.replaceRemaining) {
                this.replaceRemaining.innerText = remaining <= 0 ? 'Vencido' : `${remaining.toLocaleString('es-AR')} km rest.`;
                this.replaceRemaining.style.color = remaining <= 0 ? 'var(--status-red)' : 'var(--text-secondary)';
            }
        } else {
            if (this.replaceLast) this.replaceLast.innerText = 'Nunca';
            if (this.replaceRemaining) this.replaceRemaining.innerText = '-- km rest.';
        }
    }

    renderHistories() {
        if (this.oilHistoryLog) {
            this.oilHistoryLog.innerHTML = '';
            const oilEntries = this.maintenanceLog.filter(m => m.type === 'Aceite y Filtros');
            if (oilEntries.length > 0) {
                const ul = document.createElement('ul');
                ul.className = 'history-list';
                ul.style.paddingLeft = '0';
                ul.style.listStyle = 'none';

                oilEntries.forEach(entry => {
                    const li = document.createElement('li');
                    li.style.display = 'flex';
                    li.style.flexDirection = 'column';
                    li.style.alignItems = 'stretch';
                    li.style.padding = '0.75rem';
                    li.style.gap = '8px';

                    const details = entry.details || {};
                    const components = [];
                    if (details.oil) components.push('Aceite');
                    if (details.filterOil) components.push('F. Aceite');
                    if (details.filterAir) components.push('F. Aire');
                    if (details.filterCabin) components.push('F. Habitáculo');
                    const entryKm = Number(entry.km);
                    const safeKm = Number.isFinite(entryKm)
                        ? entryKm.toLocaleString('es-AR')
                        : '-';
                    const safeDate = escapeHtml(this.formatDate(entry.date));

                    li.innerHTML = `
                        <div style="display:flex; justify-content:space-between; align-items:center; font-weight:600; margin-bottom: 0.25rem;">
                            <span>${safeKm} km</span>
                            <span style="font-size:0.8rem; color:var(--text-secondary);">${safeDate}</span>
                        </div>
                        <div style="display:flex; justify-content:space-between; align-items:center;">
                            <span style="font-size:0.8rem; color:var(--text-secondary);">Cambio: ${components.join(', ') || 'Ninguno'}</span>
                            <button type="button" class="btn-delete-maint icon-btn icon-btn-sm is-danger" data-tooltip="Eliminar registro" aria-label="Eliminar registro de aceite"><i class="ph ph-trash" aria-hidden="true"></i></button>
                        </div>
                    `;

                    li.querySelector('.btn-delete-maint').addEventListener('click', () => {
                        this.deleteMaintenance(entry.id);
                    });

                    ul.appendChild(li);
                });
                this.oilHistoryLog.appendChild(ul);
            } else {
                this.oilHistoryLog.innerHTML = '<p style="font-size:0.85rem; color:var(--text-secondary); text-align:center; padding: 1rem 0;">No hay servicios de aceite registrados.</p>';
            }
        }

        if (this.tiresHistoryLog) {
            this.tiresHistoryLog.innerHTML = '';
            const tiresEntries = this.maintenanceLog.filter(m => m.type !== 'Aceite y Filtros');
            if (tiresEntries.length > 0) {
                const ul = document.createElement('ul');
                ul.className = 'history-list';
                ul.style.paddingLeft = '0';
                ul.style.listStyle = 'none';

                tiresEntries.forEach(entry => {
                    const li = document.createElement('li');
                    li.style.display = 'flex';
                    li.style.flexDirection = 'column';
                    li.style.alignItems = 'stretch';
                    li.style.padding = '0.75rem';
                    li.style.gap = '8px';

                    let extraDetails = '';
                    if (entry.type === 'Reemplazo de Neumáticos' && entry.details && entry.details.position) {
                        extraDetails = ` (${entry.details.position})`;
                    }
                    const safeType = escapeHtml(entry.type || 'Mantenimiento');
                    const safeExtraDetails = escapeHtml(extraDetails);
                    const safeDate = escapeHtml(this.formatDate(entry.date));
                    const entryKm = Number(entry.km);
                    const safeKm = Number.isFinite(entryKm)
                        ? entryKm.toLocaleString('es-AR')
                        : '-';

                    li.innerHTML = `
                        <div style="display:flex; justify-content:space-between; align-items:center; font-weight:600; margin-bottom: 0.25rem;">
                            <span>${safeType}${safeExtraDetails}</span>
                            <span style="font-size:0.8rem; color:var(--text-secondary);">${safeDate}</span>
                        </div>
                        <div style="display:flex; justify-content:space-between; align-items:center;">
                            <span style="font-size:0.8rem; color:var(--text-secondary);">A los ${safeKm} km</span>
                            <button type="button" class="btn-delete-maint icon-btn icon-btn-sm is-danger" data-tooltip="Eliminar registro" aria-label="Eliminar registro de mantenimiento"><i class="ph ph-trash" aria-hidden="true"></i></button>
                        </div>
                    `;

                    li.querySelector('.btn-delete-maint').addEventListener('click', () => {
                        this.deleteMaintenance(entry.id);
                    });

                    ul.appendChild(li);
                });
                this.tiresHistoryLog.appendChild(ul);
            } else {
                this.tiresHistoryLog.innerHTML = '<p style="font-size:0.85rem; color:var(--text-secondary); text-align:center; padding: 1rem 0;">No hay historial mecánico de ruedas registrado.</p>';
            }
        }
    }
}
