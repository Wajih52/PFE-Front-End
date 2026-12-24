import { Component, DestroyRef, HostListener, inject, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterModule } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ToastrService } from 'ngx-toastr';

import { PaiementService } from '../../../../services/paiement.service';
import { NotificationService } from '../../../../services/notification.service';
import { ActionSensibleService } from '../../../../core/services/action-sensible.service';
import { RealtimeSyncService } from '../../../../core/services/realtime-sync.service';
import { ConfirmationService } from '../../../../core/services/confirmation.service';
import { variables } from '../../../../core/environement/variables';
import {
  PaiementResponseDto,
  StatutPaiement,
  StatutPaiementLabels,
  StatutPaiementBadgeClasses,
  ModePaiement,
  ModePaiementLabels,
  formatMontantTND,
  formatDatePaiement
} from '../../../../core/models/paiement.model';

export type TriPaiementAdminOption =
  | 'reservation-desc'
  | 'reservation-asc'
  | 'date-desc'
  | 'date-asc'
  | 'montant-desc'
  | 'montant-asc'
  | 'client-asc'
  | 'code-asc';

export interface GroupePaiementsReservationAdmin {
  idReservation: number;
  referenceReservation: string;
  nomClient: string;
  prenomClient: string;
  emailClient: string;
  paiements: PaiementResponseDto[];
  montantTotalReservation: number;
  montantValideGroupe: number;
  montantRestantReservation: number;
  nombreEnAttente: number;
}

@Component({
  selector: 'app-liste-paiements',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterModule],
  templateUrl: './liste-paiements.component.html',
  styleUrls: ['./liste-paiements.component.scss']
})
export class ListePaiementsComponent implements OnInit {
  paiements: PaiementResponseDto[] = [];
  paiementsFiltres: PaiementResponseDto[] = [];

  // Filtres
  filtreStatut: StatutPaiement | 'TOUS' = 'TOUS';
  filtreMode: ModePaiement | 'TOUS' = 'TOUS';
  filtreRecherche: string = '';
  filtreMontantMin: number | null = null;
  filtreMontantMax: number | null = null;
  filtreDateDebut: string = '';
  filtreDateFin: string = '';
  periodeFiltreeActive: boolean = false;

  // Tri (groupé par réservation par défaut)
  triSelectionne: TriPaiementAdminOption = 'reservation-desc';

  loading: boolean = false;
  isRefreshing: boolean = false;
  erreur: string | null = null;

  page: number = 1;
  pageSize: number = 10;
  pageSizeGroupes: number = 6;

  readonly StatutPaiement = StatutPaiement;
  readonly statutLabels = StatutPaiementLabels;
  readonly statutBadgeClasses = StatutPaiementBadgeClasses;
  readonly ModePaiement = ModePaiement;
  readonly modePaiementLabels = ModePaiementLabels;

  readonly motifsRefusRapides: string[] = [
    'Capture de preuve illisible ou incomplète',
    'Montant versé non conforme au paiement déclaré',
    'Référence de transaction introuvable',
    'Virement bancaire non encore crédité'
  ];

  // Modal détails & Lightbox
  showModalDetails: boolean = false;
  paiementDetails: PaiementResponseDto | null = null;
  showCaptureModal: boolean = false;

  // Modal refus
  showModalRefus: boolean = false;
  paiementARefuser: PaiementResponseDto | null = null;
  motifRefus: string = '';

  private realtimeSync = inject(RealtimeSyncService);
  private toastr = inject(ToastrService);
  private destroyRef = inject(DestroyRef);
  private confirmationService = inject(ConfirmationService);
  private notificationService = inject(NotificationService);

  constructor(
    private paiementService: PaiementService,
    private actionSensibleService: ActionSensibleService
  ) {}

  @HostListener('document:keydown.escape')
  onEscapeKey(): void {
    if (this.showCaptureModal) {
      this.showCaptureModal = false;
      return;
    }
    if (this.showModalRefus) {
      this.fermerModalRefus();
      return;
    }
    if (this.showModalDetails) {
      this.fermerModalDetails();
    }
  }

  ngOnInit(): void {
    this.chargerPaiements();

    this.realtimeSync
      .onModuleUpdate('PAIEMENT')
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((event) => {
        if (!this.showModalRefus && !this.showCaptureModal) {
          this.chargerPaiements(true);
        }
        if (event.message) {
          this.toastr.info(event.message, 'Paiement en direct');
        }
      });
  }

  // ==================== INDICATEURS KPI ====================
  get nombreTotalPaiements(): number {
    return this.paiements.length;
  }

  get montantTotalTransactions(): number {
    return this.paiements.reduce((sum, p) => sum + (p.montantPaiement || 0), 0);
  }

  get nombreEnAttente(): number {
    return this.paiements.filter(p => p.statutPaiement === StatutPaiement.EN_ATTENTE).length;
  }

  get montantEnAttente(): number {
    return this.paiements
      .filter(p => p.statutPaiement === StatutPaiement.EN_ATTENTE)
      .reduce((sum, p) => sum + (p.montantPaiement || 0), 0);
  }

  get nombreValides(): number {
    return this.paiements.filter(p => p.statutPaiement === StatutPaiement.VALIDE).length;
  }

  get montantTotalValide(): number {
    return this.paiements
      .filter(p => p.statutPaiement === StatutPaiement.VALIDE)
      .reduce((sum, p) => sum + (p.montantPaiement || 0), 0);
  }

  get nombreRefuses(): number {
    return this.paiements.filter(p => p.statutPaiement === StatutPaiement.REFUSE).length;
  }

  get montantTotalRefuse(): number {
    return this.paiements
      .filter(p => p.statutPaiement === StatutPaiement.REFUSE)
      .reduce((sum, p) => sum + (p.montantPaiement || 0), 0);
  }

  // ==================== CHARGEMENT ====================
  chargerPaiements(silent: boolean = false): void {
    if (!silent) {
      this.loading = true;
    } else {
      this.isRefreshing = true;
    }
    this.erreur = null;

    const requete$ =
      this.periodeFiltreeActive && this.filtreDateDebut && this.filtreDateFin
        ? this.paiementService.getPaiementsByPeriode(
          new Date(this.filtreDateDebut + 'T00:00:00'),
          new Date(this.filtreDateFin + 'T23:59:59')
        )
        : this.paiementService.getAllPaiements();

    requete$.subscribe({
      next: (data) => {
        this.paiements = data || [];
        this.appliquerFiltres();
        if (this.paiementDetails) {
          const misAJour = this.paiements.find(
            p => p.idPaiement === this.paiementDetails!.idPaiement
          );
          if (misAJour) {
            this.paiementDetails = misAJour;
          }
        }
        this.loading = false;
        this.isRefreshing = false;
      },
      error: (error) => {
        console.error('Erreur lors du chargement des paiements:', error);
        if (!silent) {
          this.erreur = 'Impossible de charger les paiements.';
        }
        this.loading = false;
        this.isRefreshing = false;
      }
    });
  }

  filtrerParStatutRapide(statut: StatutPaiement | 'TOUS'): void {
    if (this.filtreStatut === statut && statut !== 'TOUS') {
      this.filtreStatut = 'TOUS';
    } else {
      this.filtreStatut = statut;
    }
    this.onFiltreChange();
  }

  chargerPaiementsEnAttente(): void {
    this.loading = true;
    this.erreur = null;
    this.periodeFiltreeActive = false;
    this.filtreStatut = StatutPaiement.EN_ATTENTE;

    this.paiementService.getPaiementsEnAttente().subscribe({
      next: (data) => {
        this.paiements = data || [];
        this.appliquerFiltres();
        this.loading = false;
      },
      error: (error) => {
        console.error('Erreur:', error);
        this.erreur = 'Impossible de charger les paiements en attente.';
        this.loading = false;
      }
    });
  }

  chargerPaiementsParPeriode(): void {
    if (!this.filtreDateDebut || !this.filtreDateFin) {
      this.notificationService.show({
        message: 'Veuillez sélectionner une date de début et une date de fin.',
        type: 'warning'
      });
      return;
    }

    if (this.filtreDateDebut > this.filtreDateFin) {
      this.notificationService.show({
        message: 'La date de début doit être antérieure ou égale à la date de fin.',
        type: 'warning'
      });
      return;
    }

    this.loading = true;
    this.erreur = null;
    this.periodeFiltreeActive = true;
    const dateDebut = new Date(this.filtreDateDebut + 'T00:00:00');
    const dateFin = new Date(this.filtreDateFin + 'T23:59:59');

    this.paiementService.getPaiementsByPeriode(dateDebut, dateFin).subscribe({
      next: (data) => {
        this.paiements = data || [];
        this.appliquerFiltres();
        this.loading = false;
      },
      error: (error) => {
        console.error('Erreur:', error);
        this.erreur = 'Impossible de charger les paiements pour cette période.';
        this.loading = false;
      }
    });
  }

  effacerFiltrePeriode(): void {
    this.filtreDateDebut = '';
    this.filtreDateFin = '';
    this.periodeFiltreeActive = false;
    this.chargerPaiements();
  }

  // ==================== FILTRAGE & TRI ====================
  appliquerFiltres(): void {
    let resultats = [...this.paiements];

    if (this.filtreStatut !== 'TOUS') {
      resultats = resultats.filter(p => p.statutPaiement === this.filtreStatut);
    }

    if (this.filtreMode !== 'TOUS') {
      resultats = resultats.filter(p => p.modePaiement === this.filtreMode);
    }

    if (this.filtreRecherche.trim()) {
      const recherche = this.filtreRecherche.toLowerCase().trim();
      resultats = resultats.filter(p =>
        p.codePaiement.toLowerCase().includes(recherche) ||
        p.referenceReservation.toLowerCase().includes(recherche) ||
        `${p.prenomClient} ${p.nomClient}`.toLowerCase().includes(recherche) ||
        (p.emailClient && p.emailClient.toLowerCase().includes(recherche)) ||
        (p.referenceExterne && p.referenceExterne.toLowerCase().includes(recherche))
      );
    }

    if (this.filtreMontantMin !== null && this.filtreMontantMin > 0) {
      resultats = resultats.filter(p => p.montantPaiement >= this.filtreMontantMin!);
    }

    if (this.filtreMontantMax !== null && this.filtreMontantMax > 0) {
      resultats = resultats.filter(p => p.montantPaiement <= this.filtreMontantMax!);
    }

    this.paiementsFiltres = resultats;
    this.appliquerTri();
    this.page = 1;
  }

  appliquerTri(): void {
    const tri = this.triSelectionne;

    this.paiementsFiltres.sort((a, b) => {
      switch (tri) {
        case 'reservation-desc': {
          const cmpRes = b.referenceReservation.localeCompare(a.referenceReservation);
          if (cmpRes !== 0) return cmpRes;
          return new Date(a.datePaiement).getTime() - new Date(b.datePaiement).getTime();
        }
        case 'reservation-asc': {
          const cmpRes = a.referenceReservation.localeCompare(b.referenceReservation);
          if (cmpRes !== 0) return cmpRes;
          return new Date(a.datePaiement).getTime() - new Date(b.datePaiement).getTime();
        }
        case 'date-desc':
          return new Date(b.datePaiement).getTime() - new Date(a.datePaiement).getTime();
        case 'date-asc':
          return new Date(a.datePaiement).getTime() - new Date(b.datePaiement).getTime();
        case 'montant-desc':
          return b.montantPaiement - a.montantPaiement;
        case 'montant-asc':
          return a.montantPaiement - b.montantPaiement;
        case 'client-asc': {
          const nomA = `${a.prenomClient} ${a.nomClient}`.toLowerCase();
          const nomB = `${b.prenomClient} ${b.nomClient}`.toLowerCase();
          return nomA.localeCompare(nomB);
        }
        case 'code-asc':
          return a.codePaiement.localeCompare(b.codePaiement);
        default:
          return 0;
      }
    });
  }

  basculerTriRapide(categorie: 'reservation' | 'date' | 'montant' | 'client'): void {
    switch (categorie) {
      case 'reservation':
        this.triSelectionne =
          this.triSelectionne === 'reservation-desc' ? 'reservation-asc' : 'reservation-desc';
        break;
      case 'date':
        this.triSelectionne = this.triSelectionne === 'date-desc' ? 'date-asc' : 'date-desc';
        break;
      case 'montant':
        this.triSelectionne =
          this.triSelectionne === 'montant-desc' ? 'montant-asc' : 'montant-desc';
        break;
      case 'client':
        this.triSelectionne = 'client-asc';
        break;
    }
    this.onTriChange();
  }

  onTriChange(): void {
    this.appliquerTri();
    this.page = 1;
  }

  onFiltreChange(): void {
    this.appliquerFiltres();
  }

  reinitialiserFiltres(): void {
    this.filtreStatut = 'TOUS';
    this.filtreMode = 'TOUS';
    this.filtreRecherche = '';
    this.filtreMontantMin = null;
    this.filtreMontantMax = null;
    this.filtreDateDebut = '';
    this.filtreDateFin = '';
    this.periodeFiltreeActive = false;
    this.triSelectionne = 'reservation-desc';
    this.chargerPaiements();
  }

  // ==================== REGROUPEMENT PAR RÉSERVATION ====================
  get estTriParReservation(): boolean {
    return this.triSelectionne === 'reservation-desc' || this.triSelectionne === 'reservation-asc';
  }

  get paiementsGroupesParReservation(): GroupePaiementsReservationAdmin[] {
    const groupesMap = new Map<number, GroupePaiementsReservationAdmin>();

    for (const paiement of this.paiementsFiltres) {
      let groupe = groupesMap.get(paiement.idReservation);
      if (!groupe) {
        groupe = {
          idReservation: paiement.idReservation,
          referenceReservation: paiement.referenceReservation,
          nomClient: paiement.nomClient,
          prenomClient: paiement.prenomClient,
          emailClient: paiement.emailClient,
          paiements: [],
          montantTotalReservation: paiement.montantTotalReservation ?? 0,
          montantValideGroupe: 0,
          montantRestantReservation: paiement.montantRestantApres ?? 0,
          nombreEnAttente: 0
        };
        groupesMap.set(paiement.idReservation, groupe);
      }

      groupe.paiements.push(paiement);

      if (paiement.statutPaiement === StatutPaiement.VALIDE) {
        groupe.montantValideGroupe += paiement.montantPaiement;
      }

      if (paiement.statutPaiement === StatutPaiement.EN_ATTENTE) {
        groupe.nombreEnAttente++;
      }

      if (paiement.montantRestantApres < groupe.montantRestantReservation) {
        groupe.montantRestantReservation = paiement.montantRestantApres;
      }
    }

    return Array.from(groupesMap.values());
  }

  // ==================== PAGINATION ====================
  get groupesPagines(): GroupePaiementsReservationAdmin[] {
    const debut = (this.page - 1) * this.pageSizeGroupes;
    return this.paiementsGroupesParReservation.slice(debut, debut + this.pageSizeGroupes);
  }

  get paiementsPagines(): PaiementResponseDto[] {
    const debut = (this.page - 1) * this.pageSize;
    return this.paiementsFiltres.slice(debut, debut + this.pageSize);
  }

  get nombrePages(): number {
    if (this.estTriParReservation) {
      return Math.ceil(this.paiementsGroupesParReservation.length / this.pageSizeGroupes);
    }
    return Math.ceil(this.paiementsFiltres.length / this.pageSize);
  }

  get pagesVisibles(): number[] {
    const total = this.nombrePages;
    if (total <= 5) {
      return Array.from({ length: total }, (_, i) => i + 1);
    }
    const debut = Math.max(1, Math.min(this.page - 2, total - 4));
    return Array.from({ length: 5 }, (_, i) => debut + i);
  }

  changerPage(page: number): void {
    if (page >= 1 && page <= this.nombrePages) {
      this.page = page;
    }
  }

  // ==================== ACTIONS ADMIN ====================
  async validerPaiement(paiement: PaiementResponseDto): Promise<void> {
    const confirmed = await this.confirmationService.confirm({
      title: 'Validation du paiement',
      message: `Confirmer la validation du paiement <strong>${paiement.codePaiement}</strong> de <strong>${formatMontantTND(paiement.montantPaiement)}</strong> ?`,
      confirmText: 'Valider le paiement',
      cancelText: 'Annuler',
      type: 'info'
    });

    if (!confirmed) return;

    this.actionSensibleService
      .executer(
        'Vérification de sécurité',
        `Saisissez votre mot de passe pour valider le paiement ${paiement.codePaiement} (${formatMontantTND(paiement.montantPaiement)}) :`,
        (headers) => this.paiementService.validerPaiement(paiement.idPaiement, headers)
      )
      .subscribe({
        next: () => {
          this.notificationService.success('Paiement validé avec succès.');
          if (this.showModalDetails && this.paiementDetails?.idPaiement === paiement.idPaiement) {
            this.fermerModalDetails();
          }
          this.chargerPaiements();
        },
        error: (error) => {
          console.error('Erreur lors de la validation:', error);
          this.notificationService.error(
            error.error?.message || 'Erreur lors de la validation du paiement'
          );
        }
      });
  }

  ouvrirModalRefus(paiement: PaiementResponseDto): void {
    this.paiementARefuser = paiement;
    this.motifRefus = '';
    this.showModalRefus = true;
  }

  appliquerMotifRapide(motif: string): void {
    this.motifRefus = motif;
  }

  fermerModalRefus(): void {
    this.showModalRefus = false;
    this.paiementARefuser = null;
    this.motifRefus = '';
  }

  confirmerRefus(): void {
    if (!this.motifRefus.trim()) {
      this.notificationService.show({
        message: 'Veuillez saisir un motif de refus.',
        type: 'warning'
      });
      return;
    }

    if (!this.paiementARefuser) return;

    const paiement = this.paiementARefuser;
    const motif = this.motifRefus.trim();

    this.actionSensibleService
      .executer(
        'Vérification de sécurité',
        `Saisissez votre mot de passe pour refuser le paiement ${paiement.codePaiement} :`,
        (headers) => this.paiementService.refuserPaiement(paiement.idPaiement, motif, headers)
      )
      .subscribe({
        next: () => {
          this.notificationService.success('Paiement refusé avec succès.');
          this.fermerModalRefus();
          if (this.showModalDetails && this.paiementDetails?.idPaiement === paiement.idPaiement) {
            this.fermerModalDetails();
          }
          this.chargerPaiements();
        },
        error: (error) => {
          console.error('Erreur lors du refus:', error);
          this.notificationService.error(
            error.error?.message || 'Erreur lors du refus du paiement'
          );
        }
      });
  }

  ouvrirModalDetails(paiement: PaiementResponseDto): void {
    this.paiementDetails = paiement;
    this.showModalDetails = true;
  }

  fermerModalDetails(): void {
    this.showModalDetails = false;
    this.paiementDetails = null;
    this.showCaptureModal = false;
  }

  // ==================== HELPERS ====================
  formatMontant(montant: number): string {
    return formatMontantTND(montant);
  }

  formatDate(date: string): string {
    return formatDatePaiement(date);
  }

  getStatutLabel(statut: StatutPaiement): string {
    return this.statutLabels[statut] || statut;
  }

  getStatutBadgeClass(statut: StatutPaiement): string {
    return this.statutBadgeClasses[statut] || 'badge-secondary';
  }

  getModePaiementLabel(mode: ModePaiement): string {
    return this.modePaiementLabels[mode] || mode;
  }

  calculerPourcentagePaye(paiement: PaiementResponseDto): number {
    const total = paiement.montantTotalReservation;
    if (!total || total <= 0) return 0;
    const paye = total - paiement.montantRestantApres;
    return Math.min(100, Math.max(0, (paye / total) * 100));
  }

  getCaptureUrl(path?: string): string {
    if (!path) return '';
    if (path.startsWith('http') || path.startsWith('data:')) return path;
    return `${variables.apiImg}${path.startsWith('/') ? '' : '/'}${path}`;
  }
}
