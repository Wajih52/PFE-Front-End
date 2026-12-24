import { Component, DestroyRef, OnInit, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';

import { InstanceProduitService } from '../../../../services/instance-produit.service';
import { NotificationService } from '../../../../services/notification.service';
import { RealtimeSyncService } from '../../../../core/services/realtime-sync.service';
import {
  EtatPhysique,
  EtatPhysiqueLabels,
  InstanceProduitResponse,
  MouvementStockResponse,
  StatutInstance,
  StatutInstanceLabels,
  TypeMouvement,
  TypeMouvementLabels
} from '../../../../core/models';

export type InstanceHistoriqueKpiFilter = 'ALL' | 'LOCATIONS' | 'MAINTENANCE';
export type InstanceHistoriqueViewMode = 'timeline' | 'table';
export type InstanceMouvementCategory =
  | 'entree'
  | 'sortie'
  | 'reservation'
  | 'maintenance'
  | 'neutre';

@Component({
  selector: 'app-instance-historique',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './instance-historique.component.html',
  styleUrls: ['./instance-historique.component.scss']
})
export class InstanceHistoriqueComponent implements OnInit {
  // ==================================
  // INJECTION DES DÉPENDANCES
  // ==================================
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly instanceService = inject(InstanceProduitService);
  private readonly notificationService = inject(NotificationService);
  private readonly realtimeSync = inject(RealtimeSyncService);
  private readonly destroyRef = inject(DestroyRef);

  // ===============================
  // DONNÉES & ÉTATS UI
  // ==============================
  numeroSerie = '';
  instance: InstanceProduitResponse | null = null;

  mouvements: MouvementStockResponse[] = [];
  filteredMouvements: MouvementStockResponse[] = [];
  paginatedMouvements: MouvementStockResponse[] = [];

  isLoading = true;
  isRefreshing = false;
  errorMessage = '';

  // Mode d'affichage & filtre KPI
  viewMode: InstanceHistoriqueViewMode = 'timeline';
  activeKpiFilter: InstanceHistoriqueKpiFilter = 'ALL';

  // Critères de filtrage
  searchTerm = '';
  filterType: TypeMouvement | '' = '';
  filterDateDebut = '';
  filterDateFin = '';
  filterUtilisateur = '';

  // Pagination
  currentPage = 1;
  itemsPerPage = 15;
  totalPages = 1;

  // Statistiques de l'instance
  stats = {
    totalMouvements: 0,
    totalLocations: 0,
    totalMaintenances: 0,
    dernierMouvement: null as Date | null
  };

  // ==========================================
  // RÉFÉRENTIELS EXPOSÉS AU TEMPLATE
  // =========================================
  readonly TypeMouvement = TypeMouvement;
  readonly TypeMouvementLabels = TypeMouvementLabels;
  readonly StatutInstance = StatutInstance;
  readonly StatutInstanceLabels = StatutInstanceLabels;
  readonly EtatPhysique = EtatPhysique;
  readonly EtatPhysiqueLabels = EtatPhysiqueLabels;

  typesDisponibles: TypeMouvement[] = [];

  private readonly typesLocations: TypeMouvement[] = [
    TypeMouvement.RESERVATION,
    TypeMouvement.ANNULATION_RESERVATION,
    TypeMouvement.LIVRAISON,
    TypeMouvement.RETOUR
  ];

  private readonly typesMaintenances: TypeMouvement[] = [
    TypeMouvement.MAINTENANCE,
    TypeMouvement.RETOUR_MAINTENANCE,
    TypeMouvement.PRODUIT_ENDOMMAGE
  ];

  // ================================
  // CYCLE DE VIE
  // ================================
  ngOnInit(): void {
    this.route.params
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((params) => {
        const serial = params['numeroSerie'];
        if (!serial) {
          this.errorMessage = "Numéro de série d'instance manquant.";
          this.isLoading = false;
          return;
        }
        this.numeroSerie = serial;
        this.loadInstanceInfo();
        this.loadHistorique();
      });

    this.realtimeSync
      .onModuleUpdate(['INSTANCE', 'STOCK', 'RESERVATION', 'LIVRAISON'])
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => {
        if (this.numeroSerie) {
          this.loadInstanceInfo();
          this.loadHistorique(true);
        }
      });
  }

  // ===============================
  // CHARGEMENT DES DONNÉES
  // ===============================
  loadInstanceInfo(): void {
    this.instanceService.getInstanceByNumeroSerie(this.numeroSerie).subscribe({
      next: (data) => {
        this.instance = data;
      },
      error: (error) => {
        console.warn('Détails complémentaires de l’instance indisponibles:', error);
      }
    });
  }

  loadHistorique(silent = false): void {
    if (!silent) {
      this.isLoading = true;
    } else {
      this.isRefreshing = true;
    }
    this.errorMessage = '';

    this.instanceService.getHistoriqueMouvementsInstance(this.numeroSerie).subscribe({
      next: (data) => {
        this.mouvements = data || [];
        this.typesDisponibles = [...new Set(this.mouvements.map((m) => m.typeMouvement))];
        this.calculateStats();
        this.applyFilters(false);
        this.isLoading = false;
        this.isRefreshing = false;
      },
      error: (error) => {
        console.error('Erreur chargement historique instance:', error);
        if (!silent) {
          this.errorMessage =
            error.error?.message || "Erreur lors du chargement de l'historique de l'instance.";
        }
        this.isLoading = false;
        this.isRefreshing = false;
      }
    });
  }

  rafraichir(): void {
    if (this.isLoading || this.isRefreshing) return;
    this.loadInstanceInfo();
    this.loadHistorique(true);
  }

  // ==============================
  // STATISTIQUES & FILTRAGE
  // ==============================
  calculateStats(): void {
    this.stats.totalMouvements = this.mouvements.length;

    this.stats.totalLocations = this.mouvements.filter((m) =>
      this.typesLocations.includes(m.typeMouvement)
    ).length;

    this.stats.totalMaintenances = this.mouvements.filter((m) =>
      this.typesMaintenances.includes(m.typeMouvement)
    ).length;

    this.stats.dernierMouvement =
      this.mouvements.length > 0 ? new Date(this.mouvements[0].dateMouvement) : null;
  }

  setKpiFilter(filter: InstanceHistoriqueKpiFilter): void {
    this.activeKpiFilter =
      this.activeKpiFilter === filter && filter !== 'ALL' ? 'ALL' : filter;
    this.applyFilters();
  }

  applyFilters(resetPage = true): void {
    let result = [...this.mouvements];

    // 1. Filtre rapide KPI
    if (this.activeKpiFilter === 'LOCATIONS') {
      result = result.filter((m) => this.typesLocations.includes(m.typeMouvement));
    } else if (this.activeKpiFilter === 'MAINTENANCE') {
      result = result.filter((m) => this.typesMaintenances.includes(m.typeMouvement));
    }

    // 2. Filtre par type de mouvement
    if (this.filterType) {
      result = result.filter((m) => m.typeMouvement === this.filterType);
    }

    // 3. Filtre par date de début (00:00:00 heure locale)
    if (this.filterDateDebut) {
      const [year, month, day] = this.filterDateDebut.split('-').map(Number);
      const debut = new Date(year, month - 1, day, 0, 0, 0, 0);
      result = result.filter((m) => new Date(m.dateMouvement) >= debut);
    }

    // 4. Filtre par date de fin (23:59:59 heure locale)
    if (this.filterDateFin) {
      const [year, month, day] = this.filterDateFin.split('-').map(Number);
      const fin = new Date(year, month - 1, day, 23, 59, 59, 999);
      result = result.filter((m) => new Date(m.dateMouvement) <= fin);
    }

    // 5. Filtre par utilisateur
    if (this.filterUtilisateur.trim()) {
      const userTerm = this.filterUtilisateur.toLowerCase().trim();
      result = result.filter((m) => m.effectuePar?.toLowerCase().includes(userTerm));
    }

    // 6. Recherche globale (motif, référence réservation, utilisateur)
    if (this.searchTerm.trim()) {
      const term = this.searchTerm.toLowerCase().trim();
      result = result.filter(
        (m) =>
          m.motif?.toLowerCase().includes(term) ||
          m.referenceReservation?.toLowerCase().includes(term) ||
          m.effectuePar?.toLowerCase().includes(term)
      );
    }

    this.filteredMouvements = result;
    this.totalPages = Math.max(
      1,
      Math.ceil(this.filteredMouvements.length / this.itemsPerPage)
    );

    if (resetPage || this.currentPage > this.totalPages) {
      this.currentPage = 1;
    }

    this.updatePagination();
  }

  hasActiveFilters(): boolean {
    return !!(
      this.activeKpiFilter !== 'ALL' ||
      this.searchTerm.trim() ||
      this.filterType ||
      this.filterDateDebut ||
      this.filterDateFin ||
      this.filterUtilisateur.trim()
    );
  }

  resetFilters(): void {
    this.activeKpiFilter = 'ALL';
    this.searchTerm = '';
    this.filterType = '';
    this.filterDateDebut = '';
    this.filterDateFin = '';
    this.filterUtilisateur = '';
    this.applyFilters();
  }

  // =========================================================================
  // PAGINATION
  // =========================================================================
  onPageSizeChange(): void {
    this.totalPages = Math.max(
      1,
      Math.ceil(this.filteredMouvements.length / this.itemsPerPage)
    );
    this.currentPage = 1;
    this.updatePagination();
  }

  updatePagination(): void {
    const start = (this.currentPage - 1) * this.itemsPerPage;
    const end = start + this.itemsPerPage;
    this.paginatedMouvements = this.filteredMouvements.slice(start, end);
  }

  goToPage(page: number): void {
    if (page >= 1 && page <= this.totalPages) {
      this.currentPage = page;
      this.updatePagination();
    }
  }

  getVisiblePages(): (number | string)[] {
    const total = this.totalPages;
    const current = this.currentPage;

    if (total <= 7) {
      return Array.from({ length: total }, (_, i) => i + 1);
    }

    const pages: (number | string)[] = [1];
    if (current > 3) pages.push('...');

    const start = Math.max(2, current - 1);
    const end = Math.min(total - 1, current + 1);
    for (let i = start; i <= end; i++) {
      pages.push(i);
    }

    if (current < total - 2) pages.push('...');
    pages.push(total);
    return pages;
  }

  // =========================================================================
  // HELPERS VISUELS & FORMATAGE
  // =========================================================================
  getMouvementCategory(type: TypeMouvement): InstanceMouvementCategory {
    if (
      [
        TypeMouvement.CREATION,
        TypeMouvement.AJOUT_INSTANCE,
        TypeMouvement.AJOUT_STOCK,
        TypeMouvement.ENTREE_STOCK,
        TypeMouvement.RETOUR_MAINTENANCE,
        TypeMouvement.RETOUR,
        TypeMouvement.ANNULATION_RESERVATION,
        TypeMouvement.REACTIVATION
      ].includes(type)
    ) {
      return 'entree';
    }
    if (
      [
        TypeMouvement.SUPPRESSION_INSTANCE,
        TypeMouvement.RETRAIT_STOCK,
        TypeMouvement.LIVRAISON,
        TypeMouvement.PRODUIT_ENDOMMAGE,
        TypeMouvement.DESACTIVATION
      ].includes(type)
    ) {
      return 'sortie';
    }
    if (type === TypeMouvement.RESERVATION) {
      return 'reservation';
    }
    if (
      type === TypeMouvement.MAINTENANCE ||
      type === TypeMouvement.CORRECTION_STOCK
    ) {
      return 'maintenance';
    }
    return 'neutre';
  }

  getIconForMouvement(type: TypeMouvement): string {
    const icons: Record<TypeMouvement, string> = {
      [TypeMouvement.CREATION]: 'auto_awesome',
      [TypeMouvement.AJOUT_STOCK]: 'add_box',
      [TypeMouvement.ENTREE_STOCK]: 'move_to_inbox',
      [TypeMouvement.RETRAIT_STOCK]: 'outbox',
      [TypeMouvement.CORRECTION_STOCK]: 'tune',
      [TypeMouvement.RESERVATION]: 'event_available',
      [TypeMouvement.ANNULATION_RESERVATION]: 'event_busy',
      [TypeMouvement.MAINTENANCE]: 'build',
      [TypeMouvement.RETOUR_MAINTENANCE]: 'verified',
      [TypeMouvement.LIVRAISON]: 'local_shipping',
      [TypeMouvement.RETOUR]: 'assignment_return',
      [TypeMouvement.PRODUIT_ENDOMMAGE]: 'report_problem',
      [TypeMouvement.REACTIVATION]: 'lock_open',
      [TypeMouvement.DESACTIVATION]: 'lock',
      [TypeMouvement.AJOUT_INSTANCE]: 'qr_code_2',
      [TypeMouvement.SUPPRESSION_INSTANCE]: 'delete_forever'
    };
    return icons[type] || 'history';
  }

  getStatutClass(statut: StatutInstance): string {
    const classes: Record<StatutInstance, string> = {
      [StatutInstance.DISPONIBLE]: 'status-disponible',
      [StatutInstance.EN_ATTENTE]: 'status-attente',
      [StatutInstance.EN_LIVRAISON]: 'status-livraison',
      [StatutInstance.EN_RETOUR]: 'status-retour',
      [StatutInstance.EN_MAINTENANCE]: 'status-maintenance',
      [StatutInstance.HORS_SERVICE]: 'status-hors-service',
      [StatutInstance.PERDU]: 'status-perdu',
      [StatutInstance.EN_UTILISATION]: 'status-utilisation'
    };
    return classes[statut] || '';
  }

  getEtatPhysiqueClass(etat: EtatPhysique): string {
    const classes: Record<EtatPhysique, string> = {
      [EtatPhysique.NEUF]: 'etat-neuf',
      [EtatPhysique.BON_ETAT]: 'etat-bon',
      [EtatPhysique.ETAT_MOYEN]: 'etat-moyen',
      [EtatPhysique.USAGE]: 'etat-usage',
      [EtatPhysique.ENDOMMAGE]: 'etat-endommage'
    };
    return classes[etat] || '';
  }

  formatDate(date: string | Date): string {
    return new Date(date).toLocaleString('fr-FR', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    });
  }

  // =========================================================================
  // EXPORT CSV & NAVIGATION
  // =========================================================================
  exportToCSV(): void {
    if (this.filteredMouvements.length === 0) return;

    const headers = [
      'Numéro de série',
      'Produit',
      'Date',
      'Type de mouvement',
      'Réservation',
      'Début location',
      'Fin location',
      'Motif',
      'Effectué par'
    ];

    const escapeCsv = (val: string | number | undefined | null): string =>
      `"${String(val ?? '').replace(/"/g, '""')}"`;

    const rows = this.filteredMouvements.map((m) => [
      escapeCsv(this.numeroSerie),
      escapeCsv(this.instance?.nomProduit || m.nomProduit),
      escapeCsv(this.formatDate(m.dateMouvement)),
      escapeCsv(TypeMouvementLabels[m.typeMouvement] || m.typeMouvement),
      escapeCsv(m.referenceReservation || m.idReservation),
      escapeCsv(m.dateDebut ? new Date(m.dateDebut).toLocaleDateString('fr-FR') : ''),
      escapeCsv(m.dateFin ? new Date(m.dateFin).toLocaleDateString('fr-FR') : ''),
      escapeCsv(m.motif),
      escapeCsv(m.effectuePar)
    ]);

    const csvContent = [headers.join(';'), ...rows.map((r) => r.join(';'))].join('\n');
    const blob = new Blob(['\ufeff' + csvContent], {
      type: 'text/csv;charset=utf-8;'
    });

    const link = document.createElement('a');
    const dateStr = new Date().toISOString().split('T')[0];

    link.href = URL.createObjectURL(blob);
    link.download = `historique_instance_${this.numeroSerie}_${dateStr}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(link.href);

    this.notificationService.success('Export CSV généré avec succès');
  }

  goToInstanceDetail(): void {
    if (!this.instance) return;
    this.router.navigate(['/admin/instances', this.instance.idInstance]);
  }

  goBack(): void {
    const queryParams = this.instance ? { idProduit: this.instance.idProduit } : undefined;
    this.router.navigate(['/admin/instances'], { queryParams });
  }
}
