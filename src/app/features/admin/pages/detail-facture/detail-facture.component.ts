// src/app/features/pages/factures/detail-facture/detail-facture.component.ts

import { Component, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterModule, ActivatedRoute, Router } from '@angular/router';
import { FormsModule } from '@angular/forms';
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
  formatDateFacture
} from '../../../../core/models/facture.model';
import { ReservationResponseDto } from '../../../../core/models/reservation.model';
import {ConfirmationService} from '../../../../core/services/confirmation.service';
import {NotificationService} from '../../../../services/notification.service';

@Component({
  selector: 'app-detail-facture',
  standalone: true,
  imports: [CommonModule, RouterModule, FormsModule],
  templateUrl: './detail-facture.component.html',
  styleUrls: ['./detail-facture.component.scss']
})
export class DetailFactureComponent implements OnInit {

  facture: FactureResponse | null = null;
  reservation: ReservationResponseDto | null = null;

  loading: boolean = false;
  erreur: string | null = null;
  succes: string | null = null;

  // Édition du statut
  editingStatut: boolean = false;
  nouveauStatut: StatutFacture | null = null;

  // Enums et labels
  readonly StatutFacture = StatutFacture;
  readonly TypeFacture = TypeFacture;
  readonly typeLabels = TypeFactureLabels;
  readonly statutLabels = StatutFactureLabels;
  readonly badgeClasses = StatutFactureBadgeClasses;

  constructor(
    private factureService: FactureService,
    private reservationService: ReservationService,
    private route: ActivatedRoute,
    private router: Router,
    private confirmationService: ConfirmationService,
    private notificationService: NotificationService
  ) {}

  ngOnInit(): void {
    const idFacture = this.route.snapshot.params['id'];
    if (idFacture) {
      this.chargerFacture(+idFacture);
    }
  }

  chargerFacture(idFacture: number): void {
    this.loading = true;
    this.erreur = null;

    this.factureService.getFactureById(idFacture).subscribe({
      next: (data) => {
        this.facture = data;
        this.chargerReservation(data.idReservation);
        this.loading = false;
      },
      error: (error) => {
        console.error('Erreur chargement facture:', error);
        this.erreur = 'Impossible de charger la facture';
        this.loading = false;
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

  telechargerPdf(): void {
    if (!this.facture) return;

    this.factureService.downloadFacturePdf(
      this.facture.idFacture,
      this.facture.numeroFacture
    );
  }



  async regenererPdf(): Promise<void> {
    if (!this.facture) return;

    const confirmed = await this.confirmationService.confirm({
      title: 'Régénérer le PDF',
      message: `Êtes-vous sûr de vouloir régénérer le PDF de la facture <strong>${this.facture.numeroFacture}</strong> ?`,
      confirmText: 'Oui, régénérer',
      cancelText: 'Annuler',
      type: 'info'
    });

    if (!confirmed) return;

    this.loading = true;
    this.erreur = null;
    this.factureService.regenererPdfFacture(this.facture.idFacture).subscribe({
      next: (data) => {
        this.facture = data;
        this.notificationService.success('PDF régénéré avec succès.');
        this.loading = false;
      },
      error: (error) => {
        this.notificationService.error(
          error?.error?.message || 'Erreur lors de la régénération du PDF'
        );
        this.loading = false;
      }
    });
  }

  voirReservation(): void {
    if (!this.facture) return;
    this.router.navigate(['/admin/reservation-details', this.facture.idReservation]);
  }

  retourListe(): void {
    this.router.navigate(['/admin/factures']);
  }

  formatMontant(montant: number): string {
    return formatMontantTND(montant);
  }

  formatDate(dateStr: string): string {
    return formatDateFacture(dateStr);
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

  get peutModifierFacture(): boolean {
    if (!this.facture) return false;
    return this.facture.statutFacture !== StatutFacture.PAYEE
      && this.facture.statutFacture !== StatutFacture.ANNULEE
      && this.facture.statutFacture !== StatutFacture.REMPLACEE
      && this.facture.statutFacture !== StatutFacture.LIVREE;
  }

}
