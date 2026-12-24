import {
  Component,
  DestroyRef,
  HostListener,
  OnInit,
  PLATFORM_ID,
  computed,
  inject,
  signal
} from '@angular/core';
import { CommonModule, isPlatformBrowser } from '@angular/common';
import { Router, RouterLink } from '@angular/router';
import { FormsModule } from '@angular/forms';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ToastrService } from 'ngx-toastr';

import { ReservationService } from '../../../services/reservation.service';
import {
  ReservationResponseDto,
  ValidationDevisDto
} from '../../../core/models/reservation.model';
import { FactureService } from '../../../services/facture.service';
import {
  isFactureInactive,
  trierFacturesActivesEnPremier
} from '../../../core/models/facture.model';
import { NotificationPersistantService } from '../../../services/notification-persistant.service';
import { OnboardingTourService } from '../../../services/onboarding-tour.service';
import { RealtimeSyncService } from '../../../core/services/realtime-sync.service';

export type ModeAffichageDevis = 'cartes' | 'tableau';
export type FiltreDevisClient =
  | 'TOUS'
  | 'URGENT'
  | 'AVEC_REMISE'
  | 'SANS_REMISE'
  | 'AVEC_MESSAGE';
export type TriDevisClient =
  | 'expiration-asc'
  | 'creation-desc'
  | 'creation-asc'
  | 'event-asc'
  | 'montant-desc'
  | 'montant-asc'
  | 'ref-asc';

export interface InfoExpirationDevis {
  label: string;
  shortLabel: string;
  cssClass: 'exp-danger' | 'exp-warning' | 'exp-normal';
  icon: string;
  urgent: boolean;
}

const VIEW_MODE_STORAGE_KEY = 'eh_client_devis_view';
const DEVIS_VALIDITE_JOURS = 7;

@Component({
  selector: 'app-mes-devis',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink],
  templateUrl: './mes-devis.component.html',
  styleUrls: ['./mes-devis.component.scss']
})
export class MesDevisComponent implements OnInit {
  private reservationService = inject(ReservationService);
  private factureService = inject(FactureService);
  private notificationPersist = inject(NotificationPersistantService);
  private onboardingTour = inject(OnboardingTourService);
  private realtimeSync = inject(RealtimeSyncService);
  private toastr = inject(ToastrService);
  private router = inject(Router);
  private destroyRef = inject(DestroyRef);
  private platformId = inject(PLATFORM_ID);

  // Données principales
  devis = signal<ReservationResponseDto[]>([]);
  isLoading = signal<boolean>(true);
  isRefreshing = signal<boolean>(false);
  isSubmitting = signal<boolean>(false);
  errorMessage = signal<string>('');
  successMessage = signal<string>('');

  // Filtres, tri et mode d'affichage
  filtreStatut = signal<FiltreDevisClient>('TOUS');
  recherche = signal<string>('');
  triSelectionne = signal<TriDevisClient>('expiration-asc');
  modeAffichage = signal<ModeAffichageDevis>('cartes');

  // Modales
  showConfirmModal = signal<boolean>(false);
  showRejectModal = signal<boolean>(false);
  selectedDevis = signal<ReservationResponseDto | null>(null);
  motifRefus = signal<string>('');
  motifErreur = signal<string>('');

  readonly motifsRefusRapides: string[] = [
    'Tarif hors budget',
    'Changement de date',
    'Besoins modifiés',
    'Événement reporté'
  ];

  // Téléchargement PDF & commentaires dépliés
  downloadingFacture = signal<number | null>(null);
  commentairesOuverts = signal<Set<number>>(new Set());

  // Guide interactif
  afficherPulseGuide = signal<boolean>(false);
  private guideDejaTente = false;
  private guideTimer: ReturnType<typeof setTimeout> | null = null;
  private redirectTimer: ReturnType<typeof setTimeout> | null = null;

  // Indicateurs KPI calculés
  readonly stats = computed(() => {
    const all = this.devis();
    let urgents = 0;
    let avecRemise = 0;
    let montantCumule = 0;

    for (const d of all) {
      if (this.joursRestants(d.dateCreation) <= 2) urgents++;
      if (this.aUneRemise(d)) avecRemise++;
      montantCumule += d.montantTotal || 0;
    }

    return {
      total: all.length,
      urgents,
      avecRemise,
      montantCumule
    };
  });

  readonly filtresActifs = computed(() => {
    return (
      this.filtreStatut() !== 'TOUS' ||
      this.recherche().trim().length > 0 ||
      this.triSelectionne() !== 'expiration-asc'
    );
  });

  readonly devisFiltres = computed<ReservationResponseDto[]>(() => {
    let result = [...this.devis()];

    // 1. Filtre principal
    const filtre = this.filtreStatut();
    if (filtre === 'URGENT') {
      result = result.filter(d => this.joursRestants(d.dateCreation) <= 2);
    } else if (filtre === 'AVEC_REMISE') {
      result = result.filter(d => this.aUneRemise(d));
    } else if (filtre === 'SANS_REMISE') {
      result = result.filter(d => !this.aUneRemise(d));
    } else if (filtre === 'AVEC_MESSAGE') {
      result = result.filter(d => this.aMessageAgence(d));
    }

    // 2. Recherche multi-critères
    const search = this.recherche().toLowerCase().trim();
    if (search) {
      result = result.filter(d => {
        const ref = (d.referenceReservation || '').toLowerCase();
        const dateDebut = this.formatDate(d.dateDebut).toLowerCase();
        const dateFin = this.formatDate(d.dateFin).toLowerCase();
        const msgAgence = (d.commentaireAdmin || '').toLowerCase();
        const obsClient = (d.observationsClient || '').toLowerCase();
        return (
          ref.includes(search) ||
          dateDebut.includes(search) ||
          dateFin.includes(search) ||
          msgAgence.includes(search) ||
          obsClient.includes(search)
        );
      });
    }

    // 3. Tri sélectionné
    const tri = this.triSelectionne();
    result.sort((a, b) => {
      switch (tri) {
        case 'expiration-asc':
          return this.parseDate(a.dateCreation).getTime() - this.parseDate(b.dateCreation).getTime();
        case 'creation-desc':
          return this.parseDate(b.dateCreation).getTime() - this.parseDate(a.dateCreation).getTime();
        case 'creation-asc':
          return this.parseDate(a.dateCreation).getTime() - this.parseDate(b.dateCreation).getTime();
        case 'event-asc':
          return this.parseDate(a.dateDebut).getTime() - this.parseDate(b.dateDebut).getTime();
        case 'montant-desc':
          return (b.montantTotal || 0) - (a.montantTotal || 0);
        case 'montant-asc':
          return (a.montantTotal || 0) - (b.montantTotal || 0);
        case 'ref-asc':
          return (a.referenceReservation || '').localeCompare(b.referenceReservation || '');
        default:
          return 0;
      }
    });

    return result;
  });

  @HostListener('document:keydown.escape')
  onEscapeKey(): void {
    if ((this.showConfirmModal() || this.showRejectModal()) && !this.isSubmitting()) {
      this.fermerModals();
    }
  }

  ngOnInit(): void {
    this.restaurerModeAffichage();
    this.afficherPulseGuide.set(!this.onboardingTour.aDejaVuGuideDevis());
    this.chargerMesDevis(false);

    this.realtimeSync
      .onModuleUpdate(['DEVIS', 'RESERVATION'])
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(event => {
        if (!this.showConfirmModal() && !this.showRejectModal()) {
          this.chargerMesDevis(true);
        }
        if (event.action === 'DEVIS_MODIFIE' && event.message) {
          this.toastr.info(event.message, 'Devis mis à jour');
        }
      });

    this.destroyRef.onDestroy(() => {
      if (this.guideTimer) {
        clearTimeout(this.guideTimer);
        this.guideTimer = null;
      }
      if (this.redirectTimer) {
        clearTimeout(this.redirectTimer);
        this.redirectTimer = null;
      }
    });
  }

  /**
   * Charger tous les devis en attente du client connecté
   */
  chargerMesDevis(silent: boolean = false): void {
    if (silent) {
      this.isRefreshing.set(true);
    } else {
      this.isLoading.set(true);
      this.errorMessage.set('');
    }

    this.reservationService.getMesDevisEnAttente().subscribe({
      next: data => {
        this.devis.set(data || []);
        this.isLoading.set(false);
        this.isRefreshing.set(false);

        if (!silent) {
          this.declencherGuideSiPremierUsage((data || []).length > 0);
        }
      },
      error: error => {
        console.error('Erreur lors du chargement des devis:', error);
        if (!silent) {
          this.errorMessage.set('Impossible de charger vos devis. Veuillez réessayer.');
        }
        this.isLoading.set(false);
        this.isRefreshing.set(false);
      }
    });
  }

  // ==================== FILTRES, TRI & AFFICHAGE ====================

  filtrerParKpi(filtre: FiltreDevisClient): void {
    if (filtre !== 'TOUS' && this.filtreStatut() === filtre) {
      this.filtreStatut.set('TOUS');
    } else {
      this.filtreStatut.set(filtre);
    }
  }

  effacerRecherche(): void {
    this.recherche.set('');
  }

  reinitialiserFiltres(): void {
    this.filtreStatut.set('TOUS');
    this.recherche.set('');
    this.triSelectionne.set('expiration-asc');
  }

  changerModeAffichage(mode: ModeAffichageDevis): void {
    this.modeAffichage.set(mode);
    if (isPlatformBrowser(this.platformId)) {
      try {
        window.localStorage.setItem(VIEW_MODE_STORAGE_KEY, mode);
      } catch {
        // Ignorer si le stockage local est bloqué
      }
    }
  }

  private restaurerModeAffichage(): void {
    if (!isPlatformBrowser(this.platformId)) return;
    try {
      const saved = window.localStorage.getItem(VIEW_MODE_STORAGE_KEY);
      if (saved === 'cartes' || saved === 'tableau') {
        this.modeAffichage.set(saved);
      }
    } catch {
      // Par défaut : cartes
    }
  }

  // ==================== NAVIGATION & ACTIONS ====================

  voirDetails(idReservation: number): void {
    void this.router.navigate(['/client/reservation-details', idReservation]);
  }

  ouvrirModalAccepter(devis: ReservationResponseDto): void {
    this.selectedDevis.set(devis);
    this.showConfirmModal.set(true);
  }

  ouvrirModalRefuser(devis: ReservationResponseDto): void {
    this.selectedDevis.set(devis);
    this.motifRefus.set('');
    this.motifErreur.set('');
    this.showRejectModal.set(true);
  }

  fermerModals(): void {
    if (this.isSubmitting()) return;
    this.showConfirmModal.set(false);
    this.showRejectModal.set(false);
    this.selectedDevis.set(null);
    this.motifRefus.set('');
    this.motifErreur.set('');
  }

  appliquerMotifRapide(motif: string): void {
    this.motifRefus.set(motif);
    this.motifErreur.set('');
  }

  onMotifRefusChange(valeur: string): void {
    this.motifRefus.set(valeur);
    if (this.motifErreur() && valeur.trim().length > 0) {
      this.motifErreur.set('');
    }
  }

  /**
   * Accepter le devis sélectionné
   */
  accepterDevis(): void {
    const devis = this.selectedDevis();
    if (!devis || this.isSubmitting()) return;

    this.isSubmitting.set(true);
    this.errorMessage.set('');

    const validationDto: ValidationDevisDto = {
      idReservation: devis.idReservation,
      accepter: true
    };

    this.reservationService.validerDevisParClient(devis.idReservation, validationDto).subscribe({
      next: () => {
        this.isSubmitting.set(false);
        this.showConfirmModal.set(false);
        this.selectedDevis.set(null);
        this.successMessage.set(
          `Devis ${devis.referenceReservation} accepté ! Votre réservation est confirmée. Redirection vers Mes Commandes...`
        );
        this.toastr.success('Votre réservation est maintenant confirmée.', 'Devis accepté');
        this.notificationPersist.refreshCount();
        this.chargerMesDevis(true);

        this.redirectTimer = setTimeout(() => {
          void this.router.navigate(['/client/mes-commandes']);
        }, 1800);
      },
      error: error => {
        console.error("Erreur lors de l'acceptation du devis:", error);
        this.isSubmitting.set(false);
        this.showConfirmModal.set(false);
        this.selectedDevis.set(null);
        const msg =
          error?.error?.message || "Impossible d'accepter le devis. Veuillez réessayer.";
        this.errorMessage.set(msg);
        this.toastr.error(msg, 'Erreur');
      }
    });
  }

  /**
   * Refuser le devis sélectionné
   */
  refuserDevis(): void {
    const devis = this.selectedDevis();
    if (!devis || this.isSubmitting()) return;

    const motif = this.motifRefus().trim();
    if (!motif) {
      this.motifErreur.set('Veuillez indiquer un motif de refus pour continuer.');
      return;
    }

    this.isSubmitting.set(true);
    this.errorMessage.set('');

    const validationDto: ValidationDevisDto = {
      idReservation: devis.idReservation,
      accepter: false,
      motifRefus: motif
    };

    this.reservationService.validerDevisParClient(devis.idReservation, validationDto).subscribe({
      next: () => {
        this.isSubmitting.set(false);
        this.showRejectModal.set(false);
        this.selectedDevis.set(null);
        this.motifRefus.set('');
        this.motifErreur.set('');
        this.successMessage.set(
          `Devis ${devis.referenceReservation} refusé. Vous pouvez créer une nouvelle demande à tout moment.`
        );
        this.toastr.info('Le devis a été refusé.', 'Devis annulé');
        this.notificationPersist.refreshCount();
        this.chargerMesDevis(true);
      },
      error: error => {
        console.error('Erreur lors du refus du devis:', error);
        this.isSubmitting.set(false);
        this.showRejectModal.set(false);
        this.selectedDevis.set(null);
        const msg =
          error?.error?.message || 'Impossible de refuser le devis. Veuillez réessayer.';
        this.errorMessage.set(msg);
        this.toastr.error(msg, 'Erreur');
      }
    });
  }

  /**
   * Télécharger la facture DEVIS (active en priorité)
   */
  telechargerFactureDevis(devis: ReservationResponseDto): void {
    if (this.downloadingFacture() === devis.idReservation) return;
    this.downloadingFacture.set(devis.idReservation);

    this.factureService.getFacturesByReservation(devis.idReservation).subscribe({
      next: factures => {
        const ordonnees = trierFacturesActivesEnPremier(factures || []);
        const factureDevis =
          ordonnees.find(f => f.typeFacture === 'DEVIS' && !isFactureInactive(f.statutFacture)) ??
          ordonnees.find(f => f.typeFacture === 'DEVIS');

        if (factureDevis) {
          this.factureService.downloadFacturePdf(
            factureDevis.idFacture,
            factureDevis.numeroFacture
          );
        } else {
          this.toastr.info(
            "Le document PDF n'a pas encore été généré par l'agence pour ce devis.",
            'Devis PDF indisponible'
          );
        }
        this.downloadingFacture.set(null);
      },
      error: error => {
        console.error('Erreur téléchargement facture:', error);
        this.toastr.error('Erreur lors du téléchargement du devis PDF.', 'Erreur');
        this.downloadingFacture.set(null);
      }
    });
  }

  effacerMessageSucces(): void {
    this.successMessage.set('');
  }

  effacerMessageErreur(): void {
    this.errorMessage.set('');
  }

  // ==================== COMMENTAIRES AGENCE ====================

  aMessageAgence(d: ReservationResponseDto): boolean {
    return !!d.commentaireAdmin && d.commentaireAdmin.trim().length > 0;
  }

  isCommentaireOuvert(idReservation: number): boolean {
    return this.commentairesOuverts().has(idReservation);
  }

  toggleCommentaire(idReservation: number): void {
    const next = new Set(this.commentairesOuverts());
    if (next.has(idReservation)) {
      next.delete(idReservation);
    } else {
      next.add(idReservation);
    }
    this.commentairesOuverts.set(next);
  }

  // ==================== HELPERS MÉTIER & AFFICHAGE ====================

  aUneRemise(d: ReservationResponseDto): boolean {
    return (d.remisePourcentage ?? 0) > 0 || (d.remiseMontant ?? 0) > 0;
  }

  getMontantEconomise(d: ReservationResponseDto): number {
    if (d.montantOriginal && d.montantOriginal > d.montantTotal) {
      return d.montantOriginal - d.montantTotal;
    }
    if (d.remiseMontant && d.remiseMontant > 0) {
      return d.remiseMontant;
    }
    return 0;
  }

  getLibelleRemise(d: ReservationResponseDto): string {
    const parts: string[] = [];
    if ((d.remisePourcentage ?? 0) > 0) {
      parts.push(`-${d.remisePourcentage}%`);
    }
    if ((d.remiseMontant ?? 0) > 0) {
      parts.push(`-${d.remiseMontant!.toFixed(2)} DT`);
    }
    return parts.join(' ');
  }

  joursRestants(dateCreation: string): number {
    const creation = this.parseDate(dateCreation);
    if (isNaN(creation.getTime())) return DEVIS_VALIDITE_JOURS;
    const expiration = new Date(creation);
    expiration.setDate(expiration.getDate() + DEVIS_VALIDITE_JOURS);
    const diff = expiration.getTime() - Date.now();
    return Math.ceil(diff / (1000 * 60 * 60 * 24));
  }

  getPourcentageValidite(dateCreation: string): number {
    const restants = this.joursRestants(dateCreation);
    if (restants <= 0) return 0;
    return Math.min(100, Math.round((restants / DEVIS_VALIDITE_JOURS) * 100));
  }

  getExpirationInfo(dateCreation: string): InfoExpirationDevis {
    const jours = this.joursRestants(dateCreation);
    if (jours <= 0) {
      return {
        label: 'Expiré',
        shortLabel: 'Expiré',
        cssClass: 'exp-danger',
        icon: 'event_busy',
        urgent: true
      };
    }
    if (jours === 1) {
      return {
        label: 'Expire demain',
        shortLabel: 'Demain',
        cssClass: 'exp-danger',
        icon: 'alarm',
        urgent: true
      };
    }
    if (jours <= 2) {
      return {
        label: `Expire dans ${jours} j`,
        shortLabel: `${jours} j`,
        cssClass: 'exp-warning',
        icon: 'schedule',
        urgent: true
      };
    }
    return {
      label: `Valable ${jours} j`,
      shortLabel: `${jours} j`,
      cssClass: 'exp-normal',
      icon: 'hourglass_top',
      urgent: false
    };
  }

  getCardAccentClass(d: ReservationResponseDto): string {
    const jours = this.joursRestants(d.dateCreation);
    if (jours <= 1) return 'accent-danger';
    if (jours <= 2) return 'accent-warning';
    if (this.aUneRemise(d)) return 'accent-remise';
    return 'accent-gold';
  }

  formatDate(dateString: string): string {
    if (!dateString) return '—';
    const date = this.parseDate(dateString);
    if (isNaN(date.getTime())) return dateString;
    return date.toLocaleDateString('fr-FR', {
      day: '2-digit',
      month: 'long',
      year: 'numeric'
    });
  }

  formatDateCourte(dateString: string): string {
    if (!dateString) return '—';
    const date = this.parseDate(dateString);
    if (isNaN(date.getTime())) return dateString;
    return date.toLocaleDateString('fr-FR', {
      day: '2-digit',
      month: 'short',
      year: 'numeric'
    });
  }

  formatDateTime(dateString: string): string {
    if (!dateString) return '—';
    const date = this.parseDate(dateString);
    if (isNaN(date.getTime())) return dateString;
    return date.toLocaleDateString('fr-FR', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    });
  }

  private parseDate(dateString: string): Date {
    if (/^\d{4}-\d{2}-\d{2}$/.test(dateString)) {
      return new Date(`${dateString}T00:00:00`);
    }
    return new Date(dateString);
  }

  // ==================== GUIDE INTERACTIF ====================

  private declencherGuideSiPremierUsage(aDesDevis: boolean): void {
    if (!this.guideDejaTente && aDesDevis) {
      this.guideDejaTente = true;
      this.guideTimer = setTimeout(() => {
        this.onboardingTour.lancerGuideDevis(false);
        this.afficherPulseGuide.set(false);
      }, 450);
    }
  }

  relancerGuide(): void {
    this.afficherPulseGuide.set(false);
    this.onboardingTour.lancerGuideDevis(true);
  }
}
