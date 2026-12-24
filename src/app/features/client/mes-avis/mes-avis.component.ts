import {
  Component,
  DestroyRef,
  HostListener,
  OnInit,
  PLATFORM_ID,
  computed,
  inject,
  signal
} from '@angular/core';
import { CommonModule, isPlatformBrowser } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { finalize } from 'rxjs/operators';
import { AvisService } from '../../../services/avis.service';
import { AvisResponseDto, StatutAvis } from '../../../core/models/avis.model';
import { RealtimeSyncService } from '../../../core/services/realtime-sync.service';
import { ConfirmationService } from '../../../core/services/confirmation.service';
import { NotificationService } from '../../../services/notification.service';

export type FiltreStatutAvis = 'TOUS' | StatutAvis;
export type ModeAffichageAvis = 'cartes' | 'tableau';
export type TriAvisOption =
  | 'date-desc'
  | 'date-asc'
  | 'note-desc'
  | 'note-asc'
  | 'produit-asc'
  | 'statut-asc';

interface EtoileRepartition {
  etoile: number;
  nombre: number;
  pourcentage: number;
}

const VIEW_MODE_STORAGE_KEY = 'eh_client_avis_view';

@Component({
  selector: 'app-mes-avis',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink],
  templateUrl: './mes-avis.component.html',
  styleUrl: './mes-avis.component.scss'
})
export class MesAvisComponent implements OnInit {
  private avisService = inject(AvisService);
  private router = inject(Router);
  private confirmationService = inject(ConfirmationService);
  private notificationService = inject(NotificationService);
  private destroyRef = inject(DestroyRef);
  private platformId = inject(PLATFORM_ID);
  readonly realtimeSync = inject(RealtimeSyncService);

  private readonly isBrowser = isPlatformBrowser(this.platformId);

  // Données & états réseau
  avisList = signal<AvisResponseDto[]>([]);
  loading = signal<boolean>(true);
  isRefreshing = signal<boolean>(false);
  errorMessage = signal<string>('');
  actionEnCoursId = signal<number | null>(null);

  // Filtres, tri & mode d'affichage
  filtreStatut = signal<FiltreStatutAvis>('TOUS');
  filtreNote = signal<number | null>(null);
  filtreRecherche = signal<string>('');
  triSelectionne = signal<TriAvisOption>('date-desc');
  modeAffichage = signal<ModeAffichageAvis>(this.lireModeAffichage());

  // Modale de détail
  avisSelectionne = signal<AvisResponseDto | null>(null);

  readonly StatutAvis = StatutAvis;
  readonly etoilesAsc = [1, 2, 3, 4, 5];

  // ========== KPI & SYNTHÈSE DES NOTES ==========

  totalAvis = computed(() => this.avisList().length);

  nombreEnAttente = computed(() =>
    this.avisList().filter(a => a.statut === StatutAvis.EN_ATTENTE).length
  );

  nombreApprouves = computed(() =>
    this.avisList().filter(a => a.statut === StatutAvis.APPROUVE).length
  );

  nombreRejetes = computed(() =>
    this.avisList().filter(a => a.statut === StatutAvis.REJETE).length
  );

  nombreSignales = computed(() =>
    this.avisList().filter(a => a.statut === StatutAvis.SIGNALE).length
  );

  moyenneNotes = computed(() => {
    const list = this.avisList();
    if (list.length === 0) return 0;
    const somme = list.reduce((acc, a) => acc + (a.note || 0), 0);
    return somme / list.length;
  });

  repartitionNotes = computed<EtoileRepartition[]>(() => {
    const list = this.avisList();
    const total = list.length;
    return [5, 4, 3, 2, 1].map(etoile => {
      const nombre = list.filter(a => a.note === etoile).length;
      const pourcentage = total > 0 ? Math.round((nombre * 100) / total) : 0;
      return { etoile, nombre, pourcentage };
    });
  });

  aDesFiltresActifs = computed(() =>
    this.filtreStatut() !== 'TOUS' ||
    this.filtreNote() !== null ||
    this.filtreRecherche().trim().length > 0
  );

  // ========== LISTE FILTRÉE ET TRIÉE ==========

  avisFiltres = computed<AvisResponseDto[]>(() => {
    let liste = [...this.avisList()];

    // 1. Filtre par statut
    const statut = this.filtreStatut();
    if (statut !== 'TOUS') {
      liste = liste.filter(a => a.statut === statut);
    }

    // 2. Filtre par note
    const note = this.filtreNote();
    if (note !== null) {
      liste = liste.filter(a => a.note === note);
    }

    // 3. Recherche textuelle (insensible aux accents)
    const terme = this.normaliserTexte(this.filtreRecherche());
    if (terme) {
      liste = liste.filter(a =>
        this.normaliserTexte(a.nomProduit).includes(terme) ||
        this.normaliserTexte(a.codeProduit).includes(terme) ||
        this.normaliserTexte(a.commentaire).includes(terme) ||
        this.normaliserTexte(a.numeroReservation).includes(terme) ||
        this.normaliserTexte(a.commentaireModeration).includes(terme)
      );
    }

    // 4. Tri
    const tri = this.triSelectionne();
    const ordreStatut: Record<StatutAvis, number> = {
      [StatutAvis.EN_ATTENTE]: 1,
      [StatutAvis.SIGNALE]: 2,
      [StatutAvis.REJETE]: 3,
      [StatutAvis.APPROUVE]: 4
    };

    liste.sort((a, b) => {
      switch (tri) {
        case 'date-desc':
          return this.parseTimestamp(b.dateAvis) - this.parseTimestamp(a.dateAvis);
        case 'date-asc':
          return this.parseTimestamp(a.dateAvis) - this.parseTimestamp(b.dateAvis);
        case 'note-desc':
          return (
            b.note - a.note ||
            this.parseTimestamp(b.dateAvis) - this.parseTimestamp(a.dateAvis)
          );
        case 'note-asc':
          return (
            a.note - b.note ||
            this.parseTimestamp(b.dateAvis) - this.parseTimestamp(a.dateAvis)
          );
        case 'produit-asc':
          return (a.nomProduit || '').localeCompare(b.nomProduit || '', 'fr');
        case 'statut-asc':
          return (
            (ordreStatut[a.statut] || 99) - (ordreStatut[b.statut] || 99) ||
            this.parseTimestamp(b.dateAvis) - this.parseTimestamp(a.dateAvis)
          );
        default:
          return 0;
      }
    });

    return liste;
  });

  // ========== CYCLE DE VIE ==========

  ngOnInit(): void {
    this.loadMesAvis(false, false);

    // Rechargement silencieux lors d'une mise à jour WebSocket du module AVIS
    this.realtimeSync
      .onModuleUpdate('AVIS')
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => {
        this.loadMesAvis(true, false);
      });
  }

  @HostListener('document:keydown.escape')
  onEscapePress(): void {
    if (this.avisSelectionne()) {
      this.fermerDetail();
    }
  }

  loadMesAvis(silent: boolean = false, manualRefresh: boolean = false): void {
    if (manualRefresh) {
      this.isRefreshing.set(true);
    } else if (!silent) {
      this.loading.set(true);
    }

    if (!silent || manualRefresh) {
      this.errorMessage.set('');
    }

    this.avisService
      .getMesAvis()
      .pipe(
        takeUntilDestroyed(this.destroyRef),
        finalize(() => {
          this.loading.set(false);
          this.isRefreshing.set(false);
        })
      )
      .subscribe({
        next: avis => {
          const liste = avis || [];
          this.avisList.set(liste);
          this.synchroniserModalOuverte(liste);
        },
        error: () => {
          if (manualRefresh) {
            this.notificationService.error('Impossible d’actualiser vos avis pour le moment.');
          } else if (!silent) {
            this.errorMessage.set('Erreur lors du chargement de vos avis. Veuillez réessayer.');
          }
        }
      });
  }

  // ========== FILTRES, TRI & VUE ==========

  filtrerParStatut(statut: FiltreStatutAvis): void {
    if (statut !== 'TOUS' && this.filtreStatut() === statut) {
      this.filtreStatut.set('TOUS');
    } else {
      this.filtreStatut.set(statut);
    }
  }

  onFiltreStatutChange(statut: FiltreStatutAvis): void {
    this.filtreStatut.set(statut);
  }

  toggleFiltreNote(etoile: number): void {
    this.filtreNote.set(this.filtreNote() === etoile ? null : etoile);
  }

  reinitialiserFiltres(): void {
    this.filtreStatut.set('TOUS');
    this.filtreNote.set(null);
    this.filtreRecherche.set('');
    this.triSelectionne.set('date-desc');
  }

  changerModeAffichage(mode: ModeAffichageAvis): void {
    this.modeAffichage.set(mode);
    if (this.isBrowser) {
      try {
        localStorage.setItem(VIEW_MODE_STORAGE_KEY, mode);
      } catch {
        // Ignore les restrictions de stockage navigateur
      }
    }
  }

  // ========== MODALE & ACTIONS ==========

  ouvrirDetail(avis: AvisResponseDto): void {
    this.avisSelectionne.set(avis);
  }

  fermerDetail(): void {
    this.avisSelectionne.set(null);
  }

  modifierAvis(avis: AvisResponseDto, event?: Event): void {
    event?.stopPropagation();
    if (!avis.peutEtreModifie) return;
    void this.router.navigate(['/client/avis/modifier', avis.idAvis]);
  }

  async supprimerAvis(avis: AvisResponseDto, event?: Event): Promise<void> {
    event?.stopPropagation();
    if (this.actionEnCoursId() !== null || avis.peutEtreSupprime === false) return;

    const nomProduitSafe = this.escapeHtml(avis.nomProduit || 'ce produit');
    const confirmed = await this.confirmationService.confirm({
      title: 'Supprimer mon avis',
      message: `Êtes-vous sûr de vouloir supprimer votre avis sur <strong>${nomProduitSafe}</strong> ?`,
      confirmText: 'Supprimer',
      cancelText: 'Annuler',
      type: 'danger'
    });

    if (!confirmed) return;

    this.actionEnCoursId.set(avis.idAvis);
    this.avisService
      .supprimerAvis(avis.idAvis)
      .pipe(
        takeUntilDestroyed(this.destroyRef),
        finalize(() => this.actionEnCoursId.set(null))
      )
      .subscribe({
        next: () => {
          this.avisList.update(list => list.filter(a => a.idAvis !== avis.idAvis));
          if (this.avisSelectionne()?.idAvis === avis.idAvis) {
            this.fermerDetail();
          }
          this.notificationService.success('Votre avis a été supprimé.');
        },
        error: () => {
          this.notificationService.error('Erreur lors de la suppression de l’avis.');
        }
      });
  }

  // ========== HELPERS DE PRÉSENTATION ==========

  getStatutLabel(statut: StatutAvis): string {
    switch (statut) {
      case StatutAvis.EN_ATTENTE:
        return 'En attente';
      case StatutAvis.APPROUVE:
        return 'Approuvé';
      case StatutAvis.REJETE:
        return 'Rejeté';
      case StatutAvis.SIGNALE:
        return 'Signalé';
      default:
        return statut;
    }
  }

  getStatutClass(statut: StatutAvis): string {
    switch (statut) {
      case StatutAvis.EN_ATTENTE:
        return 'statut-en-attente';
      case StatutAvis.APPROUVE:
        return 'statut-approuve';
      case StatutAvis.REJETE:
        return 'statut-rejete';
      case StatutAvis.SIGNALE:
        return 'statut-signale';
      default:
        return 'statut-default';
    }
  }

  getStatutIcon(statut: StatutAvis): string {
    switch (statut) {
      case StatutAvis.EN_ATTENTE:
        return 'schedule';
      case StatutAvis.APPROUVE:
        return 'verified';
      case StatutAvis.REJETE:
        return 'cancel';
      case StatutAvis.SIGNALE:
        return 'flag';
      default:
        return 'info';
    }
  }

  getStarState(star: number, note: number): 'full' | 'half' | 'empty' {
    if (note >= star - 0.25) return 'full';
    if (note >= star - 0.75) return 'half';
    return 'empty';
  }

  getNoteLabel(note: number): string {
    if (note >= 5) return 'Excellent';
    if (note === 4) return 'Très bien';
    if (note === 3) return 'Correct';
    if (note === 2) return 'Décevant';
    return 'Insatisfaisant';
  }

  getProduitInitiales(nomProduit?: string): string {
    if (!nomProduit) return 'EH';
    const mots = nomProduit
      .trim()
      .split(/\s+/)
      .filter(Boolean);
    if (mots.length >= 2) {
      return `${mots[0][0]}${mots[1][0]}`.toUpperCase();
    }
    return nomProduit.slice(0, 2).toUpperCase();
  }

  getModerationTitle(statut: StatutAvis): string {
    switch (statut) {
      case StatutAvis.REJETE:
        return 'Motif du rejet';
      case StatutAvis.APPROUVE:
        return 'Note de l\'équipe ELEGANT HIVE';
      case StatutAvis.SIGNALE:
        return 'Suivi de modération';
      default:
        return 'Information de modération';
    }
  }

  getTempsRelatif(dateValue?: Date | string): string {
    const ts = this.parseTimestamp(dateValue);
    if (!ts) return '';
    const diffMs = Date.now() - ts;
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

  // ========== UTILITAIRES PRIVÉS ==========

  private synchroniserModalOuverte(liste: AvisResponseDto[]): void {
    const courant = this.avisSelectionne();
    if (!courant) return;
    const maj = liste.find(a => a.idAvis === courant.idAvis);
    if (maj) {
      this.avisSelectionne.set(maj);
    } else {
      this.fermerDetail();
      this.notificationService.info('Cet avis a été retiré de votre liste.');
    }
  }

  private lireModeAffichage(): ModeAffichageAvis {
    if (!this.isBrowser) return 'cartes';
    try {
      const saved = localStorage.getItem(VIEW_MODE_STORAGE_KEY);
      return saved === 'tableau' ? 'tableau' : 'cartes';
    } catch {
      return 'cartes';
    }
  }

  private parseTimestamp(dateValue?: Date | string | null): number {
    if (!dateValue) return 0;
    const ts = dateValue instanceof Date ? dateValue.getTime() : new Date(dateValue).getTime();
    return Number.isNaN(ts) ? 0 : ts;
  }

  private normaliserTexte(valeur?: string): string {
    return (valeur || '')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .trim();
  }

  private escapeHtml(text: string): string {
    return text
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }
}
