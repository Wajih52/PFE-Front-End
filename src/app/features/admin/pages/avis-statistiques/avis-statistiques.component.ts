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
import { Router, RouterModule } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { forkJoin, of } from 'rxjs';
import { catchError, finalize, map } from 'rxjs/operators';
import { Chart, ChartConfiguration, registerables } from 'chart.js';
import { AvisService } from '../../../../services/avis.service';
import { ProduitService } from '../../../../services/produit.service';
import { NotificationService } from '../../../../services/notification.service';
import { RealtimeSyncService } from '../../../../core/services/realtime-sync.service';
import { AvisResponseDto, StatutAvis } from '../../../../core/models/avis.model';
import { ProduitResponse } from '../../../../core/models';
import { Categorie } from '../../../../core/models';
import { variables } from '../../../../core/environement/variables';

Chart.register(...registerables);

export type PeriodeFiltre = 'TOUT' | '30J' | '90J' | '12M' | 'ANNEE';
export type ModeVue = 'tableau' | 'cartes';
export type TriProduit = 'note-desc' | 'note-asc' | 'avis-desc' | 'cinq-desc' | 'nom-asc';
export type OngletFeed = 'recents' | 'basses' | 'attente';

export interface ProduitStatRow {
  id: number;
  nom: string;
  code: string;
  image?: string;
  categorie?: Categorie;
  categorieLabel: string;
  moyenne: number;
  nombrePublies: number;
  nombreEnAttente: number;
  nombreRejetes: number;
  nombreSignales: number;
  nombre5Etoiles: number;
  part5Etoiles: number;
  partPositifs: number;
  dernierAvisDate: Date | null;
}

interface EtoileRow {
  etoile: number;
  count: number;
  pourcentage: number;
}

interface EvolutionBucket {
  label: string;
  count: number;
  moyenne: number | null;
}

interface CategorieStat {
  key: string;
  label: string;
  moyenne: number;
  count: number;
}

const CATEGORIE_LABELS: Record<Categorie, string> = {
  [Categorie.LUMIERE]: 'Lumière',
  [Categorie.MOBILIER]: 'Mobilier',
  [Categorie.DECORATION]: 'Décoration',
  [Categorie.ACCESSOIRES]: 'Accessoires',
  [Categorie.STRUCTURE]: 'Structure',
  [Categorie.SONORISATION]: 'Sonorisation',
  [Categorie.MATERIEL_RESTAURATION]: 'Restauration'
};

@Component({
  selector: 'app-avis-statistiques',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterModule],
  templateUrl: './avis-statistiques.component.html',
  styleUrl: './avis-statistiques.component.scss'
})
export class AvisStatistiquesComponent implements OnInit, OnDestroy {
  private avisService = inject(AvisService);
  private produitService = inject(ProduitService);
  private notificationService = inject(NotificationService);
  private router = inject(Router);
  private destroyRef = inject(DestroyRef);
  private platformId = inject(PLATFORM_ID);
  readonly realtimeSync = inject(RealtimeSyncService);
  readonly isBrowser = isPlatformBrowser(this.platformId);

  private evolutionCanvas = viewChild<ElementRef<HTMLCanvasElement>>('evolutionCanvas');
  private statutsCanvas = viewChild<ElementRef<HTMLCanvasElement>>('statutsCanvas');
  private categoriesCanvas = viewChild<ElementRef<HTMLCanvasElement>>('categoriesCanvas');

  private charts: Partial<Record<'evolution' | 'statuts' | 'categories', Chart<any, any, any>>> = {};

  readonly StatutAvis = StatutAvis;
  readonly Math = Math;
  readonly categoriesOptions = Object.values(Categorie);
  readonly categorieLabels = CATEGORIE_LABELS;

  loading = signal(true);
  refreshing = signal(false);
  erreur = signal<string | null>(null);
  derniereMaj = signal<Date | null>(null);

  tousLesAvis = signal<AvisResponseDto[]>([]);
  private produitsCache = signal(new Map([] as [number, ProduitResponse][]));
  private failedImages = signal<Set<number>>(new Set());

  // Filtres & affichage
  filtrePeriode = signal<PeriodeFiltre>('TOUT');
  recherche = signal<string>('');
  filtreCategorie = signal<string>('TOUTES');
  minAvis = signal<number>(1);
  triSelectionne = signal<TriProduit>('note-desc');
  modeVue = signal<ModeVue>('tableau');
  ongletFeed = signal<OngletFeed>('recents');

  // Avis filtrés selon la période choisie
  avisPeriode = computed<AvisResponseDto[]>(() => {
    const avis = this.tousLesAvis();
    const periode = this.filtrePeriode();
    if (periode === 'TOUT') return avis;

    const now = new Date();
    let debut: Date;
    switch (periode) {
      case '30J':
        debut = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 29);
        break;
      case '90J':
        debut = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 89);
        break;
      case '12M':
        debut = new Date(now.getFullYear(), now.getMonth() - 11, 1);
        break;
      case 'ANNEE':
        debut = new Date(now.getFullYear(), 0, 1);
        break;
      default:
        return avis;
    }

    return avis.filter((a) => {
      const d = this.parseDate(a.dateAvis);
      return d !== null && d >= debut;
    });
  });

  // Avis publiés = APPROUVE + visible (cohérent avec AvisRepository et StatistiquesAvisDto)
  avisPublies = computed<AvisResponseDto[]>(() =>
    this.avisPeriode().filter((a) => a.statut === StatutAvis.APPROUVE && a.visible)
  );

  // KPIs globaux
  kpis = computed(() => {
    const tous = this.avisPeriode();
    const publies = this.avisPublies();
    const approuvesMasques = tous.filter(
      (a) => a.statut === StatutAvis.APPROUVE && !a.visible
    ).length;
    const enAttente = tous.filter((a) => a.statut === StatutAvis.EN_ATTENTE).length;
    const rejetes = tous.filter((a) => a.statut === StatutAvis.REJETE).length;
    const signales = tous.filter((a) => a.statut === StatutAvis.SIGNALE).length;
    const traites = tous.length - enAttente;

    const moyenneGlobale =
      publies.length > 0
        ? publies.reduce((acc, a) => acc + Number(a.note || 0), 0) / publies.length
        : 0;

    const positifs = publies.filter((a) => a.note >= 4).length;
    const tauxSatisfaction = publies.length > 0 ? (positifs * 100) / publies.length : 0;
    const tauxModeration = tous.length > 0 ? (traites * 100) / tous.length : 0;

    const produitsIds = new Set(publies.map((a) => a.idProduit));
    const notesBassesPubliees = publies.filter((a) => a.note <= 2).length;

    return {
      total: tous.length,
      publies: publies.length,
      approuvesMasques,
      enAttente,
      rejetes,
      signales,
      moyenneGlobale,
      tauxSatisfaction,
      tauxModeration,
      produitsEvalues: produitsIds.size,
      notesBassesPubliees
    };
  });

  // Avis en attente toutes périodes confondues (badge d'action vers Modération)
  totalEnAttenteGlobal = computed(
    () => this.tousLesAvis().filter((a) => a.statut === StatutAvis.EN_ATTENTE).length
  );

  // Distribution 5★ -> 1★ sur les avis publiés
  distributionEtoiles = computed<EtoileRow[]>(() => {
    const publies = this.avisPublies();
    const total = publies.length;
    return [5, 4, 3, 2, 1].map((etoile) => {
      const count = publies.filter((a) => a.note === etoile).length;
      return {
        etoile,
        count,
        pourcentage: total > 0 ? (count * 100) / total : 0
      };
    });
  });

  // Agrégation complète par produit
  produitsStatsTous = computed<ProduitStatRow[]>(() => {
    const cache = this.produitsCache();
    const mapProduits = new Map<number, AvisResponseDto[]>();

    for (const avis of this.avisPeriode()) {
      const list = mapProduits.get(avis.idProduit) ?? [];
      list.push(avis);
      mapProduits.set(avis.idProduit, list);
    }

    const rows: ProduitStatRow[] = [];
    for (const [id, list] of mapProduits.entries()) {
      const prod = cache.get(id);
      const publies = list.filter((a) => a.statut === StatutAvis.APPROUVE && a.visible);
      const enAttente = list.filter((a) => a.statut === StatutAvis.EN_ATTENTE).length;
      const rejetes = list.filter((a) => a.statut === StatutAvis.REJETE).length;
      const signales = list.filter((a) => a.statut === StatutAvis.SIGNALE).length;
      const nb5 = publies.filter((a) => a.note === 5).length;
      const nbPositifs = publies.filter((a) => a.note >= 4).length;

      const moyenne =
        publies.length > 0
          ? publies.reduce((acc, a) => acc + Number(a.note || 0), 0) / publies.length
          : 0;

      let dernierAvisDate: Date | null = null;
      for (const a of list) {
        const d = this.parseDate(a.dateAvis);
        if (d && (!dernierAvisDate || d > dernierAvisDate)) {
          dernierAvisDate = d;
        }
      }

      const refAvis = list[0];
      const cat = prod?.categorieProduit;
      rows.push({
        id,
        nom: prod?.nomProduit || refAvis?.nomProduit || `Produit #${id}`,
        code: prod?.codeProduit || refAvis?.codeProduit || '—',
        image: prod?.imageProduit,
        categorie: cat,
        categorieLabel: cat ? CATEGORIE_LABELS[cat] || cat : 'Non classé',
        moyenne,
        nombrePublies: publies.length,
        nombreEnAttente: enAttente,
        nombreRejetes: rejetes,
        nombreSignales: signales,
        nombre5Etoiles: nb5,
        part5Etoiles: publies.length > 0 ? (nb5 * 100) / publies.length : 0,
        partPositifs: publies.length > 0 ? (nbPositifs * 100) / publies.length : 0,
        dernierAvisDate
      });
    }

    return rows;
  });

  // Produits filtrés, seuillés et triés pour le classement
  produitsClassement = computed<ProduitStatRow[]>(() => {
    const query = this.normaliserTexte(this.recherche());
    const cat = this.filtreCategorie();
    const min = Number(this.minAvis()) || 1;
    const tri = this.triSelectionne();

    let rows = this.produitsStatsTous().filter((p) => p.nombrePublies >= min);

    if (cat !== 'TOUTES') {
      rows = rows.filter((p) => p.categorie === cat);
    }

    if (query) {
      rows = rows.filter(
        (p) =>
          this.normaliserTexte(p.nom).includes(query) ||
          this.normaliserTexte(p.code).includes(query) ||
          this.normaliserTexte(p.categorieLabel).includes(query)
      );
    }

    return [...rows].sort((a, b) => {
      switch (tri) {
        case 'note-desc':
          return b.moyenne - a.moyenne || b.nombrePublies - a.nombrePublies;
        case 'note-asc':
          return a.moyenne - b.moyenne || b.nombrePublies - a.nombrePublies;
        case 'avis-desc':
          return b.nombrePublies - a.nombrePublies || b.moyenne - a.moyenne;
        case 'cinq-desc':
          return b.part5Etoiles - a.part5Etoiles || b.nombrePublies - a.nombrePublies;
        case 'nom-asc':
          return a.nom.localeCompare(b.nom, 'fr');
        default:
          return 0;
      }
    });
  });

  // Produits à surveiller (moyenne publiée < 3.5)
  produitsASurveiller = computed<ProduitStatRow[]>(() =>
    this.produitsStatsTous()
      .filter((p) => p.nombrePublies >= 1 && p.moyenne < 3.5)
      .sort((a, b) => a.moyenne - b.moyenne || b.nombrePublies - a.nombrePublies)
      .slice(0, 5)
  );

  // Flux d'avis récents / notes basses / en attente
  feedAvis = computed<AvisResponseDto[]>(() => {
    const onglet = this.ongletFeed();
    let list = [...this.avisPeriode()];

    if (onglet === 'basses') {
      list = list.filter((a) => a.note <= 2);
    } else if (onglet === 'attente') {
      list = list.filter((a) => a.statut === StatutAvis.EN_ATTENTE);
    }

    list.sort((a, b) => {
      const da = this.parseDate(a.dateAvis)?.getTime() ?? 0;
      const db = this.parseDate(b.dateAvis)?.getTime() ?? 0;
      return db - da;
    });

    return list.slice(0, 5);
  });

  // Données des 3 graphiques Chart.js
  evolutionData = computed<EvolutionBucket[]>(() => {
    const avis = this.avisPeriode();
    const periode = this.filtrePeriode();
    const now = new Date();
    const moisCourts = ['Jan', 'Fév', 'Mar', 'Avr', 'Mai', 'Juin', 'Juil', 'Août', 'Sep', 'Oct', 'Nov', 'Déc'];

    if (periode === '30J') {
      const buckets: { key: string; label: string; count: number; notes: number[] }[] = [];
      for (let i = 29; i >= 0; i--) {
        const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
        const key = `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
        buckets.push({
          key,
          label: `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}`,
          count: 0,
          notes: []
        });
      }
      const idx = new Map(buckets.map((b) => [b.key, b]));
      for (const a of avis) {
        const d = this.parseDate(a.dateAvis);
        if (!d) continue;
        const b = idx.get(`${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`);
        if (b) {
          b.count++;
          if (a.statut === StatutAvis.APPROUVE && a.visible) {
            b.notes.push(Number(a.note));
          }
        }
      }
      return buckets.map((b) => ({
        label: b.label,
        count: b.count,
        moyenne:
          b.notes.length > 0
            ? Math.round((b.notes.reduce((s, n) => s + n, 0) / b.notes.length) * 10) / 10
            : null
      }));
    }

    const nbMois =
      periode === '90J' ? 3 : periode === 'ANNEE' ? now.getMonth() + 1 : 12;

    const buckets: { key: string; label: string; count: number; notes: number[] }[] = [];
    for (let i = nbMois - 1; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      const key = `${d.getFullYear()}-${d.getMonth()}`;
      const label = `${moisCourts[d.getMonth()]} ${String(d.getFullYear()).slice(-2)}`;
      buckets.push({ key, label, count: 0, notes: [] });
    }

    const idx = new Map(buckets.map((b) => [b.key, b]));
    for (const a of avis) {
      const d = this.parseDate(a.dateAvis);
      if (!d) continue;
      const b = idx.get(`${d.getFullYear()}-${d.getMonth()}`);
      if (b) {
        b.count++;
        if (a.statut === StatutAvis.APPROUVE && a.visible) {
          b.notes.push(Number(a.note));
        }
      }
    }

    return buckets.map((b) => ({
      label: b.label,
      count: b.count,
      moyenne:
        b.notes.length > 0
          ? Math.round((b.notes.reduce((s, n) => s + n, 0) / b.notes.length) * 10) / 10
          : null
    }));
  });

  categoriesData = computed<CategorieStat[]>(() => {
    const cache = this.produitsCache();
    const mapCat = new Map<string, { label: string; notes: number[] }>();

    for (const a of this.avisPublies()) {
      const cat = cache.get(a.idProduit)?.categorieProduit;
      const key = cat || 'AUTRE';
      const label = cat ? CATEGORIE_LABELS[cat] || cat : 'Non classé';
      const entry: { label: string; notes: number[] } = mapCat.get(key) ?? { label, notes: [] };
      entry.notes.push(Number(a.note));
      mapCat.set(key, entry);
    }

    return Array.from(mapCat.entries())
      .map(([key, v]) => ({
        key,
        label: v.label,
        count: v.notes.length,
        moyenne:
          v.notes.length > 0
            ? Math.round((v.notes.reduce((s, n) => s + n, 0) / v.notes.length) * 100) / 100
            : 0
      }))
      .sort((a, b) => b.moyenne - a.moyenne || b.count - a.count);
  });

  aFiltresActifs = computed(
    () =>
      this.filtrePeriode() !== 'TOUT' ||
      this.recherche().trim() !== '' ||
      this.filtreCategorie() !== 'TOUTES' ||
      this.minAvis() !== 1
  );

  constructor() {
    effect(() => {
      if (!this.isBrowser || this.loading()) return;
      const evoRef = this.evolutionCanvas()?.nativeElement;
      const statRef = this.statutsCanvas()?.nativeElement;
      const catRef = this.categoriesCanvas()?.nativeElement;

      const evo = this.evolutionData();
      const k = this.kpis();
      const cats = this.categoriesData();

      if (evoRef) this.renderEvolutionChart(evoRef, evo);
      if (statRef) {
        if (k.total > 0) {
          this.renderStatutsChart(statRef, k);
        } else {
          this.destroyChart('statuts');
        }
      }
      if (catRef) {
        if (cats.length > 0) {
          this.renderCategoriesChart(catRef, cats);
        } else {
          this.destroyChart('categories');
        }
      }
    });
  }

  ngOnInit(): void {
    this.chargerStatistiques(false);

    this.realtimeSync
      .onModuleUpdate('AVIS')
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => {
        this.chargerStatistiques(true);
      });
  }

  ngOnDestroy(): void {
    this.destroyAllCharts();
  }

  chargerStatistiques(silent = false): void {
    if (silent) {
      this.refreshing.set(true);
    } else {
      this.loading.set(true);
      this.erreur.set(null);
    }

    this.avisService
      .getAllAvis()
      .pipe(
        takeUntilDestroyed(this.destroyRef),
        catchError(() => {
          if (!silent) {
            this.erreur.set('Impossible de charger les statistiques des évaluations.');
          } else {
            this.notificationService.error('Erreur lors de l\'actualisation des statistiques.');
          }
          return of(null);
        })
      )
      .subscribe((avis) => {
        if (avis === null) {
          this.loading.set(false);
          this.refreshing.set(false);
          return;
        }

        this.tousLesAvis.set(avis);
        this.derniereMaj.set(new Date());

        const existing = this.produitsCache();
        const uniqueMissingIds = Array.from(
          new Set(avis.map((a) => a.idProduit).filter((id) => !!id && !existing.has(id)))
        );

        if (uniqueMissingIds.length === 0) {
          this.loading.set(false);
          this.refreshing.set(false);
          return;
        }

        const obs$ = uniqueMissingIds.map((id) =>
          this.produitService.getProduitById(id).pipe(
            map((produit) => ({ id, produit })),
            catchError(() => of(null))
          )
        );

        forkJoin(obs$)
          .pipe(
            takeUntilDestroyed(this.destroyRef),
            finalize(() => {
              this.loading.set(false);
              this.refreshing.set(false);
            })
          )
          .subscribe((results) => {
            const nextMap = new Map(this.produitsCache());
            for (const entry of results) {
              if (entry) nextMap.set(entry.id, entry.produit);
            }
            this.produitsCache.set(nextMap);
          });
      });
  }

  // ============================================
  // GRAPHES CHART.JS
  // ============================================
  private destroyChart(key: 'evolution' | 'statuts' | 'categories'): void {
    const existing = this.charts[key];
    if (existing) {
      existing.destroy();
      delete this.charts[key];
    }
  }

  private destroyAllCharts(): void {
    this.destroyChart('evolution');
    this.destroyChart('statuts');
    this.destroyChart('categories');
  }

  private renderEvolutionChart(canvas: HTMLCanvasElement, buckets: EvolutionBucket[]): void {
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    this.destroyChart('evolution');

    const config: ChartConfiguration<'bar' | 'line', (number | null)[], string> = {
      type: 'bar',
      data: {
        labels: buckets.map((b) => b.label),
        datasets: [
          {
            type: 'bar',
            label: 'Avis reçus',
            data: buckets.map((b) => b.count),
            backgroundColor: 'rgba(15, 23, 42, 0.78)',
            hoverBackgroundColor: '#0f172a',
            borderRadius: 6,
            yAxisID: 'yCount',
            barPercentage: 0.65
          },
          {
            type: 'line',
            label: 'Note moyenne (/5)',
            data: buckets.map((b) => b.moyenne),
            borderColor: '#C8A882',
            backgroundColor: 'rgba(200, 168, 130, 0.16)',
            borderWidth: 2.5,
            tension: 0.35,
            spanGaps: true,
            pointRadius: 3.5,
            pointHoverRadius: 6,
            pointBackgroundColor: '#C8A882',
            pointBorderColor: '#ffffff',
            pointBorderWidth: 1.5,
            yAxisID: 'yNote'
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
            labels: {
              usePointStyle: true,
              boxWidth: 8,
              color: '#334155',
              font: { size: 12, weight: 600 }
            }
          },
          tooltip: {
            backgroundColor: '#0f172a',
            titleColor: '#C8A882',
            bodyColor: '#f8fafc',
            borderColor: '#C8A882',
            borderWidth: 1,
            padding: 10
          }
        },
        scales: {
          x: {
            grid: { display: false },
            ticks: { color: '#64748b', font: { size: 11 }, maxRotation: 40 }
          },
          yCount: {
            type: 'linear',
            position: 'left',
            beginAtZero: true,
            ticks: { color: '#64748b', precision: 0 },
            grid: { color: 'rgba(15, 23, 42, 0.06)' }
          },
          yNote: {
            type: 'linear',
            position: 'right',
            min: 0,
            max: 5,
            ticks: { color: '#9f7d54', stepSize: 1 },
            grid: { display: false }
          }
        }
      }
    };

    this.charts.evolution = new Chart(ctx, config);
  }

  private renderStatutsChart(
    canvas: HTMLCanvasElement,
    k: ReturnType<typeof this.kpis>
  ): void {
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    this.destroyChart('statuts');

    const config: ChartConfiguration<'doughnut'> = {
      type: 'doughnut',
      data: {
        labels: [
          'Approuvés visibles',
          'Approuvés masqués',
          'En attente',
          'Rejetés',
          'Signalés'
        ],
        datasets: [
          {
            data: [k.publies, k.approuvesMasques, k.enAttente, k.rejetes, k.signales],
            backgroundColor: ['#059669', '#C8A882', '#d97706', '#dc2626', '#7c3aed'],
            borderColor: '#ffffff',
            borderWidth: 2,
            hoverOffset: 6
          }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        cutout: '68%',
        plugins: {
          legend: {
            position: 'bottom',
            labels: {
              usePointStyle: true,
              boxWidth: 8,
              padding: 12,
              color: '#334155',
              font: { size: 11 }
            }
          },
          tooltip: {
            backgroundColor: '#0f172a',
            titleColor: '#C8A882',
            bodyColor: '#f8fafc',
            borderColor: '#C8A882',
            borderWidth: 1,
            padding: 10
          }
        }
      }
    };

    this.charts.statuts = new Chart(ctx, config);
  }

  private renderCategoriesChart(canvas: HTMLCanvasElement, cats: CategorieStat[]): void {
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    this.destroyChart('categories');

    const config: ChartConfiguration<'bar'> = {
      type: 'bar',
      data: {
        labels: cats.map((c) => `${c.label} (${c.count})`),
        datasets: [
          {
            label: 'Note moyenne (/5)',
            data: cats.map((c) => c.moyenne),
            backgroundColor: cats.map((c) =>
              c.moyenne >= 4 ? '#C8A882' : c.moyenne >= 3 ? '#d97706' : '#dc2626'
            ),
            hoverBackgroundColor: '#0f172a',
            borderRadius: 6,
            barPercentage: 0.6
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
            borderColor: '#C8A882',
            borderWidth: 1,
            padding: 10,
            callbacks: {
              label: (context) => {
                const v = context.parsed.x;
                return v !== null && v !== undefined ? `Moyenne : ${v.toFixed(2)} / 5` : '';
              }
            }
          }
        },
        scales: {
          x: {
            min: 0,
            max: 5,
            ticks: { color: '#64748b', stepSize: 1 },
            grid: { color: 'rgba(15, 23, 42, 0.06)' }
          },
          y: {
            ticks: { color: '#334155', font: { size: 12, weight: 600 } },
            grid: { display: false }
          }
        }
      }
    };

    this.charts.categories = new Chart(ctx, config);
  }

  // ============================================
  // ACTIONS UTILISATEUR & EXPORT CSV
  // ============================================
  reinitialiserFiltres(): void {
    this.filtrePeriode.set('TOUT');
    this.recherche.set('');
    this.filtreCategorie.set('TOUTES');
    this.minAvis.set(1);
    this.triSelectionne.set('note-desc');
  }

  voirDetailsProduit(id: number): void {
    this.router.navigate(['/admin/produits', id, 'avis']);
  }

  allerModeration(): void {
    this.router.navigate(['/admin/avis/moderation']);
  }

  exporterCsv(): void {
    if (!this.isBrowser) return;
    const rows = this.produitsClassement();
    if (rows.length === 0) {
      this.notificationService.info('Aucune donnée à exporter pour les filtres actuels.');
      return;
    }

    const escapeCsv = (val: string | number): string => {
      let s = String(val ?? '');
      if (/^[=+\-@]/.test(s)) s = `'${s}`;
      return `"${s.replace(/"/g, '""')}"`;
    };

    const headers = [
      'Rang',
      'Code',
      'Produit',
      'Catégorie',
      'Note moyenne',
      'Avis publiés',
      'En attente',
      'Rejetés',
      'Signalés',
      'Part 5 étoiles (%)',
      'Part 4-5 étoiles (%)'
    ];

    const lines = [
      headers.map(escapeCsv).join(';'),
      ...rows.map((r, i) =>
        [
          i + 1,
          r.code,
          r.nom,
          r.categorieLabel,
          r.moyenne.toFixed(2).replace('.', ','),
          r.nombrePublies,
          r.nombreEnAttente,
          r.nombreRejetes,
          r.nombreSignales,
          r.part5Etoiles.toFixed(1).replace('.', ','),
          r.partPositifs.toFixed(1).replace('.', ',')
        ]
          .map(escapeCsv)
          .join(';')
      )
    ];

    const blob = new Blob(['\uFEFF' + lines.join('\r\n')], {
      type: 'text/csv;charset=utf-8;'
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    const dateIso = new Date().toISOString().slice(0, 10);
    link.href = url;
    link.download = `statistiques-avis-elegant-hive-${dateIso}.csv`;
    link.click();
    URL.revokeObjectURL(url);
    this.notificationService.success('Export CSV téléchargé avec succès.');
  }

  // ============================================
  // HELPERS
  // ============================================
  getImageUrl(path?: string): string {
    if (!path) return '';
    if (path.startsWith('http') || path.startsWith('data:')) return path;
    return `${variables.apiImg}${path.startsWith('/') ? '' : '/'}${path}`;
  }

  imageEstValide(p: ProduitStatRow): boolean {
    return !!p.image && !this.failedImages().has(p.id);
  }

  onImageError(id: number): void {
    const next = new Set(this.failedImages());
    next.add(id);
    this.failedImages.set(next);
  }

  getNoteClass(moyenne: number): string {
    if (moyenne >= 4.2) return 'note-high';
    if (moyenne >= 3.5) return 'note-mid';
    return 'note-low';
  }

  getStatutLabel(statut: StatutAvis): string {
    switch (statut) {
      case StatutAvis.APPROUVE:
        return 'Approuvé';
      case StatutAvis.EN_ATTENTE:
        return 'En attente';
      case StatutAvis.REJETE:
        return 'Rejeté';
      case StatutAvis.SIGNALE:
        return 'Signalé';
      default:
        return statut;
    }
  }

  getStatutClass(statut: StatutAvis): string {
    switch (statut) {
      case StatutAvis.APPROUVE:
        return 'badge-approuve';
      case StatutAvis.EN_ATTENTE:
        return 'badge-attente';
      case StatutAvis.REJETE:
        return 'badge-rejete';
      case StatutAvis.SIGNALE:
        return 'badge-signale';
      default:
        return '';
    }
  }

  formatDate(raw: unknown): string {
    const d = this.parseDate(raw);
    if (!d) return '—';
    return d.toLocaleDateString('fr-FR', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric'
    });
  }

  formatDateHeure(raw: unknown): string {
    const d = this.parseDate(raw);
    if (!d) return '—';
    return d.toLocaleDateString('fr-FR', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    });
  }

  private parseDate(raw: unknown): Date | null {
    if (!raw) return null;
    if (raw instanceof Date) return isNaN(raw.getTime()) ? null : raw;
    if (Array.isArray(raw) && raw.length >= 3) {
      const [y, m, d, h = 0, min = 0, s = 0] = raw;
      const dt = new Date(Number(y), Number(m) - 1, Number(d), Number(h), Number(min), Number(s));
      return isNaN(dt.getTime()) ? null : dt;
    }
    const dt = new Date(raw as string | number);
    return isNaN(dt.getTime()) ? null : dt;
  }

  private normaliserTexte(valeur?: string): string {
    return (valeur || '')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .trim();
  }
}
