import {
  Component,
  DestroyRef,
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
import { RealtimeSyncService } from '../../../core/services/realtime-sync.service';

export type ModeAffichageCommandes = 'cartes' | 'tableau';
export type TriCommandeOption =
  | 'date-desc'
  | 'date-asc'
  | 'prix-asc'
  | 'prix-desc'
  | 'reste-desc'
  | 'ref-asc';

export interface EtapeProgressionCommande {
  label: string;
  icon: string;
  etat: 'done' | 'active' | 'pending';
}

const VIEW_MODE_STORAGE_KEY = 'eh_client_commandes_view';

@Component({
  selector: 'app-mes-commandes',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink],
  templateUrl: './mes-commandes.component.html',
  styleUrls: ['./mes-commandes.component.scss']
})
export class MesCommandesComponent implements OnInit {
  private reservationService = inject(ReservationService);
  private factureService = inject(FactureService);
  private onboardingTour = inject(OnboardingTourService);
  private realtimeSync = inject(RealtimeSyncService);
  private toastr = inject(ToastrService);
  private router = inject(Router);
  private destroyRef = inject(DestroyRef);
  private platformId = inject(PLATFORM_ID);

  // Données principales
  reservations = signal<ReservationResponseDto[]>([]);
  isLoading = signal<boolean>(true);
  isRefreshing = signal<boolean>(false);
  errorMessage = signal<string>('');

  // Filtres, tri et vue
  filtreStatut = signal<string>('TOUS');
  rechercheRef = signal<string>('');
  triSelectionne = signal<TriCommandeOption>('date-desc');
  modeAffichage = signal<ModeAffichageCommandes>('cartes');

  // Factures par réservation (cache + états)
  factures = signal(new Map());
  facturesErreur = signal(new Map());
  loadingFactures = signal<number | null>(null);
  facturesOuvertes = signal<Set<number>>(new Set());

  // Commentaires dépliés
  commentairesOuverts = signal<Set<number>>(new Set());

  // Guide interactif
  afficherPulseGuide = signal<boolean>(false);
  private guideDejaTente = false;
  private guideTimer: ReturnType<typeof setTimeout> | null = null;

  // Référentiels de labels
  readonly statutLabels = StatutReservationLabels;
  readonly statutLivraisonLabels = StatutLivraisonLabels;
  readonly isFactureInactive = isFactureInactive;

  // Indicateurs calculés (mémoïsés)
  readonly stats = computed(() => {
    const all = this.reservations();
    let confirmees = 0;
    let enCours = 0;
    let terminees = 0;
    let annulees = 0;
    let aReglerCount = 0;
    let montantRestantTotal = 0;

    for (const r of all) {
      if (r.statutReservation === 'CONFIRME') confirmees++;
      else if (r.statutReservation === 'TERMINE') terminees++;
      else if (r.statutReservation === 'ANNULE') annulees++;

      if (this.estEnCours(r)) enCours++;

      if (this.aResteAPayer(r)) {
        aReglerCount++;
        montantRestantTotal += Math.max(0, r.montantRestant || 0);
      }
    }

    return {
      total: all.length,
      confirmees,
      enCours,
      terminees,
      annulees,
      aReglerCount,
      montantRestantTotal
    };
  });

  readonly filtresActifs = computed(() => {
    return (
      this.filtreStatut() !== 'TOUS' ||
      this.rechercheRef().trim().length > 0 ||
      this.triSelectionne() !== 'date-desc'
    );
  });

  readonly reservationsFiltrees = computed<ReservationResponseDto[]>(() => {
    let result = [...this.reservations()];

    // 1. Filtre par statut, livraison en cours ou solde dû
    const statut = this.filtreStatut();
    if (statut === 'A_PAYER') {
      result = result.filter(r => this.aResteAPayer(r));
    } else if (statut === 'EN_COURS') {
      result = result.filter(r => this.estEnCours(r));
    } else if (statut !== 'TOUS') {
      result = result.filter(r => r.statutReservation === statut);
    }

    // 2. Recherche multi-critères
    const search = this.rechercheRef().toLowerCase().trim();
    if (search) {
      result = result.filter(r => {
        const ref = (r.referenceReservation || '').toLowerCase();
        const libelleStatut = (this.statutLabels[r.statutReservation] || '').toLowerCase();
        const libelleLivraison = r.statutLivraisonRes
          ? (this.statutLivraisonLabels[r.statutLivraisonRes] || '').toLowerCase()
          : '';
        const dateDebut = this.formatDate(r.dateDebut).toLowerCase();
        const dateFin = this.formatDate(r.dateFin).toLowerCase();
        return (
          ref.includes(search) ||
          libelleStatut.includes(search) ||
          libelleLivraison.includes(search) ||
          dateDebut.includes(search) ||
          dateFin.includes(search)
        );
      });
    }

    // 3. Tri sélectionné
    const tri = this.triSelectionne();
    result.sort((a, b) => {
      switch (tri) {
        case 'date-desc':
          return this.parseDate(b.dateDebut).getTime() - this.parseDate(a.dateDebut).getTime();
        case 'date-asc':
          return this.parseDate(a.dateDebut).getTime() - this.parseDate(b.dateDebut).getTime();
        case 'prix-asc':
          return (a.montantTotal || 0) - (b.montantTotal || 0);
        case 'prix-desc':
          return (b.montantTotal || 0) - (a.montantTotal || 0);
        case 'reste-desc': {
          const resteA = this.aResteAPayer(a) ? (a.montantRestant || 0) : 0;
          const resteB = this.aResteAPayer(b) ? (b.montantRestant || 0) : 0;
          if (resteB !== resteA) return resteB - resteA;
          return this.parseDate(b.dateDebut).getTime() - this.parseDate(a.dateDebut).getTime();
        }
        case 'ref-asc':
          return (a.referenceReservation || '').localeCompare(b.referenceReservation || '');
        default:
          return 0;
      }
    });

    return result;
  });

  ngOnInit(): void {
    this.restaurerModeAffichage();
    this.afficherPulseGuide.set(!this.onboardingTour.aDejaVuGuideCommandes());
    this.chargerMesReservations(false);

    this.realtimeSync
      .onModuleUpdate(['RESERVATION', 'LIVRAISON', 'PAIEMENT', 'FACTURE'])
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(event => {
        this.chargerMesReservations(true);
        if (event.module === 'FACTURE' || event.module === 'PAIEMENT' || event.module === 'RESERVATION') {
          this.rafraichirFacturesOuvertes();
        }
        if (event.message) {
          this.toastr.info(event.message, 'Mise à jour en direct');
        }
      });

    this.destroyRef.onDestroy(() => {
      if (this.guideTimer) {
        clearTimeout(this.guideTimer);
        this.guideTimer = null;
      }
    });
  }

  /**
   * Charger toutes les réservations confirmées du client connecté
   */
  chargerMesReservations(silent: boolean = false): void {
    if (silent) {
      this.isRefreshing.set(true);
    } else {
      this.isLoading.set(true);
      this.errorMessage.set('');
    }

    this.reservationService.getMesReservations().subscribe({
      next: data => {
        const reservationsConfirmees = data.filter(
          r => r.statutReservation !== 'EN_ATTENTE' || !r.estDevis
        );
        this.reservations.set(reservationsConfirmees);
        this.isLoading.set(false);
        this.isRefreshing.set(false);

        if (!silent) {
          this.declencherGuideSiPremierUsage(reservationsConfirmees.length > 0);
        }
      },
      error: error => {
        console.error('Erreur lors du chargement des réservations:', error);
        if (!silent) {
          this.errorMessage.set('Impossible de charger vos commandes. Veuillez réessayer.');
        }
        this.isLoading.set(false);
        this.isRefreshing.set(false);
      }
    });
  }

  // ==================== FILTRES, TRI & AFFICHAGE ====================

  filtrerParKpi(statut: string): void {
    if (statut !== 'TOUS' && this.filtreStatut() === statut) {
      this.filtreStatut.set('TOUS');
    } else {
      this.filtreStatut.set(statut);
    }
  }

  effacerRecherche(): void {
    this.rechercheRef.set('');
  }

  reinitialiserFiltres(): void {
    this.filtreStatut.set('TOUS');
    this.rechercheRef.set('');
    this.triSelectionne.set('date-desc');
  }

  changerModeAffichage(mode: ModeAffichageCommandes): void {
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

  voirDetailFacture(facture: FactureResponse): void {
    void this.router.navigate(['/client/mes-factures', facture.idFacture]);
  }

  telechargerFacture(facture: FactureResponse): void {
    this.factureService.downloadFacturePdf(facture.idFacture, facture.numeroFacture);
  }

  // ==================== FACTURES (ACCORDÉON) ====================

  chargerFactures(idReservation: number): void {
    this.loadingFactures.set(idReservation);

    const errMap = new Map(this.facturesErreur());
    errMap.delete(idReservation);
    this.facturesErreur.set(errMap);

    this.factureService.getFacturesByReservation(idReservation).subscribe({
      next: liste => {
        const map = new Map(this.factures());
        map.set(idReservation, trierFacturesActivesEnPremier(liste));
        this.factures.set(map);
        this.loadingFactures.set(null);
      },
      error: error => {
        console.error('Erreur chargement factures:', error);
        const nextErrMap = new Map(this.facturesErreur());
        nextErrMap.set(idReservation, 'Impossible de charger les factures pour le moment.');
        this.facturesErreur.set(nextErrMap);
        this.loadingFactures.set(null);
      }
    });
  }

  private rafraichirFacturesOuvertes(): void {
    const ouvertes = this.facturesOuvertes();
    const nextCache = new Map<number, FactureResponse[]>();
    ouvertes.forEach(id => {
      const existing = this.factures().get(id);
      if (existing) nextCache.set(id, existing);
    });
    this.factures.set(nextCache);
    ouvertes.forEach(id => this.chargerFactures(id));
  }

  getFactures(idReservation: number): FactureResponse[] {
    return this.factures().get(idReservation) || [];
  }

  getFactureErreur(idReservation: number): string {
    return this.facturesErreur().get(idReservation) || '';
  }

  hasFacturesChargees(idReservation: number): boolean {
    return this.factures().has(idReservation);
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

  // ==================== COMMENTAIRES AGENCE ====================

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

  estEnCours(reservation: ReservationResponseDto): boolean {
    return (
      reservation.statutReservation === 'CONFIRME' &&
      reservation.statutLivraisonRes === 'EN_COURS'
    );
  }

  aResteAPayer(reservation: ReservationResponseDto): boolean {
    return (
      !reservation.paiementComplet &&
      reservation.statutReservation !== 'ANNULE' &&
      (reservation.montantRestant || 0) > 0
    );
  }

  getMontantPaye(reservation: ReservationResponseDto): number {
    const total = reservation.montantTotal || 0;
    if (reservation.paiementComplet) return total;
    return Math.max(0, total - Math.max(0, reservation.montantRestant || 0));
  }

  getPourcentagePaye(reservation: ReservationResponseDto): number {
    if (reservation.paiementComplet) return 100;
    const total = reservation.montantTotal || 0;
    if (total <= 0) return 0;
    return Math.min(100, Math.round((this.getMontantPaye(reservation) / total) * 100));
  }

  peutModifier(reservation: ReservationResponseDto): boolean {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    return (
      reservation.statutReservation === 'CONFIRME' &&
      this.parseDate(reservation.dateDebut) > today
    );
  }

  /**
   * Frise visuelle claire en 4 étapes pour le client
   */
  getEtapesProgression(reservation: ReservationResponseDto): EtapeProgressionCommande[] {
    const statut = reservation.statutReservation;
    const liv = reservation.statutLivraisonRes;

    if (statut === 'TERMINE' || liv === 'RETOURNEE') {
      return [
        { label: 'Confirmée', icon: 'check_circle', etat: 'done' },
        { label: 'Livraison', icon: 'local_shipping', etat: 'done' },
        { label: 'Livrée', icon: 'inventory_2', etat: 'done' },
        { label: 'Terminée', icon: 'task_alt', etat: 'done' }
      ];
    }

    if (liv === 'RETOUR' || liv === 'RETOUR_PARTIEL') {
      return [
        { label: 'Confirmée', icon: 'check_circle', etat: 'done' },
        { label: 'Livraison', icon: 'local_shipping', etat: 'done' },
        { label: 'Retour', icon: 'assignment_return', etat: 'active' },
        { label: 'Terminée', icon: 'task_alt', etat: 'pending' }
      ];
    }

    if (liv === 'LIVREE') {
      return [
        { label: 'Confirmée', icon: 'check_circle', etat: 'done' },
        { label: 'Livraison', icon: 'local_shipping', etat: 'done' },
        { label: 'Livrée', icon: 'inventory_2', etat: 'active' },
        { label: 'Terminée', icon: 'task_alt', etat: 'pending' }
      ];
    }

    if (liv === 'EN_COURS') {
      return [
        { label: 'Confirmée', icon: 'check_circle', etat: 'done' },
        { label: 'En route', icon: 'local_shipping', etat: 'active' },
        { label: 'Livrée', icon: 'inventory_2', etat: 'pending' },
        { label: 'Terminée', icon: 'task_alt', etat: 'pending' }
      ];
    }

    return [
      { label: 'Confirmée', icon: 'check_circle', etat: 'done' },
      { label: 'Livraison', icon: 'local_shipping', etat: 'pending' },
      { label: 'Livrée', icon: 'inventory_2', etat: 'pending' },
      { label: 'Terminée', icon: 'task_alt', etat: 'pending' }
    ];
  }

  getStatutLabel(statut: string): string {
    return this.statutLabels[statut as keyof typeof this.statutLabels] || statut;
  }

  getStatutBadgeClass(statut: string): string {
    return this.reservationService.getStatutBadgeClass(statut as any);
  }

  getCardAccentClass(statut: string): string {
    switch (statut) {
      case 'CONFIRME':
        return 'accent-confirme';
      case 'EN_COURS':
        return 'accent-en-cours';
      case 'TERMINE':
        return 'accent-termine';
      case 'ANNULE':
        return 'accent-annule';
      default:
        return 'accent-default';
    }
  }

  getStatutLivraisonLabel(statut: StatutLivraison | undefined): string {
    if (!statut) return '';
    return this.statutLivraisonLabels[statut] || statut;
  }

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

  getTypeLabel(type: string): string {
    const labels: Record<string, string> = {
      DEVIS: 'Devis',
      PRO_FORMA: 'Pro-forma',
      FINALE: 'Facture Finale'
    };
    return labels[type] || type;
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

  private parseDate(dateString: string): Date {
    // Évite les décalages de fuseau horaire sur les dates ISO sans heure (YYYY-MM-DD)
    if (/^\d{4}-\d{2}-\d{2}$/.test(dateString)) {
      return new Date(`${dateString}T00:00:00`);
    }
    return new Date(dateString);
  }

  // ==================== GUIDE INTERACTIF ====================

  private declencherGuideSiPremierUsage(aDesCommandes: boolean): void {
    if (!this.guideDejaTente && aDesCommandes) {
      this.guideDejaTente = true;
      this.guideTimer = setTimeout(() => {
        this.onboardingTour.lancerGuideCommandes(false);
        this.afficherPulseGuide.set(false);
      }, 450);
    }
  }

  relancerGuide(): void {
    this.afficherPulseGuide.set(false);
    this.onboardingTour.lancerGuideCommandes(true);
  }
}
