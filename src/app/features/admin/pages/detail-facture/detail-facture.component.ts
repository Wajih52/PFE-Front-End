import { Component, DestroyRef, OnInit, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterModule, ActivatedRoute, Router } from '@angular/router';
import { FormsModule } from '@angular/forms';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FactureService } from '../../../../services/facture.service';
import { ReservationService } from '../../../../services/reservation.service';
import {
  FactureResponse,
  StatutFacture,
  TypeFacture,
  TypeFactureLabels,
  StatutFactureLabels,
  StatutFactureBadgeClasses,
  formatMontantTND,
  formatDateFacture,
  isFactureInactive,
  trierFacturesActivesEnPremier
} from '../../../../core/models/facture.model';
import {
  ReservationResponseDto,
  StatutReservationLabels
} from '../../../../core/models/reservation.model';
import { ConfirmationService } from '../../../../core/services/confirmation.service';
import { NotificationService } from '../../../../services/notification.service';
import { RealtimeSyncService } from '../../../../core/services/realtime-sync.service';

@Component({
  selector: 'app-detail-facture',
  standalone: true,
  imports: [CommonModule, RouterModule, FormsModule],
  templateUrl: './detail-facture.component.html',
  styleUrls: ['./detail-facture.component.scss']
})
export class DetailFactureComponent implements OnInit {
  private factureService = inject(FactureService);
  private reservationService = inject(ReservationService);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private confirmationService = inject(ConfirmationService);
  private notificationService = inject(NotificationService);
  private realtimeSync = inject(RealtimeSyncService);
  private destroyRef = inject(DestroyRef);

  facture: FactureResponse | null = null;
  reservation: ReservationResponseDto | null = null;
  facturesLiees: FactureResponse[] = [];

  loading = false;
  regenerating = false;
  erreur: string | null = null;

  readonly StatutFacture = StatutFacture;
  readonly TypeFacture = TypeFacture;
  readonly typeLabels = TypeFactureLabels;
  readonly statutLabels = StatutFactureLabels;
  readonly badgeClasses = StatutFactureBadgeClasses;
  readonly statutReservationLabels = StatutReservationLabels;

  ngOnInit(): void {
    this.route.paramMap
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((params) => {
        const idParam = params.get('id');
        if (idParam) {
          this.chargerFacture(+idParam);
        }
      });

    this.realtimeSync
      .onModuleUpdate(['FACTURE', 'RESERVATION', 'PAIEMENT'])
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => {
        if (this.facture && !this.loading && !this.regenerating) {
          this.rafraichirSilencieusement(this.facture.idFacture);
        }
      });
  }

  chargerFacture(idFacture: number): void {
    this.loading = true;
    this.erreur = null;

    this.factureService.getFactureById(idFacture).subscribe({
      next: (data) => {
        this.facture = data;
        this.chargerReservation(data.idReservation);
        this.chargerFacturesLiees(data.idReservation);
        this.loading = false;
      },
      error: (error) => {
        console.error('Erreur chargement facture:', error);
        this.erreur = 'Impossible de charger les détails de cette facture.';
        this.loading = false;
      }
    });
  }

  private rafraichirSilencieusement(idFacture: number): void {
    this.factureService.getFactureById(idFacture).subscribe({
      next: (data) => {
        this.facture = data;
        this.chargerReservation(data.idReservation);
        this.chargerFacturesLiees(data.idReservation);
      }
    });
  }

  chargerReservation(idReservation: number): void {
    this.reservationService.getReservationById(idReservation).subscribe({
      next: (data) => {
        this.reservation = data;
      },
      error: (error) => {
        console.error('Erreur chargement réservation:', error);
      }
    });
  }

  chargerFacturesLiees(idReservation: number): void {
    this.factureService.getFacturesByReservation(idReservation).subscribe({
      next: (list) => {
        const ordreCycle: Record<TypeFacture, number> = {
          [TypeFacture.DEVIS]: 1,
          [TypeFacture.PRO_FORMA]: 2,
          [TypeFacture.FINALE]: 3
        };
        const triees = trierFacturesActivesEnPremier(list).sort((a, b) => {
          const inactA = isFactureInactive(a.statutFacture) ? 1 : 0;
          const inactB = isFactureInactive(b.statutFacture) ? 1 : 0;
          if (inactA !== inactB) return inactA - inactB;
          return (ordreCycle[a.typeFacture] || 9) - (ordreCycle[b.typeFacture] || 9);
        });
        this.facturesLiees = triees;
      },
      error: () => {
        this.facturesLiees = [];
      }
    });
  }

  telechargerPdf(): void {
    if (!this.facture) return;
    this.factureService.downloadFacturePdf(
      this.facture.idFacture,
      this.facture.numeroFacture
    );
  }

  async regenererPdf(): Promise<void> {
    if (!this.facture || this.regenerating) return;

    const confirmed = await this.confirmationService.confirm({
      title: 'Régénérer le PDF',
      message: `Êtes-vous sûr de vouloir régénérer le PDF de la facture <strong>${this.facture.numeroFacture}</strong> ?`,
      confirmText: 'Oui, régénérer',
      cancelText: 'Annuler',
      type: 'info'
    });

    if (!confirmed) return;

    this.regenerating = true;
    this.factureService.regenererPdfFacture(this.facture.idFacture).subscribe({
      next: (data) => {
        this.facture = data;
        this.notificationService.success('PDF régénéré avec succès.');
        this.regenerating = false;
      },
      error: (error) => {
        this.notificationService.error(
          error?.error?.message || 'Erreur lors de la régénération du PDF.'
        );
        this.regenerating = false;
      }
    });
  }

  voirReservation(): void {
    if (!this.facture) return;
    this.router.navigate(['/admin/reservation-details', this.facture.idReservation]);
  }

  ouvrirAutreFacture(idFacture: number): void {
    if (this.facture?.idFacture === idFacture) return;
    this.router.navigate(['/admin/factures', idFacture]);
  }

  retourListe(): void {
    this.router.navigate(['/admin/factures']);
  }

  formatMontant(montant: number): string {
    return formatMontantTND(montant || 0);
  }

  formatDate(dateStr: string): string {
    return formatDateFacture(dateStr);
  }

  getInitialesClient(): string {
    if (!this.facture) return 'CL';
    const p = (this.facture.prenomClient || '').trim().charAt(0);
    const n = (this.facture.nomClient || '').trim().charAt(0);
    return (p + n).toUpperCase() || 'CL';
  }

  getTypeIcon(type: TypeFacture): string {
    switch (type) {
      case TypeFacture.DEVIS:
        return 'fa-file-invoice';
      case TypeFacture.PRO_FORMA:
        return 'fa-file-invoice-dollar';
      case TypeFacture.FINALE:
        return 'fa-file-contract';
      default:
        return 'fa-file';
    }
  }

  getTypeBadgeClass(type: TypeFacture): string {
    switch (type) {
      case TypeFacture.DEVIS:
        return 'type-devis';
      case TypeFacture.PRO_FORMA:
        return 'type-proforma';
      case TypeFacture.FINALE:
        return 'type-finale';
      default:
        return '';
    }
  }

  getStatutIcon(statut: StatutFacture): string {
    switch (statut) {
      case StatutFacture.EN_ATTENTE_VALIDATION_CLIENT:
        return 'fa-clock';
      case StatutFacture.EN_ATTENTE_LIVRAISON:
        return 'fa-truck';
      case StatutFacture.LIVREE:
        return 'fa-box-open';
      case StatutFacture.A_REGLER:
        return 'fa-exclamation-circle';
      case StatutFacture.PAYEE:
        return 'fa-check-circle';
      case StatutFacture.REMPLACEE:
        return 'fa-exchange-alt';
      case StatutFacture.ANNULEE:
        return 'fa-times-circle';
      default:
        return 'fa-question-circle';
    }
  }

  isInactive(statut: StatutFacture): boolean {
    return isFactureInactive(statut);
  }

  get peutModifierFacture(): boolean {
    if (!this.facture) return false;
    return (
      this.facture.statutFacture !== StatutFacture.PAYEE &&
      this.facture.statutFacture !== StatutFacture.ANNULEE &&
      this.facture.statutFacture !== StatutFacture.REMPLACEE &&
      this.facture.statutFacture !== StatutFacture.LIVREE
    );
  }

  get pourcentagePaiement(): number {
    if (!this.reservation || !this.reservation.montantTotal || this.reservation.montantTotal <= 0) {
      return 0;
    }
    const paye = this.reservation.montantPaye || 0;
    return Math.min(100, Math.max(0, Math.round((paye / this.reservation.montantTotal) * 100)));
  }
}
