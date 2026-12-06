// src/app/features/client/mes-devis/mes-devis.component.ts

import {Component, OnInit, inject, signal, DestroyRef} from '@angular/core';
import { CommonModule } from '@angular/common';
import {Router, RouterLink} from '@angular/router';
import { ReservationService } from '../../../services/reservation.service';
import { ReservationResponseDto, ValidationDevisDto } from '../../../core/models/reservation.model';
import {FormsModule} from '@angular/forms';
import { FactureService } from '../../../services/facture.service';
import {NotificationPersistantService} from '../../../services/notification-persistant.service';
import {OnboardingTourService} from '../../../services/onboarding-tour.service';
import {RealtimeSyncService} from '../../../core/services/realtime-sync.service';
import {ToastrService} from 'ngx-toastr';
import {takeUntilDestroyed} from '@angular/core/rxjs-interop';
import {NotificationService} from '../../../services/notification.service';

@Component({
  selector: 'app-mes-devis',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink],
  templateUrl: './mes-devis.component.html',
  styleUrls: ['./mes-devis.component.scss']
})
export class MesDevisComponent implements OnInit {
  private reservationService = inject(ReservationService);
  private router = inject(Router);
  private factureService = inject(FactureService);
  private notificationPersist = inject(NotificationPersistantService)
  private onboardingTour = inject(OnboardingTourService);
  private notificationService = inject(NotificationService);

  private realtimeSync = inject(RealtimeSyncService);
  private toastr = inject(ToastrService);
  private destroyRef = inject(DestroyRef);



  // Signals
  devis = signal<ReservationResponseDto[]>([]);
  isLoading = signal<boolean>(true);
  errorMessage = signal<string>('');
  successMessage = signal<string>('');

  // Modals
  showConfirmModal = signal<boolean>(false);
  showRejectModal = signal<boolean>(false);
  selectedDevis = signal<ReservationResponseDto | null>(null);
  motifRefus = signal<string>('');

  downloadingFacture = signal<number | null>(null);

  afficherPulseGuide = signal<boolean>(false);
  private guideDejaTente = false;

  ngOnInit(): void {
    this.afficherPulseGuide.set(!this.onboardingTour.aDejaVuGuideDevis());
    this.chargerMesDevis();

    this.realtimeSync
      .onModuleUpdate(['DEVIS', 'RESERVATION'])
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((event) => {
        if (!this.showConfirmModal() && !this.showRejectModal()) {
          this.chargerMesDevis(true);
        }
        if (event.action === 'DEVIS_MODIFIE' && event.message) {
          this.toastr.info(event.message, 'Devis mis à jour');
        }
      });
  }

  /**
   * Charger tous les devis en attente du client
   */
  chargerMesDevis(silent: boolean = false): void {
    if (!silent) {
      this.isLoading.set(true);
    }
    this.errorMessage.set('');

    this.reservationService.getMesDevisEnAttente().subscribe({
      next: (data) => {
        this.devis.set(data);
        this.isLoading.set(false);
        this.declencherGuideSiPremierUsage(data.length > 0);
      },
      error: (error) => {
        console.error('Erreur lors du chargement des devis:', error);
        this.errorMessage.set('Impossible de charger vos devis. Veuillez réessayer.');
        this.isLoading.set(false);
      }
    });
  }



  /**
   * Voir les détails d'un devis
   */
  voirDetails(idReservation: number): void {
    this.router.navigate(['/client/reservation-details', idReservation]);
  }

  /**
   * Ouvrir le modal de confirmation d'acceptation
   */
  ouvrirModalAccepter(devis: ReservationResponseDto): void {
    this.selectedDevis.set(devis);
    this.showConfirmModal.set(true);
  }

  /**
   * Ouvrir le modal de refus
   */
  ouvrirModalRefuser(devis: ReservationResponseDto): void {
    this.selectedDevis.set(devis);
    this.motifRefus.set('');
    this.showRejectModal.set(true);
  }

  /**
   * Accepter le devis
   */
  accepterDevis(): void {
    const devis = this.selectedDevis();
    if (!devis) return;

    const validationDto: ValidationDevisDto = {
      idReservation: devis.idReservation,
      accepter: true
    };

    this.reservationService.validerDevisParClient(devis.idReservation, validationDto).subscribe({
      next: () => {
        this.successMessage.set('Devis accepté avec succès ! Votre réservation est maintenant confirmée.');
        this.showConfirmModal.set(false);
        this.chargerMesDevis(); // Recharger la liste
        this.notificationPersist.refreshCount();
        // Rediriger vers mes commandes après 2 secondes
        setTimeout(() => {
          this.router.navigate(['/client/mes-commandes']);
        }, 2000);
      },
      error: (error) => {
        console.error('Erreur lors de l\'acceptation du devis:', error);
        this.errorMessage.set('Impossible d\'accepter le devis. Veuillez réessayer');
        this.showConfirmModal.set(false);
      }
    });
  }

  /**
   * Refuser le devis
   */
  refuserDevis(): void {
    const devis = this.selectedDevis();
    if (!devis) return;

    if (!this.motifRefus().trim()) {
      this.errorMessage.set('Veuillez indiquer un motif de refus.');
      return;
    }

    const validationDto: ValidationDevisDto = {
      idReservation: devis.idReservation,
      accepter: false,
      motifRefus: this.motifRefus()
    };

    this.reservationService.validerDevisParClient(devis.idReservation, validationDto).subscribe({
      next: () => {
        this.successMessage.set('Devis refusé. Vous pouvez créer un nouveau devis à tout moment.');
        this.showRejectModal.set(false);
        this.chargerMesDevis(); // Recharger la liste
      },
      error: (error) => {
        console.error('Erreur lors du refus du devis:', error);
        this.errorMessage.set('Impossible de refuser le devis. Veuillez réessayer.');
        this.showRejectModal.set(false);
      }
    });
  }


  /**
   * Télécharger la facture DEVIS du devis validé
   */
  telechargerFactureDevis(devis: ReservationResponseDto): void {
    this.downloadingFacture.set(devis.idReservation);

    this.factureService.getFacturesByReservation(devis.idReservation).subscribe({
      next: (factures) => {
        const factureDevis = factures.find(f => f.typeFacture === 'DEVIS');

        if (factureDevis) {
          this.factureService.downloadFacturePdf(
            factureDevis.idFacture,
            factureDevis.numeroFacture
          );
          this.downloadingFacture.set(null);
        } else {
          // Si aucune facture devis n'existe ou en cas d'erreur :
          this.toastr.info(
            'Le document PDF n\'a pas encore été généré par l\'agence pour ce devis.',
            'Devis PDF indisponible'
          );
          this.downloadingFacture.set(null);
        }
      },
      error: (error) => {
        console.error('Erreur téléchargement facture:', error);
        this.toastr.error(
          'Erreur lors du téléchargement du devis PDF.',
          'Erreur'
        );
        this.downloadingFacture.set(null);
      }
    });
  }

  /**
   * Fermer les modals
   */
  fermerModals(): void {
    this.showConfirmModal.set(false);
    this.showRejectModal.set(false);
    this.selectedDevis.set(null);
    this.motifRefus.set('');
  }

  /**
   * Calculer les jours restants avant expiration du devis
   */
  joursRestants(dateCreation: string): number {
    const creation = new Date(dateCreation);
    const expiration = new Date(creation);
    expiration.setDate(expiration.getDate() + 7); // Devis valable 7 jours

    const today = new Date();
    const diff = expiration.getTime() - today.getTime();
    return Math.ceil(diff / (1000 * 60 * 60 * 24));
  }

  /**
   * Vérifier si un devis est proche de l'expiration
   */
  estProcheExpiration(dateCreation: string): boolean {
    return this.joursRestants(dateCreation) <= 2;
  }

  /**
   * Formater une date
   */
  formatDate(dateString: string): string {
    const date = new Date(dateString);
    return date.toLocaleDateString('fr-FR', {
      day: '2-digit',
      month: 'long',
      year: 'numeric'
    });
  }

  /**
   * Formater une date avec heure
   */
  formatDateTime(dateString: string): string {
    const date = new Date(dateString);
    return date.toLocaleDateString('fr-FR', {
      day: '2-digit',
      month: 'long',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    });
  }

  private declencherGuideSiPremierUsage(aDesDevis: boolean): void {
    if (!this.guideDejaTente && aDesDevis) {
      this.guideDejaTente = true;
      setTimeout(() => {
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
