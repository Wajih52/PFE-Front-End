import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormBuilder, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { ToastrService } from 'ngx-toastr';
import { LivraisonService } from '../../../../services/livraison.service';
import { NotificationPersistantService } from '../../../../services/notification-persistant.service';
import {
  LivraisonRequestDto,
  LivraisonResponseDto,
  StatutLivraisonLabels,
  canModifierLivraison
} from '../../../../core/models/livraison.model';
import { StatutLivraison } from '../../../../core/models/reservation.model';

@Component({
  selector: 'app-livraison-edit',
  standalone: true,
  imports: [CommonModule, ReactiveFormsModule, RouterLink],
  templateUrl: './livraison-edit.component.html',
  styleUrls: ['./livraison-edit.component.scss']
})
export class LivraisonEditComponent implements OnInit {
  private fb = inject(FormBuilder);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private livraisonService = inject(LivraisonService);
  private notificationPersist = inject(NotificationPersistantService);
  private toastr = inject(ToastrService);

  livraison = signal<LivraisonResponseDto | null>(null);
  isLoading = signal<boolean>(true);
  isSaving = signal<boolean>(false);
  errorMessage = signal<string>('');

  editForm!: FormGroup;

  readonly statutLabels = StatutLivraisonLabels;

  /**
   * Vérifie si la livraison peut encore être modifiée selon son statut métier
   */
  estModifiable = computed<boolean>(() => {
    const liv = this.livraison();
    return liv ? canModifierLivraison(liv) : false;
  });

  /**
   * Indique si un changement de date recalculera automatiquement le statut (EN_ATTENTE <-> NOT_TODAY)
   */
  afficheInfoRecalculStatut = computed<boolean>(() => {
    const liv = this.livraison();
    if (!liv) return false;
    return liv.statutLivraison === 'NOT_TODAY' || liv.statutLivraison === 'EN_ATTENTE';
  });

  ngOnInit(): void {
    this.initForm();
    const idLivraison = Number(this.route.snapshot.paramMap.get('id'));
    if (!idLivraison) {
      this.errorMessage.set('Identifiant de livraison invalide.');
      this.isLoading.set(false);
      return;
    }
    this.chargerLivraison(idLivraison);
  }

  initForm(): void {
    this.editForm = this.fb.group({
      titreLivraison: ['', [Validators.required, Validators.minLength(3), Validators.maxLength(120)]],
      adresseLivraison: ['', [Validators.required, Validators.minLength(5), Validators.maxLength(255)]],
      dateLivraison: ['', Validators.required],
      heureLivraison: ['', Validators.required],
      observations: ['', Validators.maxLength(500)]
    });
  }

  chargerLivraison(idLivraison: number): void {
    this.isLoading.set(true);
    this.errorMessage.set('');

    this.livraisonService.getLivraisonById(idLivraison).subscribe({
      next: (data) => {
        this.livraison.set(data);
        this.remplirFormulaire(data);
        if (!canModifierLivraison(data)) {
          this.editForm.disable();
        }
        this.isLoading.set(false);
      },
      error: (error) => {
        console.error('Erreur chargement livraison:', error);
        this.errorMessage.set(
          error.error?.message || 'Impossible de charger les informations de cette livraison.'
        );
        this.isLoading.set(false);
      }
    });
  }

  remplirFormulaire(livraison: LivraisonResponseDto): void {
    this.editForm.reset({
      titreLivraison: livraison.titreLivraison || '',
      adresseLivraison: livraison.adresseLivraison || '',
      dateLivraison: livraison.dateLivraison || '',
      heureLivraison: livraison.heureLivraison ? livraison.heureLivraison.substring(0, 5) : '',
      observations: livraison.observations || ''
    });
    this.editForm.markAsPristine();
    this.editForm.markAsUntouched();
  }

  reinitialiserFormulaire(): void {
    const liv = this.livraison();
    if (!liv) return;
    this.remplirFormulaire(liv);
    this.toastr.info('Les champs ont été restaurés à leurs valeurs initiales.', 'Formulaire réinitialisé');
  }

  onSubmit(): void {
    const liv = this.livraison();
    if (!liv || !this.estModifiable()) return;

    if (this.editForm.invalid) {
      this.editForm.markAllAsTouched();
      this.toastr.warning('Veuillez corriger les champs signalés avant d’enregistrer.', 'Formulaire incomplet');
      return;
    }

    this.isSaving.set(true);

    const formVal = this.editForm.value;
    const request: LivraisonRequestDto = {
      titreLivraison: formVal.titreLivraison.trim(),
      adresseLivraison: formVal.adresseLivraison.trim(),
      dateLivraison: formVal.dateLivraison,
      heureLivraison: this.livraisonService.formatTimeForApi(formVal.heureLivraison),
      observations: formVal.observations?.trim() || undefined,
      idLignesReservation: [] // Conserve les lignes existantes côté Back-End
    };

    this.livraisonService.modifierLivraison(liv.idLivraison, request).subscribe({
      next: (updated) => {
        this.isSaving.set(false);
        this.notificationPersist.refreshCount();
        this.toastr.success('Les modifications de la livraison ont été enregistrées.', 'Livraison mise à jour');
        this.router.navigate(['/admin/livraisons', updated.idLivraison]);
      },
      error: (error) => {
        console.error('Erreur modification livraison:', error);
        this.isSaving.set(false);
        this.toastr.error(
          error.error?.message || 'Erreur lors de la modification de la livraison.',
          'Échec de la mise à jour'
        );
      }
    });
  }

  annuler(): void {
    const liv = this.livraison();
    if (liv) {
      this.router.navigate(['/admin/livraisons', liv.idLivraison]);
    } else {
      this.router.navigate(['/admin/livraisons']);
    }
  }

  get f() {
    return this.editForm.controls;
  }

  getStatutBadgeClass(statut: StatutLivraison): string {
    const map: Record<StatutLivraison, string> = {
      NOT_TODAY: 'status-not-today',
      EN_ATTENTE: 'status-attente',
      EN_COURS: 'status-en-cours',
      LIVREE: 'status-livree',
      RETOUR: 'status-retour',
      RETOUR_PARTIEL: 'status-retour-partiel',
      RETOURNEE: 'status-retournee',
      ANNULEE: 'status-annulee'
    };
    return map[statut] || 'status-not-today';
  }

  getStatutIcon(statut: StatutLivraison): string {
    const icons: Record<StatutLivraison, string> = {
      NOT_TODAY: 'event_upcoming',
      EN_ATTENTE: 'schedule',
      EN_COURS: 'local_shipping',
      LIVREE: 'check_circle',
      RETOUR: 'assignment_return',
      RETOUR_PARTIEL: 'pie_chart',
      RETOURNEE: 'inventory',
      ANNULEE: 'cancel'
    };
    return icons[statut] || 'local_shipping';
  }

  getInitiales(nom?: string, prenom?: string): string {
    const p = (prenom || '').trim().charAt(0).toUpperCase();
    const n = (nom || '').trim().charAt(0).toUpperCase();
    return `${p}${n}` || 'CL';
  }

  formatDate(dateStr?: string): string {
    if (!dateStr) return '—';
    const d = new Date(dateStr);
    if (isNaN(d.getTime())) return dateStr;
    return d.toLocaleDateString('fr-FR', {
      day: '2-digit',
      month: 'short',
      year: 'numeric'
    });
  }

  isFieldInvalid(controlName: string): boolean {
    const control = this.editForm.get(controlName);
    return !!(control && control.invalid && control.touched);
  }

  isFormDirty(): boolean {
    return this.editForm.dirty;
  }
}
