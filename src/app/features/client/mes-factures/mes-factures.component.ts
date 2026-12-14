// src/app/features/client/mes-factures/mes-factures.component.ts

import { Component, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterModule, ActivatedRoute } from '@angular/router';
import { FactureService } from '../../../services/facture.service';
import { StorageService } from '../../../core/services/storage.service';
import { OnboardingTourService } from '../../../services/onboarding-tour.service';
import {
  FactureResponse,
  TypeFacture,
  StatutFacture,
  TypeFactureLabels,
  StatutFactureLabels,
  StatutFactureBadgeClasses,
  formatMontantTND,
  formatDateFacture,
  isFactureInactive
} from '../../../core/models/facture.model';

export interface GroupeFacturesReservation {
  idReservation: number;
  referenceReservation: string;
  factures: FactureResponse[];
  montantActif: number;
}

@Component({
  selector: 'app-mes-factures',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterModule],
  templateUrl: './mes-factures.component.html',
  styleUrls: ['./mes-factures.component.scss']
})
export class MesFacturesComponent implements OnInit {

  factures: FactureResponse[] = [];
  facturesFiltrees: FactureResponse[] = [];

  // Filtres
  filtreType: TypeFacture | 'TOUS' = 'TOUS';
  filtreStatut: StatutFacture | 'TOUS' = 'TOUS';
  filtreRecherche: string = '';

  // Tri (par défaut par réservation récente) et mode d'affichage
  triSelectionne: string = 'reservation-desc';
  modeAffichage: 'cartes' | 'tableau' = 'cartes';

  // Guide interactif
  afficherPulseGuide: boolean = false;
  private guideDejaTente: boolean = false;

  loading: boolean = false;
  erreur: string | null = null;

  // ID de la réservation à filtrer (optionnel via queryParam)
  filtreReservation: number | null = null;

  // Enums et labels
  readonly TypeFacture = TypeFacture;
  readonly StatutFacture = StatutFacture;
  readonly typeLabels = TypeFactureLabels;
  readonly statutLabels = StatutFactureLabels;
  readonly badgeClasses = StatutFactureBadgeClasses;
  readonly isInactive = isFactureInactive;

  // Ordre logique du cycle de vie des documents d'une réservation
  private readonly ordreCycleType: Record<TypeFacture, number> = {
    [TypeFacture.DEVIS]: 1,
    [TypeFacture.PRO_FORMA]: 2,
    [TypeFacture.FINALE]: 3
  };

  get estTriParReservation(): boolean {
    return this.triSelectionne === 'reservation-desc' || this.triSelectionne === 'reservation-asc';
  }

  get facturesGroupeesParReservation(): GroupeFacturesReservation[] {
    const groupesMap = new Map<number, GroupeFacturesReservation>();

    for (const facture of this.facturesFiltrees) {
      let groupe = groupesMap.get(facture.idReservation);
      if (!groupe) {
        groupe = {
          idReservation: facture.idReservation,
          referenceReservation: facture.referenceReservation,
          factures: [],
          montantActif: 0
        };
        groupesMap.set(facture.idReservation, groupe);
      }

      groupe.factures.push(facture);
      if (!isFactureInactive(facture.statutFacture)) {
        groupe.montantActif += facture.montantTTC;
      }
    }

    return Array.from(groupesMap.values());
  }

  // Statistiques rapides
  get totalFactures(): number {
    return this.facturesActives.length;
  }

  get facturesActives(): FactureResponse[] {
    return this.factures.filter(f => !isFactureInactive(f.statutFacture));
  }

  get montantTotal(): number {
    return this.facturesActives.reduce((sum, f) => sum + f.montantTTC, 0);
  }

  get facturesEnAttente(): number {
    return this.factures.filter(f =>
      f.statutFacture === StatutFacture.EN_ATTENTE_VALIDATION_CLIENT ||
      f.statutFacture === StatutFacture.A_REGLER
    ).length;
  }

  constructor(
    private factureService: FactureService,
    private storage: StorageService,
    private route: ActivatedRoute,
    private onboardingTour: OnboardingTourService
  ) {}

  ngOnInit(): void {
    this.afficherPulseGuide = !this.onboardingTour.aDejaVuGuideFactures();

    this.route.queryParams.subscribe(params => {
      if (params['reservation']) {
        this.filtreReservation = +params['reservation'];
      }
      this.chargerFactures();
    });
  }

  chargerFactures(): void {
    this.loading = true;
    this.erreur = null;

    const user = this.storage.getUser();
    if (!user || !user.idUtilisateur) {
      this.erreur = 'Utilisateur non connecté';
      this.loading = false;
      return;
    }

    this.factureService.getFacturesByClient(user.idUtilisateur).subscribe({
      next: (data) => {
        this.factures = data;

        if (this.filtreReservation) {
          this.factures = this.factures.filter(f =>
            f.idReservation === this.filtreReservation
          );
        }

        this.appliquerFiltres();
        this.loading = false;
        this.declencherGuideSiPremierUsage(this.factures.length > 0);
      },
      error: (error) => {
        console.error('Erreur chargement factures:', error);
        this.erreur = 'Impossible de charger vos factures';
        this.loading = false;
      }
    });
  }

  private declencherGuideSiPremierUsage(aDesFactures: boolean): void {
    if (!this.guideDejaTente && aDesFactures) {
      this.guideDejaTente = true;
      setTimeout(() => {
        this.onboardingTour.lancerGuideFactures(false);
        this.afficherPulseGuide = false;
      }, 450);
    }
  }

  relancerGuide(): void {
    this.afficherPulseGuide = false;
    this.onboardingTour.lancerGuideFactures(true);
  }

  appliquerFiltres(): void {
    const recherche = this.filtreRecherche.toLowerCase().trim();

    this.facturesFiltrees = this.factures.filter(facture => {
      if (this.filtreType !== 'TOUS' && facture.typeFacture !== this.filtreType) {
        return false;
      }

      if (this.filtreStatut !== 'TOUS' && facture.statutFacture !== this.filtreStatut) {
        return false;
      }

      if (recherche) {
        const matchNumero = facture.numeroFacture.toLowerCase().includes(recherche);
        const matchReservation = facture.referenceReservation.toLowerCase().includes(recherche);
        if (!matchNumero && !matchReservation) {
          return false;
        }
      }

      return true;
    });

    this.appliquerTri();
  }

  appliquerTri(): void {
    this.facturesFiltrees.sort((a, b) => {
      switch (this.triSelectionne) {
        case 'reservation-desc': {
          const cmpRes = b.referenceReservation.localeCompare(a.referenceReservation);
          if (cmpRes !== 0) return cmpRes;
          return this.comparerCycleDocument(a, b);
        }
        case 'reservation-asc': {
          const cmpRes = a.referenceReservation.localeCompare(b.referenceReservation);
          if (cmpRes !== 0) return cmpRes;
          return this.comparerCycleDocument(a, b);
        }
        case 'date-desc':
          return new Date(b.dateCreation).getTime() - new Date(a.dateCreation).getTime();
        case 'date-asc':
          return new Date(a.dateCreation).getTime() - new Date(b.dateCreation).getTime();
        case 'montant-asc':
          return a.montantTTC - b.montantTTC;
        case 'montant-desc':
          return b.montantTTC - a.montantTTC;
        case 'type-asc':
          return this.comparerCycleDocument(a, b);
        case 'numero-asc':
          return a.numeroFacture.localeCompare(b.numeroFacture);
        default:
          return 0;
      }
    });
  }

  private comparerCycleDocument(a: FactureResponse, b: FactureResponse): number {
    const ordreA = this.ordreCycleType[a.typeFacture] ?? 99;
    const ordreB = this.ordreCycleType[b.typeFacture] ?? 99;
    if (ordreA !== ordreB) {
      return ordreA - ordreB;
    }
    return new Date(a.dateCreation).getTime() - new Date(b.dateCreation).getTime();
  }

  changerModeAffichage(mode: 'cartes' | 'tableau'): void {
    this.modeAffichage = mode;
  }

  reinitialiserFiltres(): void {
    this.filtreType = 'TOUS';
    this.filtreStatut = 'TOUS';
    this.filtreRecherche = '';
    this.triSelectionne = 'reservation-desc';
    this.appliquerFiltres();
  }

  telechargerPdf(facture: FactureResponse): void {
    this.factureService.downloadFacturePdf(facture.idFacture, facture.numeroFacture);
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

  getTypeLabel(type: TypeFacture): string {
    return this.typeLabels[type] || type;
  }

  getStatutLabel(statut: StatutFacture): string {
    return this.statutLabels[statut] || statut;
  }

  getBadgeClass(statut: StatutFacture): string {
    return this.badgeClasses[statut] || 'badge-secondary';
  }

  isFactureEnAttentePaiement(facture: FactureResponse): boolean {
    return facture.statutFacture === StatutFacture.A_REGLER;
  }
}
