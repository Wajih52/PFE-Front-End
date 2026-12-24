import { Component, DestroyRef, OnInit, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterModule } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ToastrService } from 'ngx-toastr';

import { FactureService } from '../../../../services/facture.service';
import { RealtimeSyncService } from '../../../../core/services/realtime-sync.service';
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
} from '../../../../core/models/facture.model';

export type TriFactureAdminOption =
  | 'reservation-desc'
  | 'reservation-asc'
  | 'date-desc'
  | 'date-asc'
  | 'montant-desc'
  | 'montant-asc'
  | 'client-asc'
  | 'numero-asc';

export interface GroupeFacturesReservationAdmin {
  idReservation: number;
  referenceReservation: string;
  nomClient: string;
  prenomClient: string;
  emailClient: string;
  telephoneClient?: string;
  factures: FactureResponse[];
  montantActifTTC: number;
  aFactureARegler: boolean;
}

@Component({
  selector: 'app-liste-factures',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterModule],
  templateUrl: './liste-factures.component.html',
  styleUrls: ['./liste-factures.component.scss']
})
export class ListeFacturesComponent implements OnInit {
  factures: FactureResponse[] = [];
  facturesFiltrees: FactureResponse[] = [];

  // Filtres
  filtreType: TypeFacture | 'TOUS' = 'TOUS';
  filtreStatut: StatutFacture | 'TOUS' = 'TOUS';
  filtreRecherche: string = '';
  masquerArchivees: boolean = false;

  // Tri (groupé par réservation par défaut)
  triSelectionne: TriFactureAdminOption = 'reservation-desc';

  // Pagination
  page: number = 1;
  pageSize: number = 12;
  pageSizeGroupes: number = 6;

  loading: boolean = false;
  erreur: string | null = null;

  // Enums et référentiels
  readonly TypeFacture = TypeFacture;
  readonly StatutFacture = StatutFacture;
  readonly typeLabels = TypeFactureLabels;
  readonly statutLabels = StatutFactureLabels;
  readonly badgeClasses = StatutFactureBadgeClasses;
  readonly isInactive = isFactureInactive;

  readonly statutsDisponibles: StatutFacture[] = [
    StatutFacture.EN_ATTENTE_VALIDATION_CLIENT,
    StatutFacture.EN_ATTENTE_LIVRAISON,
    StatutFacture.LIVREE,
    StatutFacture.A_REGLER,
    StatutFacture.PAYEE,
    StatutFacture.REMPLACEE,
    StatutFacture.ANNULEE
  ];

  // Ordre logique du cycle de vie documentaire d'une réservation
  private readonly ordreCycleType: Record<TypeFacture, number> = {
    [TypeFacture.DEVIS]: 1,
    [TypeFacture.PRO_FORMA]: 2,
    [TypeFacture.FINALE]: 3
  };

  private factureService = inject(FactureService);
  private realtimeSync = inject(RealtimeSyncService);
  private toastr = inject(ToastrService);
  private destroyRef = inject(DestroyRef);

  ngOnInit(): void {
    this.chargerFactures();

    this.realtimeSync
      .onModuleUpdate(['FACTURE', 'RESERVATION', 'PAIEMENT', 'LIVRAISON'])
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((event) => {
        this.chargerFactures(true);
        if (event.message) {
          this.toastr.info(event.message, 'Facturation en direct');
        }
      });
  }

  // ==================== CHARGEMENT ====================
  chargerFactures(silent: boolean = false): void {
    if (!silent) {
      this.loading = true;
    }
    this.erreur = null;

    this.factureService.getAllFactures().subscribe({
      next: (data) => {
        this.factures = data;
        this.appliquerFiltres();
        this.loading = false;
      },
      error: (error) => {
        console.error('Erreur lors du chargement des factures:', error);
        if (!silent) {
          this.erreur = 'Impossible de charger la liste des factures.';
          this.loading = false;
        }
      }
    });
  }

  // ==================== KPI & INDICATEURS FINANCIERS ====================
  get facturesActives(): FactureResponse[] {
    return this.factures.filter(f => !isFactureInactive(f.statutFacture));
  }

  get nombreDevisEnAttente(): number {
    return this.factures.filter(
      f => f.statutFacture === StatutFacture.EN_ATTENTE_VALIDATION_CLIENT
    ).length;
  }

  get nombreProFormaActives(): number {
    return this.facturesActives.filter(
      f => f.typeFacture === TypeFacture.PRO_FORMA
    ).length;
  }

  get nombreFacturesARegler(): number {
    return this.factures.filter(
      f => f.statutFacture === StatutFacture.A_REGLER
    ).length;
  }

  get nombreFacturesPayees(): number {
    return this.factures.filter(
      f => f.statutFacture === StatutFacture.PAYEE
    ).length;
  }

  get volumeTotalActifTTC(): number {
    return this.facturesActives.reduce((sum, f) => sum + (f.montantTTC || 0), 0);
  }

  get montantTotalPayeTTC(): number {
    return this.factures
      .filter(f => f.statutFacture === StatutFacture.PAYEE)
      .reduce((sum, f) => sum + (f.montantTTC || 0), 0);
  }

  get montantTotalAReglerTTC(): number {
    return this.factures
      .filter(f => f.statutFacture === StatutFacture.A_REGLER)
      .reduce((sum, f) => sum + (f.montantTTC || 0), 0);
  }

  // ==================== FILTRAGE & TRI ====================
  appliquerFiltres(): void {
    const recherche = this.filtreRecherche.toLowerCase().trim();

    this.facturesFiltrees = this.factures.filter(facture => {
      if (this.masquerArchivees && isFactureInactive(facture.statutFacture)) {
        return false;
      }

      if (this.filtreType !== 'TOUS' && facture.typeFacture !== this.filtreType) {
        return false;
      }

      if (this.filtreStatut !== 'TOUS' && facture.statutFacture !== this.filtreStatut) {
        return false;
      }

      if (recherche) {
        const nomComplet = `${facture.prenomClient} ${facture.nomClient}`.toLowerCase();
        const matchNumero = facture.numeroFacture.toLowerCase().includes(recherche);
        const matchReservation = facture.referenceReservation.toLowerCase().includes(recherche);
        const matchClient = nomComplet.includes(recherche);
        const matchEmail = (facture.emailClient || '').toLowerCase().includes(recherche);

        if (!matchNumero && !matchReservation && !matchClient && !matchEmail) {
          return false;
        }
      }

      return true;
    });

    this.appliquerTri();
    this.page = 1;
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
        case 'montant-desc':
          return b.montantTTC - a.montantTTC;
        case 'montant-asc':
          return a.montantTTC - b.montantTTC;
        case 'client-asc': {
          const nomA = `${a.prenomClient} ${a.nomClient}`.toLowerCase();
          const nomB = `${b.prenomClient} ${b.nomClient}`.toLowerCase();
          return nomA.localeCompare(nomB);
        }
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

  onTriChange(): void {
    this.appliquerTri();
    this.page = 1;
  }

  basculerTriRapide(categorie: 'reservation' | 'date' | 'montant' | 'client'): void {
    switch (categorie) {
      case 'reservation':
        this.triSelectionne = this.triSelectionne === 'reservation-desc' ? 'reservation-asc' : 'reservation-desc';
        break;
      case 'date':
        this.triSelectionne = this.triSelectionne === 'date-desc' ? 'date-asc' : 'date-desc';
        break;
      case 'montant':
        this.triSelectionne = this.triSelectionne === 'montant-desc' ? 'montant-asc' : 'montant-desc';
        break;
      case 'client':
        this.triSelectionne = 'client-asc';
        break;
    }
    this.onTriChange();
  }

  filtrerDepuisKpi(type: TypeFacture | 'TOUS', statut: StatutFacture | 'TOUS'): void {
    this.filtreType = type;
    this.filtreStatut = statut;
    if (statut === StatutFacture.REMPLACEE || statut === StatutFacture.ANNULEE) {
      this.masquerArchivees = false;
    }
    this.appliquerFiltres();
  }

  reinitialiserFiltres(): void {
    this.filtreType = 'TOUS';
    this.filtreStatut = 'TOUS';
    this.filtreRecherche = '';
    this.masquerArchivees = false;
    this.triSelectionne = 'reservation-desc';
    this.appliquerFiltres();
  }

  // ==================== REGROUPEMENT PAR RÉSERVATION ====================
  get estTriParReservation(): boolean {
    return this.triSelectionne === 'reservation-desc' || this.triSelectionne === 'reservation-asc';
  }

  get facturesGroupeesParReservation(): GroupeFacturesReservationAdmin[] {
    const groupesMap = new Map<number, GroupeFacturesReservationAdmin>();

    for (const facture of this.facturesFiltrees) {
      let groupe = groupesMap.get(facture.idReservation);
      if (!groupe) {
        groupe = {
          idReservation: facture.idReservation,
          referenceReservation: facture.referenceReservation,
          nomClient: facture.nomClient,
          prenomClient: facture.prenomClient,
          emailClient: facture.emailClient,
          telephoneClient: facture.telephoneClient,
          factures: [],
          montantActifTTC: 0,
          aFactureARegler: false
        };
        groupesMap.set(facture.idReservation, groupe);
      }

      groupe.factures.push(facture);

      if (!isFactureInactive(facture.statutFacture)) {
        groupe.montantActifTTC += facture.montantTTC;
      }

      if (facture.statutFacture === StatutFacture.A_REGLER) {
        groupe.aFactureARegler = true;
      }
    }

    return Array.from(groupesMap.values());
  }

  // ==================== PAGINATION ====================
  get groupesPagines(): GroupeFacturesReservationAdmin[] {
    const debut = (this.page - 1) * this.pageSizeGroupes;
    return this.facturesGroupeesParReservation.slice(debut, debut + this.pageSizeGroupes);
  }

  get facturesPaginees(): FactureResponse[] {
    const debut = (this.page - 1) * this.pageSize;
    return this.facturesFiltrees.slice(debut, debut + this.pageSize);
  }

  get nombrePages(): number {
    if (this.estTriParReservation) {
      return Math.ceil(this.facturesGroupeesParReservation.length / this.pageSizeGroupes);
    }
    return Math.ceil(this.facturesFiltrees.length / this.pageSize);
  }

  changerPage(page: number): void {
    if (page >= 1 && page <= this.nombrePages) {
      this.page = page;
    }
  }

  // ==================== ACTIONS & EXPORT ====================
  telechargerPdf(facture: FactureResponse): void {
    this.factureService.downloadFacturePdf(facture.idFacture, facture.numeroFacture);
  }

  exporterCSV(): void {
    if (this.facturesFiltrees.length === 0) return;

    const headers = [
      'N° Facture',
      'Type',
      'Référence Réservation',
      'Client',
      'Email',
      'Date Création',
      'Échéance',
      'Montant HT (TND)',
      'TVA (TND)',
      'Remise (TND)',
      'Montant TTC (TND)',
      'Statut',
      'Générée par'
    ];

    const rows = this.facturesFiltrees.map(f => [
      f.numeroFacture,
      this.typeLabels[f.typeFacture] || f.typeFacture,
      f.referenceReservation,
      `${f.prenomClient} ${f.nomClient}`,
      f.emailClient || '',
      this.formatDate(f.dateCreation),
      f.dateEcheance ? this.formatDate(f.dateEcheance) : '',
      f.montantHT.toFixed(2),
      f.montantTVA.toFixed(2),
      (f.montantRemise ?? 0).toFixed(2),
      f.montantTTC.toFixed(2),
      this.statutLabels[f.statutFacture] || f.statutFacture,
      f.generePar || ''
    ]);

    const csvContent = [
      headers.join(';'),
      ...rows.map(row => row.map(val => `"${String(val).replace(/"/g, '""')}"`).join(';'))
    ].join('\n');

    const blob = new Blob(['\uFEFF' + csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = window.URL.createObjectURL(blob);
    const link = document.createElement('a');
    const dateStr = new Date().toISOString().split('T')[0];

    link.href = url;
    link.download = `factures_elegant_hive_${dateStr}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.URL.revokeObjectURL(url);
  }

  // ==================== HELPERS D'AFFICHAGE ====================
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
}
