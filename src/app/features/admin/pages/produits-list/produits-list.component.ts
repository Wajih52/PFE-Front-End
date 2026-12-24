import { Component, HostListener, OnInit, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { ToastrService } from 'ngx-toastr';
import { ProduitService } from '../../../../services/produit.service';
import { ConfirmationService } from '../../../../core/services/confirmation.service';
import { NotificationService } from '../../../../services/notification.service';
import { ActionSensibleService } from '../../../../core/services/action-sensible.service';
import { LigneReservationService } from '../../../../services/ligne-reservation.service';
import { variables } from '../../../../core/environement/variables';
import {
  Categorie,
  CategorieLabels,
  ProduitResponse,
  StatutProduit,
  StatutProduitLabels,
  TypeProduit,
  TypeProduitLabels
} from '../../../../core/models';
import { LigneReservationResponseDto } from '../../../../core/models/reservation.model';

@Component({
  selector: 'app-produits-list',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './produits-list.component.html',
  styleUrls: ['./produits-list.component.scss']
})
export class ProduitsListComponent implements OnInit {
  private produitService = inject(ProduitService);
  private confirmationService = inject(ConfirmationService);
  private actionSensibleService = inject(ActionSensibleService);
  private router = inject(Router);
  private notificationService = inject(NotificationService);
  private toastr = inject(ToastrService);
  private ligneReservationService = inject(LigneReservationService);

  // Données principales
  allProduits: ProduitResponse[] = [];
  filteredProduits: ProduitResponse[] = [];
  selectedProduit: ProduitResponse | null = null;

  // Statistiques KPI
  stats = {
    total: 0,
    disponibles: 0,
    rupture: 0,
    critique: 0,
    desactives: 0
  };

  // Recherche et filtres catalogue
  searchTerm = '';
  filterCategorie: Categorie | '' = '';
  filterType: TypeProduit | '' = '';
  filterStatut: 'disponible' | 'rupture' | 'critique' | 'desactive' | '' = '';

  // Pagination
  currentPage = 1;
  itemsPerPage = 10;
  totalPages = 1;

  // Tri
  sortColumn: keyof ProduitResponse | '' = '';
  sortDirection: 'asc' | 'desc' = 'asc';

  // Enums pour le template
  readonly Categorie = Categorie;
  readonly TypeProduit = TypeProduit;
  readonly StatutProduit = StatutProduit;
  readonly CategorieLabels = CategorieLabels;
  readonly TypeProduitLabels = TypeProduitLabels;
  readonly StatutProduitLabels = StatutProduitLabels;
  readonly categoriesList = Object.values(Categorie);
  readonly typesList = Object.values(TypeProduit);

  // États UI
  showDetailsModal = false;
  isLoading = true;
  isRefreshing = false;
  errorMessage = '';
  successMessage = '';

  // Modale ajustement stock
  showAjustementModal = false;
  produitAjustement: ProduitResponse | null = null;
  nouvelleQuantite = 0;
  motifAjustement = '';

  // Filtre par période de disponibilité
  minDate = '';
  filterDateDebut = '';
  filterDateFin = '';
  produitsDisponibilite: any[] = [];
  isLoadingDisponibilite = false;

  // Modale réactivation
  showReactivationModal = false;
  produitReactivation: ProduitResponse | null = null;
  quantiteReactivation = 0;

  // Modale réservations du produit
  showReservationsModal = false;
  produitReservationsTarget: ProduitResponse | null = null;
  lignesProduit: LigneReservationResponseDto[] = [];
  isLoadingReservationsProduit = false;
  ongletReservations: 'A_VENIR' | 'PASSEES' | 'TOUTES' = 'A_VENIR';
  filtreStatutResProduit = 'ACTIVES';

  protected readonly variables = variables;

  ngOnInit(): void {
    this.minDate = this.getTodayIso();
    this.loadProduits();
  }

  @HostListener('document:keydown.escape')
  onEscapePress(): void {
    if (this.showDetailsModal) {
      this.closeDetailsModal();
    } else if (this.showAjustementModal) {
      this.closeAjustementModal();
    } else if (this.showReactivationModal) {
      this.closeReactivationModal();
    } else if (this.showReservationsModal) {
      this.fermerModalReservationsProduit();
    }
  }

  // ==========================================
  // CHARGEMENT & STATISTIQUES
  // ==========================================
  loadProduits(silent: boolean = false): void {
    if (!silent) {
      this.isLoading = true;
    } else {
      this.isRefreshing = true;
    }
    this.errorMessage = '';

    this.produitService.getAllProduits().subscribe({
      next: (data) => {
        this.allProduits = data || [];
        this.applyFilters();
        this.calculateStats();
        this.isLoading = false;
        this.isRefreshing = false;
      },
      error: (error) => {
        console.error('Erreur chargement produits:', error);
        this.errorMessage = 'Erreur lors du chargement des produits';
        this.isLoading = false;
        this.isRefreshing = false;
      }
    });
  }

  rafraichirTout(): void {
    this.loadProduits(true);
    if (this.filterDateDebut && this.filterDateFin) {
      this.applyDateFilter();
    }
  }

  calculateStats(): void {
    this.stats.total = this.allProduits.length;
    this.stats.disponibles = this.allProduits.filter(
      (p) => p.statutProduit === StatutProduit.ACTIF && p.quantiteDisponible > 0
    ).length;
    this.stats.rupture = this.allProduits.filter(
      (p) => p.statutProduit === StatutProduit.ACTIF && p.quantiteDisponible === 0
    ).length;
    this.stats.critique = this.allProduits.filter(
      (p) => p.statutProduit === StatutProduit.ACTIF && p.alerteStockCritique
    ).length;
    this.stats.desactives = this.allProduits.filter(
      (p) => p.statutProduit === StatutProduit.DESACTIVE
    ).length;
  }

  // ==========================================
  // FILTRES, TRI & PAGINATION
  // ==========================================
  filtrerParKpi(statut: 'disponible' | 'rupture' | 'critique' | 'desactive' | ''): void {
    this.filterStatut = this.filterStatut === statut ? '' : statut;
    this.applyFilters();
  }

  applyFilters(): void {
    let result = [...this.allProduits];

    if (this.searchTerm.trim()) {
      const term = this.searchTerm.toLowerCase().trim();
      result = result.filter(
        (p) =>
          p.nomProduit.toLowerCase().includes(term) ||
          p.codeProduit.toLowerCase().includes(term) ||
          p.descriptionProduit?.toLowerCase().includes(term)
      );
    }

    if (this.filterCategorie) {
      result = result.filter((p) => p.categorieProduit === this.filterCategorie);
    }

    if (this.filterType) {
      result = result.filter((p) => p.typeProduit === this.filterType);
    }

    if (this.filterStatut === 'disponible') {
      result = result.filter(
        (p) => p.statutProduit === StatutProduit.ACTIF && p.quantiteDisponible > 0
      );
    } else if (this.filterStatut === 'rupture') {
      result = result.filter(
        (p) => p.statutProduit === StatutProduit.ACTIF && p.quantiteDisponible === 0
      );
    } else if (this.filterStatut === 'critique') {
      result = result.filter(
        (p) => p.statutProduit === StatutProduit.ACTIF && p.alerteStockCritique
      );
    } else if (this.filterStatut === 'desactive') {
      result = result.filter((p) => p.statutProduit === StatutProduit.DESACTIVE);
    }

    if (this.sortColumn) {
      this.sortArray(result, this.sortColumn, this.sortDirection);
    }

    this.filteredProduits = result;
    this.totalPages = Math.max(1, Math.ceil(this.filteredProduits.length / this.itemsPerPage));
    this.currentPage = 1;
  }

  resetFilters(): void {
    this.searchTerm = '';
    this.filterCategorie = '';
    this.filterType = '';
    this.filterStatut = '';
    this.applyFilters();
  }

  hasActiveCatalogFilters(): boolean {
    return !!(
      this.searchTerm.trim() ||
      this.filterCategorie ||
      this.filterType ||
      this.filterStatut
    );
  }

  sortBy(column: keyof ProduitResponse): void {
    if (this.sortColumn === column) {
      this.sortDirection = this.sortDirection === 'asc' ? 'desc' : 'asc';
    } else {
      this.sortColumn = column;
      this.sortDirection = 'asc';
    }

    this.sortArray(this.filteredProduits, this.sortColumn, this.sortDirection);
    this.currentPage = 1;
  }

  private sortArray(
    list: ProduitResponse[],
    column: keyof ProduitResponse,
    direction: 'asc' | 'desc'
  ): void {
    list.sort((a, b) => {
      const aVal = a[column];
      const bVal = b[column];

      if (aVal === undefined || aVal === null) return 1;
      if (bVal === undefined || bVal === null) return -1;

      if (typeof aVal === 'string' && typeof bVal === 'string') {
        return aVal.localeCompare(bVal, 'fr', { sensitivity: 'base' }) * (direction === 'asc' ? 1 : -1);
      }

      if (aVal < bVal) return direction === 'asc' ? -1 : 1;
      if (aVal > bVal) return direction === 'asc' ? 1 : -1;
      return 0;
    });
  }

  get paginatedProduits(): ProduitResponse[] {
    const start = (this.currentPage - 1) * this.itemsPerPage;
    return this.filteredProduits.slice(start, start + this.itemsPerPage);
  }

  goToPage(page: number): void {
    if (page >= 1 && page <= this.totalPages) {
      this.currentPage = page;
    }
  }

  // ==========================================
  // NAVIGATION & MODALE DÉTAILS
  // ==========================================
  showDetails(produit: ProduitResponse): void {
    this.selectedProduit = produit;
    this.showDetailsModal = true;
  }

  closeDetailsModal(): void {
    this.showDetailsModal = false;
    this.selectedProduit = null;
  }

  goToCreate(): void {
    this.router.navigate(['/admin/produits/create']);
  }

  goToEdit(id: number): void {
    this.router.navigate(['/admin/produits/edit', id]);
  }

  goToInstances(produit: ProduitResponse): void {
    this.router.navigate(['/admin/instances'], {
      queryParams: {
        idProduit: produit.idProduit,
        nomProduit: produit.nomProduit
      }
    });
  }

  goToMouvements(id: number): void {
    this.router.navigate(['/admin/produits', id, 'historique']);
  }

  // ==========================================
  // DÉSACTIVATION, RÉACTIVATION & SUPPRESSION
  // ==========================================
  async desactiverProduit(produit: ProduitResponse): Promise<void> {
    const confirmed = await this.confirmationService.confirm({
      title: 'Désactiver le produit',
      message: `Voulez-vous vraiment désactiver le produit <strong>"${produit.nomProduit}"</strong> ?<br>Le produit sera masqué du catalogue client tout en conservant son stock actuel, et pourra être réactivé à tout moment.`,
      confirmText: 'Oui, désactiver',
      cancelText: 'Annuler',
      type: 'warning'
    });

    if (!confirmed) return;

    this.actionSensibleService
      .executer(
        'Vérification de sécurité',
        'Saisissez votre mot de passe pour confirmer cette opération :',
        (headers) => this.produitService.supprimerProduit(produit.idProduit, headers)
      )
      .subscribe({
        next: () => {
          this.notificationService.success(
            `Produit "${produit.nomProduit}" désactivé avec succès`
          );
          this.loadProduits();
        },
        error: (error) => {
          console.error('Erreur désactivation produit:', error);
          const errorMsg = error.error?.message || 'Erreur lors de la désactivation';
          this.notificationService.error(errorMsg);
        }
      });
  }

  openReactivationModal(produit: ProduitResponse): void {
    this.produitReactivation = produit;
    this.quantiteReactivation = produit.quantiteDisponible || 0;
    this.showReactivationModal = true;
  }

  closeReactivationModal(): void {
    this.showReactivationModal = false;
    this.produitReactivation = null;
    this.quantiteReactivation = 0;
  }

  async reactiverProduit(): Promise<void> {
    if (!this.produitReactivation) return;

    if (
      this.produitReactivation.typeProduit === TypeProduit.EN_QUANTITE &&
      this.quantiteReactivation < 0
    ) {
      this.notificationService.warning('La quantité ne peut pas être négative');
      return;
    }

    const stockFinal =
      this.produitReactivation.typeProduit === TypeProduit.EN_QUANTITE
        ? this.quantiteReactivation
        : this.produitReactivation.quantiteDisponible;

    const confirmed = await this.confirmationService.confirm({
      title: 'Réactiver le produit',
      message: `<p>Voulez-vous remettre <strong>"${this.produitReactivation.nomProduit}"</strong> en ligne sur le catalogue ?</p>
                <p><strong>Stock disponible :</strong> ${stockFinal} unité(s)</p>`,
      confirmText: 'Oui, réactiver',
      cancelText: 'Annuler',
      type: 'info'
    });

    if (!confirmed) return;

    const idProduit = this.produitReactivation.idProduit;
    const quantite =
      this.produitReactivation.typeProduit === TypeProduit.EN_QUANTITE
        ? this.quantiteReactivation
        : undefined;

    this.produitService.reactiverProduit(idProduit, quantite).subscribe({
      next: () => {
        this.notificationService.success('Produit réactivé avec succès');
        this.closeReactivationModal();
        this.loadProduits();
      },
      error: (error) => {
        console.error('Erreur réactivation:', error);
        this.notificationService.error(
          error.error?.message || 'Erreur lors de la réactivation'
        );
      }
    });
  }

  async deleteProduit(produit: ProduitResponse): Promise<void> {
    const hardDeleteConfirmed = await this.confirmationService.confirm({
      title: 'Suppression définitive',
      message: `
        <div style="color: #b91c1c;">
          <p><strong>ATTENTION : Cette action est IRRÉVERSIBLE !</strong></p>
          <p>Le produit <strong>"${produit.nomProduit}"</strong> sera supprimé définitivement de la base de données.</p>
          <p>Toutes les données associées seront perdues.</p>
        </div>
      `,
      confirmText: 'Supprimer',
      cancelText: 'Annuler',
      type: 'danger'
    });

    if (!hardDeleteConfirmed) return;

    this.actionSensibleService
      .executer(
        'Vérification de sécurité',
        `Saisissez votre mot de passe pour supprimer définitivement "${produit.nomProduit}" :`,
        (headers) =>
          this.produitService.supprimerProduitDefinitivement(produit.idProduit, headers)
      )
      .subscribe({
        next: (response) => {
          this.notificationService.success(response.message);
          this.loadProduits();
        },
        error: (error) => {
          console.error('Erreur suppression définitive:', error);
          const errorMsg =
            error.error?.error ||
            error.error?.message ||
            'Erreur lors de la suppression définitive';
          this.notificationService.error(errorMsg);
        }
      });
  }

  // ==========================================
  // AJUSTEMENT DE STOCK (EN_QUANTITE)
  // ==========================================
  openAjustementModal(produit: ProduitResponse): void {
    if (produit.typeProduit !== TypeProduit.EN_QUANTITE) {
      this.notificationService.warning(
        "L'ajustement de stock n'est disponible que pour les produits EN_QUANTITE"
      );
      return;
    }

    this.produitAjustement = produit;
    this.nouvelleQuantite = produit.quantiteDisponible;
    this.motifAjustement = '';
    this.showAjustementModal = true;
  }

  closeAjustementModal(): void {
    this.showAjustementModal = false;
    this.produitAjustement = null;
    this.nouvelleQuantite = 0;
    this.motifAjustement = '';
  }

  ajusterQuantiteDelta(delta: number): void {
    this.nouvelleQuantite = Math.max(0, (Number(this.nouvelleQuantite) || 0) + delta);
  }

  get differenceAjustement(): number {
    if (!this.produitAjustement) return 0;
    return (Number(this.nouvelleQuantite) || 0) - this.produitAjustement.quantiteDisponible;
  }

  async submitAjustementStock(): Promise<void> {
    if (!this.produitAjustement) return;

    if (this.nouvelleQuantite < 0) {
      this.notificationService.warning('La quantité ne peut pas être négative');
      return;
    }

    if (!this.motifAjustement.trim()) {
      this.notificationService.warning("Veuillez indiquer un motif pour l'ajustement");
      return;
    }

    const diff = this.differenceAjustement;
    const diffLabel = diff > 0 ? `+${diff}` : `${diff}`;

    const confirmed = await this.confirmationService.confirm({
      title: 'Confirmer l’ajustement du stock',
      message: `
        <div>
          <p><strong>Produit :</strong> ${this.produitAjustement.nomProduit}</p>
          <p><strong>Stock actuel :</strong> ${this.produitAjustement.quantiteDisponible}</p>
          <p><strong>Nouveau stock :</strong> ${this.nouvelleQuantite} (${diffLabel})</p>
          <p><strong>Motif :</strong> ${this.motifAjustement}</p>
        </div>
      `,
      confirmText: 'Oui, ajuster',
      cancelText: 'Annuler',
      type: 'info'
    });

    if (!confirmed) return;

    this.produitService
      .ajusterStock(
        this.produitAjustement.idProduit,
        this.nouvelleQuantite,
        this.motifAjustement
      )
      .subscribe({
        next: (data) => {
          this.notificationService.success(
            `Stock ajusté avec succès pour "${data.nomProduit}"`
          );
          this.closeAjustementModal();
          this.loadProduits();
        },
        error: (error) => {
          console.error('Erreur ajustement stock:', error);
          const errorMsg =
            error.error?.message || "Erreur lors de l'ajustement du stock";
          this.notificationService.error(errorMsg, 4000);
        }
      });
  }

  // ==========================================
  // FILTRE PAR PÉRIODE DE DISPONIBILITÉ
  // ==========================================
  applyDateFilter(): void {
    if (!this.filterDateDebut || !this.filterDateFin) {
      this.toastr.warning('Veuillez sélectionner les deux dates');
      return;
    }

    if (new Date(this.filterDateDebut) > new Date(this.filterDateFin)) {
      this.toastr.warning('La date de début doit être antérieure à la date de fin');
      return;
    }

    this.isLoadingDisponibilite = true;

    this.produitService
      .getProduitsAvecDisponibilitePourPeriode(
        this.filterDateDebut,
        this.filterDateFin
      )
      .subscribe({
        next: (data) => {
          this.produitsDisponibilite = data || [];
          this.applyFilters();
          this.isLoadingDisponibilite = false;
          this.toastr.success(
            `Disponibilité calculée du ${this.formatDate(this.filterDateDebut)} au ${this.formatDate(this.filterDateFin)}`
          );
        },
        error: (error) => {
          console.error('Erreur calcul disponibilité:', error);
          this.toastr.error('Erreur lors du calcul de la disponibilité');
          this.isLoadingDisponibilite = false;
        }
      });
  }

  resetDateFilter(): void {
    this.filterDateDebut = '';
    this.filterDateFin = '';
    this.produitsDisponibilite = [];
    this.applyFilters();
  }

  appliquerPeriodeRapide(type: 'aujourdhui' | 'demain' | '7jours'): void {
    const debut = new Date();
    const fin = new Date();

    if (type === 'demain') {
      debut.setDate(debut.getDate() + 1);
      fin.setDate(fin.getDate() + 1);
    } else if (type === '7jours') {
      fin.setDate(fin.getDate() + 6);
    }

    this.filterDateDebut = this.formatDateForInput(debut);
    this.filterDateFin = this.formatDateForInput(fin);
    this.applyDateFilter();
  }

  getDisponibilitePourProduit(idProduit: number): any {
    return this.produitsDisponibilite.find((p) => p.idProduit === idProduit);
  }

  // ==========================================
  // MODALE RÉSERVATIONS DU PRODUIT
  // ==========================================
  ouvrirModalReservationsProduit(produit: ProduitResponse): void {
    this.produitReservationsTarget = produit;
    this.ongletReservations = 'A_VENIR';
    this.filtreStatutResProduit = 'ACTIVES';
    this.lignesProduit = [];
    this.showReservationsModal = true;
    this.isLoadingReservationsProduit = true;

    this.ligneReservationService.getLignesByProduit(produit.idProduit).subscribe({
      next: (lignes) => {
        this.lignesProduit = lignes || [];
        this.isLoadingReservationsProduit = false;
      },
      error: (err) => {
        console.error('Erreur chargement réservations du produit:', err);
        this.notificationService.error(
          'Impossible de charger les réservations de ce produit'
        );
        this.isLoadingReservationsProduit = false;
      }
    });
  }

  fermerModalReservationsProduit(): void {
    this.showReservationsModal = false;
    this.produitReservationsTarget = null;
    this.lignesProduit = [];
  }

  get lignesProduitFiltrees(): LigneReservationResponseDto[] {
    const today = this.getTodayIso();

    const filtrees = this.lignesProduit.filter((ligne) => {
      const dateFin = this.normalizeDateIso(ligne.dateFin);

      if (this.ongletReservations === 'A_VENIR' && dateFin < today) {
        return false;
      }
      if (this.ongletReservations === 'PASSEES' && dateFin >= today) {
        return false;
      }

      if (this.filtreStatutResProduit === 'ACTIVES') {
        if (this.ongletReservations === 'PASSEES') {
          return ligne.statutReservation !== 'ANNULE';
        }
        return (
          ligne.statutReservation === 'CONFIRME' ||
          ligne.statutReservation === 'EN_ATTENTE'
        );
      }
      if (this.filtreStatutResProduit !== 'TOUS') {
        return ligne.statutReservation === this.filtreStatutResProduit;
      }
      return true;
    });

    return filtrees.sort((a, b) => {
      if (this.ongletReservations === 'PASSEES') {
        return this.normalizeDateIso(b.dateFin).localeCompare(
          this.normalizeDateIso(a.dateFin)
        );
      }
      return this.normalizeDateIso(a.dateDebut).localeCompare(
        this.normalizeDateIso(b.dateDebut)
      );
    });
  }

  get statsReservationsProduit() {
    const today = this.getTodayIso();

    const activesAVenir = this.lignesProduit.filter((l) => {
      const dateFin = this.normalizeDateIso(l.dateFin);
      return (
        dateFin >= today &&
        (l.statutReservation === 'CONFIRME' || l.statutReservation === 'EN_ATTENTE')
      );
    });

    const passeesValides = this.lignesProduit.filter((l) => {
      const dateFin = this.normalizeDateIso(l.dateFin);
      return dateFin < today && l.statutReservation !== 'ANNULE';
    });

    const confirmeesAVenir = activesAVenir.filter(
      (l) => l.statutReservation === 'CONFIRME'
    );
    const quantiteTotaleReservee = confirmeesAVenir.reduce(
      (sum, l) => sum + (l.quantite || 0),
      0
    );
    const prochaine = [...confirmeesAVenir].sort((a, b) =>
      this.normalizeDateIso(a.dateDebut).localeCompare(
        this.normalizeDateIso(b.dateDebut)
      )
    )[0];

    return {
      nbAVenir: activesAVenir.length,
      nbPassees: passeesValides.length,
      quantiteConfirmeeAVenir: quantiteTotaleReservee,
      prochaineDate: prochaine ? prochaine.dateDebut : null
    };
  }

  estEnCoursAujourdhui(ligne: LigneReservationResponseDto): boolean {
    const today = this.getTodayIso();
    const debut = this.normalizeDateIso(ligne.dateDebut);
    const fin = this.normalizeDateIso(ligne.dateFin);
    return debut <= today && fin >= today && ligne.statutReservation === 'CONFIRME';
  }

  estEnRetardRetour(ligne: LigneReservationResponseDto): boolean {
    const today = this.getTodayIso();
    const fin = this.normalizeDateIso(ligne.dateFin);
    return (
      fin < today &&
      ligne.statutReservation === 'CONFIRME' &&
      ligne.statutLivraisonLigne !== 'RETOURNEE'
    );
  }

  getReservationReference(ligne: any): string {
    return ligne?.referenceReservation || (ligne?.idReservation ? `RES-${ligne.idReservation}` : '—');
  }

  getClientNomLigne(ligne: any): string {
    if (ligne?.nomCompletClient) return ligne.nomCompletClient;
    if (ligne?.prenomClient || ligne?.nomClient) {
      return `${ligne.prenomClient || ''} ${ligne.nomClient || ''}`.trim();
    }
    return 'Client';
  }

  getStatutReservationLabel(statut?: string): string {
    switch (statut) {
      case 'CONFIRME':
        return 'Confirmée';
      case 'EN_ATTENTE':
        return 'En attente';
      case 'TERMINE':
        return 'Terminée';
      case 'ANNULE':
        return 'Annulée';
      default:
        return statut || 'Inconnu';
    }
  }

  getStatutLivraisonLabel(statut?: string): string {
    switch (statut) {
      case 'NOT_TODAY':
        return 'Non planifiée';
      case 'EN_ATTENTE':
        return 'En attente';
      case 'EN_COURS':
        return 'En cours';
      case 'LIVREE':
        return 'Livrée';
      case 'RETOURNEE':
        return 'Retournée';
      default:
        return statut || 'Non planifiée';
    }
  }

  allerVersReservation(idReservation?: number): void {
    if (!idReservation) return;
    this.fermerModalReservationsProduit();
    this.router.navigate(['/admin/reservation-details', idReservation]);
  }

  // ==========================================
  // UTILITAIRES STATUTS & DATES
  // ==========================================
  getStockStatusClass(produit: ProduitResponse): string {
    if (produit.statutProduit === StatutProduit.DESACTIVE) return 'stock-desactive';
    if (produit.statutProduit === StatutProduit.ARCHIVE) return 'stock-archive';
    if (produit.quantiteDisponible === 0) return 'stock-rupture';
    if (produit.alerteStockCritique) return 'stock-critique';
    return 'stock-ok';
  }

  getStockStatusLabel(produit: ProduitResponse): string {
    if (produit.statutProduit === StatutProduit.DESACTIVE) return 'Désactivé';
    if (produit.statutProduit === StatutProduit.ARCHIVE) return 'Archivé';
    if (produit.quantiteDisponible === 0) return 'Rupture de stock';
    if (produit.alerteStockCritique) return 'Stock critique';
    return 'En stock';
  }

  formatDate(date?: string): string {
    if (!date) return '—';
    const isoPart = date.slice(0, 10);
    const parts = isoPart.split('-');
    if (parts.length === 3) {
      return `${parts[2]}/${parts[1]}/${parts[0]}`;
    }
    return new Date(date).toLocaleDateString('fr-FR');
  }

  private getTodayIso(): string {
    return this.formatDateForInput(new Date());
  }

  private normalizeDateIso(dateStr?: string): string {
    return dateStr ? dateStr.slice(0, 10) : '';
  }

  private formatDateForInput(date: Date): string {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }
}
