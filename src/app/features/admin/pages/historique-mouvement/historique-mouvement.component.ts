import { Component, DestroyRef, OnInit, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterModule } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';

import { ProduitService } from '../../../../services/produit.service';
import { NotificationService } from '../../../../services/notification.service';
import { RealtimeSyncService } from '../../../../core/services/realtime-sync.service';
import {
  MouvementStockResponse,
  ProduitResponse,
  TypeMouvement,
  TypeMouvementLabels,
  TypeProduit,
  TypeProduitLabels
} from '../../../../core/models';

export type MouvementKpiFilter = 'ALL' | 'ENTREES' | 'SORTIES';
export type MouvementViewMode = 'timeline' | 'table';
export type MouvementCategory = 'entree' | 'sortie' | 'reservation' | 'maintenance' | 'neutre';

@Component({
  selector: 'app-historique-mouvement',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterModule],
  templateUrl: './historique-mouvement.component.html',
  styleUrls: ['./historique-mouvement.component.scss']
})
export class HistoriqueMouvementComponent implements OnInit {
  // =========================================================================
  // INJECTION DES DÉPENDANCES
  // =========================================================================
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly produitService = inject(ProduitService);
  private readonly notificationService = inject(NotificationService);
  private readonly realtimeSync = inject(RealtimeSyncService);
  private readonly destroyRef = inject(DestroyRef);

  // =========================================================================
  // DONNÉES & ÉTATS UI
  // =========================================================================
  idProduit!: number;
  produit: ProduitResponse | null = null;

  allMouvements: MouvementStockResponse[] = [];
  filteredMouvements: MouvementStockResponse[] = [];
  paginatedMouvements: MouvementStockResponse[] = [];

  isLoading = true;
  isRefreshing = false;
  errorMessage = '';

  // Mode d'affichage & filtre KPI
  viewMode: MouvementViewMode = 'timeline';
  activeKpiFilter: MouvementKpiFilter = 'ALL';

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

  // Statistiques globales du produit
  stats = {
    totalMouvements: 0,
    totalEntrees: 0,
    totalSorties: 0,
    dernierMouvement: null as Date | null
  };

  // =========================================================================
  // RÉFÉRENTIELS EXPOSÉS AU TEMPLATE
  // =========================================================================
  readonly TypeMouvement = TypeMouvement;
  readonly TypeMouvementLabels = TypeMouvementLabels;
  readonly TypeProduit = TypeProduit;
  readonly TypeProduitLabels = TypeProduitLabels;
  readonly typesList = Object.values(TypeMouvement);

  private readonly typesEntrees: TypeMouvement[] = [
    TypeMouvement.CREATION,
    TypeMouvement.AJOUT_STOCK,
    TypeMouvement.ENTREE_STOCK,
    TypeMouvement.AJOUT_INSTANCE,
    TypeMouvement.RETOUR_MAINTENANCE,
    TypeMouvement.RETOUR,
    TypeMouvement.ANNULATION_RESERVATION
  ];

  private readonly typesSorties: TypeMouvement[] = [
    TypeMouvement.RETRAIT_STOCK,
    TypeMouvement.SUPPRESSION_INSTANCE,
    TypeMouvement.MAINTENANCE,
    TypeMouvement.PRODUIT_ENDOMMAGE,
    TypeMouvement.LIVRAISON
  ];

  // =========================================================================
  // CYCLE DE VIE
  // =========================================================================
  ngOnInit(): void {
    this.route.params
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((params) => {
        const id = Number(params['id']);
        if (!id || Number.isNaN(id)) {
          this.errorMessage = 'Identifiant de produit invalide.';
          this.isLoading = false;
          return;
        }
        this.idProduit = id;
        this.loadProduit();
        this.loadHistorique();
      });

    this.realtimeSync
      .onModuleUpdate(['PRODUIT', 'STOCK', 'INSTANCE', 'RESERVATION', 'LIVRAISON'])
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => {
        if (this.idProduit) {
          this.loadProduit(true);
          this.loadHistorique(true);
        }
      });
  }

  // =========================================================================
  // CHARGEMENT DES DONNÉES
  // =========================================================================
  loadProduit(silent = false): void {
    this.produitService.getProduitById(this.idProduit).subscribe({
      next: (data) => {
        this.produit = data;
      },
      error: (error) => {
        console.error('Erreur chargement produit:', error);
        if (!silent) {
          this.errorMessage = 'Produit introuvable.';
        }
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

    this.produitService.getHistoriqueMouvements(this.idProduit).subscribe({
      next: (data) => {
        this.allMouvements = data || [];
        this.calculateStats();
        this.applyFilters(false);
        this.isLoading = false;
        this.isRefreshing = false;
      },
      error: (error) => {
        console.error('Erreur chargement historique:', error);
        if (!silent) {
          this.errorMessage = 'Erreur lors du chargement de l\'historique des mouvements.';
        }
        this.isLoading = false;
        this.isRefreshing = false;
      }
    });
  }

  rafraichir(): void {
    if (this.isLoading || this.isRefreshing) return;
    this.loadProduit(true);
    this.loadHistorique(true);
  }

  // =========================================================================
  // STATISTIQUES & FILTRAGE
  // =========================================================================
  calculateStats(): void {
    this.stats.totalMouvements = this.allMouvements.length;

    const typesEntreesStats: TypeMouvement[] = [
      TypeMouvement.CREATION,
      TypeMouvement.AJOUT_STOCK,
      TypeMouvement.ENTREE_STOCK,
      TypeMouvement.AJOUT_INSTANCE,
      TypeMouvement.RETOUR_MAINTENANCE,
      TypeMouvement.RETOUR
    ];

    this.stats.totalEntrees = this.allMouvements
      .filter((m) => typesEntreesStats.includes(m.typeMouvement))
      .reduce((sum, m) => sum + (m.quantite || 0), 0);

    this.stats.totalSorties = this.allMouvements
      .filter((m) => this.typesSorties.includes(m.typeMouvement))
      .reduce((sum, m) => sum + (m.quantite || 0), 0);

    this.stats.dernierMouvement =
      this.allMouvements.length > 0
        ? new Date(this.allMouvements[0].dateMouvement)
        : null;
  }

  setKpiFilter(filter: MouvementKpiFilter): void {
    this.activeKpiFilter =
      this.activeKpiFilter === filter && filter !== 'ALL' ? 'ALL' : filter;
    this.applyFilters();
  }

  applyFilters(resetPage = true): void {
    let filtered = [...this.allMouvements];

    // 1. Filtre rapide KPI
    if (this.activeKpiFilter === 'ENTREES') {
      filtered = filtered.filter((m) => this.typesEntrees.includes(m.typeMouvement));
    } else if (this.activeKpiFilter === 'SORTIES') {
      filtered = filtered.filter((m) => this.typesSorties.includes(m.typeMouvement));
    }

    // 2. Filtre par type exact
    if (this.filterType) {
      filtered = filtered.filter((m) => m.typeMouvement === this.filterType);
    }

    // 3. Filtre par date de début (00:00:00 heure locale)
    if (this.filterDateDebut) {
      const [year, month, day] = this.filterDateDebut.split('-').map(Number);
      const dateDebut = new Date(year, month - 1, day, 0, 0, 0, 0);
      filtered = filtered.filter((m) => new Date(m.dateMouvement) >= dateDebut);
    }

    // 4. Filtre par date de fin (23:59:59 heure locale)
    if (this.filterDateFin) {
      const [year, month, day] = this.filterDateFin.split('-').map(Number);
      const dateFin = new Date(year, month - 1, day, 23, 59, 59, 999);
      filtered = filtered.filter((m) => new Date(m.dateMouvement) <= dateFin);
    }

    // 5. Filtre par utilisateur
    if (this.filterUtilisateur.trim()) {
      const userTerm = this.filterUtilisateur.toLowerCase().trim();
      filtered = filtered.filter((m) =>
        m.effectuePar?.toLowerCase().includes(userTerm)
      );
    }

    // 6. Recherche globale (motif, réservation, instance, utilisateur)
    if (this.searchTerm.trim()) {
      const term = this.searchTerm.toLowerCase().trim();
      filtered = filtered.filter(
        (m) =>
          m.motif?.toLowerCase().includes(term) ||
          m.referenceReservation?.toLowerCase().includes(term) ||
          m.numeroSerie?.toLowerCase().includes(term) ||
          m.codeInstance?.toLowerCase().includes(term) ||
          m.effectuePar?.toLowerCase().includes(term)
      );
    }

    this.filteredMouvements = filtered;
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
      this.filterType ||
      this.filterDateDebut ||
      this.filterDateFin ||
      this.filterUtilisateur.trim() ||
      this.searchTerm.trim()
    );
  }

  resetFilters(): void {
    this.activeKpiFilter = 'ALL';
    this.filterType = '';
    this.filterDateDebut = '';
    this.filterDateFin = '';
    this.filterUtilisateur = '';
    this.searchTerm = '';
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
  getMouvementCategory(type: TypeMouvement): MouvementCategory {
    if (this.typesEntrees.includes(type)) {
      return 'entree';
    }
    if (this.typesSorties.includes(type)) {
      return 'sortie';
    }
    if (type === TypeMouvement.RESERVATION) {
      return 'reservation';
    }
    if (type === TypeMouvement.CORRECTION_STOCK) {
      return 'maintenance';
    }
    return 'neutre';
  }

  getMouvementIcon(type: TypeMouvement): string {
    const icons: Record<TypeMouvement, string> = {
      [TypeMouvement.CREATION]: 'auto_awesome',
      [TypeMouvement.AJOUT_STOCK]: 'add_box',
      [TypeMouvement.ENTREE_STOCK]: 'move_to_inbox',
      [TypeMouvement.RETRAIT_STOCK]: 'outbox',
      [TypeMouvement.CORRECTION_STOCK]: 'tune',
      [TypeMouvement.AJOUT_INSTANCE]: 'qr_code_2',
      [TypeMouvement.SUPPRESSION_INSTANCE]: 'delete_forever',
      [TypeMouvement.RESERVATION]: 'event_available',
      [TypeMouvement.ANNULATION_RESERVATION]: 'event_busy',
      [TypeMouvement.MAINTENANCE]: 'build',
      [TypeMouvement.RETOUR_MAINTENANCE]: 'verified',
      [TypeMouvement.LIVRAISON]: 'local_shipping',
      [TypeMouvement.RETOUR]: 'assignment_return',
      [TypeMouvement.PRODUIT_ENDOMMAGE]: 'report_problem',
      [TypeMouvement.REACTIVATION]: 'lock_open',
      [TypeMouvement.DESACTIVATION]: 'lock'
    };
    return icons[type] || 'history';
  }

  getInstanceLabel(mouvement: MouvementStockResponse): string | null {
    return mouvement.numeroSerie || mouvement.codeInstance || null;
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
      'Date',
      'Type',
      'Quantité',
      'Stock Avant',
      'Stock Après',
      'Motif',
      'Utilisateur',
      'Instance',
      'Réservation'
    ];

    const escapeCsv = (val: string | number | undefined | null): string =>
      `"${String(val ?? '').replace(/"/g, '""')}"`;

    const rows = this.filteredMouvements.map((m) => [
      escapeCsv(this.formatDate(m.dateMouvement)),
      escapeCsv(TypeMouvementLabels[m.typeMouvement] || m.typeMouvement),
      escapeCsv(m.quantite),
      escapeCsv(m.quantiteAvant),
      escapeCsv(m.quantiteApres),
      escapeCsv(m.motif),
      escapeCsv(m.effectuePar),
      escapeCsv(this.getInstanceLabel(m)),
      escapeCsv(m.referenceReservation || m.idReservation)
    ]);

    const csvContent = [headers.join(';'), ...rows.map((r) => r.join(';'))].join('\n');
    const blob = new Blob(['\ufeff' + csvContent], {
      type: 'text/csv;charset=utf-8;'
    });

    const link = document.createElement('a');
    const code = this.produit?.codeProduit || `produit_${this.idProduit}`;
    const dateStr = new Date().toISOString().split('T')[0];

    link.href = URL.createObjectURL(blob);
    link.download = `historique_${code}_${dateStr}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(link.href);

    this.notificationService.success('Export CSV généré avec succès');
  }

  goToInstances(): void {
    if (!this.produit) return;
    this.router.navigate(['/admin/instances'], {
      queryParams: { idProduit: this.produit.idProduit }
    });
  }

  goBack(): void {
    this.router.navigate(['/admin/produits']);
  }
}
