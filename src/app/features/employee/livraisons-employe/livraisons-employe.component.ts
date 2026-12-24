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
import { FormsModule } from '@angular/forms';
import { Router, RouterModule } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { finalize } from 'rxjs';
import { ToastrService } from 'ngx-toastr';

import { LivraisonService } from '../../../services/livraison.service';
import { AuthService } from '../../../core/services/auth.service';
import { ConfirmationService } from '../../../core/services/confirmation.service';
import { RealtimeSyncService } from '../../../core/services/realtime-sync.service';
import {
  LivraisonResponseDto,
  StatutLivraisonLabels,
  canMarquerEnCours,
  canMarquerLivree,
  canMarquerEnRetour
} from '../../../core/models/livraison.model';
import { StatutLivraison } from '../../../core/models/reservation.model';
import { UserResponse } from '../../../core/models';

export type FiltrePeriode = 'toutes' | 'aujourdhui' | 'a-venir' | 'passees';
export type FiltreStatut = StatutLivraison | 'TOUS' | 'RETOURS_GROUPES';
export type TriLivraison =
  | 'date-asc'
  | 'date-desc'
  | 'creation-desc'
  | 'statut'
  | 'client-asc';
export type ModeAffichage = 'cartes' | 'tableau';

interface IndicateurTemporel {
  label: string;
  cssClass: string;
}

@Component({
  selector: 'app-livraisons-employe',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterModule],
  templateUrl: './livraisons-employe.component.html',
  styleUrls: ['./livraisons-employe.component.scss']
})
export class LivraisonsEmployeComponent implements OnInit {
  private readonly livraisonService = inject(LivraisonService);
  private readonly authService = inject(AuthService);
  private readonly confirmationService = inject(ConfirmationService);
  private readonly realtimeSync = inject(RealtimeSyncService);
  private readonly toastr = inject(ToastrService);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);
  private readonly platformId = inject(PLATFORM_ID);

  // Utilisateur courant et état temps réel
  currentUser = signal<UserResponse | null>(null);
  readonly realtimeConnecte = this.realtimeSync.isConnected;

  // Données & états UI
  mesLivraisons = signal<LivraisonResponseDto[]>([]);
  isLoading = signal<boolean>(true);
  isRefreshing = signal<boolean>(false);
  errorMessage = signal<string>('');
  lastUpdated = signal<Date | null>(null);
  actionEnCours = signal<number | null>(null);
  pdfEnCours = signal<number | null>(null);

  // Filtres, tri, affichage & pagination
  filtrePeriode = signal<FiltrePeriode>('toutes');
  filtreStatut = signal<FiltreStatut>('TOUS');
  filtreRecherche = signal<string>('');
  triSelectionne = signal<TriLivraison>('date-asc');
  modeAffichage = signal<ModeAffichage>('cartes');
  page = signal<number>(1);
  pageSize = signal<number>(6);

  // Anti-double toast lors des mises à jour déclenchées par l'employé lui-même
  private lastLocalActionTimestamp = 0;
  private lastLoadedUserId: number | null = null;

  // Helpers métier exposés au template
  readonly StatutLivraisonLabels = StatutLivraisonLabels;
  readonly canMarquerEnCoursFunc = canMarquerEnCours;
  readonly canMarquerLivreeFunc = canMarquerLivree;
  readonly canMarquerEnRetourFunc = canMarquerEnRetour;

  readonly userDisplayName = computed(() => {
    const user = this.currentUser();
    if (!user) return '';
    return `${user.prenom || ''} ${user.nom || ''}`.trim();
  });

  // Statistiques globales (calculées sur l'ensemble des missions affectées)
  readonly stats = computed(() => {
    const list = this.mesLivraisons();
    const today = this.getTodayIso();

    let aujourdhui = 0;
    let enAttente = 0;
    let enCours = 0;
    let livrees = 0;
    let retours = 0;
    let annulees = 0;
    let notToday = 0;
    let totalArticles = 0;

    for (const liv of list) {
      if (liv.statutLivraison !== 'ANNULEE') {
        totalArticles += liv.nombreTotalArticles || 0;
      }
      if (liv.dateLivraison === today && liv.statutLivraison !== 'ANNULEE') {
        aujourdhui++;
      }
      switch (liv.statutLivraison) {
        case 'NOT_TODAY':
          notToday++;
          break;
        case 'EN_ATTENTE':
          enAttente++;
          break;
        case 'EN_COURS':
          enCours++;
          break;
        case 'LIVREE':
          livrees++;
          break;
        case 'RETOUR':
        case 'RETOUR_PARTIEL':
        case 'RETOURNEE':
          retours++;
          break;
        case 'ANNULEE':
          annulees++;
          break;
      }
    }

    return {
      total: list.length,
      aujourdhui,
      enAttente,
      enCours,
      livrees,
      retours,
      annulees,
      notToday,
      totalArticles
    };
  });

  // Compteurs d'onglets de période
  readonly periodCounts = computed(() => {
    const list = this.mesLivraisons();
    const today = this.getTodayIso();
    return {
      toutes: list.length,
      aujourdhui: list.filter((l) => l.dateLivraison === today).length,
      avenir: list.filter((l) => !!l.dateLivraison && l.dateLivraison > today).length,
      passees: list.filter((l) => !!l.dateLivraison && l.dateLivraison < today).length
    };
  });

  readonly hasFiltresActifs = computed(
    () =>
      this.filtrePeriode() !== 'toutes' ||
      this.filtreStatut() !== 'TOUS' ||
      this.filtreRecherche().trim().length > 0
  );

  // Liste filtrée et triée
  readonly livraisonsFiltrees = computed<LivraisonResponseDto[]>(() => {
    const periode = this.filtrePeriode();
    const statut = this.filtreStatut();
    const recherche = this.normaliserTexte(this.filtreRecherche().trim());
    const tri = this.triSelectionne();
    const today = this.getTodayIso();

    const filtrees = this.mesLivraisons().filter((liv) => {
      // Filtre période
      if (periode === 'aujourdhui' && liv.dateLivraison !== today) {
        return false;
      }
      if (periode === 'a-venir' && (!liv.dateLivraison || liv.dateLivraison <= today)) {
        return false;
      }
      if (periode === 'passees' && (!liv.dateLivraison || liv.dateLivraison >= today)) {
        return false;
      }

      // Filtre statut
      if (statut === 'RETOURS_GROUPES') {
        if (
          liv.statutLivraison !== 'RETOUR' &&
          liv.statutLivraison !== 'RETOUR_PARTIEL' &&
          liv.statutLivraison !== 'RETOURNEE'
        ) {
          return false;
        }
      } else if (statut !== 'TOUS' && liv.statutLivraison !== statut) {
        return false;
      }

      // Recherche multi-champs insensible aux accents
      if (recherche) {
        const produits = (liv.lignesReservation || [])
          .map((l) => l.nomProduit || '')
          .join(' ');
        const haystack = this.normaliserTexte(
          [
            liv.titreLivraison,
            liv.referenceReservation,
            liv.adresseLivraison,
            liv.prenomClient,
            liv.nomClient,
            liv.emailClient,
            String(liv.telephoneClient ?? ''),
            produits
          ].join(' ')
        );
        if (!haystack.includes(recherche)) {
          return false;
        }
      }

      return true;
    });

    return [...filtrees].sort((a, b) => {
      switch (tri) {
        case 'date-asc': {
          const cmpDate = (a.dateLivraison || '').localeCompare(b.dateLivraison || '');
          if (cmpDate !== 0) return cmpDate;
          return (a.heureLivraison || '').localeCompare(b.heureLivraison || '');
        }
        case 'date-desc': {
          const cmpDate = (b.dateLivraison || '').localeCompare(a.dateLivraison || '');
          if (cmpDate !== 0) return cmpDate;
          return (b.heureLivraison || '').localeCompare(a.heureLivraison || '');
        }
        case 'creation-desc':
          return b.idLivraison - a.idLivraison;
        case 'statut':
          return (a.statutLivraison || '').localeCompare(b.statutLivraison || '');
        case 'client-asc': {
          const nomA = this.getNomCompletClient(a).toLowerCase();
          const nomB = this.getNomCompletClient(b).toLowerCase();
          return nomA.localeCompare(nomB);
        }
        default:
          return 0;
      }
    });
  });

  // Pagination
  readonly nombrePages = computed(() =>
    Math.max(1, Math.ceil(this.livraisonsFiltrees().length / this.pageSize()))
  );

  readonly livraisonsPaginees = computed(() => {
    const currentPage = Math.min(Math.max(1, this.page()), this.nombrePages());
    const start = (currentPage - 1) * this.pageSize();
    return this.livraisonsFiltrees().slice(start, start + this.pageSize());
  });

  readonly indexDebut = computed(() => {
    if (this.livraisonsFiltrees().length === 0) return 0;
    const currentPage = Math.min(Math.max(1, this.page()), this.nombrePages());
    return (currentPage - 1) * this.pageSize() + 1;
  });

  readonly indexFin = computed(() =>
    Math.min(
      this.indexDebut() + this.pageSize() - 1,
      this.livraisonsFiltrees().length
    )
  );

  constructor() {
    this.currentUser.set(this.authService.getCurrentUser());
  }

  ngOnInit(): void {
    const initialUser = this.currentUser();
    if (initialUser?.idUtilisateur) {
      this.lastLoadedUserId = initialUser.idUtilisateur;
      this.chargerLivraisons(false);
    } else {
      this.isLoading.set(false);
      this.errorMessage.set("Impossible d'identifier votre compte utilisateur.");
    }

    // Synchronisation réactive du profil connecté
    this.authService.currentUser$
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((user) => {
        if (!user) return;
        this.currentUser.set(user);
        if (user.idUtilisateur && user.idUtilisateur !== this.lastLoadedUserId) {
          this.lastLoadedUserId = user.idUtilisateur;
          this.chargerLivraisons(false);
        }
      });

    // Synchronisation WebSocket temps réel
    this.realtimeSync
      .onModuleUpdate(['LIVRAISON', 'RESERVATION'])
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((event) => {
        this.chargerLivraisons(true);
        const estActionLocale = Date.now() - this.lastLocalActionTimestamp < 2500;
        if (!estActionLocale && event.message) {
          this.toastr.info(event.message, 'Mise à jour en direct');
        }
      });
  }

  // ==================== CHARGEMENT ====================

  chargerLivraisons(silent: boolean = false): void {
    const user = this.currentUser() || this.authService.getCurrentUser();
    if (!user?.idUtilisateur) {
      this.isLoading.set(false);
      this.isRefreshing.set(false);
      this.errorMessage.set("Impossible d'identifier votre compte employé.");
      return;
    }

    if (silent) {
      this.isRefreshing.set(true);
    } else {
      this.isLoading.set(true);
    }
    this.errorMessage.set('');

    this.livraisonService
      .getLivraisonsByEmploye(user.idUtilisateur)
      .pipe(
        takeUntilDestroyed(this.destroyRef),
        finalize(() => {
          this.isLoading.set(false);
          this.isRefreshing.set(false);
        })
      )
      .subscribe({
        next: (data) => {
          this.mesLivraisons.set(data || []);
          this.lastUpdated.set(new Date());
          // Recalage si la page courante dépasse le nouveau nombre de pages
          const maxPage = Math.max(
            1,
            Math.ceil((data?.length || 0) / this.pageSize())
          );
          if (this.page() > maxPage) {
            this.page.set(maxPage);
          }
        },
        error: (error) => {
          console.error('Erreur chargement livraisons employé:', error);
          if (!silent) {
            this.errorMessage.set(
              error.error?.message ||
              'Impossible de charger vos livraisons. Veuillez réessayer.'
            );
          }
        }
      });
  }

  // ==================== FILTRES & NAVIGATION ====================

  selectionnerKpi(
    cible: 'TOUS' | 'AUJOURDHUI' | 'EN_ATTENTE' | 'EN_COURS' | 'LIVREE' | 'RETOURS_GROUPES'
  ): void {
    if (cible === 'TOUS') {
      this.reinitialiserFiltres();
      return;
    }
    if (cible === 'AUJOURDHUI') {
      const dejaActif =
        this.filtrePeriode() === 'aujourdhui' && this.filtreStatut() === 'TOUS';
      this.filtrePeriode.set(dejaActif ? 'toutes' : 'aujourdhui');
      this.filtreStatut.set('TOUS');
    } else {
      const dejaActif = this.filtreStatut() === cible;
      this.filtreStatut.set(dejaActif ? 'TOUS' : cible);
      this.filtrePeriode.set('toutes');
    }
    this.page.set(1);
  }

  changerPeriode(periode: FiltrePeriode): void {
    this.filtrePeriode.set(periode);
    this.page.set(1);
  }

  changerStatut(statut: FiltreStatut): void {
    this.filtreStatut.set(statut);
    this.page.set(1);
  }

  changerRecherche(valeur: string): void {
    this.filtreRecherche.set(valeur);
    this.page.set(1);
  }

  changerTri(tri: TriLivraison): void {
    this.triSelectionne.set(tri);
    this.page.set(1);
  }

  changerTaillePage(taille: number | string): void {
    this.pageSize.set(Number(taille) || 6);
    this.page.set(1);
  }

  allerPage(nouvellePage: number): void {
    if (nouvellePage >= 1 && nouvellePage <= this.nombrePages()) {
      this.page.set(nouvellePage);
    }
  }

  reinitialiserFiltres(): void {
    this.filtrePeriode.set('toutes');
    this.filtreStatut.set('TOUS');
    this.filtreRecherche.set('');
    this.page.set(1);
  }

  voirDetails(idLivraison: number): void {
    this.router.navigate(['/admin/livraisons', idLivraison]);
  }

  // ==================== ACTIONS MÉTIER ====================

  async marquerEnCours(livraison: LivraisonResponseDto, event?: Event): Promise<void> {
    event?.stopPropagation();
    if (!canMarquerEnCours(livraison) || this.isActionEnCours(livraison.idLivraison)) {
      return;
    }

    const confirmed = await this.confirmationService.confirm({
      title: 'Démarrer la livraison',
      message: `Confirmer votre départ pour <strong>« ${livraison.titreLivraison} »</strong> (${livraison.referenceReservation || '#' + livraison.idLivraison}) ?<br><small>Le statut passera à <strong>En cours</strong> et le client sera notifié.</small>`,
      confirmText: 'Oui, démarrer',
      cancelText: 'Annuler',
      type: 'info'
    });
    if (!confirmed) return;

    this.lastLocalActionTimestamp = Date.now();
    this.actionEnCours.set(livraison.idLivraison);

    this.livraisonService
      .marquerEnCours(livraison.idLivraison)
      .pipe(finalize(() => this.actionEnCours.set(null)))
      .subscribe({
        next: () => {
          this.lastLocalActionTimestamp = Date.now();
          this.toastr.success('La livraison est désormais en cours.', 'Statut mis à jour');
          this.chargerLivraisons(true);
        },
        error: (error) => {
          console.error('Erreur passage en cours:', error);
          this.toastr.error(
            error.error?.message || 'Erreur lors du démarrage de la livraison.',
            'Erreur'
          );
        }
      });
  }

  async marquerLivree(livraison: LivraisonResponseDto, event?: Event): Promise<void> {
    event?.stopPropagation();
    if (!canMarquerLivree(livraison) || this.isActionEnCours(livraison.idLivraison)) {
      return;
    }

    const nomClient = this.getNomCompletClient(livraison);
    const confirmed = await this.confirmationService.confirm({
      title: 'Confirmer la livraison complète',
      message: `Confirmer que tout le matériel de <strong>« ${livraison.titreLivraison} »</strong> a été remis à <strong>${nomClient}</strong> ?`,
      confirmText: 'Oui, marquer livrée',
      cancelText: 'Annuler',
      type: 'info'
    });
    if (!confirmed) return;

    this.lastLocalActionTimestamp = Date.now();
    this.actionEnCours.set(livraison.idLivraison);

    this.livraisonService
      .marquerLivree(livraison.idLivraison)
      .pipe(finalize(() => this.actionEnCours.set(null)))
      .subscribe({
        next: () => {
          this.lastLocalActionTimestamp = Date.now();
          this.toastr.success('Livraison marquée comme livrée.', 'Livraison effectuée');
          this.chargerLivraisons(true);
        },
        error: (error) => {
          console.error('Erreur validation livraison:', error);
          this.toastr.error(
            error.error?.message || 'Erreur lors de la validation de la livraison.',
            'Erreur'
          );
        }
      });
  }

  async marquerEnRetour(livraison: LivraisonResponseDto, event?: Event): Promise<void> {
    event?.stopPropagation();
    if (!canMarquerEnRetour(livraison) || this.isActionEnCours(livraison.idLivraison)) {
      return;
    }

    const confirmed = await this.confirmationService.confirm({
      title: 'Démarrer le retour matériel',
      message: `Lancer la récupération du matériel pour <strong>« ${livraison.titreLivraison} »</strong> ?`,
      confirmText: 'Commencer le retour',
      cancelText: 'Annuler',
      type: 'warning'
    });
    if (!confirmed) return;

    this.lastLocalActionTimestamp = Date.now();
    this.actionEnCours.set(livraison.idLivraison);

    this.livraisonService
      .marquerEnRetour(livraison.idLivraison)
      .pipe(finalize(() => this.actionEnCours.set(null)))
      .subscribe({
        next: () => {
          this.lastLocalActionTimestamp = Date.now();
          this.toastr.info('Procédure de retour démarrée.', 'Retour matériel');
          this.chargerLivraisons(true);
        },
        error: (error) => {
          console.error('Erreur démarrage retour:', error);
          this.toastr.error(
            error.error?.message || 'Impossible de démarrer le retour.',
            'Erreur'
          );
        }
      });
  }

  telechargerBonLivraison(livraison: LivraisonResponseDto, event?: Event): void {
    event?.stopPropagation();
    if (!isPlatformBrowser(this.platformId) || this.isPdfEnCours(livraison.idLivraison)) {
      return;
    }

    this.pdfEnCours.set(livraison.idLivraison);
    this.livraisonService
      .telechargerBonLivraison(livraison.idLivraison)
      .pipe(finalize(() => this.pdfEnCours.set(null)))
      .subscribe({
        next: (blob) => {
          const slug = (livraison.titreLivraison || 'mission')
            .toLowerCase()
            .replace(/[^a-z0-9]+/gi, '-')
            .replace(/^-|-$/g, '');
          const url = window.URL.createObjectURL(blob);
          const link = document.createElement('a');
          link.href = url;
          link.download = `bon-livraison-${slug || 'mission'}-${livraison.idLivraison}.pdf`;
          document.body.appendChild(link);
          link.click();
          document.body.removeChild(link);
          window.URL.revokeObjectURL(url);
          this.toastr.success('Bon de livraison téléchargé.', 'Document PDF');
        },
        error: (error) => {
          console.error('Erreur téléchargement BL:', error);
          this.toastr.error(
            error.error?.message || 'Impossible de télécharger le bon de livraison.',
            'Erreur PDF'
          );
        }
      });
  }

  isActionEnCours(idLivraison: number): boolean {
    return this.actionEnCours() === idLivraison;
  }

  isPdfEnCours(idLivraison: number): boolean {
    return this.pdfEnCours() === idLivraison;
  }

  // ==================== HELPERS AFFICHAGE ====================

  getStatutLabel(statut: StatutLivraison): string {
    return this.StatutLivraisonLabels[statut] || statut;
  }

  getStatutClass(statut: StatutLivraison): string {
    const classes: Record<StatutLivraison, string> = {
      NOT_TODAY: 'status-neutral',
      EN_ATTENTE: 'status-warning',
      EN_COURS: 'status-info',
      LIVREE: 'status-success',
      RETOUR: 'status-indigo',
      RETOUR_PARTIEL: 'status-warning',
      RETOURNEE: 'status-success',
      ANNULEE: 'status-danger'
    };
    return classes[statut] || 'status-neutral';
  }

  getStatutIcon(statut: StatutLivraison): string {
    const icons: Record<StatutLivraison, string> = {
      NOT_TODAY: 'calendar_today',
      EN_ATTENTE: 'schedule',
      EN_COURS: 'local_shipping',
      LIVREE: 'check_circle',
      RETOUR: 'assignment_return',
      RETOUR_PARTIEL: 'undo',
      RETOURNEE: 'task_alt',
      ANNULEE: 'cancel'
    };
    return icons[statut] || 'inventory_2';
  }

  getIndicateurTemporel(livraison: LivraisonResponseDto): IndicateurTemporel | null {
    if (
      livraison.statutLivraison === 'LIVREE' ||
      livraison.statutLivraison === 'RETOURNEE' ||
      livraison.statutLivraison === 'ANNULEE'
    ) {
      return null;
    }

    const target = this.parseDate(livraison.dateLivraison);
    if (!target) return null;

    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const targetDay = new Date(target.getFullYear(), target.getMonth(), target.getDate());
    const diffDays = Math.round(
      (targetDay.getTime() - today.getTime()) / (1000 * 60 * 60 * 24)
    );

    if (diffDays < 0) {
      return {
        label: `Retard (${Math.abs(diffDays)} j)`,
        cssClass: 'time-danger'
      };
    }
    if (diffDays === 0) {
      return { label: "Aujourd'hui", cssClass: 'time-today' };
    }
    if (diffDays === 1) {
      return { label: 'Demain', cssClass: 'time-soon' };
    }
    if (diffDays <= 7) {
      return { label: `Dans ${diffDays} j`, cssClass: 'time-upcoming' };
    }
    return null;
  }

  getNomCompletClient(livraison: LivraisonResponseDto): string {
    const full = `${livraison.prenomClient || ''} ${livraison.nomClient || ''}`.trim();
    return full || 'Client';
  }

  getInitialesClient(livraison: LivraisonResponseDto): string {
    const p = (livraison.prenomClient || '').trim().charAt(0);
    const n = (livraison.nomClient || '').trim().charAt(0);
    return (p + n).toUpperCase() || 'CL';
  }

  getTelephoneClient(livraison: LivraisonResponseDto): string {
    if (livraison.telephoneClient === null || livraison.telephoneClient === undefined) {
      return '';
    }
    return String(livraison.telephoneClient).trim();
  }

  getNbArticles(livraison: LivraisonResponseDto): number {
    if (livraison.nombreTotalArticles && livraison.nombreTotalArticles > 0) {
      return livraison.nombreTotalArticles;
    }
    return (livraison.lignesReservation || []).reduce(
      (sum, l) => sum + (l.quantite || 0),
      0
    );
  }

  getApercuProduits(livraison: LivraisonResponseDto): string {
    const lignes = livraison.lignesReservation || [];
    if (lignes.length === 0) return 'Aucun article détaillé';
    const noms = lignes.slice(0, 2).map((l) => `${l.quantite}× ${l.nomProduit}`);
    return lignes.length > 2 ? `${noms.join(', ')} +${lignes.length - 2}` : noms.join(', ');
  }

  getInstancesApercu(livraison: LivraisonResponseDto): string[] {
    const series: string[] = [];
    for (const ligne of livraison.lignesReservation || []) {
      if (ligne.instancesReservees?.length) {
        series.push(...ligne.instancesReservees);
      }
    }
    return series;
  }

  estMoi(idEmploye: number): boolean {
    return this.currentUser()?.idUtilisateur === idEmploye;
  }

  formatDate(raw?: unknown): string {
    const date = this.parseDate(raw);
    if (!date) return '—';
    return date.toLocaleDateString('fr-FR', {
      day: '2-digit',
      month: 'short',
      year: 'numeric'
    });
  }

  formatDateCourte(raw?: unknown): string {
    const date = this.parseDate(raw);
    if (!date) return '—';
    return date.toLocaleDateString('fr-FR', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric'
    });
  }

  formatHeure(heureStr?: string): string {
    if (!heureStr) return '--:--';
    return String(heureStr).substring(0, 5);
  }

  private getTodayIso(): string {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    const d = String(now.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  private parseDate(raw: unknown): Date | null {
    if (!raw) return null;
    if (raw instanceof Date) return Number.isNaN(raw.getTime()) ? null : raw;
    if (Array.isArray(raw) && raw.length >= 3) {
      const [y, m, d, h = 0, min = 0, s = 0] = raw;
      const dt = new Date(
        Number(y),
        Number(m) - 1,
        Number(d),
        Number(h),
        Number(min),
        Number(s)
      );
      return Number.isNaN(dt.getTime()) ? null : dt;
    }
    const str = String(raw).trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(str)) {
      const [y, m, d] = str.split('-').map(Number);
      return new Date(y, m - 1, d);
    }
    const dt = new Date(str);
    return Number.isNaN(dt.getTime()) ? null : dt;
  }

  private normaliserTexte(valeur: string): string {
    return (valeur || '')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '');
  }
}
