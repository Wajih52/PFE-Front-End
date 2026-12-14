// src/app/features/client/mes-reclamations/mes-reclamations.component.ts
import { Component, inject, signal, OnInit, computed, DestroyRef } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router, RouterModule } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ToastrService } from 'ngx-toastr';
import { ReclamationService } from '../../../services/reclamation.service';
import { RealtimeSyncService } from '../../../core/services/realtime-sync.service';
import { OnboardingTourService } from '../../../services/onboarding-tour.service';
import { ReclamationResponse } from '../../../core/models/reclamation.model';
import {
  StatutReclamation,
  TypeReclamation,
  PrioriteReclamation,
  StatutReclamationLabels,
  TypeReclamationLabels,
  PrioriteReclamationLabels
} from '../../../core/models/reclamation.enums';
import {variables} from '../../../core/environement/variables';

type TriReclamation =
  | 'date-desc'
  | 'date-asc'
  | 'priorite-desc'
  | 'statut-asc'
  | 'type-asc'
  | 'reservation-desc';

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
  private realtimeSync = inject(RealtimeSyncService);
  private toastr = inject(ToastrService);
  private destroyRef = inject(DestroyRef);
  private onboardingTour = inject(OnboardingTourService);

  // Données
  reclamations = signal<ReclamationResponse[]>([]);
  isLoading = signal<boolean>(true);
  error = signal<string | null>(null);

  // Filtres et recherche
  filtreStatut = signal<StatutReclamation | 'TOUS'>('TOUS');
  filtreType = signal<TypeReclamation | 'TOUS'>('TOUS');
  filtreRecherche = signal<string>('');

  // Tri et mode d'affichage
  triSelectionne = signal<TriReclamation>('date-desc');
  modeAffichage = signal<'cartes' | 'tableau'>('cartes');

  // Modale de détails
  showModalDetails = signal<boolean>(false);
  reclamationDetails = signal<ReclamationResponse | null>(null);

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

  // Statistiques KPI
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

  aDesFiltresActifs = computed(() =>
    this.filtreStatut() !== 'TOUS' ||
    this.filtreType() !== 'TOUS' ||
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

    // 3. Recherche textuelle
    const terme = this.filtreRecherche().toLowerCase().trim();
    if (terme) {
      liste = liste.filter(r =>
        r.codeReclamation.toLowerCase().includes(terme) ||
        (r.objet && r.objet.toLowerCase().includes(terme)) ||
        r.descriptionReclamation.toLowerCase().includes(terme) ||
        (r.codeReservation && r.codeReservation.toLowerCase().includes(terme))
      );
    }

    // 4. Tri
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
          return new Date(b.dateReclamation).getTime() - new Date(a.dateReclamation).getTime();
        case 'date-asc':
          return new Date(a.dateReclamation).getTime() - new Date(b.dateReclamation).getTime();
        case 'priorite-desc':
          return (prioriteOrdre[b.prioriteReclamation] || 0) - (prioriteOrdre[a.prioriteReclamation] || 0);
        case 'statut-asc':
          return this.getStatutLabel(a.statutReclamation).localeCompare(this.getStatutLabel(b.statutReclamation));
        case 'type-asc':
          return this.getTypeLabel(a.typeReclamation).localeCompare(this.getTypeLabel(b.typeReclamation));
        case 'reservation-desc':
          return (b.codeReservation || '').localeCompare(a.codeReservation || '');
        default:
          return 0;
      }
    });

    return liste;
  });

  ngOnInit(): void {
    this.afficherPulseGuide.set(!this.onboardingTour.aDejaVuGuideReclamations());
    this.loadReclamations();

    this.realtimeSync
      .onModuleUpdate('RECLAMATION')
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((event) => {
        this.loadReclamations(true);
        if (event.action === 'RECLAMATION_TRAITEE' && event.message) {
          this.toastr.info(event.message, 'Réclamation mise à jour');
        }
      });
  }

  loadReclamations(silent: boolean = false): void {
    if (!silent) {
      this.isLoading.set(true);
    }
    this.error.set(null);

    this.reclamationService.getMesReclamations().subscribe({
      next: (data) => {
        this.reclamations.set(data);
        if (!silent) {
          this.isLoading.set(false);
          this.declencherGuideSiPremierUsage(data.length > 0);
        }
        // Mettre à jour la modale ouverte si une mise à jour temps réel arrive
        const ouverte = this.reclamationDetails();
        if (ouverte) {
          const maj = data.find(r => r.idReclamation === ouverte.idReclamation);
          if (maj) {
            this.reclamationDetails.set(maj);
          }
        }
      },
      error: (err) => {
        console.error('Erreur lors du chargement des réclamations:', err);
        if (!silent) {
          this.error.set('Impossible de charger vos réclamations. Veuillez réessayer.');
          this.isLoading.set(false);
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

  reinitialiserFiltres(): void {
    this.filtreStatut.set('TOUS');
    this.filtreType.set('TOUS');
    this.filtreRecherche.set('');
    this.triSelectionne.set('date-desc');
  }

  changerModeAffichage(mode: 'cartes' | 'tableau'): void {
    this.modeAffichage.set(mode);
  }

  ouvrirModalDetails(reclamation: ReclamationResponse): void {
    this.reclamationDetails.set(reclamation);
    this.showModalDetails.set(true);
  }

  fermerModalDetails(): void {
    this.showModalDetails.set(false);
    this.reclamationDetails.set(null);
  }

  copierCodeReclamation(code: string, event?: Event): void {
    if (event) {
      event.stopPropagation();
    }
    if (navigator?.clipboard) {
      navigator.clipboard.writeText(code).then(() => {
        this.toastr.success(`Code ${code} copié dans le presse-papiers`, 'Copié');
      });
    }
  }

  // Helpers typés pour le template et les <ng-template>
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
      [StatutReclamation.EN_ATTENTE]: 'badge-warning',
      [StatutReclamation.EN_COURS]: 'badge-info',
      [StatutReclamation.RESOLU]: 'badge-success',
      [StatutReclamation.REJETE]: 'badge-danger',
      [StatutReclamation.FERME]: 'badge-secondary'
    };
    return classes[statut] || 'badge-secondary';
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
      [TypeReclamation.PRODUIT_ENDOMMAGE]: 'fa-tools',
      [TypeReclamation.QUANTITE_MANQUANTE]: 'fa-box-open',
      [TypeReclamation.RETARD_LIVRAISON]: 'fa-clock',
      [TypeReclamation.QUALITE_SERVICE]: 'fa-star-half-alt',
      [TypeReclamation.PRODUIT_NON_CONFORME]: 'fa-exclamation-circle',
      [TypeReclamation.PROBLEME_RETOUR]: 'fa-undo-alt',
      [TypeReclamation.FACTURATION]: 'fa-file-invoice-dollar',
      [TypeReclamation.AUTRE]: 'fa-comment-dots'
    };
    return icons[type] || 'fa-tag';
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

  private declencherGuideSiPremierUsage(aDesReclamations: boolean): void {
    if (!this.guideDejaTente && aDesReclamations) {
      this.guideDejaTente = true;
      setTimeout(() => {
        this.onboardingTour.lancerGuideReclamations(false);
        this.afficherPulseGuide.set(false);
      }, 450);
    }
  }

  relancerGuide(): void {
    this.afficherPulseGuide.set(false);
    this.onboardingTour.lancerGuideReclamations(true);
  }

  getPieceJointeUrl(path?: string): string {
    if (!path) return '';
    if (path.startsWith('http') || path.startsWith('data:')) return path;
    return `${variables.apiImg}${path.startsWith('/') ? '' : '/'}${path}`;
  }
}
