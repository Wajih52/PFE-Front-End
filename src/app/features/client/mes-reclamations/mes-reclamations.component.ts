// src/app/features/client/mes-reclamations/mes-reclamations.component.ts
import {
  Component,
  DestroyRef,
  HostListener,
  OnInit,
  computed,
  inject,
  signal
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router, RouterModule } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ToastrService } from 'ngx-toastr';
import { ReclamationService } from '../../../services/reclamation.service';
import { RealtimeSyncService } from '../../../core/services/realtime-sync.service';
import { OnboardingTourService } from '../../../services/onboarding-tour.service';
import { StorageService } from '../../../core/services/storage.service';
import { AuthService } from '../../../core/services/auth.service';
import { ReclamationResponse } from '../../../core/models/reclamation.model';
import {
  StatutReclamation,
  TypeReclamation,
  PrioriteReclamation,
  StatutReclamationLabels,
  TypeReclamationLabels,
  PrioriteReclamationLabels
} from '../../../core/models/reclamation.enums';
import { variables } from '../../../core/environement/variables';

export type ReclamationTheme = 'client' | 'employe' | 'admin';

type TriReclamation =
  | 'date-desc'
  | 'date-asc'
  | 'priorite-desc'
  | 'statut-asc'
  | 'type-asc'
  | 'reservation-desc';

type FiltreRapide = 'TOUS' | 'AVEC_REPONSE' | 'PRIORITAIRES' | 'AVEC_PHOTO';

@Component({
  selector: 'app-mes-reclamations',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterModule],
  templateUrl: './mes-reclamations.component.html',
  styleUrl: './mes-reclamations.component.scss'
})
export class MesReclamationsComponent implements OnInit {
  private reclamationService = inject(ReclamationService);
  private router = inject(Router);
  private toastr = inject(ToastrService);
  private destroyRef = inject(DestroyRef);
  private onboardingTour = inject(OnboardingTourService);
  private storage = inject(StorageService);
  private authService = inject(AuthService);
  readonly realtimeSync = inject(RealtimeSyncService);

  // Utilisateur courant (pré-chargé pour éviter tout flash de thème)
  currentUser = signal<any>(this.storage.getUser());

  // Données
  reclamations = signal<ReclamationResponse[]>([]);
  isLoading = signal<boolean>(true);
  isRefreshing = signal<boolean>(false);
  error = signal<string | null>(null);

  // Filtres et recherche
  filtreStatut = signal<StatutReclamation | 'TOUS'>('TOUS');
  filtreType = signal<TypeReclamation | 'TOUS'>('TOUS');
  filtreRapide = signal<FiltreRapide>('TOUS');
  filtreRecherche = signal<string>('');

  // Tri et mode d'affichage
  triSelectionne = signal<TriReclamation>('date-desc');
  modeAffichage = signal<'cartes' | 'tableau'>('cartes');

  // Modale de détails & Lightbox
  showModalDetails = signal<boolean>(false);
  reclamationDetails = signal<ReclamationResponse | null>(null);
  lightboxUrl = signal<string | null>(null);
  imageEnErreur = signal<boolean>(false);

  // Feedback copie code
  copiedCode = signal<string | null>(null);
  private copyTimeout: ReturnType<typeof setTimeout> | null = null;

  // Guide interactif
  afficherPulseGuide = signal<boolean>(false);
  private guideDejaTente = false;

  // Enums et labels exposés au template
  readonly StatutReclamation = StatutReclamation;
  readonly TypeReclamation = TypeReclamation;
  readonly PrioriteReclamation = PrioriteReclamation;
  readonly statutLabels = StatutReclamationLabels;
  readonly typeLabels = TypeReclamationLabels;
  readonly prioriteLabels = PrioriteReclamationLabels;

  readonly listeTypes: TypeReclamation[] = [
    TypeReclamation.PRODUIT_ENDOMMAGE,
    TypeReclamation.QUANTITE_MANQUANTE,
    TypeReclamation.RETARD_LIVRAISON,
    TypeReclamation.QUALITE_SERVICE,
    TypeReclamation.PRODUIT_NON_CONFORME,
    TypeReclamation.PROBLEME_RETOUR,
    TypeReclamation.FACTURATION,
    TypeReclamation.AUTRE
  ];

  // ========== THÈME DYNAMIQUE SELON LE RÔLE ==========

  get normalizedRoles(): string[] {
    const rawRoles: any[] = this.currentUser()?.roles || [];
    return rawRoles
      .map((r: any) => {
        const name = typeof r === 'string' ? r : (r?.nom || r?.name || r?.authority || '');
        return String(name).toUpperCase().replace(/^ROLE_/, '').trim();
      })
      .filter(Boolean);
  }

  get isManagerOrAdmin(): boolean {
    return this.normalizedRoles.includes('ADMIN') || this.normalizedRoles.includes('MANAGER');
  }

  get isClient(): boolean {
    return this.normalizedRoles.includes('CLIENT');
  }

  get isEmploye(): boolean {
    return this.normalizedRoles.includes('EMPLOYE') && !this.isManagerOrAdmin && !this.isClient;
  }

  get theme(): ReclamationTheme {
    if (this.isManagerOrAdmin) return 'admin';
    if (this.isEmploye) return 'employe';
    return 'client';
  }

  get themeClass(): string {
    return `theme-${this.theme}`;
  }

  get spaceLabel(): string {
    if (this.theme === 'admin') {
      return this.normalizedRoles.includes('ADMIN') ? 'Administration' : 'Espace Manager';
    }
    if (this.theme === 'employe') return 'Espace Employé';
    return 'Support';
  }

  get spaceIcon(): string {
    if (this.theme === 'admin') {
      return this.normalizedRoles.includes('ADMIN') ? 'shield_person' : 'supervisor_account';
    }
    if (this.theme === 'employe') return 'badge';
    return 'diamond';
  }

  get subtitleText(): string {
    if (this.theme === 'client') {
      return 'Suivez en temps réel l’avancement de vos demandes et consultez les réponses officielles de notre équipe';
    }
    return 'Suivez vos signalements internes transmis à l’administration et leurs résolutions';
  }

  // ========== STATISTIQUES KPI & COMPTEURS RAPIDES ==========

  totalReclamations = computed(() => this.reclamations().length);

  nombreEnAttente = computed(() =>
    this.reclamations().filter(r => r.statutReclamation === StatutReclamation.EN_ATTENTE).length
  );

  nombreEnCours = computed(() =>
    this.reclamations().filter(r => r.statutReclamation === StatutReclamation.EN_COURS).length
  );

  nombreResolues = computed(() =>
    this.reclamations().filter(r => r.statutReclamation === StatutReclamation.RESOLU).length
  );

  nombreAvecReponse = computed(() =>
    this.reclamations().filter(r => !!(r.reponse && r.reponse.trim())).length
  );

  nombrePrioritaires = computed(() =>
    this.reclamations().filter(
      r =>
        r.prioriteReclamation === PrioriteReclamation.URGENTE ||
        r.prioriteReclamation === PrioriteReclamation.HAUTE
    ).length
  );

  nombreAvecPhoto = computed(() =>
    this.reclamations().filter(r => !!(r.pieceJointe && r.pieceJointe.trim())).length
  );

  aDesFiltresActifs = computed(() =>
    this.filtreStatut() !== 'TOUS' ||
    this.filtreType() !== 'TOUS' ||
    this.filtreRapide() !== 'TOUS' ||
    this.filtreRecherche().trim().length > 0
  );

  // Liste filtrée et triée
  reclamationsFiltrees = computed(() => {
    let liste = [...this.reclamations()];

    // 1. Filtre par statut
    const statut = this.filtreStatut();
    if (statut !== 'TOUS') {
      liste = liste.filter(r => r.statutReclamation === statut);
    }

    // 2. Filtre par type
    const type = this.filtreType();
    if (type !== 'TOUS') {
      liste = liste.filter(r => r.typeReclamation === type);
    }

    // 3. Filtre rapide (chips)
    const rapide = this.filtreRapide();
    if (rapide === 'AVEC_REPONSE') {
      liste = liste.filter(r => !!(r.reponse && r.reponse.trim()));
    } else if (rapide === 'PRIORITAIRES') {
      liste = liste.filter(
        r =>
          r.prioriteReclamation === PrioriteReclamation.URGENTE ||
          r.prioriteReclamation === PrioriteReclamation.HAUTE
      );
    } else if (rapide === 'AVEC_PHOTO') {
      liste = liste.filter(r => !!(r.pieceJointe && r.pieceJointe.trim()));
    }

    // 4. Recherche textuelle (insensible aux accents)
    const terme = this.normaliserTexte(this.filtreRecherche());
    if (terme) {
      liste = liste.filter(r =>
        this.normaliserTexte(r.codeReclamation).includes(terme) ||
        this.normaliserTexte(r.objet).includes(terme) ||
        this.normaliserTexte(r.descriptionReclamation).includes(terme) ||
        this.normaliserTexte(r.codeReservation).includes(terme) ||
        this.normaliserTexte(this.getTypeLabel(r.typeReclamation)).includes(terme)
      );
    }

    // 5. Tri
    const tri = this.triSelectionne();
    const prioriteOrdre: Record<PrioriteReclamation, number> = {
      [PrioriteReclamation.BASSE]: 1,
      [PrioriteReclamation.MOYENNE]: 2,
      [PrioriteReclamation.HAUTE]: 3,
      [PrioriteReclamation.URGENTE]: 4
    };

    liste.sort((a, b) => {
      switch (tri) {
        case 'date-desc':
          return this.parseTimestamp(b.dateReclamation) - this.parseTimestamp(a.dateReclamation);
        case 'date-asc':
          return this.parseTimestamp(a.dateReclamation) - this.parseTimestamp(b.dateReclamation);
        case 'priorite-desc': {
          const diffPrio = (prioriteOrdre[b.prioriteReclamation] || 0) - (prioriteOrdre[a.prioriteReclamation] || 0);
          return diffPrio !== 0
            ? diffPrio
            : this.parseTimestamp(b.dateReclamation) - this.parseTimestamp(a.dateReclamation);
        }
        case 'statut-asc':
          return this.getStatutLabel(a.statutReclamation).localeCompare(
            this.getStatutLabel(b.statutReclamation),
            'fr'
          );
        case 'type-asc':
          return this.getTypeLabel(a.typeReclamation).localeCompare(
            this.getTypeLabel(b.typeReclamation),
            'fr'
          );
        case 'reservation-desc':
          return (b.codeReservation || '').localeCompare(a.codeReservation || '');
        default:
          return 0;
      }
    });

    return liste;
  });

  ngOnInit(): void {
    this.authService.currentUser$
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(user => {
        if (user) {
          this.currentUser.set(user);
        }
      });

    this.destroyRef.onDestroy(() => {
      if (this.copyTimeout) {
        clearTimeout(this.copyTimeout);
      }
    });

    this.afficherPulseGuide.set(!this.onboardingTour.aDejaVuGuideReclamations());
    this.loadReclamations();

    this.realtimeSync
      .onModuleUpdate('RECLAMATION')
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(event => {
        this.loadReclamations(true);
        if (event.action === 'RECLAMATION_TRAITEE' && event.message) {
          this.toastr.info(event.message, 'Réclamation mise à jour');
        }
      });
  }

  @HostListener('document:keydown.escape')
  onEscapePress(): void {
    if (this.lightboxUrl()) {
      this.closeLightbox();
      return;
    }
    if (this.showModalDetails()) {
      this.fermerModalDetails();
    }
  }

  loadReclamations(silent: boolean = false, manualRefresh: boolean = false): void {
    if (manualRefresh) {
      this.isRefreshing.set(true);
    } else if (!silent) {
      this.isLoading.set(true);
    }
    this.error.set(null);

    this.reclamationService.getMesReclamations().subscribe({
      next: data => {
        const liste = data || [];
        this.reclamations.set(liste);
        this.isLoading.set(false);
        this.isRefreshing.set(false);

        if (!silent && !manualRefresh) {
          this.declencherGuideSiPremierUsage(liste.length > 0);
        }

        // Synchroniser la modale ouverte (mise à jour ou suppression)
        const ouverte = this.reclamationDetails();
        if (ouverte) {
          const maj = liste.find(r => r.idReclamation === ouverte.idReclamation);
          if (maj) {
            this.reclamationDetails.set(maj);
          } else {
            this.fermerModalDetails();
            this.toastr.info('Cette réclamation a été retirée de la liste.', 'Information');
          }
        }
      },
      error: err => {
        console.error('Erreur lors du chargement des réclamations:', err);
        this.isRefreshing.set(false);
        if (!silent || manualRefresh) {
          if (manualRefresh) {
            this.toastr.error('Impossible d’actualiser vos réclamations.', 'Erreur');
          } else {
            this.error.set('Impossible de charger vos réclamations. Veuillez réessayer.');
            this.isLoading.set(false);
          }
        }
      }
    });
  }

  nouvelleReclamation(): void {
    this.router.navigate(['/reclamations/nouvelle-reclamation']);
  }

  filtrerParKpi(statut: StatutReclamation | 'TOUS'): void {
    if (this.filtreStatut() === statut && statut !== 'TOUS') {
      this.filtreStatut.set('TOUS');
    } else {
      this.filtreStatut.set(statut);
    }
  }

  toggleFiltreRapide(filtre: FiltreRapide): void {
    if (filtre === 'TOUS' || this.filtreRapide() === filtre) {
      this.filtreRapide.set('TOUS');
    } else {
      this.filtreRapide.set(filtre);
    }
  }

  reinitialiserFiltres(): void {
    this.filtreStatut.set('TOUS');
    this.filtreType.set('TOUS');
    this.filtreRapide.set('TOUS');
    this.filtreRecherche.set('');
    this.triSelectionne.set('date-desc');
  }

  changerModeAffichage(mode: 'cartes' | 'tableau'): void {
    this.modeAffichage.set(mode);
  }

  ouvrirModalDetails(reclamation: ReclamationResponse): void {
    this.imageEnErreur.set(false);
    this.reclamationDetails.set(reclamation);
    this.showModalDetails.set(true);
  }

  fermerModalDetails(): void {
    this.showModalDetails.set(false);
    this.reclamationDetails.set(null);
    this.lightboxUrl.set(null);
    this.imageEnErreur.set(false);
  }

  openLightbox(path?: string): void {
    const url = this.getPieceJointeUrl(path);
    if (!url || this.imageEnErreur()) return;
    this.lightboxUrl.set(url);
  }

  closeLightbox(): void {
    this.lightboxUrl.set(null);
  }

  onImageError(): void {
    this.imageEnErreur.set(true);
  }

  copierCodeReclamation(code: string, event?: Event): void {
    event?.stopPropagation();
    if (!navigator?.clipboard) {
      this.toastr.warning('La copie automatique n’est pas disponible sur ce navigateur.', 'Copie');
      return;
    }

    navigator.clipboard
      .writeText(code)
      .then(() => {
        this.copiedCode.set(code);
        this.toastr.success(`Code ${code} copié dans le presse-papiers`, 'Copié');
        if (this.copyTimeout) {
          clearTimeout(this.copyTimeout);
        }
        this.copyTimeout = setTimeout(() => {
          this.copiedCode.set(null);
        }, 1800);
      })
      .catch(() => {
        this.toastr.error('Impossible de copier le code de réclamation.', 'Erreur');
      });
  }

  /**
   * Route sécurisée selon le rôle (évite /access-denied pour Manager / Employé)
   */
  getReservationLink(idReservation?: number): (string | number)[] | null {
    if (!idReservation) return null;
    if (this.isClient) {
      return ['/client/reservation-details', idReservation];
    }
    if (this.isManagerOrAdmin) {
      return ['/admin/reservation-details', idReservation];
    }
    return null;
  }

  // ========== HELPERS DE FORMATAGE & PRÉSENTATION ==========

  formatDate(dateString?: string): string {
    if (!dateString) return '—';
    const d = new Date(dateString);
    if (isNaN(d.getTime())) return '—';
    return d.toLocaleDateString('fr-FR', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    });
  }

  getTempsRelatif(dateString?: string): string {
    if (!dateString) return '';
    const date = new Date(dateString);
    if (isNaN(date.getTime())) return '';
    const diffMs = Date.now() - date.getTime();
    if (diffMs < 0) return '';
    const diffMin = Math.floor(diffMs / 60000);
    const diffH = Math.floor(diffMs / 3600000);
    const diffJ = Math.floor(diffMs / 86400000);

    if (diffMin < 1) return 'À l’instant';
    if (diffMin < 60) return `Il y a ${diffMin} min`;
    if (diffH < 24) return `Il y a ${diffH}h`;
    if (diffJ < 7) return `Il y a ${diffJ}j`;
    if (diffJ < 30) return `Il y a ${Math.floor(diffJ / 7)} sem.`;
    return `Il y a ${Math.floor(diffJ / 30)} mois`;
  }

  getStatutLabel(statut: StatutReclamation): string {
    return this.statutLabels[statut] || statut;
  }

  getTypeLabel(type: TypeReclamation): string {
    return this.typeLabels[type] || type;
  }

  getPrioriteLabel(priorite: PrioriteReclamation): string {
    return this.prioriteLabels[priorite] || priorite;
  }

  getStatutClass(statut: StatutReclamation): string {
    const classes: Record<StatutReclamation, string> = {
      [StatutReclamation.EN_ATTENTE]: 'status-warning',
      [StatutReclamation.EN_COURS]: 'status-info',
      [StatutReclamation.RESOLU]: 'status-success',
      [StatutReclamation.REJETE]: 'status-danger',
      [StatutReclamation.FERME]: 'status-secondary'
    };
    return classes[statut] || 'status-secondary';
  }

  getStatutIcon(statut: StatutReclamation): string {
    const icons: Record<StatutReclamation, string> = {
      [StatutReclamation.EN_ATTENTE]: 'hourglass_top',
      [StatutReclamation.EN_COURS]: 'autorenew',
      [StatutReclamation.RESOLU]: 'task_alt',
      [StatutReclamation.REJETE]: 'cancel',
      [StatutReclamation.FERME]: 'lock'
    };
    return icons[statut] || 'info';
  }

  getPrioriteClass(priorite: PrioriteReclamation): string {
    const classes: Record<PrioriteReclamation, string> = {
      [PrioriteReclamation.BASSE]: 'prio-basse',
      [PrioriteReclamation.MOYENNE]: 'prio-moyenne',
      [PrioriteReclamation.HAUTE]: 'prio-haute',
      [PrioriteReclamation.URGENTE]: 'prio-urgente'
    };
    return classes[priorite] || 'prio-basse';
  }

  getTypeIcon(type: TypeReclamation): string {
    const icons: Record<TypeReclamation, string> = {
      [TypeReclamation.PRODUIT_ENDOMMAGE]: 'build',
      [TypeReclamation.QUANTITE_MANQUANTE]: 'package_2',
      [TypeReclamation.RETARD_LIVRAISON]: 'schedule',
      [TypeReclamation.QUALITE_SERVICE]: 'star_half',
      [TypeReclamation.PRODUIT_NON_CONFORME]: 'error',
      [TypeReclamation.PROBLEME_RETOUR]: 'assignment_return',
      [TypeReclamation.FACTURATION]: 'payments',
      [TypeReclamation.AUTRE]: 'chat_bubble'
    };
    return icons[type] || 'label';
  }

  getEtapeAvancement(statut: StatutReclamation): number {
    switch (statut) {
      case StatutReclamation.EN_ATTENTE:
        return 1;
      case StatutReclamation.EN_COURS:
        return 2;
      case StatutReclamation.RESOLU:
      case StatutReclamation.REJETE:
      case StatutReclamation.FERME:
        return 3;
      default:
        return 1;
    }
  }

  getLibelleEtapeFinale(statut: StatutReclamation): string {
    if (statut === StatutReclamation.REJETE) return 'Rejetée';
    if (statut === StatutReclamation.FERME) return 'Clôturée';
    return 'Résolue';
  }

  getIconeEtapeFinale(statut: StatutReclamation): string {
    if (statut === StatutReclamation.REJETE) return 'close';
    if (statut === StatutReclamation.FERME) return 'lock';
    return 'check';
  }

  getPieceJointeUrl(path?: string): string {
    if (!path) return '';
    if (path.startsWith('http') || path.startsWith('data:')) return path;
    return `${variables.apiImg}${path.startsWith('/') ? '' : '/'}${path}`;
  }

  relancerGuide(): void {
    this.afficherPulseGuide.set(false);
    this.onboardingTour.lancerGuideReclamations(true);
  }

  private declencherGuideSiPremierUsage(aDesReclamations: boolean): void {
    if (!this.guideDejaTente && aDesReclamations) {
      this.guideDejaTente = true;
      setTimeout(() => {
        this.onboardingTour.lancerGuideReclamations(false);
        this.afficherPulseGuide.set(false);
      }, 450);
    }
  }

  private parseTimestamp(dateString?: string): number {
    if (!dateString) return 0;
    const t = new Date(dateString).getTime();
    return isNaN(t) ? 0 : t;
  }

  private normaliserTexte(valeur?: string): string {
    return (valeur || '')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .trim();
  }
}
