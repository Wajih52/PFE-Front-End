// src/app/features/client/mes-paiements/mes-paiements.component.ts
import { Component, inject, OnInit, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterModule } from '@angular/router';
import { FormsModule } from '@angular/forms';
import { PaiementService } from '../../../services/paiement.service';
import {
  PaiementResponseDto,
  StatutPaiement,
  StatutPaiementLabels,
  StatutPaiementBadgeClasses,
  ModePaiement,
  ModePaiementLabels,
  formatMontantTND,
  formatDatePaiement
} from '../../../core/models/paiement.model';
import { OnboardingTourService } from '../../../services/onboarding-tour.service';
import {variables} from '../../../core/environement/variables';

export interface GroupePaiementsReservation {
  idReservation: number;
  referenceReservation: string;
  paiements: PaiementResponseDto[];
  montantTotalReservation: number;
  montantValideGroupe: number;
  montantRestantReservation: number;
}

@Component({
  selector: 'app-mes-paiements',
  standalone: true,
  imports: [CommonModule, RouterModule, FormsModule],
  templateUrl: './mes-paiements.component.html',
  styleUrls: ['./mes-paiements.component.scss']
})
export class MesPaiementsComponent implements OnInit {

  paiements = signal<PaiementResponseDto[]>([]);
  paiementsFiltres = signal<PaiementResponseDto[]>([]);
  isLoading = signal<boolean>(true);
  errorMessage = signal<string>('');

  // Filtres
  filtreStatut = signal<StatutPaiement | 'TOUS'>('TOUS');
  filtreMode = signal<ModePaiement | 'TOUS'>('TOUS');
  filtreRecherche = signal<string>('');

  // Tri (regroupé par réservation par défaut) et mode d'affichage
  triSelectionne = signal<string>('reservation-desc');
  modeAffichage = signal<'cartes' | 'tableau'>('cartes');

  // Modal détails
  showModalDetails = signal<boolean>(false);
  paiementDetails = signal<PaiementResponseDto | null>(null);

  // Guide interactif
  afficherPulseGuide = signal<boolean>(false);
  private guideDejaTente = false;

  readonly StatutPaiement = StatutPaiement;
  readonly statutLabels = StatutPaiementLabels;
  readonly statutBadgeClasses = StatutPaiementBadgeClasses;
  readonly ModePaiement = ModePaiement;
  readonly modePaiementLabels = ModePaiementLabels;

  private onboardingTour = inject(OnboardingTourService);

  constructor(private paiementService: PaiementService) {}

  ngOnInit(): void {
    this.afficherPulseGuide.set(!this.onboardingTour.aDejaVuGuideMesPaiements());
    this.chargerMesPaiements();
  }

  get estTriParReservation(): boolean {
    const tri = this.triSelectionne();
    return tri === 'reservation-desc' || tri === 'reservation-asc';
  }

  get paiementsGroupesParReservation(): GroupePaiementsReservation[] {
    const groupesMap = new Map<number, GroupePaiementsReservation>();

    for (const paiement of this.paiementsFiltres()) {
      let groupe = groupesMap.get(paiement.idReservation);
      if (!groupe) {
        groupe = {
          idReservation: paiement.idReservation,
          referenceReservation: paiement.referenceReservation,
          paiements: [],
          montantTotalReservation: paiement.montantTotalReservation ?? 0,
          montantValideGroupe: 0,
          montantRestantReservation: paiement.montantRestantApres ?? 0
        };
        groupesMap.set(paiement.idReservation, groupe);
      }

      groupe.paiements.push(paiement);

      if (paiement.statutPaiement === StatutPaiement.VALIDE) {
        groupe.montantValideGroupe += paiement.montantPaiement;
      }

      // Conserver le reste à payer le plus à jour (le plus faible restant après paiements validés)
      if (paiement.montantRestantApres < groupe.montantRestantReservation) {
        groupe.montantRestantReservation = paiement.montantRestantApres;
      }
    }

    return Array.from(groupesMap.values());
  }

  chargerMesPaiements(): void {
    this.isLoading.set(true);
    this.errorMessage.set('');

    this.paiementService.getMesPaiements().subscribe({
      next: (data) => {
        this.paiements.set(data);
        this.appliquerFiltres();
        this.isLoading.set(false);
        this.declencherGuideSiPremierUsage(data.length > 0);
      },
      error: (error) => {
        console.error('Erreur lors du chargement des paiements:', error);
        this.errorMessage.set('Impossible de charger vos paiements. Veuillez réessayer.');
        this.isLoading.set(false);
      }
    });
  }

  appliquerFiltres(): void {
    let filtres = [...this.paiements()];

    // 1. Filtre par statut
    if (this.filtreStatut() !== 'TOUS') {
      filtres = filtres.filter(p => p.statutPaiement === this.filtreStatut());
    }

    // 2. Filtre par recherche
    if (this.filtreRecherche().trim()) {
      const recherche = this.filtreRecherche().toLowerCase().trim();
      filtres = filtres.filter(p =>
        p.codePaiement.toLowerCase().includes(recherche) ||
        p.referenceReservation.toLowerCase().includes(recherche)
      );
    }

    // 3. Filtre par mode de paiement
    if (this.filtreMode() !== 'TOUS') {
      filtres = filtres.filter(p => p.modePaiement === this.filtreMode());
    }

    // 4. Application du tri sélectionné
    const tri = this.triSelectionne();
    filtres.sort((a, b) => {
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
        case 'prix-asc':
          return a.montantPaiement - b.montantPaiement;
        case 'prix-desc':
          return b.montantPaiement - a.montantPaiement;
        case 'code-asc':
          return a.codePaiement.localeCompare(b.codePaiement);
        default:
          return 0;
      }
    });

    this.paiementsFiltres.set(filtres);
  }

  onFiltreChange(): void {
    this.appliquerFiltres();
  }

  onTriChange(): void {
    this.appliquerFiltres();
  }

  changerModeAffichage(mode: 'cartes' | 'tableau'): void {
    this.modeAffichage.set(mode);
  }

  ouvrirModalDetails(paiement: PaiementResponseDto): void {
    this.paiementDetails.set(paiement);
    this.showModalDetails.set(true);
  }

  fermerModalDetails(): void {
    this.showModalDetails.set(false);
    this.paiementDetails.set(null);
  }

  // Calculs
  get montantTotalPaye(): number {
    return this.paiements()
      .filter(p => p.statutPaiement === StatutPaiement.VALIDE)
      .reduce((sum, p) => sum + p.montantPaiement, 0);
  }

  get nombrePaiementsEnAttente(): number {
    return this.paiements().filter(p => p.statutPaiement === StatutPaiement.EN_ATTENTE).length;
  }

  get nombrePaiementsValides(): number {
    return this.paiements().filter(p => p.statutPaiement === StatutPaiement.VALIDE).length;
  }

  // Helpers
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

  calculerPourcentagePaye(paiement: PaiementResponseDto): number {
    const total = paiement.montantTotalReservation;
    if (!total || total <= 0) return 0;
    const paye = total - paiement.montantRestantApres;
    return Math.min(100, Math.max(0, (paye / total) * 100));
  }

  private declencherGuideSiPremierUsage(aDesPaiements: boolean): void {
    if (!this.guideDejaTente && aDesPaiements) {
      this.guideDejaTente = true;
      setTimeout(() => {
        this.onboardingTour.lancerGuideMesPaiements(false);
        this.afficherPulseGuide.set(false);
      }, 450);
    }
  }

  relancerGuide(): void {
    this.afficherPulseGuide.set(false);
    this.onboardingTour.lancerGuideMesPaiements(true);
  }

  getCaptureUrl(path?: string): string {
    if (!path) return '';
    if (path.startsWith('http') || path.startsWith('data:')) return path;
    return `${variables.apiImg}${path.startsWith('/') ? '' : '/'}${path}`;
  }
}
