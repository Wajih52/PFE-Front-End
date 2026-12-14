// src/app/features/client/mes-commandes/mes-commandes.component.ts

import { Component, OnInit, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { Router, RouterLink } from '@angular/router';
import { FormsModule } from '@angular/forms';
import { ReservationService } from '../../../services/reservation.service';
import {
  ReservationResponseDto,
  StatutLivraison,
  StatutLivraisonLabels,
  StatutReservationLabels
} from '../../../core/models/reservation.model';
import { FactureService } from '../../../services/facture.service';
import {
  FactureResponse,
  isFactureInactive,
  trierFacturesActivesEnPremier
} from '../../../core/models/facture.model';
import { OnboardingTourService } from '../../../services/onboarding-tour.service';

@Component({
  selector: 'app-mes-commandes',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink],
  templateUrl: './mes-commandes.component.html',
  styleUrls: ['./mes-commandes.component.scss']
})
export class MesCommandesComponent implements OnInit {
  private reservationService = inject(ReservationService);
  private router = inject(Router);
  private factureService = inject(FactureService);
  private onboardingTour = inject(OnboardingTourService);

  // Signals
  reservations = signal<ReservationResponseDto[]>([]);
  isLoading = signal<boolean>(true);
  errorMessage = signal<string>('');

  // Filtres
  filtreStatut = signal<string>('TOUS');
  rechercheRef = signal<string>('');

  // Tri et mode d'affichage
  triSelectionne = signal<string>('date-desc');
  modeAffichage = signal<'cartes' | 'tableau'>('cartes');

  // Labels
  readonly statutLabels = StatutReservationLabels;
  readonly statutLivraisonLabels = StatutLivraisonLabels;

  factures = signal(new Map());
  loadingFactures = signal<number | null>(null);
  facturesOuvertes = signal<Set<number>>(new Set());

  afficherPulseGuide = signal<boolean>(false);
  private guideDejaTente = false;

  protected readonly length = length;
  protected readonly isFactureInactive = isFactureInactive;

  ngOnInit(): void {
    this.afficherPulseGuide.set(!this.onboardingTour.aDejaVuGuideCommandes());
    this.chargerMesReservations();
  }

  /**
   * Charger toutes les réservations du client connecté
   */
  chargerMesReservations(): void {
    this.isLoading.set(true);
    this.errorMessage.set('');

    this.reservationService.getMesReservations().subscribe({
      next: (data) => {
        const reservationsConfirmees = data.filter(
          r => r.statutReservation !== 'EN_ATTENTE' || !r.estDevis
        );
        this.reservations.set(reservationsConfirmees);
        this.isLoading.set(false);
        this.declencherGuideSiPremierUsage(data.length > 0);
      },
      error: (error) => {
        console.error('Erreur lors du chargement des réservations:', error);
        this.errorMessage.set('Impossible de charger vos commandes. Veuillez réessayer.');
        this.isLoading.set(false);
      }
    });
  }

  /**
   * Obtenir les réservations filtrées et triées
   */
  get reservationsFiltrees(): ReservationResponseDto[] {
    let result = [...this.reservations()];

    // 1. Filtre par statut
    if (this.filtreStatut() !== 'TOUS') {
      result = result.filter(r => r.statutReservation === this.filtreStatut());
    }

    // 2. Filtre par référence
    if (this.rechercheRef().trim()) {
      const search = this.rechercheRef().toLowerCase().trim();
      result = result.filter(r =>
        r.referenceReservation.toLowerCase().includes(search)
      );
    }

    // 3. Application du tri sélectionné
    const tri = this.triSelectionne();
    result.sort((a, b) => {
      switch (tri) {
        case 'date-desc':
          return new Date(b.dateDebut).getTime() - new Date(a.dateDebut).getTime();
        case 'date-asc':
          return new Date(a.dateDebut).getTime() - new Date(b.dateDebut).getTime();
        case 'prix-asc':
          return a.montantTotal - b.montantTotal;
        case 'prix-desc':
          return b.montantTotal - a.montantTotal;
        case 'ref-asc':
          return a.referenceReservation.localeCompare(b.referenceReservation);
        default:
          return 0;
      }
    });

    return result;
  }

  changerModeAffichage(mode: 'cartes' | 'tableau'): void {
    this.modeAffichage.set(mode);
  }

  /**
   * Obtenir les statistiques
   */
  get stats() {
    const all = this.reservations();
    return {
      total: all.length,
      confirmees: all.filter(r => r.statutReservation === 'CONFIRME').length,
      terminees: all.filter(r => r.statutReservation === 'TERMINE').length,
      annulees: all.filter(r => r.statutReservation === 'ANNULE').length
    };
  }

  /**
   * Voir les détails d'une réservation
   */
  voirDetails(idReservation: number): void {
    this.router.navigate(['/client/reservation-details', idReservation]);
  }

  /**
   * Obtenir la classe CSS du badge de statut
   */
  getStatutBadgeClass(statut: string): string {
    return this.reservationService.getStatutBadgeClass(statut as any);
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
   * Vérifier si une réservation peut être modifiée
   */
  peutModifier(reservation: ReservationResponseDto): boolean {
    return (
      reservation.statutReservation === 'CONFIRME' &&
      new Date(reservation.dateDebut) > new Date()
    );
  }

  /**
   * Vérifier si une réservation peut être annulée
   */
  peutAnnuler(reservation: ReservationResponseDto): boolean {
    return (
      (reservation.statutReservation === 'CONFIRME' ||
        reservation.statutReservation === 'EN_ATTENTE') &&
      new Date(reservation.dateDebut) > new Date()
    );
  }

  /**
   * Charger les factures d'une réservation
   */
  chargerFactures(idReservation: number): void {
    this.loadingFactures.set(idReservation);

    this.factureService.getFacturesByReservation(idReservation).subscribe({
      next: (factures) => {
        const map = new Map(this.factures());
        map.set(idReservation, trierFacturesActivesEnPremier(factures));
        this.factures.set(map);
        this.loadingFactures.set(null);
      },
      error: (error) => {
        console.error('Erreur chargement factures:', error);
        this.loadingFactures.set(null);
      }
    });
  }

  /**
   * Télécharger une facture
   */
  telechargerFacture(facture: FactureResponse): void {
    this.factureService.downloadFacturePdf(
      facture.idFacture,
      facture.numeroFacture
    );
  }

  /**
   * Obtenir les factures d'une réservation
   */
  getFactures(idReservation: number): FactureResponse[] {
    return this.factures().get(idReservation) || [];
  }

  /**
   * Obtenir le label du type de facture
   */
  getTypeLabel(type: string): string {
    const labels: Record<string, string> = {
      DEVIS: 'Devis',
      PRO_FORMA: 'Pro-forma',
      FINALE: 'Facture Finale'
    };
    return labels[type] || type;
  }

  /**
   * Obtenir la classe CSS du badge de statut de livraison
   */
  getStatutLivraisonBadgeClass(statut: StatutLivraison | undefined): string {
    if (!statut) return 'badge-secondary';

    const badges: Record<StatutLivraison, string> = {
      NOT_TODAY: 'badge-secondary',
      EN_ATTENTE: 'badge-warning',
      EN_COURS: 'badge-info',
      LIVREE: 'badge-success',
      RETOUR: 'badge-primary',
      RETOUR_PARTIEL: 'badge-warning',
      RETOURNEE: 'badge-success',
      ANNULEE: 'badge-danger'
    };

    return badges[statut] || 'badge-secondary';
  }

  private declencherGuideSiPremierUsage(aDesCommandes: boolean): void {
    if (!this.guideDejaTente && aDesCommandes) {
      this.guideDejaTente = true;
      setTimeout(() => {
        this.onboardingTour.lancerGuideCommandes(false);
        this.afficherPulseGuide.set(false);
      }, 450);
    }
  }

  relancerGuide(): void {
    this.afficherPulseGuide.set(false);
    this.onboardingTour.lancerGuideCommandes(true);
  }

  isFacturesOuvertes(idReservation: number): boolean {
    return this.facturesOuvertes().has(idReservation);
  }

  toggleFactures(idReservation: number): void {
    const ouvertes = new Set(this.facturesOuvertes());

    if (ouvertes.has(idReservation)) {
      ouvertes.delete(idReservation);
      this.facturesOuvertes.set(ouvertes);
      return;
    }

    ouvertes.add(idReservation);
    this.facturesOuvertes.set(ouvertes);

    if (!this.factures().has(idReservation)) {
      this.chargerFactures(idReservation);
    }
  }

  voirDetailFacture(facture: FactureResponse): void {
    this.router.navigate(['/client/mes-factures', facture.idFacture]);
  }
}
