import { Component, inject, signal, computed, OnInit, DestroyRef } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterModule } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ToastrService } from 'ngx-toastr';
import { ReclamationService } from '../../../../services/reclamation.service';
import { RealtimeSyncService } from '../../../../core/services/realtime-sync.service';
import { variables } from '../../../../core/environement/variables';
import {
  ReclamationResponse,
  TraiterReclamationDto,
  ClasserReclamationDto
} from '../../../../core/models/reclamation.model';
import {
  StatutReclamation,
  TypeReclamation,
  PrioriteReclamation,
  StatutReclamationLabels,
  TypeReclamationLabels,
  PrioriteReclamationLabels
} from '../../../../core/models/reclamation.enums';

type SortField = 'date' | 'statut' | 'type' | 'priorite' | 'client';
type SortDirection = 'asc' | 'desc';
type FiltreOrigine = 'TOUS' | 'CLIENTS' | 'VISITEURS';

interface ModeleReponse {
  label: string;
  statut: StatutReclamation;
  texte: string;
}

@Component({
  selector: 'app-gestion-reclamations',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterModule],
  templateUrl: './reclamations-list.component.html',
  styleUrl: './reclamations-list.component.scss'
})
export class ReclamationsListComponent implements OnInit {
  private reclamationService = inject(ReclamationService);
  private realtimeSync = inject(RealtimeSyncService);
  private toastr = inject(ToastrService);
  private destroyRef = inject(DestroyRef);

  // Données & états
  reclamations = signal<ReclamationResponse[]>([]);
  isLoading = signal<boolean>(true);
  isRefreshing = signal<boolean>(false);
  error = signal<string | null>(null);

  // Filtres & recherche
  rechercheTexte = signal<string>('');
  filtreStatut = signal<StatutReclamation | ''>('');
  filtreType = signal<TypeReclamation | ''>('');
  filtrePriorite = signal<PrioriteReclamation | ''>('');
  filtreOrigine = signal<FiltreOrigine>('TOUS');
  kpiUrgentesActif = signal<boolean>(false);

  // Tri, vue & pagination
  sortField = signal<SortField>('date');
  sortDirection = signal<SortDirection>('desc');
  modeAffichage = signal<'tableau' | 'cartes'>('tableau');
  currentPage = signal<number>(1);
  readonly itemsPerPage = 10;

  // Modale de détail & traitement
  selectedReclamation = signal<ReclamationResponse | null>(null);
  showModal = signal<boolean>(false);
  isProcessing = signal<boolean>(false);
  isClassifying = signal<boolean>(false);

  modalData = {
    statutReclamation: StatutReclamation.EN_COURS,
    prioriteReclamation: PrioriteReclamation.MOYENNE,
    reponse: ''
  };

  // Enums & labels exposés au template
  readonly StatutReclamation = StatutReclamation;
  readonly TypeReclamation = TypeReclamation;
  readonly PrioriteReclamation = PrioriteReclamation;

  readonly statutValues = Object.values(StatutReclamation);
  readonly typeValues = Object.values(TypeReclamation);
  readonly prioriteValues = Object.values(PrioriteReclamation);

  readonly statutLabels = StatutReclamationLabels;
  readonly typeLabels = TypeReclamationLabels;
  readonly prioriteLabels = PrioriteReclamationLabels;

  // Modèles de réponses rapides pour l'équipe
  readonly modelesReponses: ModeleReponse[] = [
    {
      label: 'Prise en charge',
      statut: StatutReclamation.EN_COURS,
      texte:
        'Bonjour,\n\nNous avons bien pris en compte votre réclamation. Notre équipe logistique procède actuellement aux vérifications nécessaires et reviendra vers vous dans les plus brefs délais.\n\nCordialement,\nL’équipe Elegant Hive'
    },
    {
      label: 'Résolue (Remplacement / Action)',
      statut: StatutReclamation.RESOLU,
      texte:
        'Bonjour,\n\nSuite à l’analyse de votre dossier, nous avons procédé au remplacement/ajustement nécessaire afin de résoudre cet incident. Nous vous présentons nos excuses pour la gêne occasionnée.\n\nCordialement,\nL’équipe Elegant Hive'
    },
    {
      label: 'Demande de précisions',
      statut: StatutReclamation.EN_COURS,
      texte:
        'Bonjour,\n\nAfin de traiter au mieux votre demande, pourriez-vous nous communiquer des informations complémentaires (photos supplémentaires ou référence exacte des articles concernés) en répondant à ce message ?\n\nCordialement,\nL’équipe Elegant Hive'
    },
    {
      label: 'Clôture après vérification',
      statut: StatutReclamation.FERME,
      texte:
        'Bonjour,\n\nAprès vérification complète de votre dossier et des éléments de livraison/retour, nous vous confirmons que tout est conforme. Votre réclamation est désormais clôturée.\n\nCordialement,\nL’équipe Elegant Hive'
    }
  ];

  // Statistiques KPI
  stats = computed(() => {
    const liste = this.reclamations();
    return {
      total: liste.length,
      enAttente: liste.filter(r => r.statutReclamation === StatutReclamation.EN_ATTENTE).length,
      enCours: liste.filter(r => r.statutReclamation === StatutReclamation.EN_COURS).length,
      resolu: liste.filter(r => r.statutReclamation === StatutReclamation.RESOLU).length,
      urgentesNonTraitees: liste.filter(
        r =>
          r.prioriteReclamation === PrioriteReclamation.URGENTE &&
          (r.statutReclamation === StatutReclamation.EN_ATTENTE ||
            r.statutReclamation === StatutReclamation.EN_COURS)
      ).length
    };
  });

  aDesFiltresActifs = computed(
    () =>
      this.rechercheTexte().trim().length > 0 ||
      this.filtreStatut() !== '' ||
      this.filtreType() !== '' ||
      this.filtrePriorite() !== '' ||
      this.filtreOrigine() !== 'TOUS' ||
      this.kpiUrgentesActif()
  );

  // Liste filtrée et triée
  filteredAndSortedReclamations = computed(() => {
    let recs = [...this.reclamations()];

    // 1. Filtre KPI urgentes non traitées
    if (this.kpiUrgentesActif()) {
      recs = recs.filter(
        r =>
          r.prioriteReclamation === PrioriteReclamation.URGENTE &&
          (r.statutReclamation === StatutReclamation.EN_ATTENTE ||
            r.statutReclamation === StatutReclamation.EN_COURS)
      );
    }

    // 2. Filtre statut
    const statut = this.filtreStatut();
    if (statut) {
      recs = recs.filter(r => r.statutReclamation === statut);
    }

    // 3. Filtre type
    const type = this.filtreType();
    if (type) {
      recs = recs.filter(r => r.typeReclamation === type);
    }

    // 4. Filtre priorité
    const priorite = this.filtrePriorite();
    if (priorite) {
      recs = recs.filter(r => r.prioriteReclamation === priorite);
    }

    // 5. Filtre origine (Clients vs Visiteurs)
    const origine = this.filtreOrigine();
    if (origine === 'CLIENTS') {
      recs = recs.filter(r => !!r.idUtilisateur || !!r.nomUtilisateur);
    } else if (origine === 'VISITEURS') {
      recs = recs.filter(r => !r.idUtilisateur && !r.nomUtilisateur);
    }

    // 6. Recherche textuelle globale
    const terme = this.rechercheTexte().toLowerCase().trim();
    if (terme) {
      recs = recs.filter(r => {
        const nomComplet = `${r.prenomUtilisateur || ''} ${r.nomUtilisateur || ''}`.toLowerCase();
        return (
          r.codeReclamation.toLowerCase().includes(terme) ||
          (r.objet && r.objet.toLowerCase().includes(terme)) ||
          r.descriptionReclamation.toLowerCase().includes(terme) ||
          r.contactEmail.toLowerCase().includes(terme) ||
          (r.contactTelephone && r.contactTelephone.toLowerCase().includes(terme)) ||
          nomComplet.includes(terme) ||
          (r.codeReservation && r.codeReservation.toLowerCase().includes(terme))
        );
      });
    }

    // 7. Tri
    const field = this.sortField();
    const direction = this.sortDirection();
    const prioriteOrder: Record<PrioriteReclamation, number> = {
      [PrioriteReclamation.BASSE]: 1,
      [PrioriteReclamation.MOYENNE]: 2,
      [PrioriteReclamation.HAUTE]: 3,
      [PrioriteReclamation.URGENTE]: 4
    };

    recs.sort((a, b) => {
      let comparison = 0;
      switch (field) {
        case 'date':
          comparison =
            new Date(a.dateReclamation).getTime() - new Date(b.dateReclamation).getTime();
          break;
        case 'statut':
          comparison = this.statutLabels[a.statutReclamation].localeCompare(
            this.statutLabels[b.statutReclamation]
          );
          break;
        case 'type':
          comparison = this.typeLabels[a.typeReclamation].localeCompare(
            this.typeLabels[b.typeReclamation]
          );
          break;
        case 'priorite':
          comparison =
            (prioriteOrder[a.prioriteReclamation] || 0) -
            (prioriteOrder[b.prioriteReclamation] || 0);
          break;
        case 'client': {
          const nameA = a.nomUtilisateur
            ? `${a.prenomUtilisateur || ''} ${a.nomUtilisateur}`.trim()
            : `Visiteur (${a.contactEmail})`;
          const nameB = b.nomUtilisateur
            ? `${b.prenomUtilisateur || ''} ${b.nomUtilisateur}`.trim()
            : `Visiteur (${b.contactEmail})`;
          comparison = nameA.localeCompare(nameB);
          break;
        }
      }
      return direction === 'asc' ? comparison : -comparison;
    });

    return recs;
  });

  // Pagination
  totalPages = computed(() =>
    Math.max(1, Math.ceil(this.filteredAndSortedReclamations().length / this.itemsPerPage))
  );

  paginatedReclamations = computed(() => {
    const start = (this.currentPage() - 1) * this.itemsPerPage;
    return this.filteredAndSortedReclamations().slice(start, start + this.itemsPerPage);
  });

  ngOnInit(): void {
    this.loadReclamations(false);

    this.realtimeSync
      .onModuleUpdate('RECLAMATION')
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(event => {
        if (!this.showModal()) {
          this.loadReclamations(true);
        }
        if (event.action === 'RECLAMATION_CREEE' && event.message) {
          this.toastr.warning(event.message, 'Nouvelle réclamation');
        }
      });
  }

  loadReclamations(silent: boolean = false, manualRefresh: boolean = false): void {
    if (manualRefresh) {
      this.isRefreshing.set(true);
    } else if (!silent) {
      this.isLoading.set(true);
    }
    this.error.set(null);

    this.reclamationService.getAllReclamations().subscribe({
      next: data => {
        this.reclamations.set(data);
        this.isLoading.set(false);
        this.isRefreshing.set(false);
        if (manualRefresh) {
          this.toastr.success('Liste des réclamations actualisée', 'Actualisation');
        }
      },
      error: err => {
        console.error('Erreur lors du chargement des réclamations:', err);
        if (!silent) {
          this.error.set('Impossible de charger les réclamations. Veuillez réessayer.');
        }
        this.isLoading.set(false);
        this.isRefreshing.set(false);
      }
    });
  }

  filtrerParKpi(filtre: 'TOUS' | StatutReclamation | 'URGENTES'): void {
    this.currentPage.set(1);

    if (filtre === 'TOUS') {
      this.kpiUrgentesActif.set(false);
      this.filtreStatut.set('');
      return;
    }

    if (filtre === 'URGENTES') {
      const nouvelEtat = !this.kpiUrgentesActif();
      this.kpiUrgentesActif.set(nouvelEtat);
      if (nouvelEtat) {
        this.filtreStatut.set('');
      }
      return;
    }

    this.kpiUrgentesActif.set(false);
    if (this.filtreStatut() === filtre) {
      this.filtreStatut.set('');
    } else {
      this.filtreStatut.set(filtre);
    }
  }

  onFilterChange(): void {
    this.kpiUrgentesActif.set(false);
    this.currentPage.set(1);
  }

  resetFilters(): void {
    this.rechercheTexte.set('');
    this.filtreStatut.set('');
    this.filtreType.set('');
    this.filtrePriorite.set('');
    this.filtreOrigine.set('TOUS');
    this.kpiUrgentesActif.set(false);
    this.sortField.set('date');
    this.sortDirection.set('desc');
    this.currentPage.set(1);
  }

  changeSort(field: SortField): void {
    if (this.sortField() === field) {
      this.sortDirection.update(dir => (dir === 'asc' ? 'desc' : 'asc'));
    } else {
      this.sortField.set(field);
      this.sortDirection.set(field === 'date' || field === 'priorite' ? 'desc' : 'asc');
    }
    this.currentPage.set(1);
  }

  getSortIcon(field: SortField): string {
    if (this.sortField() !== field) return 'unfold_more';
    return this.sortDirection() === 'asc' ? 'arrow_upward' : 'arrow_downward';
  }

  openModal(reclamation: ReclamationResponse): void {
    this.selectedReclamation.set(reclamation);
    this.modalData = {
      statutReclamation:
        reclamation.statutReclamation === StatutReclamation.EN_ATTENTE
          ? StatutReclamation.EN_COURS
          : reclamation.statutReclamation,
      prioriteReclamation: reclamation.prioriteReclamation,
      reponse: reclamation.reponse || ''
    };
    this.showModal.set(true);
  }

  closeModal(): void {
    if (this.isProcessing() || this.isClassifying()) return;
    this.showModal.set(false);
    this.selectedReclamation.set(null);
  }

  appliquerModeleReponse(modele: ModeleReponse): void {
    this.modalData.statutReclamation = modele.statut;
    this.modalData.reponse = modele.texte;
  }

  /**
   * Met à jour uniquement le statut et la priorité (sans envoyer d'e-mail de réponse final)
   */
  classerUniquement(): void {
    const rec = this.selectedReclamation();
    if (!rec) return;

    this.isClassifying.set(true);
    const dto: ClasserReclamationDto = {
      statutReclamation: this.modalData.statutReclamation,
      prioriteReclamation: this.modalData.prioriteReclamation
    };

    this.reclamationService.classerReclamation(rec.idReclamation, dto).subscribe({
      next: updated => {
        this.reclamations.update(liste =>
          liste.map(item => (item.idReclamation === updated.idReclamation ? updated : item))
        );
        this.selectedReclamation.set(updated);
        this.isClassifying.set(false);
        this.toastr.info(
          `Réclamation ${updated.codeReclamation} classée (${this.statutLabels[updated.statutReclamation]})`,
          'Classement enregistré'
        );
      },
      error: err => {
        console.error('Erreur classement réclamation:', err);
        this.isClassifying.set(false);
        this.toastr.error(
          err.error?.message || 'Impossible de classer cette réclamation',
          'Erreur'
        );
      }
    });
  }

  /**
   * Enregistre la réponse officielle et déclenche l'e-mail automatique au visiteur / client
   */
  submitTraitement(): void {
    const rec = this.selectedReclamation();
    if (!rec) return;

    if (!this.modalData.reponse.trim()) {
      this.toastr.warning('Veuillez saisir une réponse avant d’envoyer.', 'Champ requis');
      return;
    }

    this.isProcessing.set(true);
    const dto: TraiterReclamationDto = {
      statutReclamation: this.modalData.statutReclamation,
      prioriteReclamation: this.modalData.prioriteReclamation,
      reponse: this.modalData.reponse.trim()
    };

    this.reclamationService.traiterReclamation(rec.idReclamation, dto).subscribe({
      next: updated => {
        this.reclamations.update(liste =>
          liste.map(item => (item.idReclamation === updated.idReclamation ? updated : item))
        );
        this.isProcessing.set(false);
        this.showModal.set(false);
        this.selectedReclamation.set(null);
        this.toastr.success(
          `Réponse envoyée à ${updated.contactEmail} pour ${updated.codeReclamation}`,
          'Réclamation traitée'
        );
      },
      error: err => {
        console.error('Erreur traitement réclamation:', err);
        this.isProcessing.set(false);
        this.toastr.error(
          err.error?.message || 'Erreur lors de l’envoi de la réponse',
          'Erreur'
        );
      }
    });
  }

  copierCode(code: string, event?: Event): void {
    if (event) {
      event.stopPropagation();
    }
    if (navigator?.clipboard) {
      navigator.clipboard.writeText(code).then(() => {
        this.toastr.success(`Code ${code} copié`, 'Presse-papiers');
      });
    }
  }

  formatDate(dateString?: string): string {
    if (!dateString) return '-';
    return new Date(dateString).toLocaleDateString('fr-FR', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    });
  }

  getPieceJointeUrl(path?: string): string {
    if (!path) return '';
    if (path.startsWith('http') || path.startsWith('data:')) return path;
    return `${variables.apiImg}${path.startsWith('/') ? '' : '/'}${path}`;
  }

  getStatutClass(statut: StatutReclamation): string {
    const classes: Record<StatutReclamation, string> = {
      [StatutReclamation.EN_ATTENTE]: 'badge-warning',
      [StatutReclamation.EN_COURS]: 'badge-info',
      [StatutReclamation.RESOLU]: 'badge-success',
      [StatutReclamation.REJETE]: 'badge-danger',
      [StatutReclamation.FERME]: 'badge-secondary'
    };
    return classes[statut] || 'badge-secondary';
  }

  getStatutIcon(statut: StatutReclamation): string {
    const icons: Record<StatutReclamation, string> = {
      [StatutReclamation.EN_ATTENTE]: 'hourglass_top',
      [StatutReclamation.EN_COURS]: 'autorenew',
      [StatutReclamation.RESOLU]: 'check_circle',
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
    return classes[priorite] || 'prio-moyenne';
  }

  getTypeIcon(type: TypeReclamation): string {
    const icons: Record<TypeReclamation, string> = {
      [TypeReclamation.PRODUIT_ENDOMMAGE]: 'broken_image',
      [TypeReclamation.QUANTITE_MANQUANTE]: 'inventory_2',
      [TypeReclamation.RETARD_LIVRAISON]: 'schedule',
      [TypeReclamation.QUALITE_SERVICE]: 'star_half',
      [TypeReclamation.PRODUIT_NON_CONFORME]: 'report_problem',
      [TypeReclamation.PROBLEME_RETOUR]: 'assignment_return',
      [TypeReclamation.FACTURATION]: 'receipt_long',
      [TypeReclamation.AUTRE]: 'help_outline'
    };
    return icons[type] || 'label';
  }
}
