import {Component, OnInit, inject, signal, DestroyRef} from '@angular/core';
import { CommonModule } from '@angular/common';
import { Router } from '@angular/router';
import { AvisService } from '../../../services/avis.service';
import { AvisResponseDto, StatutAvis } from '../../../core/models/avis.model';
import {RealtimeSyncService} from '../../../core/services/realtime-sync.service';
import {takeUntilDestroyed} from '@angular/core/rxjs-interop';
import {ConfirmationService} from '../../../core/services/confirmation.service';
import {NotificationService} from '../../../services/notification.service';

@Component({
  selector: 'app-mes-avis',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './mes-avis.component.html',
  styleUrl: './mes-avis.component.scss'
})
export class MesAvisComponent implements OnInit {
  private avisService = inject(AvisService);
  private router = inject(Router);
  private confirmationService = inject(ConfirmationService);
  private notificationService = inject(NotificationService);

  avisList = signal<AvisResponseDto[]>([]);
  loading = signal(false);
  errorMessage = signal('');
  StatutAvis = StatutAvis;

  private realtimeSync = inject(RealtimeSyncService);
  private destroyRef = inject(DestroyRef);

  ngOnInit(): void {
    this.loadMesAvis();

    this.realtimeSync
      .onModuleUpdate('AVIS')
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => {
        this.loadMesAvis(true);
      });
  }

  loadMesAvis(silent: boolean = false): void {
    if (!silent) this.loading.set(true);
    this.avisService.getMesAvis().subscribe({
      next: (avis) => {
        this.avisList.set(avis);
        this.loading.set(false);
      },
      error: () => {
        this.errorMessage.set('Erreur lors du chargement');
        this.loading.set(false);
      }
    });
  }

  getStatutLabel(statut: StatutAvis): string {
    switch (statut) {
      case StatutAvis.EN_ATTENTE: return 'En attente';
      case StatutAvis.APPROUVE: return 'Approuvé';
      case StatutAvis.REJETE: return 'Rejeté';
      case StatutAvis.SIGNALE: return 'Signalé';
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

  modifierAvis(avis: AvisResponseDto): void {
    this.router.navigate(['/client/avis/modifier', avis.idAvis]);
  }

  async supprimerAvis(avis: AvisResponseDto): Promise<void> {
    const confirmed = await this.confirmationService.confirm({
      title: 'Supprimer mon avis',
      message: `Êtes-vous sûr de vouloir supprimer votre avis sur <strong>${avis.nomProduit}</strong> ?`,
      confirmText: 'Supprimer',
      cancelText: 'Annuler',
      type: 'danger'
    });

    if (!confirmed) return;

    this.avisService.supprimerAvis(avis.idAvis).subscribe({
      next: () => {
        this.avisList.update(list => list.filter(a => a.idAvis !== avis.idAvis));
        this.notificationService.success('Votre avis a été supprimé.');
      },
      error: () => {
        this.notificationService.error('Erreur lors de la suppression de l\'avis.');
      }
    });
  }

}
