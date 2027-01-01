import {
  Component,
  DestroyRef,
  ElementRef,
  OnDestroy,
  OnInit,
  PLATFORM_ID,
  computed,
  effect,
  inject,
  signal,
  viewChild
} from '@angular/core';
import { CommonModule, isPlatformBrowser } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterModule } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Subject, debounceTime, finalize } from 'rxjs';
import { Chart, ChartConfiguration, ChartDataset, registerables } from 'chart.js';

import { StatistiquesService } from '../../../../services/statistiques.service';
import {
  AiManagerService,
  AnalyseAiHistoriqueResponse,
  AiAnalysisFocus,
  AiNiveauVigilance, AiSummaryResponse
} from '../../../../services/ai-manager-service.service';
import { NotificationService } from '../../../../services/notification.service';
import { RealtimeSyncService } from '../../../../core/services/realtime-sync.service';
import {
  DashboardStatistiques,
  TopEmploye,
  TopProduit
} from '../../../../core/models/statistiques.model';
import { variables } from '../../../../core/environement/variables';

Chart.register(...registerables);

type OngletActif = 'overview' | 'catalogue' | 'equipe' | 'ia';
type FiltrePeriode = 'moisActuel' | '7J' | '30J' | 'TRIMESTRE' | 'ANNEE' | 'personnalise';
type ModeEvolution = 'combine' | 'ca' | 'reservations';
type ModeTopProduits = 'locations' | 'ca';

interface CategorieRow {
  key: string;
  label: string;
  valeur: number;
  pourcentage: number;
}

interface InsightItem {
  icon: string;
  label: string;
  value: string;
  meta: string;
  tone: 'gold' | 'slate' | 'success' | 'info' | 'warning';
}

interface AlerteItem {
  label: string;
  value: number;
  icon: string;
  route: string;
  severity: 'danger' | 'warning' | 'info' | 'neutral';
  hint: string;
}

interface AiTextSegment {
  text: string;
  bold: boolean;
}

interface AiLineBlock {
  kind: 'heading' | 'bullet' | 'paragraph';
  segments: AiTextSegment[];
}

const CATEGORIE_LABELS: Record<string, string> = {
  LUMIERE: 'Lumière',
  MOBILIER: 'Mobilier',
  DECORATION: 'Décoration',
  ACCESSOIRES: 'Accessoires',
  STRUCTURE: 'Structure',
  SONORISATION: 'Sonorisation',
  MATERIEL_RESTAURATION: 'Restauration'
};

const STATUT_RESERVATION_LABELS: Record<string, string> = {
  EN_ATTENTE: 'En attente',
  CONFIRME: 'Confirmée',
  ANNULE: 'Annulée',
  TERMINE: 'Terminée'
};

const STATUT_RESERVATION_COLORS: Record<string, string> = {
  CONFIRME: '#059669',
  EN_ATTENTE: '#d97706',
  TERMINE: '#64748b',
  ANNULE: '#dc2626'
};

const CHART_PALETTE = [
  '#0f172a',
  '#C8A882',
  '#334155',
  '#9f7d54',
  '#64748b',
  '#b8986f',
  '#059669'
];



@Component({
  selector: 'app-dashboard-statistiques',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterModule],
  templateUrl: './dashboard-statistiques.component.html',
  styleUrl: './dashboard-statistiques.component.scss'
})
export class DashboardStatistiquesComponent implements OnInit, OnDestroy {
  private readonly statistiquesService = inject(StatistiquesService);
  private readonly aiManagerService = inject(AiManagerService);
  private readonly notificationService = inject(NotificationService);
  readonly realtimeSync = inject(RealtimeSyncService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly platformId = inject(PLATFORM_ID);
  private readonly isBrowser = isPlatformBrowser(this.platformId);

  // ==================== ÉTAT PRINCIPAL ====================
  stats = signal<DashboardStatistiques | null>(null);
  loading = signal(true);
  refreshing = signal(false);
  error = signal<string | null>(null);
  derniereMaj = signal<Date | null>(null);

  ongletActif = signal<OngletActif>('overview');
  periodFilter = signal<FiltrePeriode>('moisActuel');
  showCustomPicker = signal(false);
  dateDebut = signal('');
  dateFin = signal('');
  validationPeriode = signal<string | null>(null);

  modeEvolution = signal<ModeEvolution>('combine');
  modeTopProduits = signal<ModeTopProduits>('locations');

  exportingPdf = signal(false);
  exportingExcel = signal(false);

  failedProductImages = signal<Set<number>>(new Set());
  failedEmployeeImages = signal<Set<number>>(new Set());

  // ==================== ASSISTANT IA ====================
  aiSummary = signal<string | null>(null);
  aiLoading = signal(false);
  readonly aiFocusOptions: { value: AiAnalysisFocus; label: string; icon: string }[] = [
    { value: 'GLOBAL', label: 'Vue globale', icon: 'dashboard' },
    { value: 'COMMERCIAL_FINANCE', label: 'Commercial & Finance', icon: 'payments' },
    { value: 'STOCK_MAINTENANCE', label: 'Stock & Maintenance', icon: 'inventory_2' },
    { value: 'LOGISTIQUE_RH', label: 'Logistique & RH', icon: 'local_shipping' }
  ];
  readonly selectedAiFocus = signal<AiAnalysisFocus>('GLOBAL');
  readonly latestAiMeta = signal<AiSummaryResponse | null>(null);
  readonly activeAiVigilance = computed<AiNiveauVigilance | null>(() => {
    if (this.aiSummary()) {
      return this.latestAiMeta()?.niveauVigilance ?? null;
    }
    return this.selectedAiAnalysis()?.niveauVigilance ?? null;
  });

  readonly activeAiFocus = computed<AiAnalysisFocus>(() => {
    if (this.aiSummary()) {
      return this.latestAiMeta()?.focus ?? this.selectedAiFocus();
    }
    return this.selectedAiAnalysis()?.focus ?? 'GLOBAL';
  });
  aiError = signal<string | null>(null);
  aiHistory = signal<AnalyseAiHistoriqueResponse[]>([]);
  selectedAiAnalysis = signal<AnalyseAiHistoriqueResponse | null>(null);
  historyLoading = signal(false);
  historyError = signal<string | null>(null);
  copiedAi = signal(false);

  // ==================== RÉFÉRENCES CANVAS ====================
  evolutionCanvas = viewChild<ElementRef<HTMLCanvasElement>>('evolutionCanvas');
  statutsCanvas = viewChild<ElementRef<HTMLCanvasElement>>('statutsCanvas');
  topProduitsCanvas = viewChild<ElementRef<HTMLCanvasElement>>('topProduitsCanvas');
  caCategorieCanvas = viewChild<ElementRef<HTMLCanvasElement>>('caCategorieCanvas');
  notesCategorieCanvas = viewChild<ElementRef<HTMLCanvasElement>>('notesCategorieCanvas');
  equipeCanvas = viewChild<ElementRef<HTMLCanvasElement>>('equipeCanvas');

  private charts: Partial<Record<string, Chart<any, any, any>>> = {};
  private readonly realtimeTrigger$ = new Subject<void>();

  // ==================== COMPUTEDS ====================
  estModePeriode = computed(() => this.periodFilter() !== 'moisActuel');

  periodeLabel = computed(() => {
    const s = this.stats();
    if (!s?.dateDebut || !s?.dateFin) return 'Période en cours';
    return `Du ${this.formatDateCourte(s.dateDebut)} au ${this.formatDateCourte(s.dateFin)}`;
  });

  tauxConfirmation = computed(() => {
    const s = this.stats();
    if (!s || !s.nombreTotalReservations) return 0;
    return ((s.nombreReservationsConfirmees ?? 0) * 100) / s.nombreTotalReservations;
  });

  hasEvolutionData = computed(() => {
    const s = this.stats();
    return (s?.evolutionCA12Mois?.length ?? 0) > 0 || (s?.evolutionReservations12Mois?.length ?? 0) > 0;
  });

  repartitionEntries = computed(() => {
    const map = this.stats()?.repartitionReservationsParStatut;
    if (!map) return [];
    const total = Object.values(map).reduce((sum, v) => sum + (Number(v) || 0), 0);
    return Object.entries(map).map(([key, val]) => {
      const count = Number(val) || 0;
      return {
        key,
        label: STATUT_RESERVATION_LABELS[key] ?? key,
        count,
        pourcentage: total > 0 ? (count * 100) / total : 0,
        color: STATUT_RESERVATION_COLORS[key] ?? '#94a3b8'
      };
    });
  });

  repartitionTotal = computed(() =>
    this.repartitionEntries().reduce((sum, e) => sum + e.count, 0)
  );

  topProduitsActifs = computed<TopProduit[]>(() => {
    const s = this.stats();
    if (!s) return [];
    const loues = s.topProduitsLoues ?? [];
    const parCa = s.topProduitsCA ?? [];
    if (this.modeTopProduits() === 'ca') {
      if (parCa.length > 0) return parCa;
      return [...loues].sort((a, b) => (b.chiffreAffaires ?? 0) - (a.chiffreAffaires ?? 0));
    }
    return loues;
  });

  totalCaTopProduits = computed(() =>
    this.topProduitsActifs().reduce((sum, p) => sum + (Number(p.chiffreAffaires) || 0), 0)
  );

  caCategoriesList = computed<CategorieRow[]>(() => {
    const map = this.stats()?.caParCategorie;
    if (!map) return [];
    const entries = Object.entries(map).map(([key, val]) => ({
      key,
      label: CATEGORIE_LABELS[key] ?? key,
      valeur: Number(val) || 0
    }));
    const total = entries.reduce((sum, e) => sum + e.valeur, 0);
    return entries
      .sort((a, b) => b.valeur - a.valeur)
      .map((e) => ({
        ...e,
        pourcentage: total > 0 ? (e.valeur * 100) / total : 0
      }));
  });

  hasNotesCategories = computed(() => {
    const map = this.stats()?.moyenneNotesParCategorie;
    return !!map && Object.keys(map).length > 0;
  });

  topEmployesList = computed<TopEmploye[]>(() =>
    this.stats()?.topEmployesLivraisons ?? []
  );

  totalLivraisonsTopEquipe = computed(() =>
    this.topEmployesList().reduce((sum, e) => sum + (Number(e.nombreLivraisons) || 0), 0)
  );

  alertesList = computed<AlerteItem[]>(() => {
    const s = this.stats();
    if (!s || this.estModePeriode()) return [];
    const stock = s.produitsStockCritique ?? 0;
    const retards = s.paiementsEnRetard ?? 0;
    const reclam = s.reclamationsEnCours ?? 0;
    const livs = s.livraisonsAujourdhui ?? 0;
    const retours = s.retoursAujourdhui ?? 0;
    return [
      {
        label: 'Stock critique',
        value: stock,
        icon: 'inventory_2',
        route: '/admin/produits',
        severity: stock > 0 ? 'danger' : 'neutral',
        hint: stock > 0 ? 'Réapprovisionnement requis' : 'Niveaux sains'
      },
      {
        label: 'Paiements en retard',
        value: retards,
        icon: 'payments',
        route: '/admin/paiements',
        severity: retards > 0 ? 'danger' : 'neutral',
        hint: retards > 0 ? 'Relance client à prévoir' : 'Aucun retard'
      },
      {
        label: 'Réclamations ouvertes',
        value: reclam,
        icon: 'report_problem',
        route: '/admin/reclamations',
        severity: reclam > 0 ? 'warning' : 'neutral',
        hint: reclam > 0 ? 'À traiter rapidement' : 'Aucune en cours'
      },
      {
        label: 'Livraisons du jour',
        value: livs,
        icon: 'local_shipping',
        route: '/admin/livraisons',
        severity: livs > 0 ? 'info' : 'neutral',
        hint: livs > 0 ? 'Suivre le planning' : 'Aucune prévue'
      },
      {
        label: 'Retours attendus',
        value: retours,
        icon: 'assignment_return',
        route: '/admin/livraisons',
        severity: retours > 0 ? 'info' : 'neutral',
        hint: retours > 0 ? 'Contrôle qualité au dépôt' : 'Aucun retour'
      }
    ];
  });

  nombreAlertesCritiques = computed(() => {
    const s = this.stats();
    if (!s || this.estModePeriode()) return 0;
    return (s.produitsStockCritique ?? 0) + (s.paiementsEnRetard ?? 0) + (s.reclamationsEnCours ?? 0);
  });

  insightsList = computed<InsightItem[]>(() => {
    const s = this.stats();
    if (!s) return [];
    const items: InsightItem[] = [];

    const evoCA = s.evolutionCA12Mois ?? [];
    if (evoCA.length > 0) {
      const best = [...evoCA].sort((a, b) => (b.chiffreAffaires ?? 0) - (a.chiffreAffaires ?? 0))[0];
      if ((best?.chiffreAffaires ?? 0) > 0) {
        items.push({
          icon: 'workspace_premium',
          label: 'Meilleur mois CA',
          value: this.formatMoisCourt(best.mois),
          meta: this.formatCurrency(best.chiffreAffaires),
          tone: 'gold'
        });
      }
    }

    const evoRes = s.evolutionReservations12Mois ?? [];
    if (evoRes.length > 0) {
      const peak = [...evoRes].sort((a, b) => (b.nombreReservations ?? 0) - (a.nombreReservations ?? 0))[0];
      if ((peak?.nombreReservations ?? 0) > 0) {
        items.push({
          icon: 'event_available',
          label: 'Pic de réservations',
          value: this.formatMoisCourt(peak.mois),
          meta: `${peak.nombreReservations} réservation(s)`,
          tone: 'slate'
        });
      }
    }

    const cats = this.caCategoriesList();
    if (cats.length > 0 && cats[0].valeur > 0) {
      items.push({
        icon: 'category',
        label: 'Catégorie motrice',
        value: cats[0].label,
        meta: `${cats[0].pourcentage.toFixed(1)}% du CA catégories`,
        tone: 'info'
      });
    }

    const notesMap = s.moyenneNotesParCategorie;
    if (notesMap) {
      const bestNote = Object.entries(notesMap)
        .map(([k, v]) => ({ key: k, note: Number(v) || 0 }))
        .sort((a, b) => b.note - a.note)[0];
      if (bestNote && bestNote.note > 0) {
        items.push({
          icon: 'star',
          label: 'Meilleure satisfaction',
          value: CATEGORIE_LABELS[bestNote.key] ?? bestNote.key,
          meta: `${bestNote.note.toFixed(1)} / 5`,
          tone: 'success'
        });
      }
    }

    const topProd = this.topProduitsActifs()[0];
    if (topProd && items.length < 4) {
      items.push({
        icon: 'local_fire_department',
        label: 'Produit phare',
        value: topProd.nomProduit,
        meta: `${topProd.nombreLocations} location(s) · ${this.formatCurrency(topProd.chiffreAffaires)}`,
        tone: 'warning'
      });
    }

    return items.slice(0, 4);
  });

  activeAiText = computed(() => {
    if (this.aiSummary()) return this.aiSummary()!;
    return this.selectedAiAnalysis()?.summary ?? '';
  });

  activeAiBlocks = computed<AiLineBlock[]>(() => {
    const raw = this.activeAiText();
    if (!raw.trim()) return [];
    return raw
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.length > 0)
      .map((line) => {
        if (/^#{1,3}\s+/.test(line)) {
          return { kind: 'heading' as const, segments: this.parseInlineBold(line.replace(/^#{1,3}\s+/, '')) };
        }
        if (/^(\*\*[^*]+\*\*:?)$/.test(line)) {
          return { kind: 'heading' as const, segments: [{ text: line.replace(/\*\*/g, ''), bold: true }] };
        }
        if (/^([-*•]|\d+[.)])\s+/.test(line)) {
          return { kind: 'bullet' as const, segments: this.parseInlineBold(line.replace(/^([-*•]|\d+[.)])\s+/, '')) };
        }
        return { kind: 'paragraph' as const, segments: this.parseInlineBold(line) };
      });
  });

  constructor() {
    effect(() => {
      if (!this.isBrowser || this.loading()) return;
      const s = this.stats();
      if (!s) {
        this.destroyAllCharts();
        return;
      }

      // Lecture réactive pour déclencher la mise à jour au changement d'onglet/mode
      this.ongletActif();
      const evoMode = this.modeEvolution();
      const topMode = this.modeTopProduits();

      const evoEl = this.evolutionCanvas()?.nativeElement;
      const statEl = this.statutsCanvas()?.nativeElement;
      const topEl = this.topProduitsCanvas()?.nativeElement;
      const catEl = this.caCategorieCanvas()?.nativeElement;
      const notesEl = this.notesCategorieCanvas()?.nativeElement;
      const empEl = this.equipeCanvas()?.nativeElement;

      if (evoEl && this.hasEvolutionData()) {
        this.renderEvolutionChart(evoEl, s, evoMode);
      } else {
        this.destroyChart('evolution');
      }

      if (statEl && this.repartitionTotal() > 0) {
        this.renderStatutsChart(statEl);
      } else {
        this.destroyChart('statuts');
      }

      const produits = this.topProduitsActifs();
      if (topEl && produits.length > 0) {
        this.renderTopProduitsChart(topEl, produits, topMode);
      } else {
        this.destroyChart('topProduits');
      }

      const cats = this.caCategoriesList();
      if (catEl && cats.length > 0) {
        this.renderCAParCategorieChart(catEl, cats);
      } else {
        this.destroyChart('caCategorie');
      }

      if (notesEl && s.moyenneNotesParCategorie && Object.keys(s.moyenneNotesParCategorie).length > 0) {
        this.renderNotesParCategorieChart(notesEl, s.moyenneNotesParCategorie);
      } else {
        this.destroyChart('notesCategorie');
      }

      const emps = this.topEmployesList();
      if (empEl && emps.length > 0) {
        this.renderEquipeChart(empEl, emps);
      } else {
        this.destroyChart('equipe');
      }
    });
  }

  ngOnInit(): void {
    this.loadStatistiques(false);
    this.loadAiHistory();

    this.realtimeTrigger$
      .pipe(debounceTime(800), takeUntilDestroyed(this.destroyRef))
      .subscribe(() => {
        if (!this.estModePeriode()) {
          this.loadStatistiques(true);
        }
      });

    this.realtimeSync
      .onModuleUpdate([
        'RESERVATION',
        'DEVIS',
        'PAIEMENT',
        'LIVRAISON',
        'RECLAMATION',
        'PRODUIT',
        'STOCK',
        'AVIS',
        'POINTAGE'
      ])
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.realtimeTrigger$.next());
  }

  ngOnDestroy(): void {
    this.destroyAllCharts();
  }

  // ==================== CHARGEMENT & FILTRES ====================
  loadStatistiques(silent = false): void {
    if (silent) {
      this.refreshing.set(true);
    } else {
      this.loading.set(true);
      this.error.set(null);
    }

    const request =
      this.estModePeriode() && this.dateDebut() && this.dateFin()
        ? this.statistiquesService.getDashboardStatistiquesPeriode(this.dateDebut(), this.dateFin())
        : this.statistiquesService.getDashboardStatistiques();

    request
      .pipe(
        takeUntilDestroyed(this.destroyRef),
        finalize(() => {
          this.loading.set(false);
          this.refreshing.set(false);
        })
      )
      .subscribe({
        next: (data) => {
          this.stats.set(data);
          this.derniereMaj.set(new Date());
          this.failedProductImages.set(new Set());
          this.failedEmployeeImages.set(new Set());
        },
        error: () => {
          if (silent) {
            this.notificationService.error('Erreur lors de l’actualisation  des statistiques.');
          } else {
            this.error.set('Impossible de charger les statistiques de la plateforme.');
          }
        }
      });
  }

  selectionnerPeriode(periode: FiltrePeriode): void {
    this.validationPeriode.set(null);

    if (periode === 'personnalise') {
      this.showCustomPicker.set(true);
      if (!this.dateDebut() || !this.dateFin()) {
        const now = new Date();
        this.dateDebut.set(this.toIsoDate(new Date(now.getFullYear(), now.getMonth(), 1)));
        this.dateFin.set(this.toIsoDate(now));
      }
      return;
    }

    this.showCustomPicker.set(false);
    this.periodFilter.set(periode);

    if (periode === 'moisActuel') {
      this.dateDebut.set('');
      this.dateFin.set('');
      this.loadStatistiques(false);
      return;
    }

    const now = new Date();
    const debut = new Date(now);
    if (periode === '7J') {
      debut.setDate(now.getDate() - 6);
    } else if (periode === '30J') {
      debut.setDate(now.getDate() - 29);
    } else if (periode === 'TRIMESTRE') {
      debut.setMonth(Math.floor(now.getMonth() / 3) * 3, 1);
    } else if (periode === 'ANNEE') {
      debut.setMonth(0, 1);
    }

    this.dateDebut.set(this.toIsoDate(debut));
    this.dateFin.set(this.toIsoDate(now));
    this.loadStatistiques(false);
  }

  appliquerPeriodePersonnalisee(): void {
    const debut = this.dateDebut();
    const fin = this.dateFin();
    if (!debut || !fin) {
      this.validationPeriode.set('Veuillez renseigner une date de début et une date de fin.');
      return;
    }
    if (debut > fin) {
      this.validationPeriode.set('La date de début doit être antérieure ou égale à la date de fin.');
      return;
    }
    this.validationPeriode.set(null);
    this.periodFilter.set('personnalise');
    this.loadStatistiques(false);
  }

  revenirVueGlobale(): void {
    this.selectionnerPeriode('moisActuel');
  }

  changerOnglet(onglet: OngletActif): void {
    this.ongletActif.set(onglet);
  }

  // ==================== ASSISTANT IA ====================
  changerFocusIa(focus: AiAnalysisFocus): void {
    this.selectedAiFocus.set(focus);
  }

  genererAnalyseIa(): void {
    if (this.aiLoading()) return;
    const focus = this.selectedAiFocus();
    this.aiLoading.set(true);
    this.aiError.set(null);
    this.aiSummary.set(null);
    this.latestAiMeta.set(null);
    this.copiedAi.set(false);

    this.aiManagerService
      .getSummary(focus)
      .pipe(
        takeUntilDestroyed(this.destroyRef),
        finalize(() => this.aiLoading.set(false))
      )
      .subscribe({
        next: (response) => {
          if (response.success === false) {
            this.aiError.set(response.summary || "Impossible de générer l'analyse IA pour le moment.");
            this.notificationService.error(
              response.summary || "Échec de la génération de l'analyse IA."
            );
            return;
          }

          this.aiSummary.set(response.summary);
          this.latestAiMeta.set(response);
          this.notificationService.success('Nouvelle analyse IA générée.');
          this.loadAiHistory(true);
        },
        error: () => {
          this.aiError.set("Impossible de générer l'analyse IA pour le moment.");
        }
      });
  }

  loadAiHistory(selectLatest = false): void {
    this.historyLoading.set(true);
    this.historyError.set(null);

    this.aiManagerService
      .getHistory()
      .pipe(
        takeUntilDestroyed(this.destroyRef),
        finalize(() => this.historyLoading.set(false))
      )
      .subscribe({
        next: (history) => {
          this.aiHistory.set(history);
          if ((selectLatest || !this.selectedAiAnalysis()) && history.length > 0) {
            this.selectedAiAnalysis.set(history[0]);
          }
        },
        error: () => {
          this.historyError.set("Impossible de charger l'historique des analyses IA.");
        }
      });
  }

  selectAiAnalysis(analysis: AnalyseAiHistoriqueResponse): void {
    this.selectedAiAnalysis.set(analysis);
    this.aiSummary.set(null);
    this.latestAiMeta.set(null);
    this.aiError.set(null);
    this.copiedAi.set(false);
  }

  getFocusLabel(focus?: string | null): string {
    return this.aiFocusOptions.find((f) => f.value === focus)?.label ?? 'Vue globale';
  }

  getVigilanceLabel(niveau?: string | null): string {
    switch (niveau) {
      case 'CRITIQUE':
        return 'Critique';
      case 'A_SURVEILLER':
        return 'À surveiller';
      case 'SAINE':
        return 'Saine';
      default:
        return '';
    }
  }

  getVigilanceClass(niveau?: string | null): string {
    switch (niveau) {
      case 'CRITIQUE':
        return 'vigilance-critique';
      case 'A_SURVEILLER':
        return 'vigilance-warning';
      case 'SAINE':
        return 'vigilance-saine';
      default:
        return '';
    }
  }

  copierAnalyseIa(): void {
    const text = this.activeAiText();
    if (!this.isBrowser || !text) return;
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(text).then(() => {
        this.copiedAi.set(true);
        this.notificationService.success('Analyse copiée dans le presse-papiers.');
        setTimeout(() => this.copiedAi.set(false), 2000);
      });
    }
  }

  telechargerAnalyseTxt(analysis: AnalyseAiHistoriqueResponse | null): void {
    if (!this.isBrowser) return;
    const text = this.aiSummary() || analysis?.summary;
    if (!text) return;
    const dateStr = analysis ? this.formatAiDate(analysis.createdAt) : this.formatDateHeure(new Date());
    const auteur = analysis?.generatedBy || 'ADMIN';
    const idLabel = analysis ? `-${analysis.id}` : '';
    const focusLabel = this.getFocusLabel(this.activeAiFocus());
    const vigilance = this.getVigilanceLabel(this.activeAiVigilance()) || 'Non évalué';
    const content = `Analyse IA — Assistant Manager Elegant Hive\nDate : ${dateStr}\nMode : ${focusLabel}\nVigilance : ${vigilance}\nGénérée par : ${auteur}\n\n${text}\n`;
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    this.downloadFile(blob, `analyse-ia${idLabel}-${this.toIsoDate(new Date())}.txt`);
  }

  // ==================== EXPORTS PDF / EXCEL / CSV ====================
  telechargerPDF(): void {
    if (this.exportingPdf() || !this.isBrowser) return;
    this.exportingPdf.set(true);
    if (this.estModePeriode()) {
      this.notificationService.show({
        message: 'Le rapport PDF serveur est généré sur la vue globale (mois actuel).',
        type: 'info'
      });
    }
    this.statistiquesService
      .telechargerRapportPDF()
      .pipe(
        takeUntilDestroyed(this.destroyRef),
        finalize(() => this.exportingPdf.set(false))
      )
      .subscribe({
        next: (blob) => {
          this.downloadFile(blob, `rapport_statistiques_${this.toIsoDate(new Date())}.pdf`);
          this.notificationService.success('Rapport PDF téléchargé.');
        },
        error: () => this.notificationService.error('Erreur lors du téléchargement du PDF.')
      });
  }

  telechargerExcel(): void {
    if (this.exportingExcel() || !this.isBrowser) return;
    this.exportingExcel.set(true);
    if (this.estModePeriode()) {
      this.notificationService.show({
        message: 'Le rapport Excel serveur est généré sur la vue globale (mois actuel).',
        type: 'info'
      });
    }
    this.statistiquesService
      .telechargerRapportExcel()
      .pipe(
        takeUntilDestroyed(this.destroyRef),
        finalize(() => this.exportingExcel.set(false))
      )
      .subscribe({
        next: (blob) => {
          this.downloadFile(blob, `rapport_statistiques_${this.toIsoDate(new Date())}.xlsx`);
          this.notificationService.success('Rapport Excel téléchargé.');
        },
        error: () => this.notificationService.error('Erreur lors du téléchargement du rapport Excel.')
      });
  }

  exporterCsv(): void {
    const s = this.stats();
    if (!this.isBrowser || !s) return;

    const escape = (v: string | number | undefined | null) =>
      `"${String(v ?? '').replace(/"/g, '""')}"`;

    const lines: string[] = [
      ['Section', 'Indicateur / Nom', 'Valeur 1', 'Valeur 2', 'Valeur 3'].map(escape).join(';'),
      ['KPI', this.estModePeriode() ? 'CA Période (TND)' : 'CA Total (TND)', s.chiffreAffairesTotal ?? 0, s.dateDebut, s.dateFin].map(escape).join(';'),
      ['KPI', 'Total réservations', s.nombreTotalReservations ?? 0, '', ''].map(escape).join(';'),
      ['KPI', 'Réservations confirmées', s.nombreReservationsConfirmees ?? 0, `${this.tauxConfirmation().toFixed(1)}%`, ''].map(escape).join(';'),
      ['KPI', 'Panier moyen (TND)', s.panierMoyen ?? 0, '', ''].map(escape).join(';')
    ];

    if (!this.estModePeriode()) {
      lines.push(
        ['KPI', 'CA mois actuel (TND)', s.chiffreAffairesMoisActuel ?? 0, `${(s.evolutionCAMensuel ?? 0).toFixed(1)}%`, ''].map(escape).join(';'),
        ['KPI', 'Taux de conversion (%)', (s.tauxConversion ?? 0).toFixed(1), '', ''].map(escape).join(';'),
        ['KPI', 'Devis en attente', s.nombreDevisEnAttente ?? 0, '', ''].map(escape).join(';'),
        ['KPI', 'Clients', s.nombreClients ?? 0, `+${s.nouveauxClientsMois ?? 0} ce mois`, ''].map(escape).join(';')
      );
    }

    for (const c of this.caCategoriesList()) {
      lines.push(['Catégorie CA', c.label, c.valeur.toFixed(2), `${c.pourcentage.toFixed(1)}%`, ''].map(escape).join(';'));
    }

    for (const p of this.topProduitsActifs()) {
      lines.push(
        ['Top Produit', p.nomProduit, p.codeProduit, `${p.nombreLocations} loc.`, (p.chiffreAffaires ?? 0).toFixed(2)].map(escape).join(';')
      );
    }

    const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
    this.downloadFile(blob, `synthese-elegant-hive-${this.toIsoDate(new Date())}.csv`);
    this.notificationService.success('Synthèse CSV exportée.');
  }

  // ==================== GRAPHIQUES CHART.JS ====================
  private destroyChart(key: string): void {
    const existing = this.charts[key];
    if (existing) {
      existing.destroy();
      delete this.charts[key];
    }
  }

  private destroyAllCharts(): void {
    Object.keys(this.charts).forEach((k) => this.destroyChart(k));
  }

  private renderEvolutionChart(
    canvas: HTMLCanvasElement,
    stats: DashboardStatistiques,
    mode: ModeEvolution
  ): void {
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    this.destroyChart('evolution');

    const caList = stats.evolutionCA12Mois ?? [];
    const resList = stats.evolutionReservations12Mois ?? [];
    const labels = (caList.length >= resList.length ? caList : resList).map((m) =>
      this.formatMoisCourt(m.mois)
    );

    const gradient = ctx.createLinearGradient(0, 0, 0, 260);
    gradient.addColorStop(0, 'rgba(200, 168, 130, 0.35)');
    gradient.addColorStop(1, 'rgba(200, 168, 130, 0.02)');

    const datasets: ChartDataset<'bar' | 'line', number[]>[] = [];
    if (mode === 'combine' || mode === 'reservations') {
      datasets.push({
        type: 'bar' as const,
        label: 'Réservations',
        data: resList.map((m) => m.nombreReservations ?? 0),
        backgroundColor: mode === 'reservations' ? '#0f172a' : 'rgba(15, 23, 42, 0.80)',
        hoverBackgroundColor: '#0f172a',
        borderRadius: 6,
        barPercentage: 0.62,
        yAxisID: 'yRes'
      });
    }
    if (mode === 'combine' || mode === 'ca') {
      datasets.push({
        type: 'line' as const,
        label: "Chiffre d'affaires (TND)",
        data: caList.map((m) => m.chiffreAffaires ?? 0),
        borderColor: '#C8A882',
        backgroundColor: gradient,
        fill: true,
        borderWidth: 2.5,
        tension: 0.36,
        pointRadius: 3.5,
        pointHoverRadius: 6,
        pointBackgroundColor: '#C8A882',
        pointBorderColor: '#ffffff',
        pointBorderWidth: 1.5,
        yAxisID: 'yCa'
      });
    }

    const scales: NonNullable<
      NonNullable<ChartConfiguration<'bar' | 'line', number[], string>['options']>['scales']
    > = {
      x: {
        grid: { display: false },
        ticks: { color: '#64748b', font: { size: 11 } }
      }
    };

    if (mode === 'combine' || mode === 'ca') {
      scales['yCa'] = {
        type: 'linear' as const,
        position: (mode === 'combine' ? 'right' : 'left') as 'left' | 'right',
        beginAtZero: true,
        grid: { display: mode === 'ca', color: 'rgba(148, 163, 184, 0.16)' },
        ticks: {
          color: '#9f7d54',
          font: { size: 11 },
          callback: (value: string | number) => this.formatMontantCourt(Number(value))
        }
      };
    }

    if (mode === 'combine' || mode === 'reservations') {
      scales['yRes'] = {
        type: 'linear' as const,
        position: 'left' as const,
        beginAtZero: true,
        grid: { color: 'rgba(148, 163, 184, 0.16)' },
        ticks: { color: '#334155', precision: 0, font: { size: 11 } }
      };
    }

    const config: ChartConfiguration<'bar' | 'line', number[], string> = {
      type: 'bar',
      data: { labels, datasets },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        interaction: { mode: 'index', intersect: false },
        plugins: {
          legend: {
            position: 'top',
            align: 'end',
            labels: { usePointStyle: true, boxWidth: 8, color: '#334155', font: { size: 12 } }
          },
          tooltip: {
            backgroundColor: '#0f172a',
            titleColor: '#C8A882',
            bodyColor: '#f8fafc',
            borderColor: 'rgba(200, 168, 130, 0.45)',
            borderWidth: 1,
            padding: 12,
            callbacks: {
              label: (item) => {
                const v = Number(item.parsed.y) || 0;
                if (item.dataset.yAxisID === 'yCa') {
                  return ` ${item.dataset.label}: ${this.formatCurrency(v)}`;
                }
                return ` ${item.dataset.label}: ${this.formatNumber(v)}`;
              }
            }
          }
        },
        scales
      }
    };

    this.charts['evolution'] = new Chart(ctx, config);
  }

  private renderStatutsChart(canvas: HTMLCanvasElement): void {
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    this.destroyChart('statuts');

    const entries = this.repartitionEntries();
    const total = this.repartitionTotal();

    const config: ChartConfiguration<'doughnut'> = {
      type: 'doughnut',
      data: {
        labels: entries.map((e) => e.label),
        datasets: [
          {
            data: entries.map((e) => e.count),
            backgroundColor: entries.map((e) => e.color),
            borderColor: '#ffffff',
            borderWidth: 3,
            hoverOffset: 7
          }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        cutout: '68%',
        plugins: {
          legend: { display: false },
          tooltip: {
            backgroundColor: '#0f172a',
            titleColor: '#C8A882',
            bodyColor: '#f8fafc',
            borderColor: 'rgba(200, 168, 130, 0.45)',
            borderWidth: 1,
            padding: 11,
            callbacks: {
              label: (item) => {
                const pct = total > 0 ? ((item.parsed * 100) / total).toFixed(1) : '0';
                return ` ${item.label}: ${item.parsed} (${pct}%)`;
              }
            }
          }
        }
      }
    };

    this.charts['statuts'] = new Chart(ctx, config);
  }

  private renderTopProduitsChart(
    canvas: HTMLCanvasElement,
    produits: TopProduit[],
    mode: ModeTopProduits
  ): void {
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    this.destroyChart('topProduits');

    const items = produits.slice(0, 10);
    const labels = items.map((p) =>
      p.nomProduit.length > 26 ? `${p.nomProduit.slice(0, 25)}…` : p.nomProduit
    );
    const data = items.map((p) =>
      mode === 'ca' ? Number(p.chiffreAffaires) || 0 : Number(p.nombreLocations) || 0
    );

    const config: ChartConfiguration<'bar'> = {
      type: 'bar',
      data: {
        labels,
        datasets: [
          {
            label: mode === 'ca' ? 'Chiffre d’affaires (TND)' : 'Locations',
            data,
            backgroundColor: items.map((_, i) => (i === 0 ? '#0f172a' : i < 3 ? '#B8986F' : '#C8A882')),
            hoverBackgroundColor: '#0f172a',
            borderRadius: 6,
            barPercentage: 0.68
          }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        indexAxis: 'y',
        plugins: {
          legend: { display: false },
          tooltip: {
            backgroundColor: '#0f172a',
            titleColor: '#C8A882',
            bodyColor: '#f8fafc',
            borderColor: 'rgba(200, 168, 130, 0.45)',
            borderWidth: 1,
            padding: 11,
            callbacks: {
              title: (t) => items[t[0].dataIndex]?.nomProduit ?? '',
              label: (item) => {
                const v = Number(item.parsed.x) || 0;
                return mode === 'ca'
                  ? ` CA : ${this.formatCurrency(v)}`
                  : ` Locations : ${this.formatNumber(v)}`;
              }
            }
          }
        },
        scales: {
          x: {
            beginAtZero: true,
            grid: { color: 'rgba(148, 163, 184, 0.16)' },
            ticks: {
              color: '#64748b',
              font: { size: 11 },
              callback: (v) => (mode === 'ca' ? this.formatMontantCourt(Number(v)) : `${v}`)
            }
          },
          y: {
            grid: { display: false },
            ticks: { color: '#334155', font: { size: 11.5 } }
          }
        }
      }
    };

    this.charts['topProduits'] = new Chart(ctx, config);
  }

  private renderCAParCategorieChart(canvas: HTMLCanvasElement, cats: CategorieRow[]): void {
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    this.destroyChart('caCategorie');

    const config: ChartConfiguration<'bar'> = {
      type: 'bar',
      data: {
        labels: cats.map((c) => c.label),
        datasets: [
          {
            label: 'CA par catégorie (TND)',
            data: cats.map((c) => c.valeur),
            backgroundColor: cats.map((_, i) => CHART_PALETTE[i % CHART_PALETTE.length]),
            borderRadius: 7,
            barPercentage: 0.62
          }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { display: false },
          tooltip: {
            backgroundColor: '#0f172a',
            titleColor: '#C8A882',
            bodyColor: '#f8fafc',
            borderColor: 'rgba(200, 168, 130, 0.45)',
            borderWidth: 1,
            padding: 11,
            callbacks: {
              label: (item) => {
                const row = cats[item.dataIndex];
                return ` ${this.formatCurrency(row.valeur)} (${row.pourcentage.toFixed(1)}%)`;
              }
            }
          }
        },
        scales: {
          x: {
            grid: { display: false },
            ticks: { color: '#334155', font: { size: 11 } }
          },
          y: {
            beginAtZero: true,
            grid: { color: 'rgba(148, 163, 184, 0.16)' },
            ticks: {
              color: '#64748b',
              font: { size: 11 },
              callback: (v) => this.formatMontantCourt(Number(v))
            }
          }
        }
      }
    };

    this.charts['caCategorie'] = new Chart(ctx, config);
  }

  private renderNotesParCategorieChart(
    canvas: HTMLCanvasElement,
    map: Record<string, number>
  ): void {
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    this.destroyChart('notesCategorie');

    const keys = Object.keys(map);
    const config: ChartConfiguration<'radar'> = {
      type: 'radar',
      data: {
        labels: keys.map((k) => CATEGORIE_LABELS[k] ?? k),
        datasets: [
          {
            label: 'Note moyenne (/5)',
            data: keys.map((k) => Number(map[k]) || 0),
            backgroundColor: 'rgba(200, 168, 130, 0.28)',
            borderColor: '#0f172a',
            borderWidth: 2,
            pointBackgroundColor: '#C8A882',
            pointBorderColor: '#0f172a',
            pointBorderWidth: 1.5,
            pointRadius: 4.5,
            pointHoverRadius: 6.5
          }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { display: false },
          tooltip: {
            backgroundColor: '#0f172a',
            titleColor: '#C8A882',
            bodyColor: '#f8fafc',
            callbacks: {
              label: (item) => ` Note : ${(Number(item.parsed.r) || 0).toFixed(1)} / 5`
            }
          }
        },
        scales: {
          r: {
            beginAtZero: true,
            min: 0,
            max: 5,
            ticks: { stepSize: 1, color: '#64748b', backdropColor: 'transparent' },
            grid: { color: 'rgba(148, 163, 184, 0.25)' },
            angleLines: { color: 'rgba(148, 163, 184, 0.25)' },
            pointLabels: { color: '#1e293b', font: { size: 11.5, weight: 'bold' } }
          }
        }
      }
    };

    this.charts['notesCategorie'] = new Chart(ctx, config);
  }

  private renderEquipeChart(canvas: HTMLCanvasElement, emps: TopEmploye[]): void {
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    this.destroyChart('equipe');

    const config: ChartConfiguration<'bar' | 'line', number[], string> = {
      type: 'bar',
      data: {
        labels: emps.map((e) => e.nomComplet.split(' ')[0] || e.nomComplet),
        datasets: [
          {
            type: 'bar' as const,
            label: 'Livraisons effectuées',
            data: emps.map((e) => e.nombreLivraisons ?? 0),
            backgroundColor: '#0f172a',
            borderRadius: 6,
            barPercentage: 0.56,
            yAxisID: 'yLiv'
          },
          {
            type: 'line' as const,
            label: 'Taux de présence (%)',
            data: emps.map((e) => e.tauxPresence ?? 0),
            borderColor: '#C8A882',
            backgroundColor: '#C8A882',
            borderWidth: 2.5,
            tension: 0.3,
            pointRadius: 5,
            yAxisID: 'yPres'
          }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        interaction: { mode: 'index', intersect: false },
        plugins: {
          legend: {
            position: 'top',
            align: 'end',
            labels: { usePointStyle: true, boxWidth: 8, color: '#334155', font: { size: 12 } }
          },
          tooltip: {
            backgroundColor: '#0f172a',
            titleColor: '#C8A882',
            bodyColor: '#f8fafc',
            borderColor: 'rgba(200, 168, 130, 0.45)',
            borderWidth: 1,
            callbacks: {
              title: (t) => emps[t[0].dataIndex]?.nomComplet ?? '',
              label: (item) =>
                item.dataset.yAxisID === 'yPres'
                  ? ` Présence : ${(Number(item.parsed.y) || 0).toFixed(1)}%`
                  : ` Livraisons : ${item.parsed.y}`
            }
          }
        },
        scales: {
          x: { grid: { display: false }, ticks: { color: '#334155' } },
          yLiv: {
            type: 'linear' as const,
            position: 'left' as const,
            beginAtZero: true,
            grid: { color: 'rgba(148, 163, 184, 0.16)' },
            ticks: { precision: 0, color: '#334155' }
          },
          yPres: {
            type: 'linear' as const,
            position: 'right' as const,
            min: 0,
            max: 100,
            grid: { display: false },
            ticks: { color: '#9f7d54', callback: (v: string | number) => `${v}%` }
          }
        }
      }
    };

    this.charts['equipe'] = new Chart(ctx, config);
  }

  // ==================== UTILITAIRES ====================
  getImageUrl(path?: string): string {
    if (!path) return '';
    if (path.startsWith('http') || path.startsWith('data:')) return path;
    return `${variables.apiImg}${path.startsWith('/') ? '' : '/'}${path}`;
  }

  hasValidProductImage(p: TopProduit): boolean {
    return !!p.imageProduit && !this.failedProductImages().has(p.idProduit);
  }

  onProductImageError(id: number): void {
    const next = new Set(this.failedProductImages());
    next.add(id);
    this.failedProductImages.set(next);
  }

  hasValidEmployeeImage(e: TopEmploye): boolean {
    return !!e.imageProfil && !this.failedEmployeeImages().has(e.idEmploye);
  }

  onEmployeeImageError(id: number): void {
    const next = new Set(this.failedEmployeeImages());
    next.add(id);
    this.failedEmployeeImages.set(next);
  }

  getInitials(nomComplet: string): string {
    return (nomComplet || 'EH')
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((p) => p[0]?.toUpperCase() ?? '')
      .join('');
  }

  formatNumber(value: number | undefined | null): string {
    if (value === undefined || value === null || Number.isNaN(value)) return '0';
    return value.toLocaleString('fr-FR');
  }

  formatCurrency(value: number | undefined | null): string {
    if (value === undefined || value === null || Number.isNaN(value)) return '0,00 TND';
    return `${value.toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} TND`;
  }

  formatMontantCourt(value: number): string {
    if (Math.abs(value) >= 1000) return `${(value / 1000).toFixed(1).replace('.', ',')} k`;
    return `${Math.round(value)}`;
  }

  formatPercentage(value: number | undefined | null): string {
    if (value === undefined || value === null || Number.isNaN(value)) return '0,0%';
    return `${value.toFixed(1).replace('.', ',')}%`;
  }

  getEvolutionClass(value: number | undefined | null): string {
    if (value === undefined || value === null) return 'neutral';
    return value >= 0 ? 'positive' : 'negative';
  }

  formatAiDate(date: string): string {
    const d = new Date(date);
    return Number.isNaN(d.getTime()) ? date : d.toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' });
  }

  formatDateHeure(date: Date): string {
    return date.toLocaleString('fr-FR', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit' });
  }

  formatDateCourte(dateIso: string): string {
    const parts = dateIso.slice(0, 10).split('-');
    return parts.length === 3 ? `${parts[2]}/${parts[1]}/${parts[0]}` : dateIso;
  }

  private formatMoisCourt(mois: string): string {
    if (!mois) return '';
    const [m, y] = mois.trim().split(/\s+/);
    const short = m.length > 4 ? `${m.slice(0, 3)}.` : m;
    const cap = short.charAt(0).toUpperCase() + short.slice(1);
    return y ? `${cap} ${y.slice(-2)}` : cap;
  }

  private parseInlineBold(line: string): AiTextSegment[] {
    const parts = line.split(/(\*\*[^*]+\*\*)/g).filter(Boolean);
    return parts.map((part) =>
      part.startsWith('**') && part.endsWith('**')
        ? { text: part.slice(2, -2), bold: true }
        : { text: part, bold: false }
    );
  }

  private toIsoDate(date: Date): string {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, '0');
    const d = String(date.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  private downloadFile(blob: Blob, filename: string): void {
    if (!this.isBrowser) return;
    const url = window.URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.URL.revokeObjectURL(url);
  }
}
