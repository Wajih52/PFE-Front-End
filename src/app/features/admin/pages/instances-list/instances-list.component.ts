import { Component, HostListener, OnInit, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router, ActivatedRoute } from '@angular/router';
import { InstanceProduitService } from '../../../../services/instance-produit.service';
import { ConfirmationService } from '../../../../core/services/confirmation.service';
import { NotificationService } from '../../../../services/notification.service';
import {
  EtatPhysique,
  EtatPhysiqueLabels,
  InstanceProduitResponse,
  StatutInstance,
  StatutInstanceLabels
} from '../../../../core/models';

export type InstanceKpiFilter =
  | 'ALL'
  | 'DISPONIBLE'
  | 'EN_LOCATION'
  | 'EN_MAINTENANCE'
  | 'HORS_SERVICE'
  | 'PERDU'
  | 'MAINTENANCE_REQUISE';

@Component({
  selector: 'app-instances-list',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './instances-list.component.html',
  styleUrls: ['./instances-list.component.scss']
})
export class InstancesListComponent implements OnInit {
  private instanceService = inject(InstanceProduitService);
  private confirmationService = inject(ConfirmationService);
  private router = inject(Router);
  private route = inject(ActivatedRoute);
  private notificationService = inject(NotificationService);

  allInstances: InstanceProduitResponse[] = [];
  filteredInstances: InstanceProduitResponse[] = [];
  paginatedInstances: InstanceProduitResponse[] = [];

  idProduitFilter: number | null = null;
  nomProduitFilter: string | null = null;

  stats = {
    total: 0,
    disponibles: 0,
    enLocation: 0,
    enMaintenance: 0,
    horsService: 0,
    perdus: 0,
    maintenanceRequise: 0
  };

  // Filtres
  filterKpi: InstanceKpiFilter = 'ALL';
  searchTerm = '';
  filterStatut: StatutInstance | '' = '';
  filterEtatPhysique: EtatPhysique | '' = '';
  filterProduit = '';

  // Pagination
  currentPage = 1;
  itemsPerPage = 10;
  totalPages = 1;

  // Tri
  sortColumn: keyof InstanceProduitResponse = 'numeroSerie';
  sortDirection: 'asc' | 'desc' = 'asc';

  // États UI & Modales
  isLoading = false;
  errorMessage = '';
  openStatutMenuId: number | null = null;

  showMaintenanceModal = false;
  showRetourMaintenanceModal = false;
  isSubmittingModal = false;
  instanceForMaintenance: InstanceProduitResponse | null = null;
  instanceForRetourMaintenance: InstanceProduitResponse | null = null;

  // Enums & Labels
  StatutInstance = StatutInstance;
  StatutInstanceLabels = StatutInstanceLabels;
  EtatPhysique = EtatPhysique;
  EtatPhysiqueLabels = EtatPhysiqueLabels;

  statutsList = Object.values(StatutInstance);
  etatsPhysiquesList = Object.values(EtatPhysique);

  statutsFiltresDropdown: StatutInstance[] = [
    StatutInstance.DISPONIBLE,
    StatutInstance.HORS_SERVICE,
    StatutInstance.PERDU
  ];

  maintenanceData = {
    motif: ''
  };

  retourMaintenanceData = {
    dateProchaineMaintenance: ''
  };

  get tomorrowDate(): string {
    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);
    return tomorrow.toISOString().split('T')[0];
  }

  get pageNumbers(): number[] {
    return Array.from({ length: this.totalPages }, (_, i) => i + 1);
  }

  @HostListener('document:click')
  onDocumentClick(): void {
    this.openStatutMenuId = null;
  }

  @HostListener('document:keydown.escape')
  onEscapeKey(): void {
    this.openStatutMenuId = null;
    if (this.showMaintenanceModal) {
      this.closeMaintenanceModal();
    }
    if (this.showRetourMaintenanceModal) {
      this.closeRetourMaintenanceModal();
    }
  }

  ngOnInit(): void {
    this.route.queryParams.subscribe(params => {
      if (params['idProduit']) {
        this.idProduitFilter = +params['idProduit'];
        this.nomProduitFilter = params['nomProduit'] || null;
      } else {
        this.idProduitFilter = null;
        this.nomProduitFilter = null;
      }
      this.loadInstances();
    });
  }

  loadInstances(): void {
    this.isLoading = true;
    this.errorMessage = '';

    const observable = this.idProduitFilter
      ? this.instanceService.getInstancesByProduit(this.idProduitFilter)
      : this.instanceService.getInstances();

    observable.subscribe({
      next: (instances) => {
        this.allInstances = instances;
        if (this.idProduitFilter && !this.nomProduitFilter && instances.length > 0) {
          this.nomProduitFilter = instances[0].nomProduit;
        }
        this.calculateStats();
        this.applyFilters();
        this.isLoading = false;
      },
      error: (error) => {
        console.error('Erreur lors du chargement des instances:', error);
        this.errorMessage = error.error?.message || 'Erreur lors du chargement des instances';
        this.isLoading = false;
      }
    });
  }

  calculateStats(): void {
    const statutsLocation = [
      StatutInstance.EN_ATTENTE,
      StatutInstance.EN_LIVRAISON,
      StatutInstance.EN_UTILISATION,
      StatutInstance.EN_RETOUR
    ];

    this.stats = {
      total: this.allInstances.length,
      disponibles: this.allInstances.filter(i => i.statut === StatutInstance.DISPONIBLE).length,
      enLocation: this.allInstances.filter(i => statutsLocation.includes(i.statut)).length,
      enMaintenance: this.allInstances.filter(i => i.statut === StatutInstance.EN_MAINTENANCE).length,
      horsService: this.allInstances.filter(i => i.statut === StatutInstance.HORS_SERVICE).length,
      perdus: this.allInstances.filter(i => i.statut === StatutInstance.PERDU).length,
      maintenanceRequise: this.allInstances.filter(i => this.isMaintenanceUrgente(i)).length
    };
  }

  filtrerParKpi(kpi: InstanceKpiFilter): void {
    this.filterKpi = this.filterKpi === kpi && kpi !== 'ALL' ? 'ALL' : kpi;
    this.filterStatut = '';
    this.currentPage = 1;
    this.applyFilters();
  }

  onStatutSelectChange(): void {
    this.filterKpi = 'ALL';
    this.currentPage = 1;
    this.applyFilters();
  }

  applyFilters(): void {
    let filtered = [...this.allInstances];

    // Filtre KPI rapide
    if (this.filterKpi !== 'ALL') {
      switch (this.filterKpi) {
        case 'DISPONIBLE':
          filtered = filtered.filter(i => i.statut === StatutInstance.DISPONIBLE);
          break;
        case 'EN_LOCATION':
          filtered = filtered.filter(i =>
            [
              StatutInstance.EN_ATTENTE,
              StatutInstance.EN_LIVRAISON,
              StatutInstance.EN_UTILISATION,
              StatutInstance.EN_RETOUR
            ].includes(i.statut)
          );
          break;
        case 'EN_MAINTENANCE':
          filtered = filtered.filter(i => i.statut === StatutInstance.EN_MAINTENANCE);
          break;
        case 'HORS_SERVICE':
          filtered = filtered.filter(i => i.statut === StatutInstance.HORS_SERVICE);
          break;
        case 'PERDU':
          filtered = filtered.filter(i => i.statut === StatutInstance.PERDU);
          break;
        case 'MAINTENANCE_REQUISE':
          filtered = filtered.filter(i => this.isMaintenanceUrgente(i));
          break;
      }
    }

    // Recherche globale
    if (this.searchTerm.trim()) {
      const search = this.searchTerm.toLowerCase().trim();
      filtered = filtered.filter(instance =>
        instance.numeroSerie.toLowerCase().includes(search) ||
        instance.nomProduit.toLowerCase().includes(search) ||
        (instance.codeProduit && instance.codeProduit.toLowerCase().includes(search)) ||
        (instance.observation && instance.observation.toLowerCase().includes(search)) ||
        (instance.numeroReservation && instance.numeroReservation.toLowerCase().includes(search))
      );
    }

    // Filtre statut exact
    if (this.filterStatut) {
      filtered = filtered.filter(i => i.statut === this.filterStatut);
    }

    // Filtre état physique
    if (this.filterEtatPhysique) {
      filtered = filtered.filter(i => i.etatPhysique === this.filterEtatPhysique);
    }

    // Filtre produit texte
    if (this.filterProduit.trim()) {
      const prod = this.filterProduit.toLowerCase().trim();
      filtered = filtered.filter(
        i =>
          i.nomProduit.toLowerCase().includes(prod) ||
          (i.codeProduit && i.codeProduit.toLowerCase().includes(prod))
      );
    }

    // Tri
    filtered.sort((a, b) => {
      const valA = a[this.sortColumn] ?? '';
      const valB = b[this.sortColumn] ?? '';
      const comparison = String(valA).localeCompare(String(valB), 'fr', { numeric: true });
      return this.sortDirection === 'asc' ? comparison : -comparison;
    });

    this.filteredInstances = filtered;
    this.updatePagination();
  }

  sortBy(column: keyof InstanceProduitResponse): void {
    if (this.sortColumn === column) {
      this.sortDirection = this.sortDirection === 'asc' ? 'desc' : 'asc';
    } else {
      this.sortColumn = column;
      this.sortDirection = 'asc';
    }
    this.applyFilters();
  }

  updatePagination(): void {
    const perPage = Number(this.itemsPerPage) || 10;
    this.totalPages = Math.max(1, Math.ceil(this.filteredInstances.length / perPage));
    this.currentPage = Math.min(Math.max(1, this.currentPage), this.totalPages);
    const startIndex = (this.currentPage - 1) * perPage;
    this.paginatedInstances = this.filteredInstances.slice(startIndex, startIndex + perPage);
  }

  resetFilters(): void {
    this.filterKpi = 'ALL';
    this.searchTerm = '';
    this.filterStatut = '';
    this.filterEtatPhysique = '';
    this.filterProduit = '';
    this.currentPage = 1;
    this.applyFilters();
  }

  hasActiveFilters(): boolean {
    return !!(
      this.filterKpi !== 'ALL' ||
      this.searchTerm.trim() ||
      this.filterStatut ||
      this.filterEtatPhysique ||
      this.filterProduit.trim()
    );
  }

  // Menu déroulant statut
  toggleStatutMenu(idInstance: number, event: Event): void {
    event.stopPropagation();
    this.openStatutMenuId = this.openStatutMenuId === idInstance ? null : idInstance;
  }

  peutChangerStatutSimple(instance: InstanceProduitResponse): boolean {
    return [
      StatutInstance.DISPONIBLE,
      StatutInstance.HORS_SERVICE,
      StatutInstance.PERDU
    ].includes(instance.statut);
  }

  // Navigation
  goToCreate(): void {
    if (this.idProduitFilter) {
      this.router.navigate(['/admin/instances/new'], {
        queryParams: { idProduit: this.idProduitFilter }
      });
    } else {
      this.router.navigate(['/admin/instances/new']);
    }
  }

  goToEdit(instance: InstanceProduitResponse): void {
    this.router.navigate(['/admin/instances/edit', instance.idInstance]);
  }

  goToDetails(instance: InstanceProduitResponse): void {
    this.router.navigate(['/admin/instances', instance.idInstance]);
  }

  goToHistoriqueInstance(instance: InstanceProduitResponse): void {
    this.router.navigate(['/admin/instances/historique', instance.numeroSerie]);
  }

  goToProducts(): void {
    this.router.navigate(['/admin/produits']);
  }

  // Actions métier
  async changerStatut(instance: InstanceProduitResponse, nouveauStatut: StatutInstance): Promise<void> {
    this.openStatutMenuId = null;

    if (!this.peutChangerStatutSimple(instance)) {
      this.notificationService.warning(
        'Utilisez le retour de maintenance ou attendez la fin de la réservation en cours.'
      );
      return;
    }

    const confirmed = await this.confirmationService.confirm({
      title: 'Changement de statut',
      message: `Voulez-vous passer l'instance <strong>${instance.numeroSerie}</strong> au statut « ${this.getStatutLabel(nouveauStatut)} » ?`,
      confirmText: 'Confirmer',
      type: 'warning'
    });

    if (!confirmed) return;

    this.instanceService.changerStatut(instance.idInstance, nouveauStatut).subscribe({
      next: (updated) => {
        const index = this.allInstances.findIndex(i => i.idInstance === updated.idInstance);
        if (index !== -1) {
          this.allInstances[index] = updated;
        }
        this.calculateStats();
        this.applyFilters();
        this.notificationService.success('Statut modifié avec succès');
      },
      error: (error) => {
        console.error('Erreur:', error);
        this.notificationService.error(error.error?.message || 'Erreur lors de la modification du statut');
      }
    });
  }

  openMaintenanceModal(instance: InstanceProduitResponse): void {
    this.openStatutMenuId = null;
    this.instanceForMaintenance = instance;
    this.maintenanceData = { motif: '' };
    this.showMaintenanceModal = true;
  }

  closeMaintenanceModal(): void {
    this.showMaintenanceModal = false;
    this.instanceForMaintenance = null;
    this.maintenanceData = { motif: '' };
  }

  envoyerEnMaintenance(): void {
    if (!this.instanceForMaintenance || !this.maintenanceData.motif.trim() || this.isSubmittingModal) {
      return;
    }

    this.isSubmittingModal = true;
    this.instanceService
      .envoyerEnMaintenance(this.instanceForMaintenance.idInstance, this.maintenanceData.motif.trim())
      .subscribe({
        next: (updated) => {
          const index = this.allInstances.findIndex(i => i.idInstance === updated.idInstance);
          if (index !== -1) {
            this.allInstances[index] = updated;
          }
          this.calculateStats();
          this.applyFilters();
          this.isSubmittingModal = false;
          this.closeMaintenanceModal();
          this.notificationService.success('Instance envoyée en maintenance');
        },
        error: (error) => {
          console.error('Erreur:', error);
          this.isSubmittingModal = false;
          this.notificationService.error(error.error?.message || 'Erreur lors de l\'envoi en maintenance');
        }
      });
  }

  openRetourMaintenanceModal(instance: InstanceProduitResponse): void {
    this.openStatutMenuId = null;
    this.instanceForRetourMaintenance = instance;
    const defaultNext = new Date();
    defaultNext.setMonth(defaultNext.getMonth() + 4);
    this.retourMaintenanceData = {
      dateProchaineMaintenance: defaultNext.toISOString().split('T')[0]
    };
    this.showRetourMaintenanceModal = true;
  }

  closeRetourMaintenanceModal(): void {
    this.showRetourMaintenanceModal = false;
    this.instanceForRetourMaintenance = null;
    this.retourMaintenanceData = { dateProchaineMaintenance: '' };
  }

  isDateAfterToday(dateString: string): boolean {
    if (!dateString) return false;
    const today = new Date().toISOString().split('T')[0];
    return dateString > today;
  }

  async retourDeMaintenance(): Promise<void> {
    if (!this.instanceForRetourMaintenance || this.isSubmittingModal) {
      return;
    }

    if (!this.isDateAfterToday(this.retourMaintenanceData.dateProchaineMaintenance)) {
      this.notificationService.error('La date de prochaine maintenance doit être postérieure à aujourd\'hui');
      return;
    }

    const confirmed = await this.confirmationService.confirm({
      title: 'Retour de maintenance',
      message: `L'instance <strong>${this.instanceForRetourMaintenance.numeroSerie}</strong> est-elle prête à reprendre du service ?`,
      confirmText: 'Remettre en service',
      type: 'warning'
    });

    if (!confirmed) return;

    this.isSubmittingModal = true;
    this.instanceService
      .retournerDeMaintenance(
        this.instanceForRetourMaintenance.idInstance,
        this.retourMaintenanceData.dateProchaineMaintenance
      )
      .subscribe({
        next: (updated) => {
          const index = this.allInstances.findIndex(i => i.idInstance === updated.idInstance);
          if (index !== -1) {
            this.allInstances[index] = updated;
          }
          this.calculateStats();
          this.applyFilters();
          this.isSubmittingModal = false;
          this.closeRetourMaintenanceModal();
          this.notificationService.success('Instance remise en service avec succès');
        },
        error: (error) => {
          console.error('Erreur:', error);
          this.isSubmittingModal = false;
          this.notificationService.error(error.error?.message || 'Erreur lors du retour de maintenance');
        }
      });
  }

  async deleteInstance(instance: InstanceProduitResponse): Promise<void> {
    this.openStatutMenuId = null;
    const confirmed = await this.confirmationService.confirm({
      title: 'Suppression d\'instance',
      message: `Êtes-vous sûr de vouloir supprimer définitivement l'instance <strong>${instance.numeroSerie}</strong> ?<br><small>Cette action est irréversible.</small>`,
      confirmText: 'Supprimer',
      type: 'danger'
    });

    if (!confirmed) return;

    this.instanceService.supprimerInstance(instance.idInstance).subscribe({
      next: () => {
        this.allInstances = this.allInstances.filter(i => i.idInstance !== instance.idInstance);
        this.calculateStats();
        this.applyFilters();
        this.notificationService.info('Instance supprimée avec succès');
      },
      error: (error) => {
        console.error('Erreur:', error);
        this.notificationService.error(
          error.error?.message || 'Impossible de supprimer cette instance (liée à des réservations)'
        );
      }
    });
  }

  // Helpers typés (évitent tout warning de template Angular)
  getStatutLabel(statut: StatutInstance): string {
    return this.StatutInstanceLabels[statut] || statut;
  }

  getEtatPhysiqueLabel(etat: EtatPhysique): string {
    return this.EtatPhysiqueLabels[etat] || etat;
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
      [EtatPhysique.BON_ETAT]: 'etat-bon-etat',
      [EtatPhysique.ETAT_MOYEN]: 'etat-moyen',
      [EtatPhysique.USAGE]: 'etat-usage',
      [EtatPhysique.ENDOMMAGE]: 'etat-endommage'
    };
    return classes[etat] || '';
  }

  isMaintenanceUrgente(instance: InstanceProduitResponse): boolean {
    if (instance.statut === StatutInstance.EN_MAINTENANCE) return false;
    const req = String(instance.maintenanceRequise) === 'true';
    const joursProches =
      typeof instance.joursAvantMaintenance === 'number' &&
      instance.dateProchaineMaintenance !== '' &&
      instance.joursAvantMaintenance <= 7;
    return req || joursProches;
  }

  goToPage(page: number): void {
    if (page >= 1 && page <= this.totalPages) {
      this.currentPage = page;
      this.updatePagination();
    }
  }

  previousPage(): void {
    if (this.currentPage > 1) {
      this.currentPage--;
      this.updatePagination();
    }
  }

  nextPage(): void {
    if (this.currentPage < this.totalPages) {
      this.currentPage++;
      this.updatePagination();
    }
  }

  onItemsPerPageChange(): void {
    this.currentPage = 1;
    this.updatePagination();
  }
}
