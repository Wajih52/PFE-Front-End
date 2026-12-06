// src/app/features/admin/pointage-admin/pointage-admin.component.ts

import {Component, OnInit, signal, computed, inject, DestroyRef} from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { PointageService } from '../../../../services/pointage.service';
import { PointageResponse, StatistiquesPointage, PointageRequest } from '../../../../core/models/pointage.model';
import { StatutPointage, StatutPointageLabels, StatutPointageColors, StatutPointageIcons } from '../../../../core/models/pointage.enums';
import {UtilisateurService} from '../../../../services/utilisateur.service';
import {UserResponse} from '../../../../core/models';
import {RouterModule} from '@angular/router';
import {RealtimeSyncService} from '../../../../core/services/realtime-sync.service';
import {ToastrService} from 'ngx-toastr';
import {takeUntilDestroyed} from '@angular/core/rxjs-interop';
import {ConfirmationService} from '../../../../core/services/confirmation.service';
import {NotificationService} from '../../../../services/notification.service';

interface Utilisateur {
  idUtilisateur: number;
  nom: string;
  prenom: string;
  pseudo: string;
  poste?: string;
}

@Component({
  selector: 'app-pointage-admin',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterModule],
  templateUrl: './pointage-admin.component.html',
  styleUrl: './pointage-admin.component.scss'
})
export class PointageAdminComponent implements OnInit {

  private utilisateurService=inject(UtilisateurService)
  private confirmationService = inject(ConfirmationService);
  private notificationService = inject(NotificationService);

  // Signals pour la vue globale
  pointagesAujourdhui = signal<PointageResponse[]>([]);
  pointagesPeriode = signal<PointageResponse[]>([]);
  employesAbsents = signal<number[]>([]);

  // Signals pour les filtres
  dateDebut = signal<string>(this.getFirstDayOfMonth());
  dateFin = signal<string>(this.getTodayString());
  statutFiltre = signal<StatutPointage | ''>('');
  employeFiltre = signal<number | null>(null);

  // Signals pour la gestion
  showCreateModal = signal(false);
  showEditModal = signal(false);
  selectedPointage = signal<PointageResponse | null>(null);
  isLoading = signal(false);

  // Formulaires
  createForm = signal<PointageRequest>({
    dateTravail: this.getTodayString(),
    heureDebut: undefined,
    heureFin: undefined,
    statutPointage: StatutPointage.PRESENT,
    description: '',
    idUtilisateur: undefined
  });

  editForm = signal<PointageRequest>({
    dateTravail: '',
    heureDebut: undefined,
    heureFin: undefined,
    statutPointage: StatutPointage.PRESENT,
    description: ''
  });

  // Liste des employés (à charger depuis votre service utilisateur)
  employes = signal<UserResponse[]>([]);

  // Employé sélectionné pour statistiques
  employeStatsId = signal<number | null>(null);
  statistiquesEmploye = signal<StatistiquesPointage | null>(null);

  // Vue active
  activeView = signal<'global' | 'employe' | 'stats'>('global');

  // Computed
  pointagesFiltres = computed(() => {
    let pointages = this.pointagesPeriode();

    if (this.statutFiltre()) {
      pointages = pointages.filter(p => p.statutPointage === this.statutFiltre());
    }

    if (this.employeFiltre()) {
      pointages = pointages.filter(p => p.idUtilisateur === this.employeFiltre());
    }

    return pointages;
  });

  nombrePresents = computed(() =>
    this.pointagesAujourdhui().filter(p => p.statutPointage === StatutPointage.PRESENT).length
  );

  nombreAbsents = computed(() =>
    this.pointagesAujourdhui().filter(p => p.statutPointage === StatutPointage.ABSENT).length
  );

  nombreRetards = computed(() =>
    this.pointagesAujourdhui().filter(p => p.statutPointage === StatutPointage.EN_RETARD).length
  );

  nombreConges = computed(() =>
    this.pointagesAujourdhui().filter(p => p.statutPointage === StatutPointage.EN_CONGE).length
  );
// Propriétés pour le tri
  triColonne = signal<'date' | 'employe' | 'heures' | ''>('');
  triOrdre = signal<'asc' | 'desc'>('asc');

  // Méthode de tri
  trierTableau(colonne: 'date' | 'employe' | 'heures'): void {
    if (this.triColonne() === colonne) {
      // Inverser l'ordre si on clique sur la même colonne
      this.triOrdre.set(this.triOrdre() === 'asc' ? 'desc' : 'asc');
    } else {
      this.triColonne.set(colonne);
      this.triOrdre.set('asc');
    }

    this.appliquerTri();
  }


  // Helpers
  readonly statutLabels = StatutPointageLabels;
  readonly statutColors = StatutPointageColors;
  readonly statutIcons = StatutPointageIcons;
  readonly StatutPointage = StatutPointage;

  private realtimeSync = inject(RealtimeSyncService);
  private toastr = inject(ToastrService);
  private destroyRef = inject(DestroyRef);

  constructor(private pointageService: PointageService) {}

  ngOnInit(): void {
    this.loadPointagesAujourdhui();
    this.loadPointagesPeriode();
    this.loadEmployes();

    this.realtimeSync
      .onModuleUpdate('POINTAGE')
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((event) => {
        if (!this.showCreateModal() && !this.showEditModal()) {
          this.loadPointagesAujourdhui(true);
          this.loadPointagesPeriode(true);
        }
        if (event.message) {
          this.toastr.info(event.message, 'Pointage en direct');
        }
      });

  }


  // Appliquer le tri
  appliquerTri(): void {
    const pointages = [...this.pointagesFiltres()];
    const colonne = this.triColonne();
    const ordre = this.triOrdre();

    if (!colonne) return;

    pointages.sort((a, b) => {
      let comparaison = 0;

      switch (colonne) {
        case 'date':
          comparaison = new Date(a.dateTravail).getTime() - new Date(b.dateTravail).getTime();
          break;
        case 'employe':
          const nomA = `${a.nomUtilisateur} ${a.prenomUtilisateur}`.toLowerCase();
          const nomB = `${b.nomUtilisateur} ${b.prenomUtilisateur}`.toLowerCase();
          comparaison = nomA.localeCompare(nomB);
          break;
        case 'heures':
          comparaison = (a.totalHeures || 0) - (b.totalHeures || 0);
          break;
      }

      return ordre === 'asc' ? comparaison : -comparaison;
    });

    // Mettre à jour le signal avec les données triées
    this.pointagesPeriode.set(pointages);
  }

// Obtenir l'icône du tri
  getTriIcon(colonne: 'date' | 'employe' | 'heures'): string {
    if (this.triColonne() !== colonne) return '';
    return this.triOrdre() === 'asc' ? '↑' : '↓';
  }

  // ============ CHARGEMENT DES DONNÉES ============

  loadPointagesAujourdhui(silent : boolean = false): void {
    if(!silent) {
      this.isLoading.set(true);
    }

    this.pointageService.getPointagesAujourdhui().subscribe({
      next: (pointages) => {
        this.pointagesAujourdhui.set(pointages);
        this.isLoading.set(false);
      },
      error: (error) => {
        console.error('Erreur chargement pointages:', error);
        this.isLoading.set(false);
      }
    });
  }

  loadPointagesPeriode(silent : boolean = false ): void {
    if(!silent) {
      this.isLoading.set(true);
    }

    this.pointageService.getTousLesPointages(
      this.dateDebut(),
      this.dateFin()
    ).subscribe({
      next: (pointages) => {
        this.pointagesPeriode.set(pointages);
        this.isLoading.set(false);
      },
      error: (error) => {
        console.error('Erreur chargement période:', error);
        this.isLoading.set(false);
      }
    });
  }
  /**
   * Charger la liste des employés disponibles
   */
  loadEmployes(): void {
    this.utilisateurService.getAllUtilisateurs().subscribe({
      next: (users) => {
        // Filtrer uniquement les employés actifs avec rôle EMPLOYE
        this.employes.set(users.filter(u =>
          u.etatCompte === 'ACTIVE' &&
          u.roles.some(r => r === 'EMPLOYE' || r === 'MANAGER' || r === 'ADMIN')
        ));
      },
      error: (error) => {
        console.error('Erreur chargement employés:', error);
      }
    });
  }
  loadEmployesAbsents(): void {
    const today = this.getTodayString();

    this.pointageService.getEmployesAbsents(today).subscribe({
      next: (ids) => {
        this.employesAbsents.set(ids);
      },
      error: (error) => {
        console.error('Erreur chargement absents:', error);
      }
    });
  }

  loadStatistiquesEmploye(idEmploye: number): void {
    this.isLoading.set(true);

    this.pointageService.getStatistiquesEmploye(
      idEmploye,
      this.dateDebut(),
      this.dateFin()
    ).subscribe({
      next: (stats) => {
        this.statistiquesEmploye.set(stats);
        this.isLoading.set(false);
      },
      error: (error) => {
        console.error('Erreur chargement statistiques:', error);
        this.isLoading.set(false);
      }
    });
  }

  // ============ FILTRES ============

  appliquerFiltres(): void {
    this.loadPointagesPeriode();
  }

  reinitialiserFiltres(): void {
    this.dateDebut.set(this.getFirstDayOfMonth());
    this.dateFin.set(this.getTodayString());
    this.statutFiltre.set('');
    this.employeFiltre.set(null);
    this.loadPointagesPeriode();
  }

  // ============ GESTION DES POINTAGES ============

  openCreateModal(): void {
    this.createForm.set({
      dateTravail: this.getTodayString(),
      heureDebut: undefined,
      heureFin: undefined,
      statutPointage: StatutPointage.PRESENT,
      description: '',
      idUtilisateur: undefined
    });
    this.showCreateModal.set(true);
  }

  closeCreateModal(): void {
    this.showCreateModal.set(false);
  }

  creerPointage(): void {
    const form = this.createForm();
    if (!form.idUtilisateur || !form.dateTravail) {
      this.notificationService.warning('Veuillez remplir tous les champs obligatoires.');
      return;
    }

    this.isLoading.set(true);
    this.pointageService.creerPointageManuel(form).subscribe({
      next: () => {
        this.closeCreateModal();
        this.loadPointagesAujourdhui();
        this.loadPointagesPeriode();
        this.isLoading.set(false);
        this.notificationService.success('Pointage créé avec succès !');
      },
      error: (error) => {
        this.isLoading.set(false);
        this.notificationService.error(error.error?.message || 'Erreur lors de la création');
      }
    });
  }

  openEditModal(pointage: PointageResponse): void {
    this.selectedPointage.set(pointage);
    this.editForm.set({
      dateTravail: pointage.dateTravail,
      heureDebut: pointage.heureDebut,
      heureFin: pointage.heureFin,
      statutPointage: pointage.statutPointage,
      description: pointage.description || ''
    });
    this.showEditModal.set(true);
  }

  closeEditModal(): void {
    this.showEditModal.set(false);
    this.selectedPointage.set(null);
  }

  modifierPointage(): void {
    const pointage = this.selectedPointage();
    if (!pointage) return;

    this.isLoading.set(true);
    this.pointageService.modifierPointage(
      pointage.idPointage,
      this.editForm()
    ).subscribe({
      next: () => {
        this.closeEditModal();
        this.loadPointagesAujourdhui();
        this.loadPointagesPeriode();
        this.isLoading.set(false);
        this.notificationService.success('Pointage modifié avec succès !');
      },
      error: (error) => {
        this.isLoading.set(false);
        this.notificationService.error(error.error?.message || 'Erreur lors de la modification');
      }
    });
  }

  async supprimerPointage(idPointage: number): Promise<void> {
    const confirmed = await this.confirmationService.confirm({
      title: 'Supprimer le pointage',
      message: 'Êtes-vous sûr de vouloir supprimer ce pointage ? Cette action est irréversible.',
      confirmText: 'Supprimer',
      cancelText: 'Annuler',
      type: 'danger'
    });

    if (!confirmed) return;

    this.isLoading.set(true);
    this.pointageService.supprimerPointage(idPointage).subscribe({
      next: () => {
        this.loadPointagesAujourdhui();
        this.loadPointagesPeriode();
        this.isLoading.set(false);
        this.notificationService.success('Pointage supprimé avec succès !');
      },
      error: (error) => {
        this.isLoading.set(false);
        this.notificationService.error(error.error?.message || 'Erreur lors de la suppression');
      }
    });
  }

  async marquerAbsents(): Promise<void> {
    const confirmed = await this.confirmationService.confirm({
      title: 'Marquer les absents',
      message: 'Marquer tous les employés sans pointage aujourd\'hui comme absents ?',
      confirmText: 'Oui, marquer',
      cancelText: 'Annuler',
      type: 'warning'
    });

    if (!confirmed) return;

    this.isLoading.set(true);
    this.pointageService.marquerAbsents().subscribe({
      next: () => {
        this.loadPointagesAujourdhui();
        this.loadPointagesPeriode();
        this.isLoading.set(false);
        this.notificationService.success('Absents marqués avec succès !');
      },
      error: (error) => {
        this.isLoading.set(false);
        this.notificationService.error(error.error?.message || 'Erreur lors du marquage des absents');
      }
    });
  }
  // ============ NAVIGATION ============

  changerVue(vue: 'global' | 'employe' | 'stats'): void {
    this.activeView.set(vue);

    if (vue === 'global') {
      this.loadPointagesAujourdhui();
    }
  }

  voirDetailsEmploye(idEmploye: number): void {
    this.employeStatsId.set(idEmploye);
    this.loadStatistiquesEmploye(idEmploye);
    this.changerVue('stats');
  }

  // ============ UTILITAIRES ============

  getStatutColor(statut: string): string {
    return this.statutColors[statut as keyof typeof StatutPointageColors] || '#95a5a6';
  }

  getStatutLabel(statut: string): string {
    return this.statutLabels[statut as keyof typeof StatutPointageLabels] || statut;
  }

  getStatutIcon(statut: string): string {
    return this.statutIcons[statut as keyof typeof StatutPointageIcons] || '📌';
  }

  private getTodayString(): string {
    const today = new Date();
    return today.toISOString().split('T')[0];
  }

  private getFirstDayOfMonth(): string {
    const today = new Date();
    const firstDay = new Date(today.getFullYear(), today.getMonth(), 1);
    return firstDay.toISOString().split('T')[0];
  }

  updateCreateFormField(field: keyof PointageRequest, value: any): void {
    this.createForm.update(form => ({ ...form, [field]: value }));
  }

  updateEditFormField(field: keyof PointageRequest, value: any): void {
    this.editForm.update(form => ({ ...form, [field]: value }));
  }
}
