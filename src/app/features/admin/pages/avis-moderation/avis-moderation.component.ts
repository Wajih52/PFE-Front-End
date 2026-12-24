import { Component, DestroyRef, HostListener, OnInit, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ToastrService } from 'ngx-toastr';

import { AvisService } from '../../../../services/avis.service';
import { NotificationPersistantService } from '../../../../services/notification-persistant.service';
import { NotificationService } from '../../../../services/notification.service';
import { RealtimeSyncService } from '../../../../core/services/realtime-sync.service';
import { ConfirmationService } from '../../../../core/services/confirmation.service';
import { AvisModerationDto, AvisResponseDto, StatutAvis } from '../../../../core/models/avis.model';

type FiltreVisibilite = 'TOUS' | 'VISIBLE' | 'MASQUE';
type ModeAffichage = 'cartes' | 'tableau';

@Component({
  selector: 'app-avis-moderation',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink],
  templateUrl: './avis-moderation.component.html',
  styleUrl: './avis-moderation.component.scss'
})
export class AvisModerationComponent implements OnInit {
  private avisService = inject(AvisService);
  private notificationPersist = inject(NotificationPersistantService);
  private realtimeSync = inject(RealtimeSyncService);
  private toastr = inject(ToastrService);
  private destroyRef = inject(DestroyRef);
  private confirmationService = inject(ConfirmationService);
  private notificationService = inject(NotificationService);

  readonly StatutAvis = StatutAvis;
  readonly etoiles = [1, 2, 3, 4, 5];
  readonly taillePage = 8;
  readonly motifsRapides: string[] = [
    'Avis conforme à la charte',
    'Langage inapproprié',
    'Contenu hors sujet',
    'Information trompeuse ou publicité'
  ];

  // État principal
  tousLesAvis = signal<AvisResponseDto[]>([]);
  loading = signal<boolean>(false);
  refreshing = signal<boolean>(false);
  errorMessage = signal<string | null>(null);
  actionEnCoursId = signal<number | null>(null);

  // Filtres, tri, affichage & pagination
  filtreStatut = signal<string>('TOUS');
  filtreVisibilite = signal<FiltreVisibilite>('TOUS');
  rechercheClient = signal<string>('');
  rechercheProduit = signal<string>('');
  filtreNote = signal<number | null>(null);
  triSelectionne = signal<string>('date-desc');
  modeAffichage = signal<ModeAffichage>('cartes');
  pageActuelle = signal<number>(1);

  // Modale détail / modération rapide (vue tableau)
  avisSelectionne = signal<AvisResponseDto | null>(null);

  // Commentaires de modération indexés par idAvis
  commentairesModeration: Record<number, string> = {};

  // Indicateurs KPI calculés
  compteurs = computed(() => {
    const liste = this.tousLesAvis();
    const total = liste.length;
    let enAttente = 0;
    let approuves = 0;
    let rejetes = 0;
    let signales = 0;
    let visibles = 0;
    let sommeNotes = 0;

    for (const avis of liste) {
      sommeNotes += avis.note || 0;
      if (avis.visible) visibles++;

      switch (avis.statut) {
        case StatutAvis.EN_ATTENTE:
          enAttente++;
          break;
        case StatutAvis.APPROUVE:
          approuves++;
          break;
        case StatutAvis.REJETE:
          rejetes++;
          break;
        case StatutAvis.SIGNALE:
          signales++;
          break;
      }
    }

    return {
      total,
      enAttente,
      approuves,
      rejetes,
      signales,
      visibles,
      moyenneGlobale: total > 0 ? sommeNotes / total : 0
    };
  });

  // Détection de filtres actifs
  filtresActifs = computed(() => {
    return (
      this.filtreStatut() !== 'TOUS' ||
      this.filtreVisibilite() !== 'TOUS' ||
      this.rechercheClient().trim() !== '' ||
      this.rechercheProduit().trim() !== '' ||
      this.filtreNote() !== null ||
      this.triSelectionne() !== 'date-desc'
    );
  });

  // Liste filtrée et triée sans muter le signal source
  avisFiltres = computed<AvisResponseDto[]>(() => {
    const statut = this.filtreStatut();
    const visibilite = this.filtreVisibilite();
    const note = this.filtreNote();
    const qClient = this.normaliserTexte(this.rechercheClient());
    const qProduit = this.normaliserTexte(this.rechercheProduit());
    const tri = this.triSelectionne();

    const resultat = this.tousLesAvis().filter((avis) => {
      if (statut !== 'TOUS' && avis.statut !== statut) return false;
      if (visibilite === 'VISIBLE' && !avis.visible) return false;
      if (visibilite === 'MASQUE' && avis.visible) return false;
      if (note !== null && avis.note !== note) return false;

      if (qClient) {
        const blocClient = this.normaliserTexte(
          `${avis.prenomClient || ''} ${avis.nomClient || ''} ${avis.emailClient || ''}`
        );
        if (!blocClient.includes(qClient)) return false;
      }

      if (qProduit) {
        const blocProduit = this.normaliserTexte(
          `${avis.nomProduit || ''} ${avis.codeProduit || ''} ${avis.numeroReservation || ''}`
        );
        if (!blocProduit.includes(qProduit)) return false;
      }

      return true;
    });

    const prioriteStatut: Record<StatutAvis, number> = {
      [StatutAvis.EN_ATTENTE]: 0,
      [StatutAvis.SIGNALE]: 1,
      [StatutAvis.APPROUVE]: 2,
      [StatutAvis.REJETE]: 3
    };

    return [...resultat].sort((a, b) => {
      const dateA = this.getTimestamp(a.dateAvis);
      const dateB = this.getTimestamp(b.dateAvis);

      switch (tri) {
        case 'date-asc':
          return dateA - dateB;
        case 'note-desc':
          return b.note - a.note || dateB - dateA;
        case 'note-asc':
          return a.note - b.note || dateB - dateA;
        case 'statut':
          return (prioriteStatut[a.statut] ?? 9) - (prioriteStatut[b.statut] ?? 9) || dateB - dateA;
        case 'date-desc':
        default:
          return dateB - dateA;
      }
    });
  });

  // Pagination sécurisée (gère totalPages === 0 sans erreur)
  totalPages = computed(() => Math.ceil(this.avisFiltres().length / this.taillePage));

  pageCouranteSecurisee = computed(() => {
    const total = this.totalPages();
    if (total === 0) return 1;
    return Math.min(Math.max(1, this.pageActuelle()), total);
  });

  avisPagines = computed<AvisResponseDto[]>(() => {
    const total = this.totalPages();
    if (total === 0) return [];
    const debut = (this.pageCouranteSecurisee() - 1) * this.taillePage;
    return this.avisFiltres().slice(debut, debut + this.taillePage);
  });

  pagesVisibles = computed<number[]>(() => {
    const total = this.totalPages();
    if (total <= 1) return total === 1 ? [1] : [];

    const maxPages = 5;
    const courante = this.pageCouranteSecurisee();
    let debut = Math.max(1, courante - Math.floor(maxPages / 2));
    let fin = Math.min(total, debut + maxPages - 1);

    if (fin - debut + 1 < maxPages) {
      debut = Math.max(1, fin - maxPages + 1);
    }

    const pages: number[] = [];
    for (let i = debut; i <= fin; i++) {
      pages.push(i);
    }
    return pages;
  });

  intervalleAffichage = computed(() => {
    const total = this.avisFiltres().length;
    if (total === 0) return { debut: 0, fin: 0, total: 0 };
    const debut = (this.pageCouranteSecurisee() - 1) * this.taillePage + 1;
    const fin = Math.min(this.pageCouranteSecurisee() * this.taillePage, total);
    return { debut, fin, total };
  });

  ngOnInit(): void {
    this.chargerAvis(false);

    this.realtimeSync
      .onModuleUpdate('AVIS')
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((event) => {
        this.chargerAvis(true);
        if (event.action === 'AVIS_CREE' && event.message) {
          this.toastr.info(event.message, 'Nouvel avis');
        }
      });
  }

  @HostListener('document:keydown.escape')
  onEscapeKey(): void {
    if (this.avisSelectionne()) {
      this.fermerModal();
    }
  }

  chargerAvis(silent: boolean = false): void {
    if (!silent) {
      if (this.tousLesAvis().length === 0) {
        this.loading.set(true);
      } else {
        this.refreshing.set(true);
      }
      this.errorMessage.set(null);
    }

    this.avisService.getAllAvis().subscribe({
      next: (avis) => {
        const liste = avis || [];
        this.tousLesAvis.set(liste);
        this.synchroniserModalOuverte(liste);
        this.ajusterPageActuelle();

        if (!silent) {
          this.loading.set(false);
          this.refreshing.set(false);
        }
      },
      error: () => {
        if (!silent) {
          this.errorMessage.set('Impossible de charger les avis clients pour le moment.');
          this.loading.set(false);
          this.refreshing.set(false);
          this.notificationService.error('Erreur lors du chargement des avis.');
        }
      }
    });
  }

  actualiser(): void {
    if (this.loading() || this.refreshing()) return;
    this.chargerAvis(false);
  }

  // Filtres & navigation
  filtrerParStatut(statut: string): void {
    this.filtreStatut.set(statut);
    this.pageActuelle.set(1);
  }

  changerRechercheClient(valeur: string): void {
    this.rechercheClient.set(valeur);
    this.pageActuelle.set(1);
  }

  changerRechercheProduit(valeur: string): void {
    this.rechercheProduit.set(valeur);
    this.pageActuelle.set(1);
  }

  changerFiltreNote(valeur: number | null): void {
    this.filtreNote.set(valeur);
    this.pageActuelle.set(1);
  }

  changerFiltreVisibilite(valeur: FiltreVisibilite): void {
    this.filtreVisibilite.set(valeur);
    this.pageActuelle.set(1);
  }

  changerTri(valeur: string): void {
    this.triSelectionne.set(valeur);
    this.pageActuelle.set(1);
  }

  changerModeAffichage(mode: ModeAffichage): void {
    this.modeAffichage.set(mode);
  }

  reinitialiserFiltres(): void {
    this.filtreStatut.set('TOUS');
    this.filtreVisibilite.set('TOUS');
    this.rechercheClient.set('');
    this.rechercheProduit.set('');
    this.filtreNote.set(null);
    this.triSelectionne.set('date-desc');
    this.pageActuelle.set(1);
  }

  allerPage(page: number): void {
    const total = this.totalPages();
    if (total === 0 || page < 1 || page > total) return;
    this.pageActuelle.set(page);
  }

  pagePrecedente(): void {
    this.allerPage(this.pageCouranteSecurisee() - 1);
  }

  pageSuivante(): void {
    this.allerPage(this.pageCouranteSecurisee() + 1);
  }

  // Modale de détail / modération rapide
  ouvrirModal(avis: AvisResponseDto): void {
    this.avisSelectionne.set(avis);
  }

  fermerModal(): void {
    this.avisSelectionne.set(null);
  }

  appliquerMotifRapide(idAvis: number, motif: string): void {
    this.commentairesModeration[idAvis] = motif;
  }

  // Actions de modération
  peutModerer(avis: AvisResponseDto): boolean {
    return avis.statut === StatutAvis.EN_ATTENTE || avis.statut === StatutAvis.SIGNALE;
  }

  approuverAvis(avis: AvisResponseDto): void {
    if (this.actionEnCoursId() !== null) return;
    this.actionEnCoursId.set(avis.idAvis);

    const commentaire = this.commentairesModeration[avis.idAvis]?.trim();
    const dto: AvisModerationDto = {
      idAvis: avis.idAvis,
      statut: StatutAvis.APPROUVE,
      commentaireModeration: commentaire || undefined
    };

    this.avisService.modererAvis(dto).subscribe({
      next: () => {
        delete this.commentairesModeration[avis.idAvis];
        this.actionEnCoursId.set(null);
        this.notificationPersist.refreshCount();
        this.notificationService.success('Avis approuvé avec succès.');
        this.chargerAvis(true);
        if (this.avisSelectionne()?.idAvis === avis.idAvis) {
          this.fermerModal();
        }
      },
      error: () => {
        this.actionEnCoursId.set(null);
        this.notificationService.error('Erreur lors de l\'approbation de l\'avis.');
      }
    });
  }

  rejeterAvis(avis: AvisResponseDto): void {
    if (this.actionEnCoursId() !== null) return;
    this.actionEnCoursId.set(avis.idAvis);

    const commentaire = this.commentairesModeration[avis.idAvis]?.trim();
    const dto: AvisModerationDto = {
      idAvis: avis.idAvis,
      statut: StatutAvis.REJETE,
      commentaireModeration: commentaire || 'Contenu inapproprié'
    };

    this.avisService.modererAvis(dto).subscribe({
      next: () => {
        delete this.commentairesModeration[avis.idAvis];
        this.actionEnCoursId.set(null);
        this.notificationPersist.refreshCount();
        this.notificationService.info('Avis rejeté.');
        this.chargerAvis(true);
        if (this.avisSelectionne()?.idAvis === avis.idAvis) {
          this.fermerModal();
        }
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
          nouvelleVisibilite ? 'Avis rendu visible au public.' : 'Avis masqué du public.'
        );
        this.chargerAvis(true);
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
      message: 'Êtes-vous sûr de vouloir supprimer définitivement cet avis ? Cette action est irréversible.',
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
        this.chargerAvis(true);
      },
      error: () => {
        this.actionEnCoursId.set(null);
        this.notificationService.error('Erreur lors de la suppression de l\'avis.');
      }
    });
  }

  // Helpers d'affichage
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
        return 'badge-attente';
      case StatutAvis.APPROUVE:
        return 'badge-approuve';
      case StatutAvis.REJETE:
        return 'badge-rejete';
      case StatutAvis.SIGNALE:
        return 'badge-signale';
      default:
        return '';
    }
  }

  getStatutIcon(statut: StatutAvis): string {
    switch (statut) {
      case StatutAvis.EN_ATTENTE:
        return 'schedule';
      case StatutAvis.APPROUVE:
        return 'check_circle';
      case StatutAvis.REJETE:
        return 'cancel';
      case StatutAvis.SIGNALE:
        return 'flag';
      default:
        return 'info';
    }
  }

  getInitials(avis: AvisResponseDto): string {
    const p = avis.prenomClient?.trim().charAt(0) || '';
    const n = avis.nomClient?.trim().charAt(0) || '';
    return `${p}${n}`.toUpperCase() || 'CL';
  }

  private synchroniserModalOuverte(liste: AvisResponseDto[]): void {
    const courant = this.avisSelectionne();
    if (!courant) return;
    const maj = liste.find((a) => a.idAvis === courant.idAvis) ?? null;
    this.avisSelectionne.set(maj);
  }

  private ajusterPageActuelle(): void {
    const total = this.totalPages();
    if (total === 0) {
      this.pageActuelle.set(1);
    } else if (this.pageActuelle() > total) {
      this.pageActuelle.set(total);
    }
  }

  private getTimestamp(dateValue?: Date | string): number {
    if (!dateValue) return 0;
    const timestamp = new Date(dateValue).getTime();
    return Number.isNaN(timestamp) ? 0 : timestamp;
  }

  private normaliserTexte(valeur: string): string {
    return (valeur || '')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .trim();
  }
}
