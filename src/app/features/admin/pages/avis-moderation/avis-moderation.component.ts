import {Component, OnInit, inject, signal, computed, DestroyRef} from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { AvisService } from '../../../../services/avis.service';
import { AvisResponseDto, AvisModerationDto, StatutAvis } from '../../../../core/models/avis.model';
import { NotificationPersistantService } from '../../../../services/notification-persistant.service';
import {RealtimeSyncService} from '../../../../core/services/realtime-sync.service';
import {ToastrService} from 'ngx-toastr';
import {takeUntilDestroyed} from '@angular/core/rxjs-interop';
import {ConfirmationService} from '../../../../core/services/confirmation.service';
import {NotificationService} from '../../../../services/notification.service';

@Component({
  selector: 'app-avis-moderation',
  standalone: true,
  imports: [CommonModule, FormsModule],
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

  // Données
  tousLesAvis = signal<AvisResponseDto[]>([]);

  // Filtres
  filtreStatut = signal<string>('EN_ATTENTE');
  rechercheClient = signal<string>('');
  rechercheProduit = signal<string>('');
  filtreNote = signal<number | null>(null);
  triSelectionne = signal<string>('date-desc');

  // États
  loading = signal(false);
  commentairesModeration: { [key: number]: string } = {};

  // Computed - Compteurs
  compteurs = computed(() => {
    const avis = this.tousLesAvis();
    return {
      enAttente: avis.filter(a => a.statut === StatutAvis.EN_ATTENTE).length,
      tous: avis.length,
      approuves: avis.filter(a => a.statut === StatutAvis.APPROUVE).length,
      rejetes: avis.filter(a => a.statut === StatutAvis.REJETE).length
    };
  });

  // Computed - Avis filtrés et triés
  avisAffiches = computed(() => {
    let avis = this.tousLesAvis();

    // Filtre par statut
    const statut = this.filtreStatut();
    if (statut !== 'TOUS') {
      avis = avis.filter(a => a.statut === statut as StatutAvis);
    }

    // Recherche par client
    const client = this.rechercheClient().toLowerCase();
    if (client) {
      avis = avis.filter(a =>
        a.nomClient.toLowerCase().includes(client) ||
        a.prenomClient.toLowerCase().includes(client) ||
        (a.emailClient && a.emailClient.toLowerCase().includes(client))
      );
    }

    // Recherche par produit
    const produit = this.rechercheProduit().toLowerCase();
    if (produit) {
      avis = avis.filter(a =>
        a.nomProduit.toLowerCase().includes(produit) ||
        (a.codeProduit && a.codeProduit.toLowerCase().includes(produit))
      );
    }

    // Filtre par note
    const note = this.filtreNote();
    if (note !== null) {
      avis = avis.filter(a => a.note === note);
    }

    // Tri
    const tri = this.triSelectionne();
    avis = [...avis].sort((a, b) => {
      switch (tri) {
        case 'date-desc':
          return new Date(b.dateAvis).getTime() - new Date(a.dateAvis).getTime();
        case 'date-asc':
          return new Date(a.dateAvis).getTime() - new Date(b.dateAvis).getTime();
        case 'note-desc':
          return b.note - a.note;
        case 'note-asc':
          return a.note - b.note;
        case 'client-asc':
          return a.nomClient.localeCompare(b.nomClient);
        case 'produit-asc':
          return a.nomProduit.localeCompare(b.nomProduit);
        default:
          return 0;
      }
    });

    return avis;
  });

  StatutAvis = StatutAvis;

  ngOnInit(): void {
    this.chargerAvis();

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

  chargerAvis(silent : boolean = false): void {
    if (!silent) this.loading.set(true);
    this.avisService.getAllAvis().subscribe({
      next: (avis) => {
        this.tousLesAvis.set(avis);
        this.loading.set(false);
      },
      error: () => {
        this.loading.set(false);
      }
    });
  }

  filtrerPar(statut: string): void {
    this.filtreStatut.set(statut);
  }

  reinitialiserFiltres(): void {
    this.rechercheClient.set('');
    this.rechercheProduit.set('');
    this.filtreNote.set(null);
    this.triSelectionne.set('date-desc');
  }

  approuverAvis(avis: AvisResponseDto): void {
    const dto: AvisModerationDto = {
      idAvis: avis.idAvis,
      statut: StatutAvis.APPROUVE,
      commentaireModeration: this.commentairesModeration[avis.idAvis]
    };
    this.avisService.modererAvis(dto).subscribe({
      next: () => {
        this.chargerAvis();
        delete this.commentairesModeration[avis.idAvis];
        this.notificationPersist.refreshCount();
        this.notificationService.success('Avis approuvé avec succès.');
      },
      error: () => this.notificationService.error('Erreur lors de l\'approbation de l\'avis.')
    });
  }

  rejeterAvis(avis: AvisResponseDto): void {
    const dto: AvisModerationDto = {
      idAvis: avis.idAvis,
      statut: StatutAvis.REJETE,
      commentaireModeration: this.commentairesModeration[avis.idAvis] || 'Contenu inapproprié'
    };
    this.avisService.modererAvis(dto).subscribe({
      next: () => {
        this.chargerAvis();
        delete this.commentairesModeration[avis.idAvis];
        this.notificationPersist.refreshCount();
        this.notificationService.info('Avis rejeté.');
      },
      error: () => this.notificationService.error('Erreur lors du rejet de l\'avis.')
    });
  }

  async toggleVisibilite(avis: AvisResponseDto): Promise<void> {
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

    this.avisService.modifierVisibilite(avis.idAvis, nouvelleVisibilite).subscribe({
      next: () => {
        this.chargerAvis();
        this.notificationService.success(
          nouvelleVisibilite ? 'Avis rendu visible au public.' : 'Avis masqué du public.'
        );
      },
      error: () => this.notificationService.error('Erreur lors de la modification de la visibilité.')
    });
  }

  async supprimerDefinitivement(avis: AvisResponseDto): Promise<void> {
    const confirmed = await this.confirmationService.confirm({
      title: 'Supprimer définitivement',
      message: 'Êtes-vous sûr de vouloir supprimer définitivement cet avis ? Cette action est irréversible.',
      confirmText: 'Supprimer',
      cancelText: 'Annuler',
      type: 'danger'
    });

    if (!confirmed) return;

    this.avisService.supprimerAvisDefinitivement(avis.idAvis).subscribe({
      next: () => {
        this.chargerAvis();
        this.notificationService.success('Avis supprimé définitivement.');
      },
      error: () => this.notificationService.error('Erreur lors de la suppression de l\'avis.')
    });
  }

  getStatutLabel(statut: StatutAvis): string {
    switch (statut) {
      case StatutAvis.EN_ATTENTE: return 'En attente';
      case StatutAvis.APPROUVE: return 'Approuvé';
      case StatutAvis.REJETE: return 'Rejeté';
      default: return statut;
    }
  }

  getStatutClass(statut: StatutAvis): string {
    switch (statut) {
      case StatutAvis.EN_ATTENTE: return 'en-attente';
      case StatutAvis.APPROUVE: return 'approuve';
      case StatutAvis.REJETE: return 'rejete';
      default: return '';
    }
  }
}
