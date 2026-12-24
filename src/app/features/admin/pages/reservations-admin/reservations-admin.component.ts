import { Component, OnInit, inject, signal, computed, DestroyRef } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router, RouterModule } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ToastrService } from 'ngx-toastr';

import { ReservationService } from '../../../../services/reservation.service';
import {
  ReservationResponseDto,
  StatutLivraison,
  StatutLivraisonLabels,
  StatutReservation,
  StatutReservationLabels
} from '../../../../core/models/reservation.model';
import { FactureService } from '../../../../services/facture.service';
import { TypeFacture } from '../../../../core/models/facture.model';
import { RealtimeSyncService } from '../../../../core/services/realtime-sync.service';
import { ConfirmationConfig, ConfirmationService } from '../../../../core/services/confirmation.service';
import { NotificationService } from '../../../../services/notification.service';

type FiltreRapideType = 'TOUS' | 'IMPAYES' | 'A_PLANIFIER' | 'AUJOURDHUI';
type FiltrePaiementType = 'TOUS' | 'COMPLET' | 'INCOMPLET';
type ModeAffichageType = 'tableau' | 'cartes';
type ColonneTriType = 'dateCreation' | 'dateDebut' | 'montant' | 'client' | 'reference';

@Component({
  selector: 'app-reservations-admin',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterModule],
  templateUrl: './reservations-admin.component.html',
  styleUrls: ['./reservations-admin.component.scss']
})
export class ReservationsAdminComponent implements OnInit {
  private reservationService = inject(ReservationService);
  private router = inject(Router);
  private factureService = inject(FactureService);
  private confirmationService = inject(ConfirmationService);
  private notificationService = inject(NotificationService);
  private realtimeSync = inject(RealtimeSyncService);
  private toastr = inject(ToastrService);
  private destroyRef = inject(DestroyRef);

  // Données principales
  reservations = signal<ReservationResponseDto[]>([]);
  isLoading = signal<boolean>(true);
  isRefreshing = signal<boolean>(false);
  errorMessage = signal<string>('');
  successMessage = signal<string>('');

  // Mode d'affichage & panneau de filtres avancés
  modeAffichage = signal<ModeAffichageType>('tableau');
  afficherFiltresAvances = signal<boolean>(false);

  // Aperçu rapide (Modale)
  reservationApercu = signal<ReservationResponseDto | null>(null);

  // Génération de facture en cours
  generatingFacture = signal<{ id: number; type: TypeFacture } | null>(null);

  // Filtres
  filtreStatut = signal<StatutReservation | 'TOUS'>('TOUS');
  filtreRapide = signal<FiltreRapideType>('TOUS');
  filtrePaiement = signal<FiltrePaiementType>('TOUS');
  filtreRecherche = signal<string>('');
  filtreDateDebut = signal<string>('');
  filtreDateFin = signal<string>('');
  filtreMontantMin = signal<number | null>(null);
  filtreMontantMax = signal<number | null>(null);

  // Tri & Pagination
  triColonne = signal<ColonneTriType>('dateCreation');
  triOrdre = signal<'asc' | 'desc'>('desc');
  currentPage = signal<number>(1);
  itemsPerPage = signal<number>(12);

  // Référentiels
  readonly TypeFacture = TypeFacture;
  readonly statutLabels = StatutReservationLabels;
  readonly statutLivraisonLabels = StatutLivraisonLabels;

  readonly statutsDisponibles: Array<StatutReservation | 'TOUS'> = [
    'TOUS',
    'EN_ATTENTE',
    'CONFIRME',
    'TERMINE',
    'ANNULE'
  ];

  // Statistiques globales calculées
  readonly stats = computed(() => {
    const all = this.reservations();
    const actives = all.filter(r => r.statutReservation !== 'ANNULE');
    const chiffreAffaires = actives.reduce((sum, r) => sum + (r.montantTotal || 0), 0);
    const montantEncaisse = actives.reduce((sum, r) => sum + (r.montantPaye || 0), 0);
    const tauxRecouvrement =
      chiffreAffaires > 0 ? Math.min(100, Math.round((montantEncaisse / chiffreAffaires) * 100)) : 0;

    return {
      total: all.length,
      enAttente: all.filter(r => r.statutReservation === 'EN_ATTENTE').length,
      confirmees: all.filter(r => r.statutReservation === 'CONFIRME').length,
      terminees: all.filter(r => r.statutReservation === 'TERMINE').length,
      annulees: all.filter(r => r.statutReservation === 'ANNULE').length,
      impayees: actives.filter(r => !r.paiementComplet && (r.montantRestant ?? 0) > 0.01).length,
      aPlanifier: all.filter(r => this.peutPlanifierLivraison(r)).length,
      activesAujourdhui: all.filter(r => this.estEvenementEnCours(r)).length,
      chiffreAffaires,
      montantEncaisse,
      tauxRecouvrement
    };
  });

  // Liste filtrée et triée
  readonly reservationsFiltrees = computed(() => {
    let result = [...this.reservations()];

    // 1. Filtre statut
    const statut = this.filtreStatut();
    if (statut !== 'TOUS') {
      result = result.filter(r => r.statutReservation === statut);
    }

    // 2. Filtre rapide contextuel
    const rapide = this.filtreRapide();
    if (rapide === 'IMPAYES') {
      result = result.filter(
        r => r.statutReservation !== 'ANNULE' && !r.paiementComplet && (r.montantRestant ?? 0) > 0.01
      );
    } else if (rapide === 'A_PLANIFIER') {
      result = result.filter(r => this.peutPlanifierLivraison(r));
    } else if (rapide === 'AUJOURDHUI') {
      result = result.filter(r => this.estEvenementEnCours(r));
    }

    // 3. Filtre paiement
    const paiement = this.filtrePaiement();
    if (paiement === 'COMPLET') {
      result = result.filter(r => r.paiementComplet);
    } else if (paiement === 'INCOMPLET') {
      result = result.filter(r => !r.paiementComplet);
    }

    // 4. Recherche textuelle (référence, client, email, téléphone, produit)
    const search = this.filtreRecherche().trim().toLowerCase();
    if (search) {
      result = result.filter(r => {
        const refMatch = r.referenceReservation?.toLowerCase().includes(search);
        const nomComplet = `${r.prenomClient || ''} ${r.nomClient || ''}`.toLowerCase();
        const clientMatch = nomComplet.includes(search);
        const emailMatch = r.emailClient?.toLowerCase().includes(search);
        const telMatch = r.telephoneClient ? String(r.telephoneClient).includes(search) : false;
        const produitMatch = (r.lignesReservation || []).some(l =>
          l.nomProduit?.toLowerCase().includes(search)
        );
        return refMatch || clientMatch || emailMatch || telMatch || produitMatch;
      });
    }

    // 5. Période événement (dateDebut)
    const dMin = this.filtreDateDebut();
    if (dMin) {
      result = result.filter(r => this.normalizeIsoDate(r.dateDebut) >= dMin);
    }

    const dMax = this.filtreDateFin();
    if (dMax) {
      result = result.filter(r => this.normalizeIsoDate(r.dateDebut) <= dMax);
    }

    // 6. Montants
    const mMin = this.filtreMontantMin();
    if (mMin !== null && mMin !== undefined && !Number.isNaN(mMin)) {
      result = result.filter(r => (r.montantTotal || 0) >= mMin);
    }

    const mMax = this.filtreMontantMax();
    if (mMax !== null && mMax !== undefined && !Number.isNaN(mMax)) {
      result = result.filter(r => (r.montantTotal || 0) <= mMax);
    }

    // 7. Tri
    const col = this.triColonne();
    const dir = this.triOrdre() === 'asc' ? 1 : -1;

    result.sort((a, b) => {
      switch (col) {
        case 'dateCreation':
          return (new Date(a.dateCreation).getTime() - new Date(b.dateCreation).getTime()) * dir;
        case 'dateDebut':
          return (new Date(a.dateDebut).getTime() - new Date(b.dateDebut).getTime()) * dir;
        case 'montant':
          return ((a.montantTotal || 0) - (b.montantTotal || 0)) * dir;
        case 'client': {
          const nameA = `${a.prenomClient || ''} ${a.nomClient || ''}`.trim();
          const nameB = `${b.prenomClient || ''} ${b.nomClient || ''}`.trim();
          return nameA.localeCompare(nameB, 'fr') * dir;
        }
        case 'reference':
          return (a.referenceReservation || '').localeCompare(b.referenceReservation || '') * dir;
        default:
          return 0;
      }
    });

    return result;
  });

  // Pagination calculée
  readonly totalPages = computed(() =>
    Math.max(1, Math.ceil(this.reservationsFiltrees().length / this.itemsPerPage()))
  );

  readonly reservationsPaginees = computed(() => {
    const page = Math.min(this.currentPage(), this.totalPages());
    const size = this.itemsPerPage();
    const start = (page - 1) * size;
    return this.reservationsFiltrees().slice(start, start + size);
  });

  readonly nombreFiltresActifs = computed(() => {
    let count = 0;
    if (this.filtreStatut() !== 'TOUS') count++;
    if (this.filtreRapide() !== 'TOUS') count++;
    if (this.filtrePaiement() !== 'TOUS') count++;
    if (this.filtreRecherche().trim() !== '') count++;
    if (this.filtreDateDebut()) count++;
    if (this.filtreDateFin()) count++;
    if (this.filtreMontantMin() !== null) count++;
    if (this.filtreMontantMax() !== null) count++;
    return count;
  });

  ngOnInit(): void {
    this.chargerReservations(false);

    this.realtimeSync
      .onModuleUpdate(['RESERVATION', 'DEVIS', 'PAIEMENT', 'LIVRAISON'])
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((event) => {
        this.chargerReservations(true);
        if (event.message) {
          this.toastr.info(event.message, 'Mise à jour en direct');
        }
      });
  }

  chargerReservations(silent: boolean = false): void {
    if (!silent) {
      this.isLoading.set(true);
    } else {
      this.isRefreshing.set(true);
    }
    this.errorMessage.set('');

    this.reservationService.getAllReservations().subscribe({
      next: (data) => {
        this.reservations.set(data || []);
        this.isLoading.set(false);
        this.isRefreshing.set(false);
      },
      error: (err) => {
        console.error('Erreur chargement réservations:', err);
        this.errorMessage.set('Impossible de charger la liste des réservations.');
        this.isLoading.set(false);
        this.isRefreshing.set(false);
      }
    });
  }

  // ==========================================
  // INTERACTIONS FILTRES & TRI
  // ==========================================
  selectionnerStatut(statut: StatutReservation | 'TOUS'): void {
    this.filtreStatut.set(statut);
    this.currentPage.set(1);
  }

  selectionnerFiltreRapide(filtre: FiltreRapideType): void {
    this.filtreRapide.set(this.filtreRapide() === filtre ? 'TOUS' : filtre);
    this.currentPage.set(1);
  }

  onFiltreChange(): void {
    this.currentPage.set(1);
  }

  reinitialiserFiltres(): void {
    this.filtreStatut.set('TOUS');
    this.filtreRapide.set('TOUS');
    this.filtrePaiement.set('TOUS');
    this.filtreRecherche.set('');
    this.filtreDateDebut.set('');
    this.filtreDateFin.set('');
    this.filtreMontantMin.set(null);
    this.filtreMontantMax.set(null);
    this.currentPage.set(1);
  }

  changerTri(colonne: ColonneTriType): void {
    if (this.triColonne() === colonne) {
      this.triOrdre.set(this.triOrdre() === 'asc' ? 'desc' : 'asc');
    } else {
      this.triColonne.set(colonne);
      this.triOrdre.set(colonne === 'client' || colonne === 'reference' ? 'asc' : 'desc');
    }
    this.currentPage.set(1);
  }

  // ==========================================
  // NAVIGATION & ACTIONS MÉTIER
  // ==========================================
  voirDetails(idReservation: number): void {
    this.router.navigate(['/admin/reservation-details', idReservation]);
  }

  ajouterPaiement(idReservation: number): void {
    this.router.navigate(['/reservations', idReservation, 'ajouter-paiement']);
  }

  peutPlanifierLivraison(reservation: ReservationResponseDto): boolean {
    if (reservation.statutReservation !== 'CONFIRME') {
      return false;
    }
    return (reservation.lignesReservation || []).some(ligne => !ligne.idLivraison);
  }

  planifierLivraison(idReservation: number): void {
    this.router.navigate(['/admin/livraisons/create'], {
      queryParams: { idReservation }
    });
  }

  ouvrirApercu(reservation: ReservationResponseDto): void {
    this.reservationApercu.set(reservation);
  }

  fermerApercu(): void {
    this.reservationApercu.set(null);
  }

  async genererFacture(reservation: ReservationResponseDto, typeFacture: TypeFacture): Promise<void> {
    const client = `${reservation.prenomClient} ${reservation.nomClient}`;
    const montantTotal = (reservation.montantTotal || 0).toFixed(2);
    const montantRestant = (reservation.montantRestant ?? 0).toFixed(2);

    const configs: Record<TypeFacture, { label: string; confirm: ConfirmationConfig }> = {
      [TypeFacture.DEVIS]: {
        label: 'Devis',
        confirm: {
          title: 'Générer la facture Devis',
          message: `Voulez-vous générer une facture Devis pour ${reservation.referenceReservation} (${client}) ?\nMontant total : ${montantTotal} DT`,
          confirmText: 'Oui, générer',
          cancelText: 'Annuler',
          type: 'info'
        }
      },
      [TypeFacture.PRO_FORMA]: {
        label: 'Pro-forma',
        confirm: {
          title: 'Générer la facture Pro-forma',
          message: `Confirmez-vous la génération de la facture Pro-forma pour la réservation ${reservation.referenceReservation} (${client}) ?\nMontant total : ${montantTotal} DT`,
          confirmText: 'Oui, générer',
          cancelText: 'Annuler',
          type: 'info'
        }
      },
      [TypeFacture.FINALE]: {
        label: 'Facture Finale',
        confirm: {
          title: 'Générer la facture Finale',
          message: `Voulez-vous générer la facture Finale définitive pour la réservation ${reservation.referenceReservation} (${client}) ?\nMontant total : ${montantTotal} DT · Reste dû : ${montantRestant} DT`,
          confirmText: 'Oui, générer',
          cancelText: 'Annuler',
          type: 'info'
        }
      }
    };

    const config = configs[typeFacture];
    const confirmed = await this.confirmationService.confirm(config.confirm);
    if (!confirmed) return;

    this.generatingFacture.set({ id: reservation.idReservation, type: typeFacture });

    this.factureService.genererFactureAutomatique(reservation.idReservation, typeFacture).subscribe({
      next: (facture) => {
        this.generatingFacture.set(null);
        this.notificationService.success(`${config.label} ${facture.numeroFacture} généré avec succès.`);
        setTimeout(() => {
          this.factureService.downloadFacturePdf(facture.idFacture, facture.numeroFacture);
        }, 400);
      },
      error: (error) => {
        console.error('Erreur génération facture:', error);
        this.generatingFacture.set(null);
        this.notificationService.error(
          error.error?.message || `Erreur lors de la génération de la ${config.label.toLowerCase()}.`,
          4000
        );
      }
    });
  }

  peutGenererFacture(reservation: ReservationResponseDto, type: TypeFacture): boolean {
    switch (type) {
      case TypeFacture.DEVIS:
        return reservation.statutReservation === 'EN_ATTENTE';
      case TypeFacture.PRO_FORMA:
        return reservation.statutReservation === 'CONFIRME';
      case TypeFacture.FINALE:
        return reservation.statutReservation === 'TERMINE';
      default:
        return false;
    }
  }

  isGenerating(idReservation: number, type: TypeFacture): boolean {
    const gen = this.generatingFacture();
    return gen !== null && gen.id === idReservation && gen.type === type;
  }

  exporterCSV(): void {
    const data = this.reservationsFiltrees();
    if (data.length === 0) return;

    const headers = [
      'Référence',
      'Type',
      'Client',
      'Email',
      'Téléphone',
      'Date début',
      'Date fin',
      'Durée (jours)',
      'Statut',
      'Livraison',
      'Montant Total (DT)',
      'Montant Payé (DT)',
      'Reste à Payer (DT)'
    ];

    const rows = data.map(r => [
      r.referenceReservation,
      r.estDevis ? 'Devis' : 'Commande',
      `${r.prenomClient} ${r.nomClient}`,
      r.emailClient || '',
      r.telephoneClient ? String(r.telephoneClient) : '',
      r.dateDebut,
      r.dateFin,
      String(r.joursLocation || 1),
      this.statutLabels[r.statutReservation] || r.statutReservation,
      r.statutLivraisonRes ? (this.statutLivraisonLabels[r.statutLivraisonRes] || r.statutLivraisonRes) : 'Non planifiée',
      (r.montantTotal || 0).toFixed(2),
      (r.montantPaye || 0).toFixed(2),
      (r.montantRestant || 0).toFixed(2)
    ]);

    const csvContent = [
      headers.join(';'),
      ...rows.map(row => row.map(val => `"${String(val).replace(/"/g, '""')}"`).join(';'))
    ].join('\n');

    const blob = new Blob(['\ufeff' + csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = window.URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `reservations-elegant-hive-${new Date().toISOString().split('T')[0]}.csv`;
    a.click();
    window.URL.revokeObjectURL(url);
    this.toastr.success(`${data.length} réservation(s) exportée(s) en CSV.`);
  }

  // ==========================================
  // HELPERS VISUELS & FORMATAGE
  // ==========================================
  getClientInitials(reservation: ReservationResponseDto): string {
    const p = (reservation.prenomClient || '').trim().charAt(0);
    const n = (reservation.nomClient || '').trim().charAt(0);
    return (p + n).toUpperCase() || 'CL';
  }

  getPourcentagePaiement(reservation: ReservationResponseDto): number {
    if (reservation.paiementComplet) return 100;
    const total = reservation.montantTotal || 0;
    if (total <= 0) return 0;
    const paye = reservation.montantPaye ?? Math.max(0, total - (reservation.montantRestant || 0));
    return Math.min(100, Math.max(0, Math.round((paye / total) * 100)));
  }

  estEvenementEnCours(reservation: ReservationResponseDto): boolean {
    if (reservation.statutReservation === 'ANNULE') return false;
    const today = this.getTodayIso();
    const debut = this.normalizeIsoDate(reservation.dateDebut);
    const fin = this.normalizeIsoDate(reservation.dateFin);
    return debut <= today && fin >= today;
  }

  getBadgeTemporel(reservation: ReservationResponseDto): { label: string; cssClass: string } | null {
    if (reservation.statutReservation === 'ANNULE' || reservation.statutReservation === 'TERMINE') {
      return null;
    }
    const today = this.getTodayIso();
    const debut = this.normalizeIsoDate(reservation.dateDebut);
    const fin = this.normalizeIsoDate(reservation.dateFin);

    if (debut <= today && fin >= today) {
      return { label: 'En cours', cssClass: 'time-live' };
    }
    if (debut > today) {
      const diffMs = new Date(debut).getTime() - new Date(today).getTime();
      const diffDays = Math.ceil(diffMs / (1000 * 60 * 60 * 24));
      if (diffDays === 1) {
        return { label: 'Demain', cssClass: 'time-soon' };
      }
      if (diffDays <= 7) {
        return { label: `J-${diffDays}`, cssClass: 'time-upcoming' };
      }
    }
    return null;
  }

  getStatutIcon(statut: StatutReservation): string {
    switch (statut) {
      case 'EN_ATTENTE':
        return 'hourglass_top';
      case 'CONFIRME':
        return 'verified';
      case 'TERMINE':
        return 'task_alt';
      case 'ANNULE':
        return 'cancel';
      default:
        return 'event';
    }
  }

  getStatutPillClass(statut: StatutReservation): string {
    switch (statut) {
      case 'EN_ATTENTE':
        return 'status-attente';
      case 'CONFIRME':
        return 'status-confirme';
      case 'TERMINE':
        return 'status-termine';
      case 'ANNULE':
        return 'status-annule';
      default:
        return 'status-default';
    }
  }

  getLivraisonPillClass(statut?: StatutLivraison): string {
    if (!statut || statut === 'NOT_TODAY') return 'deliv-neutral';
    switch (statut) {
      case 'EN_ATTENTE':
        return 'deliv-warning';
      case 'EN_COURS':
      case 'RETOUR':
        return 'deliv-info';
      case 'LIVREE':
      case 'RETOURNEE':
        return 'deliv-success';
      case 'RETOUR_PARTIEL':
        return 'deliv-amber';
      case 'ANNULEE':
        return 'deliv-danger';
      default:
        return 'deliv-neutral';
    }
  }

  getStatutLabel(statut: StatutReservation | 'TOUS'): string {
    if (statut === 'TOUS') return 'Toutes';
    return this.statutLabels[statut] || statut;
  }

  formatDate(dateString: string): string {
    if (!dateString) return '—';
    const date = new Date(dateString);
    return date.toLocaleDateString('fr-FR', {
      day: '2-digit',
      month: 'short',
      year: 'numeric'
    });
  }

  formatDateTime(dateString: string): string {
    if (!dateString) return '—';
    const date = new Date(dateString);
    return date.toLocaleDateString('fr-FR', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    });
  }

  private normalizeIsoDate(value?: string): string {
    if (!value) return '';
    return value.split('T')[0];
  }

  private getTodayIso(): string {
    return new Date().toISOString().split('T')[0];
  }
}
