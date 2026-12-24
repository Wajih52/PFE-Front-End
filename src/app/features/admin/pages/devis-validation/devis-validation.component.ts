import {
  Component,
  DestroyRef,
  HostListener,
  OnInit,
  computed,
  inject,
  signal
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router, RouterModule } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ToastrService } from 'ngx-toastr';

import { ReservationService } from '../../../../services/reservation.service';
import {
  DevisModificationDto,
  LigneModificationDto,
  LigneReservationResponseDto,
  ReservationResponseDto,
  StatutReservationLabels
} from '../../../../core/models/reservation.model';
import { FactureService } from '../../../../services/facture.service';
import { TypeFacture } from '../../../../core/models/facture.model';
import { RealtimeSyncService } from '../../../../core/services/realtime-sync.service';
import { ConfirmationService } from '../../../../core/services/confirmation.service';
import { NotificationService } from '../../../../services/notification.service';

type FiltreDevisType = 'TOUS' | 'URGENT' | 'AVEC_REMISE' | 'SANS_REMISE';
type TriDevisType = 'expiration' | 'recent' | 'montant_desc' | 'montant_asc';

@Component({
  selector: 'app-devis-validation',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterModule],
  templateUrl: './devis-validation.component.html',
  styleUrls: ['./devis-validation.component.scss']
})
export class DevisValidationComponent implements OnInit {
  private reservationService = inject(ReservationService);
  private router = inject(Router);
  private factureService = inject(FactureService);
  private realtimeSync = inject(RealtimeSyncService);
  private toastr = inject(ToastrService);
  private destroyRef = inject(DestroyRef);
  private confirmationService = inject(ConfirmationService);
  private notificationService = inject(NotificationService);

  // Données principales
  devis = signal<ReservationResponseDto[]>([]);
  isLoading = signal<boolean>(true);
  isRefreshing = signal<boolean>(false);
  isSubmitting = signal<boolean>(false);
  errorMessage = signal<string>('');
  successMessage = signal<string>('');

  // Filtres & Tri
  filtreRecherche = signal<string>('');
  filtreRapide = signal<FiltreDevisType>('TOUS');
  triOrdre = signal<TriDevisType>('expiration');

  // Modale de modification & validation
  showModifModal = signal<boolean>(false);
  devisEnCours = signal<ReservationResponseDto | null>(null);

  // Formulaire de modification
  lignesModifiees: Map<number, LigneModificationDto> = new Map();
  remisePourcentage = signal<number | null>(null);
  remiseMontant = signal<number | null>(null);
  commentaireAdmin = signal<string>('');

  // Constantes
  readonly remisesRapides = [5, 10, 15, 20];
  readonly statutLabels = StatutReservationLabels;
  generatingFacture = signal<number | null>(null);

  // Indicateurs KPI calculés
  readonly stats = computed(() => {
    const all = this.devis();
    const urgents = all.filter(d => this.joursRestants(d.dateCreation) <= 2).length;
    const avecRemise = all.filter(d => this.aUneRemise(d)).length;
    const montantCumule = all.reduce((sum, d) => sum + (d.montantTotal || 0), 0);

    return {
      total: all.length,
      urgents,
      avecRemise,
      montantCumule
    };
  });

  // Liste filtrée et triée
  readonly devisFiltres = computed(() => {
    let result = [...this.devis()];

    // 1. Filtre rapide
    const filtre = this.filtreRapide();
    if (filtre === 'URGENT') {
      result = result.filter(d => this.joursRestants(d.dateCreation) <= 2);
    } else if (filtre === 'AVEC_REMISE') {
      result = result.filter(d => this.aUneRemise(d));
    } else if (filtre === 'SANS_REMISE') {
      result = result.filter(d => !this.aUneRemise(d));
    }

    // 2. Recherche multi-critères
    const search = this.filtreRecherche().trim().toLowerCase();
    if (search) {
      result = result.filter(d => {
        const refMatch = d.referenceReservation.toLowerCase().includes(search);
        const clientMatch = `${d.prenomClient} ${d.nomClient}`.toLowerCase().includes(search);
        const emailMatch = d.emailClient.toLowerCase().includes(search);
        const telMatch = d.telephoneClient ? String(d.telephoneClient).includes(search) : false;
        const produitMatch = d.lignesReservation.some(l =>
          l.nomProduit.toLowerCase().includes(search)
        );
        return refMatch || clientMatch || emailMatch || telMatch || produitMatch;
      });
    }

    // 3. Tri
    const tri = this.triOrdre();
    result.sort((a, b) => {
      switch (tri) {
        case 'expiration':
          return new Date(a.dateCreation).getTime() - new Date(b.dateCreation).getTime();
        case 'recent':
          return new Date(b.dateCreation).getTime() - new Date(a.dateCreation).getTime();
        case 'montant_desc':
          return (b.montantTotal || 0) - (a.montantTotal || 0);
        case 'montant_asc':
          return (a.montantTotal || 0) - (b.montantTotal || 0);
        default:
          return 0;
      }
    });

    return result;
  });

  @HostListener('document:keydown.escape')
  onEscapeKey(): void {
    if (this.showModifModal() && !this.isSubmitting()) {
      this.fermerModal();
    }
  }

  ngOnInit(): void {
    this.chargerDevisEnAttente(false);

    this.realtimeSync
      .onModuleUpdate(['DEVIS', 'RESERVATION'])
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((event) => {
        if (!this.showModifModal()) {
          this.chargerDevisEnAttente(true);
        }
        if (event.message) {
          this.toastr.info(event.message, 'Mise à jour en direct');
        }
      });
  }

  chargerDevisEnAttente(silent: boolean = false): void {
    if (!silent) {
      this.isLoading.set(true);
    } else {
      this.isRefreshing.set(true);
    }
    this.errorMessage.set('');

    this.reservationService.getAllDevisEnAttente().subscribe({
      next: (data) => {
        this.devis.set(data || []);
        this.isLoading.set(false);
        this.isRefreshing.set(false);
      },
      error: (error) => {
        console.error('Erreur lors du chargement des devis:', error);
        if (!silent) {
          this.errorMessage.set('Impossible de charger les devis en attente.');
        }
        this.isLoading.set(false);
        this.isRefreshing.set(false);
      }
    });
  }

  // ==========================================
  // FILTRES & RECHERCHE
  // ==========================================
  selectionnerFiltre(filtre: FiltreDevisType): void {
    this.filtreRapide.set(this.filtreRapide() === filtre && filtre !== 'TOUS' ? 'TOUS' : filtre);
  }

  reinitialiserFiltres(): void {
    this.filtreRecherche.set('');
    this.filtreRapide.set('TOUS');
    this.triOrdre.set('expiration');
  }

  // ==========================================
  // MODALE DE MODIFICATION & VALIDATION
  // ==========================================
  ouvrirModalModification(devis: ReservationResponseDto): void {
    this.devisEnCours.set(devis);
    this.lignesModifiees.clear();
    this.remisePourcentage.set(devis.remisePourcentage ?? null);
    this.remiseMontant.set(devis.remiseMontant ?? null);
    this.commentaireAdmin.set(devis.commentaireAdmin ?? '');
    this.showModifModal.set(true);
  }

  fermerModal(): void {
    this.showModifModal.set(false);
    this.devisEnCours.set(null);
    this.lignesModifiees.clear();
  }

  appliquerRemiseRapide(pourcentage: number): void {
    this.remisePourcentage.set(pourcentage);
    this.remiseMontant.set(null);
  }

  reinitialiserRemise(): void {
    this.remisePourcentage.set(null);
    this.remiseMontant.set(null);
  }

  onRemisePourcentageInput(value: number | null): void {
    this.remisePourcentage.set(value);
    if (value !== null && value > 0) {
      this.remiseMontant.set(null);
    }
  }

  onRemiseMontantInput(value: number | null): void {
    this.remiseMontant.set(value);
    if (value !== null && value > 0) {
      this.remisePourcentage.set(null);
    }
  }

  modifierLigne(idLigne: number, champ: 'prix' | 'quantite', valeur: number): void {
    const safeVal = Number.isFinite(valeur) && valeur >= 0 ? valeur : 0;
    let ligne = this.lignesModifiees.get(idLigne);
    if (!ligne) {
      ligne = { idLigneReservation: idLigne };
      this.lignesModifiees.set(idLigne, ligne);
    }
    if (champ === 'prix') {
      ligne.nouveauPrixUnitaire = safeVal;
    } else {
      ligne.nouvelleQuantite = Math.max(1, Math.floor(safeVal));
    }
  }

  estLigneModifiee(ligne: LigneReservationResponseDto): boolean {
    const modif = this.lignesModifiees.get(ligne.idLigneReservation);
    if (!modif) return false;
    const prixChange =
      modif.nouveauPrixUnitaire !== undefined && modif.nouveauPrixUnitaire !== ligne.prixUnitaire;
    const qteChange =
      modif.nouvelleQuantite !== undefined && modif.nouvelleQuantite !== ligne.quantite;
    return prixChange || qteChange;
  }

  reinitialiserLigne(idLigne: number): void {
    this.lignesModifiees.delete(idLigne);
  }

  calculerMontantAvantRemise(): number {
    const devis = this.devisEnCours();
    if (!devis) return 0;

    let total = 0;
    devis.lignesReservation.forEach(ligne => {
      const modif = this.lignesModifiees.get(ligne.idLigneReservation);
      const prix = modif?.nouveauPrixUnitaire ?? ligne.prixUnitaire;
      const quantite = modif?.nouvelleQuantite ?? ligne.quantite;
      const jours = this.calculerJours(ligne.dateDebut, ligne.dateFin);
      total += prix * quantite * jours;
    });

    return total;
  }

  calculerMontantTotal(): number {
    const devis = this.devisEnCours();
    if (!devis) return 0;

    let total = this.calculerMontantAvantRemise();
    const pct = this.remisePourcentage();
    const fixe = this.remiseMontant();

    if (pct && pct > 0) {
      total = total * (1 - pct / 100);
    } else if (fixe && fixe > 0) {
      total = total - fixe;
    }

    return Math.max(0, total);
  }

  calculerMontantRemise(): number {
    const brut = this.calculerMontantAvantRemise();
    const net = this.calculerMontantTotal();
    return Math.max(0, brut - net);
  }

  calculerSousTotalLigne(ligne: LigneReservationResponseDto): number {
    const modif = this.lignesModifiees.get(ligne.idLigneReservation);
    const prix = modif?.nouveauPrixUnitaire ?? ligne.prixUnitaire;
    const quantite = modif?.nouvelleQuantite ?? ligne.quantite;
    const jours = this.calculerJours(ligne.dateDebut, ligne.dateFin);
    return prix * quantite * jours;
  }

  getPrixAffiche(ligne: LigneReservationResponseDto): number {
    const modif = this.lignesModifiees.get(ligne.idLigneReservation);
    return modif?.nouveauPrixUnitaire ?? ligne.prixUnitaire;
  }

  getQuantiteAffichee(ligne: LigneReservationResponseDto): number {
    const modif = this.lignesModifiees.get(ligne.idLigneReservation);
    return modif?.nouvelleQuantite ?? ligne.quantite;
  }

  validerDevis(): void {
    const devis = this.devisEnCours();
    if (!devis || this.isSubmitting()) return;

    const montantBrut = this.calculerMontantAvantRemise();
    const pct = this.remisePourcentage();
    const fixe = this.remiseMontant();

    if (pct !== null && (pct < 0 || pct > 100)) {
      this.toastr.error(
        'Le pourcentage de remise doit être compris entre 0 % et 100 %.',
        'Remise invalide'
      );
      return;
    }

    if (fixe !== null && fixe > montantBrut) {
      this.toastr.error(
        `La remise fixe (${fixe.toFixed(2)} DT) ne peut pas dépasser le montant brut (${montantBrut.toFixed(2)} DT).`,
        'Remise invalide'
      );
      return;
    }

    const modificationDto: DevisModificationDto = {
      idReservation: devis.idReservation,
      lignesModifiees: Array.from(this.lignesModifiees.values()).filter(
        ligne => ligne.nouveauPrixUnitaire !== undefined || ligne.nouvelleQuantite !== undefined
      ),
      remisePourcentage: pct && pct > 0 ? pct : undefined,
      remiseMontant: fixe && fixe > 0 ? fixe : undefined,
      commentaireAdmin: this.commentaireAdmin().trim() || undefined
    };

    this.isSubmitting.set(true);

    this.reservationService.modifierDevisParAdmin(devis.idReservation, modificationDto).subscribe({
      next: () => {
        this.isSubmitting.set(false);
        this.notificationService.success(
          `Devis ${devis.referenceReservation} validé avec succès ! Le client a été notifié.`
        );
        this.successMessage.set(
          `Devis ${devis.referenceReservation} validé et envoyé au client.`
        );
        this.fermerModal();
        this.chargerDevisEnAttente();
      },
      error: (error) => {
        console.error('Erreur lors de la validation:', error);
        this.isSubmitting.set(false);
        this.notificationService.error(
          error.error?.message || 'Impossible de valider le devis. Veuillez réessayer.'
        );
      }
    });
  }

  // ==========================================
  // ACTIONS SUR CARTE DEVIS
  // ==========================================
  async annulerDevis(devis: ReservationResponseDto): Promise<void> {
    const motif = await this.confirmationService.prompt({
      title: 'Annuler le devis',
      message: `Êtes-vous sûr de vouloir annuler le devis <strong>${devis.referenceReservation}</strong> ?<br>Vous pouvez indiquer un motif ci-dessous (optionnel) :`,
      placeholder: 'Ex : Client ne répond pas, matériel indisponible...',
      inputType: 'text',
      confirmText: 'Oui, annuler le devis',
      cancelText: 'Non, garder',
      type: 'danger',
      allowEmpty: true
    });

    if (motif === null) return;

    this.reservationService.annulerDevisParAdmin(
      devis.idReservation,
      motif.trim() || undefined
    ).subscribe({
      next: () => {
        this.notificationService.success(`Devis ${devis.referenceReservation} annulé.`);
        this.chargerDevisEnAttente();
      },
      error: (error) => {
        console.error('Erreur lors de l\'annulation:', error);
        this.notificationService.error(
          error.error?.message || 'Impossible d\'annuler le devis.'
        );
      }
    });
  }

  voirDetails(idReservation: number): void {
    this.router.navigate(['/admin/reservation-details', idReservation]);
  }

  async genererFactureDevis(reservation: ReservationResponseDto): Promise<void> {
    const confirmed = await this.confirmationService.confirm({
      title: 'Générer le devis PDF',
      message: `Générer une facture DEVIS pour <strong>${reservation.referenceReservation}</strong> ?<br>Montant : <strong>${reservation.montantTotal.toFixed(2)} DT</strong>`,
      confirmText: 'Oui, générer',
      cancelText: 'Annuler',
      type: 'info'
    });

    if (!confirmed) return;

    this.generatingFacture.set(reservation.idReservation);
    this.factureService.genererFactureAutomatique(
      reservation.idReservation,
      TypeFacture.DEVIS
    ).subscribe({
      next: (facture) => {
        this.notificationService.success(`Facture ${facture.numeroFacture} générée !`);
        this.generatingFacture.set(null);
        setTimeout(() => {
          this.factureService.downloadFacturePdf(
            facture.idFacture,
            facture.numeroFacture
          );
        }, 500);
      },
      error: (error) => {
        console.error('Erreur génération facture devis:', error);
        this.notificationService.error(
          error.error?.message || 'Impossible de générer la facture.'
        );
        this.generatingFacture.set(null);
      }
    });
  }

  // ==========================================
  // HELPERS VISUELS & CALCULS
  // ==========================================
  getClientInitials(devis: ReservationResponseDto): string {
    const p = devis.prenomClient.trim().charAt(0);
    const n = devis.nomClient.trim().charAt(0);
    return (p + n).toUpperCase() || 'CL';
  }

  aUneRemise(devis: ReservationResponseDto): boolean {
    return (
      (devis.remisePourcentage !== undefined && devis.remisePourcentage > 0) ||
      (devis.remiseMontant !== undefined && devis.remiseMontant > 0)
    );
  }

  getLibelleRemise(devis: ReservationResponseDto): string {
    if (devis.remisePourcentage && devis.remisePourcentage > 0) {
      return `-${devis.remisePourcentage}%`;
    }
    if (devis.remiseMontant && devis.remiseMontant > 0) {
      return `-${devis.remiseMontant.toFixed(2)} DT`;
    }
    return '';
  }

  calculerJours(dateDebut: string, dateFin: string): number {
    return this.reservationService.calculateDaysBetween(dateDebut, dateFin);
  }

  formatDate(dateString: string): string {
    const date = new Date(dateString);
    return date.toLocaleDateString('fr-FR', {
      day: '2-digit',
      month: 'short',
      year: 'numeric'
    });
  }

  formatDateTime(dateString: string): string {
    const date = new Date(dateString);
    return date.toLocaleDateString('fr-FR', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    });
  }

  joursRestants(dateCreation: string): number {
    const creation = new Date(dateCreation);
    const expiration = new Date(creation);
    expiration.setDate(expiration.getDate() + 7);
    const today = new Date();
    const diff = expiration.getTime() - today.getTime();
    return Math.ceil(diff / (1000 * 60 * 60 * 24));
  }

  getExpirationBadge(dateCreation: string): { label: string; cssClass: string } {
    const jours = this.joursRestants(dateCreation);
    if (jours <= 0) {
      return { label: 'Expiré', cssClass: 'exp-danger' };
    }
    if (jours === 1) {
      return { label: 'Expire demain', cssClass: 'exp-danger' };
    }
    if (jours <= 2) {
      return { label: `Expire dans ${jours} j`, cssClass: 'exp-warning' };
    }
    return { label: `${jours} j restants`, cssClass: 'exp-normal' };
  }
}
