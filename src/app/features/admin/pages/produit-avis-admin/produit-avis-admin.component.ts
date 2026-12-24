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
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { of } from 'rxjs';
import { catchError, finalize } from 'rxjs/operators';

import { AvisService } from '../../../../services/avis.service';
import { ProduitService } from '../../../../services/produit.service';
import { NotificationService } from '../../../../services/notification.service';
import { NotificationPersistantService } from '../../../../services/notification-persistant.service';
import { ConfirmationService } from '../../../../core/services/confirmation.service';
import { RealtimeSyncService } from '../../../../core/services/realtime-sync.service';
import {
  AvisModerationDto,
  AvisResponseDto,
  StatistiquesAvisDto,
  StatutAvis
} from '../../../../core/models/avis.model';
import {
  CategorieLabels,
  ProduitResponse,
  StatutProduit,
  StatutProduitLabels,
  TypeProduit,
  TypeProduitLabels
} from '../../../../core/models';
import { variables } from '../../../../core/environement/variables';

export type FiltreStatut = 'TOUS' | StatutAvis;
export type FiltreVisibilite = 'TOUS' | 'VISIBLE' | 'MASQUE';
export type ModeAffichage = 'cartes' | 'tableau';
export type TriAvis = 'date-desc' | 'date-asc' | 'statut' | 'note-desc' | 'note-asc';

interface EtoileRepartition {
  etoile: number;
  nombre: number;
  pourcentage: number;
}

@Component({
  selector: 'app-produit-avis-admin',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink],
  templateUrl: './produit-avis-admin.component.html',
  styleUrl: './produit-avis-admin.component.scss'
})
export class ProduitAvisAdminComponent implements OnInit {
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private avisService = inject(AvisService);
  private produitService = inject(ProduitService);
  private notificationService = inject(NotificationService);
  private notificationPersist = inject(NotificationPersistantService);
  private confirmationService = inject(ConfirmationService);
  private destroyRef = inject(DestroyRef);
  private platformId = inject(PLATFORM_ID);

  readonly realtimeSync = inject(RealtimeSyncService);
  readonly isBrowser = isPlatformBrowser(this.platformId);

  // Constantes & référentiels template
  readonly StatutAvis = StatutAvis;
  readonly StatutProduit = StatutProduit;
  readonly TypeProduit = TypeProduit;
  readonly CategorieLabels = CategorieLabels;
  readonly TypeProduitLabels = TypeProduitLabels;
  readonly StatutProduitLabels = StatutProduitLabels;
  readonly etoiles = [5, 4, 3, 2, 1];
  readonly etoilesAsc = [1, 2, 3, 4, 5];
  readonly taillePage = 8;

  readonly motifsRapides: string[] = [
    'Avis conforme à la charte',
    'Langage inapproprié',
    'Contenu hors sujet',
    'Information trompeuse ou publicité'
  ];

  // Identifiant & états globaux
  idProduit = 0;
  produit = signal<ProduitResponse | null>(null);
  avisList = signal<AvisResponseDto[]>([]);
  statistiques = signal<StatistiquesAvisDto | null>(null);

  loading = signal<boolean>(true);
  refreshing = signal<boolean>(false);
  errorMessage = signal<string | null>(null);
  imageLoadError = signal<boolean>(false);
  actionEnCoursId = signal<number | null>(null);
  derniereMaj = signal<Date | null>(null);

  // Filtres, recherche, tri, pagination & affichage
  filtreStatut = signal<FiltreStatut>('TOUS');
  filtreVisibilite = signal<FiltreVisibilite>('TOUS');
  filtreNote = signal<number | null>(null);
  recherche = signal<string>('');
  triSelectionne = signal<TriAvis>('date-desc');
  modeAffichage = signal<ModeAffichage>('cartes');
  pageActuelle = signal<number>(1);

  // Modale de lecture / modération rapide
  avisSelectionne = signal<AvisResponseDto | null>(null);

  // Commentaires de modération indexés par idAvis
  commentairesModeration: Record<number, string> = {};

  // =========================================================================
  // COMPTEURS & STATISTIQUES CALCULÉES
  // =========================================================================
  readonly compteurs = computed(() => {
    const list = this.avisList();
    let enAttente = 0;
    let approuves = 0;
    let approuvesVisibles = 0;
    let approuvesMasques = 0;
    let rejetes = 0;
    let signales = 0;

    for (const avis of list) {
      switch (avis.statut) {
        case StatutAvis.EN_ATTENTE:
          enAttente++;
          break;
        case StatutAvis.APPROUVE:
          approuves++;
          if (avis.visible) {
            approuvesVisibles++;
          } else {
            approuvesMasques++;
          }
          break;
        case StatutAvis.REJETE:
          rejetes++;
          break;
        case StatutAvis.SIGNALE:
          signales++;
          break;
      }
    }

    const publies = list.filter(a => a.statut === StatutAvis.APPROUVE && a.visible);
    const positifs = publies.filter(a => a.note >= 4).length;
    const tauxSatisfaction = publies.length > 0 ? (positifs * 100) / publies.length : 0;

    const statsApi = this.statistiques();
    const moyenneCalculee =
      publies.length > 0
        ? publies.reduce((acc, a) => acc + Number(a.note || 0), 0) / publies.length
        : 0;
    const moyenneNotes =
      statsApi && statsApi.nombreAvisApprouves > 0
        ? statsApi.moyenneNotes
        : moyenneCalculee;

    return {
      total: list.length,
      publies: publies.length,
      enAttente,
      approuves,
      approuvesVisibles,
      approuvesMasques,
      rejetes,
      signales,
      moyenneNotes,
      tauxSatisfaction
    };
  });

  readonly repartitionEtoiles = computed<EtoileRepartition[]>(() => {
    const stats = this.statistiques();
    if (stats && stats.nombreAvisApprouves > 0) {
      return this.etoiles.map(etoile => ({
        etoile,
        nombre: this.getNombre(etoile),
        pourcentage: this.getPourcentage(etoile)
      }));
    }

    const publies = this.avisList().filter(
      a => a.statut === StatutAvis.APPROUVE && a.visible
    );
    const total = publies.length;

    return this.etoiles.map(etoile => {
      const nombre = publies.filter(a => a.note === etoile).length;
      const pourcentage = total > 0 ? (nombre * 100) / total : 0;
      return { etoile, nombre, pourcentage };
    });
  });

  readonly nomProduitAffiche = computed<string>(() => {
    const prod = this.produit();
    if (prod?.nomProduit) return prod.nomProduit;
    const stats = this.statistiques();
    if (stats?.nomProduit) return stats.nomProduit;
    const premierAvis = this.avisList()[0];
    if (premierAvis?.nomProduit) return premierAvis.nomProduit;
    return this.idProduit > 0 ? `Produit #${this.idProduit}` : 'Produit';
  });

  readonly aFiltresActifs = computed<boolean>(() => {
    return (
      this.filtreStatut() !== 'TOUS' ||
      this.filtreVisibilite() !== 'TOUS' ||
      this.filtreNote() !== null ||
      this.recherche().trim().length > 0 ||
      this.triSelectionne() !== 'date-desc'
    );
  });

  // =========================================================================
  // FILTRAGE, TRI & PAGINATION
  // =========================================================================
  readonly avisFiltres = computed<AvisResponseDto[]>(() => {
    const statut = this.filtreStatut();
    const visibilite = this.filtreVisibilite();
    const note = this.filtreNote();
    const terme = this.normaliserTexte(this.recherche());
    const tri = this.triSelectionne();

    let resultat = this.avisList().filter(avis => {
      if (statut !== 'TOUS' && avis.statut !== statut) {
        return false;
      }

      if (visibilite === 'VISIBLE' && !avis.visible) {
        return false;
      }
      if (visibilite === 'MASQUE' && avis.visible) {
        return false;
      }

      if (note !== null && Number(avis.note) !== note) {
        return false;
      }

      if (terme) {
        const champs = [
          avis.prenomClient,
          avis.nomClient,
          `${avis.prenomClient} ${avis.nomClient}`,
          avis.emailClient,
          avis.commentaire,
          avis.commentaireModeration,
          avis.numeroReservation
        ];
        const match = champs.some(c => this.normaliserTexte(c).includes(terme));
        if (!match) return false;
      }

      return true;
    });

    const prioriteStatut: Record<StatutAvis, number> = {
      [StatutAvis.SIGNALE]: 0,
      [StatutAvis.EN_ATTENTE]: 1,
      [StatutAvis.REJETE]: 2,
      [StatutAvis.APPROUVE]: 3
    };

    resultat = [...resultat].sort((a, b) => {
      switch (tri) {
        case 'date-asc':
          return this.toTimestamp(a.dateAvis) - this.toTimestamp(b.dateAvis);
        case 'note-desc':
          return Number(b.note) - Number(a.note) || this.toTimestamp(b.dateAvis) - this.toTimestamp(a.dateAvis);
        case 'note-asc':
          return Number(a.note) - Number(b.note) || this.toTimestamp(b.dateAvis) - this.toTimestamp(a.dateAvis);
        case 'statut':
          return (
            (prioriteStatut[a.statut] ?? 9) - (prioriteStatut[b.statut] ?? 9) ||
            this.toTimestamp(b.dateAvis) - this.toTimestamp(a.dateAvis)
          );
        case 'date-desc':
        default:
          return this.toTimestamp(b.dateAvis) - this.toTimestamp(a.dateAvis);
      }
    });

    return resultat;
  });

  readonly totalPages = computed<number>(() => {
    const total = this.avisFiltres().length;
    return total > 0 ? Math.ceil(total / this.taillePage) : 0;
  });

  readonly pageEffective = computed<number>(() => {
    const pages = this.totalPages();
    if (pages === 0) return 1;
    return Math.min(Math.max(1, this.pageActuelle()), pages);
  });

  readonly avisPagines = computed<AvisResponseDto[]>(() => {
    const list = this.avisFiltres();
    if (list.length === 0) return [];
    const debut = (this.pageEffective() - 1) * this.taillePage;
    return list.slice(debut, debut + this.taillePage);
  });

  readonly plageAffichee = computed(() => {
    const total = this.avisFiltres().length;
    if (total === 0) return { debut: 0, fin: 0, total: 0 };
    const debut = (this.pageEffective() - 1) * this.taillePage + 1;
    const fin = Math.min(total, this.pageEffective() * this.taillePage);
    return { debut, fin, total };
  });

  readonly pagesVisibles = computed<(number | '...')[]>(() => {
    const total = this.totalPages();
    const current = this.pageEffective();
    if (total <= 7) {
      return Array.from({ length: total }, (_, i) => i + 1);
    }

    const pages: (number | '...')[] = [1];
    if (current > 3) pages.push('...');

    const start = Math.max(2, current - 1);
    const end = Math.min(total - 1, current + 1);
    for (let p = start; p <= end; p++) {
      pages.push(p);
    }

    if (current < total - 2) pages.push('...');
    pages.push(total);
    return pages;
  });

  // =========================================================================
  // CYCLE DE VIE
  // =========================================================================
  ngOnInit(): void {
    this.route.paramMap
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(params => {
        const rawId = params.get('id');
        const parsedId = rawId ? Number(rawId) : NaN;

        if (!Number.isInteger(parsedId) || parsedId <= 0) {
          this.idProduit = 0;
          this.loading.set(false);
          this.errorMessage.set('Identifiant de produit invalide.');
          return;
        }

        this.idProduit = parsedId;
        this.imageLoadError.set(false);
        this.avisSelectionne.set(null);
        this.reinitialiserFiltres();
        this.chargerTout(false);
      });

    this.realtimeSync
      .onModuleUpdate('AVIS')
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => {
        if (this.idProduit > 0) {
          this.chargerTout(true);
        }
      });
  }

  @HostListener('document:keydown.escape')
  onEscapeKey(): void {
    if (this.avisSelectionne()) {
      this.fermerModal();
    }
  }

  // =========================================================================
  // CHARGEMENT DES DONNÉES
  // =========================================================================
  chargerTout(silent = false): void {
    if (this.idProduit <= 0) return;

    if (silent) {
      this.refreshing.set(true);
    } else {
      this.loading.set(true);
      this.errorMessage.set(null);
    }

    this.chargerProduit();
    this.chargerStatistiques();
    this.chargerAvis(silent);
  }

  chargerProduit(): void {
    if (this.idProduit <= 0) return;

    this.produitService
      .getProduitById(this.idProduit)
      .pipe(
        takeUntilDestroyed(this.destroyRef),
        catchError(() => of(null))
      )
      .subscribe(produit => {
        if (produit) {
          this.produit.set(produit);
          this.imageLoadError.set(false);
        }
      });
  }

  chargerAvis(silent = false): void {
    if (this.idProduit <= 0) return;

    this.avisService
      .getAllAvisByProduit(this.idProduit)
      .pipe(
        takeUntilDestroyed(this.destroyRef),
        catchError(() => {
          if (!silent) {
            this.errorMessage.set(
              'Impossible de charger les évaluations de ce produit. Veuillez réessayer.'
            );
          } else {
            this.notificationService.error('Erreur lors de l\'actualisation des avis.');
          }
          return of(null);
        }),
        finalize(() => {
          this.loading.set(false);
          this.refreshing.set(false);
        })
      )
      .subscribe(avis => {
        if (avis === null) return;

        this.avisList.set(avis);
        this.derniereMaj.set(new Date());

        const selection = this.avisSelectionne();
        if (selection) {
          const maj = avis.find(a => a.idAvis === selection.idAvis) ?? null;
          this.avisSelectionne.set(maj);
        }

        const maxPages = this.totalPages();
        if (maxPages > 0 && this.pageActuelle() > maxPages) {
          this.pageActuelle.set(maxPages);
        }
      });
  }

  chargerStatistiques(): void {
    if (this.idProduit <= 0) return;

    this.avisService
      .getStatistiquesProduit(this.idProduit)
      .pipe(
        takeUntilDestroyed(this.destroyRef),
        catchError(() => of(null))
      )
      .subscribe(stats => {
        if (stats) {
          this.statistiques.set(stats);
        }
      });
  }

  // =========================================================================
  // CONTRÔLE DES FILTRES, TRI & PAGINATION
  // =========================================================================
  filtrerPar(statut: FiltreStatut): void {
    this.filtreStatut.set(statut);
    this.pageActuelle.set(1);
  }

  toggleFiltreNote(etoile: number): void {
    this.filtreNote.set(this.filtreNote() === etoile ? null : etoile);
    this.pageActuelle.set(1);
  }

  changerFiltreNote(valeur: number | string | null | undefined): void {
    if (valeur === null || valeur === undefined || valeur === '' || valeur === 'null') {
      this.filtreNote.set(null);
    } else {
      const n = Number(valeur);
      this.filtreNote.set(Number.isFinite(n) && n >= 1 && n <= 5 ? n : null);
    }
    this.pageActuelle.set(1);
  }

  changerFiltreVisibilite(valeur: FiltreVisibilite): void {
    this.filtreVisibilite.set(valeur);
    this.pageActuelle.set(1);
  }

  changerRecherche(valeur: string): void {
    this.recherche.set(valeur);
    this.pageActuelle.set(1);
  }

  changerTri(valeur: TriAvis): void {
    this.triSelectionne.set(valeur);
    this.pageActuelle.set(1);
  }

  reinitialiserFiltres(): void {
    this.filtreStatut.set('TOUS');
    this.filtreVisibilite.set('TOUS');
    this.filtreNote.set(null);
    this.recherche.set('');
    this.triSelectionne.set('date-desc');
    this.pageActuelle.set(1);
  }

  allerPage(page: number | '...'): void {
    if (page === '...') return;
    const total = this.totalPages();
    if (total === 0) return;
    this.pageActuelle.set(Math.min(Math.max(1, page), total));
  }

  // =========================================================================
  // MODALE & MOTIFS RAPIDES
  // =========================================================================
  ouvrirModal(avis: AvisResponseDto): void {
    this.avisSelectionne.set(avis);
  }

  fermerModal(): void {
    this.avisSelectionne.set(null);
  }

  appliquerMotifRapide(idAvis: number, motif: string): void {
    this.commentairesModeration[idAvis] = motif;
  }

  // =========================================================================
  // ACTIONS DE MODÉRATION
  // =========================================================================
  approuverAvis(avis: AvisResponseDto): void {
    if (this.actionEnCoursId() !== null) return;

    const commentaire = this.commentairesModeration[avis.idAvis]?.trim();
    const dto: AvisModerationDto = {
      idAvis: avis.idAvis,
      statut: StatutAvis.APPROUVE,
      commentaireModeration: commentaire || undefined
    };

    this.actionEnCoursId.set(avis.idAvis);
    this.avisService.modererAvis(dto).subscribe({
      next: () => {
        delete this.commentairesModeration[avis.idAvis];
        this.actionEnCoursId.set(null);
        this.notificationPersist.refreshCount();
        this.notificationService.success('Avis approuvé avec succès.');
        this.chargerTout(true);
      },
      error: () => {
        this.actionEnCoursId.set(null);
        this.notificationService.error('Erreur lors de l\'approbation de l\'avis.');
      }
    });
  }

  rejeterAvis(avis: AvisResponseDto): void {
    if (this.actionEnCoursId() !== null) return;

    const commentaire = this.commentairesModeration[avis.idAvis]?.trim();
    const dto: AvisModerationDto = {
      idAvis: avis.idAvis,
      statut: StatutAvis.REJETE,
      commentaireModeration: commentaire || 'Contenu inapproprié'
    };

    this.actionEnCoursId.set(avis.idAvis);
    this.avisService.modererAvis(dto).subscribe({
      next: () => {
        delete this.commentairesModeration[avis.idAvis];
        this.actionEnCoursId.set(null);
        this.notificationPersist.refreshCount();
        this.notificationService.info('Avis rejeté.');
        this.chargerTout(true);
      },
      error: () => {
        this.actionEnCoursId.set(null);
        this.notificationService.error('Erreur lors du rejet de l\'avis.');
      }
    });
  }

  async toggleVisibilite(avis: AvisResponseDto): Promise<void> {
    if (this.actionEnCoursId() !== null) return;

    const nouvelleVisibilite = !avis.visible;
    const confirmed = await this.confirmationService.confirm({
      title: nouvelleVisibilite ? 'Afficher l\'avis' : 'Masquer l\'avis',
      message: nouvelleVisibilite
        ? 'Voulez-vous rendre cet avis visible au public ?'
        : 'Voulez-vous masquer cet avis du public ?',
      confirmText: nouvelleVisibilite ? 'Afficher' : 'Masquer',
      cancelText: 'Annuler',
      type: nouvelleVisibilite ? 'info' : 'warning'
    });

    if (!confirmed) return;

    this.actionEnCoursId.set(avis.idAvis);
    this.avisService.modifierVisibilite(avis.idAvis, nouvelleVisibilite).subscribe({
      next: () => {
        this.actionEnCoursId.set(null);
        this.notificationService.success(
          nouvelleVisibilite
            ? 'Avis rendu visible au public.'
            : 'Avis masqué du public.'
        );
        this.chargerTout(true);
      },
      error: () => {
        this.actionEnCoursId.set(null);
        this.notificationService.error('Erreur lors de la modification de la visibilité.');
      }
    });
  }

  async supprimerDefinitivement(avis: AvisResponseDto): Promise<void> {
    if (this.actionEnCoursId() !== null) return;

    const confirmed = await this.confirmationService.confirm({
      title: 'Supprimer définitivement',
      message:
        'Êtes-vous sûr de vouloir supprimer définitivement cet avis ? Cette action est irréversible.',
      confirmText: 'Supprimer',
      cancelText: 'Annuler',
      type: 'danger'
    });

    if (!confirmed) return;

    this.actionEnCoursId.set(avis.idAvis);
    this.avisService.supprimerAvisDefinitivement(avis.idAvis).subscribe({
      next: () => {
        delete this.commentairesModeration[avis.idAvis];
        this.actionEnCoursId.set(null);
        this.notificationPersist.refreshCount();
        this.notificationService.success('Avis supprimé définitivement.');
        if (this.avisSelectionne()?.idAvis === avis.idAvis) {
          this.fermerModal();
        }
        this.chargerTout(true);
      },
      error: () => {
        this.actionEnCoursId.set(null);
        this.notificationService.error('Erreur lors de la suppression de l\'avis.');
      }
    });
  }

  // =========================================================================
  // EXPORT CSV & NAVIGATION
  // =========================================================================
  exporterCsv(): void {
    if (!this.isBrowser) return;

    const rows = this.avisFiltres();
    if (rows.length === 0) {
      this.notificationService.warning('Aucun avis à exporter pour les filtres actuels.');
      return;
    }

    const escapeCsv = (val: unknown): string => {
      const str = String(val ?? '').replace(/\r?\n/g, ' ').replace(/"/g, '""');
      return `"${str}"`;
    };

    const headers = [
      'ID Avis',
      'Client',
      'Email',
      'Réservation',
      'Note',
      'Statut',
      'Visible',
      'Commentaire',
      'Note modération',
      'Date avis',
      'Date modération'
    ];

    const lines = [
      headers.map(escapeCsv).join(';'),
      ...rows.map(a =>
        [
          a.idAvis,
          `${a.prenomClient} ${a.nomClient}`.trim(),
          a.emailClient || '',
          a.numeroReservation || (a.idReservation ? `#${a.idReservation}` : ''),
          a.note,
          this.getStatutLabel(a.statut),
          a.visible ? 'Oui' : 'Non',
          a.commentaire || '',
          a.commentaireModeration || '',
          this.formatDateCourte(a.dateAvis),
          a.dateModeration ? this.formatDateCourte(a.dateModeration) : ''
        ]
          .map(escapeCsv)
          .join(';')
      )
    ];

    const blob = new Blob(['\uFEFF' + lines.join('\n')], {
      type: 'text/csv;charset=utf-8;'
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    const code = this.produit()?.codeProduit || `produit-${this.idProduit}`;
    link.href = url;
    link.download = `avis-${code}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  }

  goBack(): void {
    this.router.navigate(['/admin/produits']);
  }

  onImageError(): void {
    this.imageLoadError.set(true);
  }

  // =========================================================================
  // HELPERS D'AFFICHAGE
  // =========================================================================
  compterParStatut(statut: StatutAvis): number {
    return this.avisList().filter(a => a.statut === statut).length;
  }

  getPourcentage(etoile: number): number {
    const stats = this.statistiques();
    if (!stats) return 0;
    switch (etoile) {
      case 5:
        return stats.pourcentage5Etoiles || 0;
      case 4:
        return stats.pourcentage4Etoiles || 0;
      case 3:
        return stats.pourcentage3Etoiles || 0;
      case 2:
        return stats.pourcentage2Etoiles || 0;
      case 1:
        return stats.pourcentage1Etoile || 0;
      default:
        return 0;
    }
  }

  getNombre(etoile: number): number {
    const stats = this.statistiques();
    if (!stats) return 0;
    switch (etoile) {
      case 5:
        return stats.nombre5Etoiles || 0;
      case 4:
        return stats.nombre4Etoiles || 0;
      case 3:
        return stats.nombre3Etoiles || 0;
      case 2:
        return stats.nombre2Etoiles || 0;
      case 1:
        return stats.nombre1Etoile || 0;
      default:
        return 0;
    }
  }

  getImageUrl(imagePath?: string): string | null {
    if (!imagePath) return null;
    if (imagePath.startsWith('http://') || imagePath.startsWith('https://')) {
      return imagePath;
    }
    const base = variables.apiImg.endsWith('/')
      ? variables.apiImg.slice(0, -1)
      : variables.apiImg;
    const path = imagePath.startsWith('/') ? imagePath : `/${imagePath}`;
    return `${base}${path}`;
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
        return '';
    }
  }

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

  getStatutIcon(statut: StatutAvis): string {
    switch (statut) {
      case StatutAvis.EN_ATTENTE:
        return 'hourglass_top';
      case StatutAvis.APPROUVE:
        return 'verified';
      case StatutAvis.REJETE:
        return 'cancel';
      case StatutAvis.SIGNALE:
        return 'flag';
      default:
        return 'help';
    }
  }

  getProduitStatutClass(statut?: StatutProduit): string {
    switch (statut) {
      case StatutProduit.ACTIF:
        return 'prod-actif';
      case StatutProduit.DESACTIVE:
        return 'prod-desactive';
      case StatutProduit.ARCHIVE:
        return 'prod-archive';
      default:
        return 'prod-actif';
    }
  }

  getStockClass(produit: ProduitResponse): string {
    if (produit.quantiteDisponible === 0) return 'stock-rupture';
    if (produit.alerteStockCritique) return 'stock-critique';
    return 'stock-ok';
  }

  getSentimentLabel(note: number): string {
    if (note >= 5) return 'Excellent';
    if (note === 4) return 'Positif';
    if (note === 3) return 'Mitigé';
    return 'À améliorer';
  }

  getSentimentClass(note: number): string {
    if (note >= 4) return 'sentiment-positif';
    if (note === 3) return 'sentiment-neutre';
    return 'sentiment-negatif';
  }

  getStarState(star: number, note: number): 'full' | 'half' | 'empty' {
    if (note >= star - 0.25) return 'full';
    if (note >= star - 0.75) return 'half';
    return 'empty';
  }

  getInitiales(prenom?: string, nom?: string): string {
    const p = (prenom || '').trim().charAt(0).toUpperCase();
    const n = (nom || '').trim().charAt(0).toUpperCase();
    return `${p}${n}` || 'CL';
  }

  private normaliserTexte(valeur?: string | null): string {
    return (valeur || '')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .trim();
  }

  private toTimestamp(dateValue?: Date | string | null): number {
    if (!dateValue) return 0;
    const t = new Date(dateValue).getTime();
    return Number.isNaN(t) ? 0 : t;
  }

  private formatDateCourte(dateValue?: Date | string | null): string {
    if (!dateValue) return '';
    const d = new Date(dateValue);
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleDateString('fr-FR', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    });
  }
}
