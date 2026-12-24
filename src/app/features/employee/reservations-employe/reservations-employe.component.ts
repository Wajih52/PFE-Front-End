import {
  Component,
  DestroyRef,
  HostListener,
  OnDestroy,
  OnInit,
  PLATFORM_ID,
  computed,
  inject,
  signal
} from '@angular/core';
import { CommonModule, isPlatformBrowser } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router, RouterModule } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ToastrService } from 'ngx-toastr';

import { ReservationService } from '../../../services/reservation.service';
import {
  LigneReservationResponseDto,
  ReservationResponseDto,
  StatutLivraison,
  StatutLivraisonLabels,
  StatutReservation,
  StatutReservationLabels
} from '../../../core/models/reservation.model';
import { StorageService } from '../../../core/services/storage.service';
import { RealtimeSyncService } from '../../../core/services/realtime-sync.service';
import { variables } from '../../../core/environement/variables';

type FiltreStatut = 'TOUS' | StatutReservation | 'A_PAYER';
type FiltrePeriode = 'toutes' | 'aujourdhui' | 'a-venir' | 'en-cours' | 'passees';
type ModeAffichage = 'cartes' | 'tableau';
type TriReservationOption =
  | 'date-desc'
  | 'date-asc'
  | 'creation-desc'
  | 'montant-desc'
  | 'reste-desc'
  | 'client-asc';

interface BadgeTemporel {
  label: string;
  cssClass: string;
}

interface EtapeProgression {
  label: string;
  icon: string;
  state: 'done' | 'active' | 'pending';
}

interface LivraisonLieeResume {
  idLivraison: number;
  titreLivraison: string;
  statut: string;
  nbLignes: number;
}

const VIEW_MODE_STORAGE_KEY = 'eh_employe_reservations_view';

@Component({
  selector: 'app-reservations-employe',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterModule],
  templateUrl: './reservations-employe.component.html',
  styleUrls: ['./reservations-employe.component.scss']
})
export class ReservationsEmployeComponent implements OnInit, OnDestroy {
  private reservationService = inject(ReservationService);
  private storageService = inject(StorageService);
  private realtimeSync = inject(RealtimeSyncService);
  private toastr = inject(ToastrService);
  private router = inject(Router);
  private destroyRef = inject(DestroyRef);
  private platformId = inject(PLATFORM_ID);

  // Contexte utilisateur & temps réel
  currentUser = signal<any | null>(null);
  realtimeConnecte = this.realtimeSync.isConnected;
  lastUpdated = signal<Date | null>(null);

  // Données principales
  reservations = signal<ReservationResponseDto[]>([]);
  isLoading = signal<boolean>(true);
  isRefreshing = signal<boolean>(false);
  errorMessage = signal<string>('');

  // Modal de détails
  showModal = signal<boolean>(false);
  reservationSelectionnee = signal<ReservationResponseDto | null>(null);
  rechercheProduitModal = signal<string>('');
  imageErrors = signal<Set<number>>(new Set());

  // Filtres, tri, mode d'affichage et pagination
  filtreStatut = signal<FiltreStatut>('TOUS');
  filtrePeriode = signal<FiltrePeriode>('toutes');
  filtreRecherche = signal<string>('');
  triSelectionne = signal<TriReservationOption>('date-desc');
  modeAffichage = signal<ModeAffichage>('cartes');
  page = signal<number>(1);
  pageSize = signal<number>(6);

  // Référentiels
  readonly statutLabels = StatutReservationLabels;
  readonly statutLivraisonLabels = StatutLivraisonLabels;

  // Nom affiché dans le hero
  readonly userDisplayName = computed(() => {
    const user = this.currentUser();
    if (!user) return '';
    return `${user.prenom || ''} ${user.nom || ''}`.trim() || user.pseudo || '';
  });

  // Indicateurs KPI calculés
  readonly stats = computed(() => {
    const all = this.reservations();
    const today = this.getTodayIso();

    let aujourdhui = 0;
    let aVenir = 0;
    let enCours = 0;
    let enAttente = 0;
    let confirmees = 0;
    let terminees = 0;
    let annulees = 0;
    let aReglerCount = 0;
    let montantRestantTotal = 0;
    let totalArticles = 0;

    for (const r of all) {
      const debut = this.normalizeDateIso(r.dateDebut);
      const fin = this.normalizeDateIso(r.dateFin);

      totalArticles += r.lignesReservation?.length || r.nombreProduits || 0;

      if (r.statutReservation === 'EN_ATTENTE') enAttente++;
      else if (r.statutReservation === 'CONFIRME') confirmees++;
      else if (r.statutReservation === 'TERMINE') terminees++;
      else if (r.statutReservation === 'ANNULE') annulees++;

      if (this.estAujourdhui(r, today, debut, fin)) {
        aujourdhui++;
      }
      if (debut > today && r.statutReservation !== 'ANNULE') {
        aVenir++;
      }
      if (this.estEnCours(r, today, debut, fin)) {
        enCours++;
      }
      if (this.aResteAPayer(r)) {
        aReglerCount++;
        montantRestantTotal += Math.max(0, r.montantRestant || 0);
      }
    }

    return {
      total: all.length,
      aujourdhui,
      aVenir,
      enCours,
      enAttente,
      confirmees,
      terminees,
      annulees,
      aReglerCount,
      montantRestantTotal,
      totalArticles
    };
  });

  // Compteurs par onglet de période
  readonly periodCounts = computed(() => {
    const all = this.reservations();
    const today = this.getTodayIso();

    let aujourdhui = 0;
    let aVenir = 0;
    let enCours = 0;
    let passees = 0;

    for (const r of all) {
      const debut = this.normalizeDateIso(r.dateDebut);
      const fin = this.normalizeDateIso(r.dateFin);

      if (this.estAujourdhui(r, today, debut, fin)) aujourdhui++;
      if (debut > today && r.statutReservation !== 'ANNULE') aVenir++;
      if (this.estEnCours(r, today, debut, fin)) enCours++;
      if (fin < today) passees++;
    }

    return {
      toutes: all.length,
      aujourdhui,
      aVenir,
      enCours,
      passees
    };
  });

  readonly hasFiltresActifs = computed(() => {
    return (
      this.filtreStatut() !== 'TOUS' ||
      this.filtrePeriode() !== 'toutes' ||
      this.filtreRecherche().trim().length > 0 ||
      this.triSelectionne() !== 'date-desc'
    );
  });

  // Réservations filtrées & triées
  readonly reservationsFiltrees = computed<ReservationResponseDto[]>(() => {
    let result = [...this.reservations()];
    const today = this.getTodayIso();

    // 1. Filtre par statut ou solde dû
    const statut = this.filtreStatut();
    if (statut === 'A_PAYER') {
      result = result.filter(r => this.aResteAPayer(r));
    } else if (statut !== 'TOUS') {
      result = result.filter(r => r.statutReservation === statut);
    }

    // 2. Filtre par période
    switch (this.filtrePeriode()) {
      case 'aujourdhui':
        result = result.filter(r =>
          this.estAujourdhui(
            r,
            today,
            this.normalizeDateIso(r.dateDebut),
            this.normalizeDateIso(r.dateFin)
          )
        );
        break;
      case 'a-venir':
        result = result.filter(
          r => this.normalizeDateIso(r.dateDebut) > today && r.statutReservation !== 'ANNULE'
        );
        break;
      case 'en-cours':
        result = result.filter(r =>
          this.estEnCours(
            r,
            today,
            this.normalizeDateIso(r.dateDebut),
            this.normalizeDateIso(r.dateFin)
          )
        );
        break;
      case 'passees':
        result = result.filter(r => this.normalizeDateIso(r.dateFin) < today);
        break;
    }

    // 3. Recherche multi-critères sans accents
    const recherche = this.normaliserTexte(this.filtreRecherche());
    if (recherche) {
      result = result.filter(r => {
        const ref = this.normaliserTexte(r.referenceReservation);
        const client = this.normaliserTexte(`${r.prenomClient || ''} ${r.nomClient || ''}`);
        const email = this.normaliserTexte(r.emailClient);
        const tel = this.normaliserTexte(r.telephoneClient ? String(r.telephoneClient) : '');
        const matchLigne = (r.lignesReservation || []).some(l => {
          const nomProd = this.normaliserTexte(l.nomProduit);
          const codeProd = this.normaliserTexte(l.codeProduit);
          const titreLiv = this.normaliserTexte(l.titreLivraison);
          const matchSerie = (l.numerosSeries || []).some(sn =>
            this.normaliserTexte(sn).includes(recherche)
          );
          return (
            nomProd.includes(recherche) ||
            codeProd.includes(recherche) ||
            titreLiv.includes(recherche) ||
            matchSerie
          );
        });

        return (
          ref.includes(recherche) ||
          client.includes(recherche) ||
          email.includes(recherche) ||
          tel.includes(recherche) ||
          matchLigne
        );
      });
    }

    // 4. Tri
    const tri = this.triSelectionne();
    result.sort((a, b) => {
      switch (tri) {
        case 'date-asc':
          return (
            this.parseLocalDate(a.dateDebut).getTime() - this.parseLocalDate(b.dateDebut).getTime()
          );
        case 'date-desc':
          return (
            this.parseLocalDate(b.dateDebut).getTime() - this.parseLocalDate(a.dateDebut).getTime()
          );
        case 'creation-desc':
          return (
            new Date(b.dateCreation || 0).getTime() - new Date(a.dateCreation || 0).getTime()
          );
        case 'montant-desc':
          return (b.montantTotal || 0) - (a.montantTotal || 0);
        case 'reste-desc': {
          const resteA = this.aResteAPayer(a) ? a.montantRestant || 0 : 0;
          const resteB = this.aResteAPayer(b) ? b.montantRestant || 0 : 0;
          if (resteB !== resteA) return resteB - resteA;
          return (
            this.parseLocalDate(b.dateDebut).getTime() - this.parseLocalDate(a.dateDebut).getTime()
          );
        }
        case 'client-asc': {
          const nomA = `${a.prenomClient || ''} ${a.nomClient || ''}`.trim();
          const nomB = `${b.prenomClient || ''} ${b.nomClient || ''}`.trim();
          return nomA.localeCompare(nomB, 'fr');
        }
        default:
          return 0;
      }
    });

    return result;
  });

  // Pagination
  readonly nombrePages = computed(() => {
    const total = this.reservationsFiltrees().length;
    return Math.max(1, Math.ceil(total / this.pageSize()));
  });

  readonly reservationsPaginees = computed(() => {
    const pageActuelle = Math.min(this.page(), this.nombrePages());
    const start = (pageActuelle - 1) * this.pageSize();
    return this.reservationsFiltrees().slice(start, start + this.pageSize());
  });

  readonly indexDebut = computed(() => {
    const total = this.reservationsFiltrees().length;
    if (total === 0) return 0;
    return (Math.min(this.page(), this.nombrePages()) - 1) * this.pageSize() + 1;
  });

  readonly indexFin = computed(() => {
    const total = this.reservationsFiltrees().length;
    return Math.min(total, Math.min(this.page(), this.nombrePages()) * this.pageSize());
  });

  // Lignes filtrées à l'intérieur du modal
  readonly lignesModalFiltrees = computed<LigneReservationResponseDto[]>(() => {
    const res = this.reservationSelectionnee();
    const lignes = res?.lignesReservation || [];
    const terme = this.normaliserTexte(this.rechercheProduitModal());
    if (!terme) return lignes;

    return lignes.filter(l => {
      const nom = this.normaliserTexte(l.nomProduit);
      const code = this.normaliserTexte(l.codeProduit);
      const liv = this.normaliserTexte(l.titreLivraison);
      const matchSerie = (l.numerosSeries || []).some(sn =>
        this.normaliserTexte(sn).includes(terme)
      );
      return nom.includes(terme) || code.includes(terme) || liv.includes(terme) || matchSerie;
    });
  });

  // Livraisons uniques liées à la réservation ouverte dans le modal
  readonly livraisonsLieesModal = computed<LivraisonLieeResume[]>(() => {
    const res = this.reservationSelectionnee();
    if (!res) return [];
    return this.getLivraisonsUniques(res);
  });

  ngOnInit(): void {
    this.currentUser.set(this.storageService.getUser());
    this.restaurerModeAffichage();
    this.chargerMesReservations(false);

    this.realtimeSync
      .onModuleUpdate(['RESERVATION', 'LIVRAISON', 'PAIEMENT'])
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(event => {
        this.chargerMesReservations(true);
        if (event.message) {
          this.toastr.info(event.message, 'Mise à jour en direct');
        }
      });
  }

  ngOnDestroy(): void {
    this.restaurerScrollBody();
  }

  @HostListener('document:keydown.escape')
  onEscapeKey(): void {
    if (this.showModal()) {
      this.fermerModal();
    }
  }

  // ==================== CHARGEMENT ====================

  chargerMesReservations(silent: boolean = false): void {
    if (silent) {
      this.isRefreshing.set(true);
    } else {
      this.isLoading.set(true);
      this.errorMessage.set('');
    }

    this.reservationService.getMesReservationsAffectees().subscribe({
      next: data => {
        this.reservations.set(data || []);
        this.lastUpdated.set(new Date());
        this.isLoading.set(false);
        this.isRefreshing.set(false);
        this.ajusterPageApresMiseAJour();

        // Synchroniser la réservation ouverte dans le modal si présente
        const selection = this.reservationSelectionnee();
        if (this.showModal() && selection) {
          const maj = (data || []).find(r => r.idReservation === selection.idReservation);
          if (maj) {
            this.reservationSelectionnee.set(maj);
          }
        }
      },
      error: error => {
        console.error('Erreur chargement réservations employé:', error);
        if (!silent) {
          this.errorMessage.set(
            error?.error?.message || 'Erreur lors du chargement de vos réservations affectées.'
          );
        }
        this.isLoading.set(false);
        this.isRefreshing.set(false);
      }
    });
  }

  // ==================== FILTRES, TRI, VUE & PAGINATION ====================

  selectionnerKpi(cible: 'TOUS' | 'AUJOURDHUI' | 'A_VENIR' | 'EN_COURS' | 'A_PAYER'): void {
    this.page.set(1);
    switch (cible) {
      case 'TOUS':
        this.reinitialiserFiltres();
        break;
      case 'AUJOURDHUI':
        this.filtreStatut.set('TOUS');
        this.filtrePeriode.set(this.filtrePeriode() === 'aujourdhui' ? 'toutes' : 'aujourdhui');
        break;
      case 'A_VENIR':
        this.filtreStatut.set('TOUS');
        this.filtrePeriode.set(this.filtrePeriode() === 'a-venir' ? 'toutes' : 'a-venir');
        break;
      case 'EN_COURS':
        this.filtreStatut.set('TOUS');
        this.filtrePeriode.set(this.filtrePeriode() === 'en-cours' ? 'toutes' : 'en-cours');
        break;
      case 'A_PAYER':
        this.filtrePeriode.set('toutes');
        this.filtreStatut.set(this.filtreStatut() === 'A_PAYER' ? 'TOUS' : 'A_PAYER');
        break;
    }
  }

  changerStatut(statut: FiltreStatut): void {
    this.filtreStatut.set(statut);
    this.page.set(1);
  }

  changerPeriode(periode: FiltrePeriode): void {
    this.filtrePeriode.set(periode);
    this.page.set(1);
  }

  changerRecherche(valeur: string): void {
    this.filtreRecherche.set(valeur);
    this.page.set(1);
  }

  changerTri(tri: TriReservationOption): void {
    this.triSelectionne.set(tri);
    this.page.set(1);
  }

  reinitialiserFiltres(): void {
    this.filtreStatut.set('TOUS');
    this.filtrePeriode.set('toutes');
    this.filtreRecherche.set('');
    this.triSelectionne.set('date-desc');
    this.page.set(1);
  }

  changerModeAffichage(mode: ModeAffichage): void {
    this.modeAffichage.set(mode);
    if (isPlatformBrowser(this.platformId)) {
      try {
        window.localStorage.setItem(VIEW_MODE_STORAGE_KEY, mode);
      } catch {
        // Ignorer si localStorage est indisponible
      }
    }
  }

  allerPage(nouvellePage: number): void {
    const borne = Math.max(1, Math.min(nouvellePage, this.nombrePages()));
    this.page.set(borne);
  }

  changerTaillePage(taille: number): void {
    this.pageSize.set(Number(taille) || 6);
    this.page.set(1);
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

  private ajusterPageApresMiseAJour(): void {
    const max = this.nombrePages();
    if (this.page() > max) {
      this.page.set(max);
    }
  }

  // ==================== MODAL & NAVIGATION ====================

  ouvrirModal(reservation: ReservationResponseDto): void {
    this.reservationSelectionnee.set(reservation);
    this.rechercheProduitModal.set('');
    this.imageErrors.set(new Set());
    this.showModal.set(true);
    if (isPlatformBrowser(this.platformId)) {
      document.body.style.overflow = 'hidden';
    }
  }

  fermerModal(): void {
    this.showModal.set(false);
    this.reservationSelectionnee.set(null);
    this.rechercheProduitModal.set('');
    this.restaurerScrollBody();
  }

  private restaurerScrollBody(): void {
    if (isPlatformBrowser(this.platformId)) {
      document.body.style.overflow = 'auto';
    }
  }

  ouvrirLivraison(idLivraison: number, event?: Event): void {
    event?.stopPropagation();
    this.fermerModal();
    this.router.navigate(['/admin/livraisons', idLivraison]);
  }

  copierReference(reference: string, event: Event): void {
    event.stopPropagation();
    if (!isPlatformBrowser(this.platformId) || !navigator?.clipboard) return;
    navigator.clipboard
      .writeText(reference)
      .then(() => {
        this.toastr.success(`Référence ${reference} copiée`, 'Copié');
      })
      .catch(() => {
        this.toastr.warning('Impossible de copier la référence', 'Copie');
      });
  }

  // ==================== MÉTHODES MÉTIER & HELPERS ====================

  private estAujourdhui(
    r: ReservationResponseDto,
    today: string,
    debut: string,
    fin: string
  ): boolean {
    if (r.statutReservation === 'ANNULE') return false;
    return debut <= today && fin >= today;
  }

  private estEnCours(
    r: ReservationResponseDto,
    today: string,
    debut: string,
    fin: string
  ): boolean {
    if (r.statutReservation !== 'CONFIRME') return false;
    if (debut <= today && fin >= today) return true;
    return (
      r.statutLivraisonRes === 'EN_COURS' ||
      r.statutLivraisonRes === 'LIVREE' ||
      r.statutLivraisonRes === 'RETOUR' ||
      r.statutLivraisonRes === 'RETOUR_PARTIEL'
    );
  }

  aResteAPayer(r: ReservationResponseDto): boolean {
    return (
      r.statutReservation !== 'ANNULE' &&
      !r.paiementComplet &&
      (r.montantRestant || 0) > 0.01
    );
  }

  getPourcentagePaye(r: ReservationResponseDto): number {
    if (!r.montantTotal || r.montantTotal <= 0) return r.paiementComplet ? 100 : 0;
    const paye = r.montantPaye || 0;
    return Math.max(0, Math.min(100, Math.round((paye / r.montantTotal) * 100)));
  }

  getBadgeTemporel(r: ReservationResponseDto): BadgeTemporel | null {
    if (r.statutReservation === 'ANNULE') return null;

    const today = this.getTodayIso();
    const debut = this.normalizeDateIso(r.dateDebut);
    const fin = this.normalizeDateIso(r.dateFin);

    if (!debut || !fin) return null;

    if (
      fin < today &&
      r.statutReservation === 'CONFIRME' &&
      r.statutLivraisonRes !== 'RETOURNEE' &&
      r.statutLivraisonRes !== 'ANNULEE'
    ) {
      return { label: 'Retour en retard', cssClass: 'time-danger' };
    }

    if (debut <= today && fin >= today) {
      return { label: "Aujourd'hui", cssClass: 'time-today' };
    }

    if (debut > today) {
      const diff = this.getDiffJours(today, debut);
      if (diff === 1) return { label: 'Demain', cssClass: 'time-soon' };
      if (diff <= 7) return { label: `Dans ${diff} j`, cssClass: 'time-soon' };
      return { label: 'À venir', cssClass: 'time-upcoming' };
    }

    return { label: 'Passée', cssClass: 'time-past' };
  }

  getProgressionEtapes(r: ReservationResponseDto): EtapeProgression[] {
    if (r.statutReservation === 'ANNULE') return [];

    let currentStep = 0;
    const liv = r.statutLivraisonRes;

    if (r.statutReservation === 'TERMINE' || liv === 'RETOURNEE') {
      currentStep = 3;
    } else if (liv === 'LIVREE' || liv === 'RETOUR' || liv === 'RETOUR_PARTIEL') {
      currentStep = 2;
    } else if (liv === 'EN_COURS') {
      currentStep = 1;
    } else {
      currentStep = 0;
    }

    const defs = [
      { label: 'Confirmée', icon: 'check_circle' },
      { label: 'En cours', icon: 'local_shipping' },
      { label: 'Livrée', icon: 'inventory_2' },
      { label: 'Clôturée', icon: 'task_alt' }
    ];

    return defs.map((d, i) => ({
      label: d.label,
      icon: d.icon,
      state:
        i < currentStep
          ? 'done'
          : i === currentStep
            ? currentStep === 3
              ? 'done'
              : 'active'
            : 'pending'
    }));
  }

  getLivraisonsUniques(r: ReservationResponseDto): LivraisonLieeResume[] {
    const map = new Map<number, LivraisonLieeResume>();
    for (const ligne of r.lignesReservation || []) {
      if (ligne.idLivraison === null || ligne.idLivraison === undefined) continue;
      const existing = map.get(ligne.idLivraison);
      if (existing) {
        existing.nbLignes++;
      } else {
        map.set(ligne.idLivraison, {
          idLivraison: ligne.idLivraison,
          titreLivraison: ligne.titreLivraison || `Livraison #${ligne.idLivraison}`,
          statut: ligne.statutLivraisonLigne,
          nbLignes: 1
        });
      }
    }
    return Array.from(map.values());
  }

  getClientInitials(r: ReservationResponseDto): string {
    const p = (r.prenomClient || '').trim().charAt(0);
    const n = (r.nomClient || '').trim().charAt(0);
    return (p + n).toUpperCase() || 'CL';
  }

  getNomCompletClient(r: ReservationResponseDto): string {
    return `${r.prenomClient || ''} ${r.nomClient || ''}`.trim() || 'Client';
  }

  getTelephoneClient(r: ReservationResponseDto): string {
    if (!r.telephoneClient) return '';
    return String(r.telephoneClient).trim();
  }

  getApercuProduits(r: ReservationResponseDto): string {
    const lignes = r.lignesReservation || [];
    if (lignes.length === 0) return 'Aucun produit renseigné';
    const preview = lignes.slice(0, 3).map(l => `${l.quantite}× ${l.nomProduit}`);
    const rest = lignes.length - preview.length;
    return rest > 0 ? `${preview.join(' · ')} (+${rest})` : preview.join(' · ');
  }

  getImageUrl(imagePath?: string): string {
    if (!imagePath) return '';
    if (imagePath.startsWith('http://') || imagePath.startsWith('https://')) {
      return imagePath;
    }
    const base = (variables.apiImg || '').replace(/\/$/, '');
    const path = imagePath.startsWith('/') ? imagePath : `/${imagePath}`;
    return `${base}${path}`;
  }

  onImageError(idLigne: number): void {
    const next = new Set(this.imageErrors());
    next.add(idLigne);
    this.imageErrors.set(next);
  }

  aErreurImage(idLigne: number): boolean {
    return this.imageErrors().has(idLigne);
  }

  // ==================== STATUTS & FORMATAGE ====================

  getStatutResLabel(statut: string): string {
    return this.statutLabels[statut as StatutReservation] || statut;
  }

  getStatutResClass(statut: string): string {
    const map: Record<string, string> = {
      EN_ATTENTE: 'res-warning',
      CONFIRME: 'res-success',
      ANNULE: 'res-danger',
      TERMINE: 'res-neutral'
    };
    return map[statut] || 'res-neutral';
  }

  getStatutResIcon(statut: string): string {
    const map: Record<string, string> = {
      EN_ATTENTE: 'schedule',
      CONFIRME: 'check_circle',
      ANNULE: 'cancel',
      TERMINE: 'task_alt'
    };
    return map[statut] || 'event_note';
  }

  getStatutLivraisonLabel(statut?: string): string {
    if (!statut) return 'Non planifiée';
    return this.statutLivraisonLabels[statut as StatutLivraison] || statut;
  }

  getStatutLivraisonClass(statut?: string): string {
    const map: Record<string, string> = {
      NOT_TODAY: 'liv-neutral',
      EN_ATTENTE: 'liv-warning',
      EN_COURS: 'liv-info',
      LIVREE: 'liv-success',
      RETOUR: 'liv-indigo',
      RETOUR_PARTIEL: 'liv-orange',
      RETOURNEE: 'liv-teal',
      ANNULEE: 'liv-danger'
    };
    return statut ? map[statut] || 'liv-neutral' : 'liv-neutral';
  }

  getStatutLivraisonIcon(statut?: string): string {
    const map: Record<string, string> = {
      NOT_TODAY: 'calendar_today',
      EN_ATTENTE: 'schedule',
      EN_COURS: 'local_shipping',
      LIVREE: 'check_circle',
      RETOUR: 'assignment_return',
      RETOUR_PARTIEL: 'undo',
      RETOURNEE: 'task_alt',
      ANNULEE: 'cancel'
    };
    return statut ? map[statut] || 'inventory_2' : 'inventory_2';
  }

  getModePaiementLabel(mode?: string): string {
    const labels: Record<string, string> = {
      ESPECES: 'Espèces',
      VIREMENT: 'Virement bancaire',
      D17: 'D17',
      FLOUCI: 'Compte Flouci'
    };
    return mode ? labels[mode] || mode : 'Non précisé';
  }

  formatDate(date?: string): string {
    if (!date) return '—';
    return this.parseLocalDate(date).toLocaleDateString('fr-FR', {
      day: '2-digit',
      month: 'short',
      year: 'numeric'
    });
  }

  formatDateCourte(date?: string): string {
    if (!date) return '—';
    return this.parseLocalDate(date).toLocaleDateString('fr-FR', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric'
    });
  }

  formatDateTime(date?: string): string {
    if (!date) return '—';
    const dt = new Date(date);
    if (isNaN(dt.getTime())) return '—';
    return dt.toLocaleDateString('fr-FR', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    });
  }

  formatMontant(montant?: number): string {
    return new Intl.NumberFormat('fr-TN', {
      style: 'currency',
      currency: 'TND'
    }).format(montant || 0);
  }

  getNombreJours(dateDebut: string, dateFin: string): number {
    if (!dateDebut || !dateFin) return 0;
    const debut = this.parseLocalDate(dateDebut);
    const fin = this.parseLocalDate(dateFin);
    const diff = fin.getTime() - debut.getTime();
    return Math.max(1, Math.round(diff / (1000 * 60 * 60 * 24)) + 1);
  }

  // ==================== DATES & TEXTE ====================

  private getTodayIso(): string {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    const d = String(now.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  private normalizeDateIso(date?: string): string {
    if (!date) return '';
    return date.slice(0, 10);
  }

  private parseLocalDate(date?: string): Date {
    if (!date) return new Date(0);
    const iso = this.normalizeDateIso(date);
    const parts = iso.split('-').map(Number);
    if (parts.length === 3 && parts.every(n => !isNaN(n))) {
      return new Date(parts[0], parts[1] - 1, parts[2]);
    }
    return new Date(date);
  }

  private getDiffJours(dateIsoA: string, dateIsoB: string): number {
    const a = this.parseLocalDate(dateIsoA).getTime();
    const b = this.parseLocalDate(dateIsoB).getTime();
    return Math.round((b - a) / (1000 * 60 * 60 * 24));
  }

  private normaliserTexte(valeur?: string): string {
    return (valeur || '')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .trim();
  }
}
