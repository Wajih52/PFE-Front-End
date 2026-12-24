import { Component, OnInit, Input, Output, EventEmitter, HostListener, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { forkJoin } from 'rxjs';
import {
  LucideAngularModule,
  FileUser,
  ShieldCheck,
  Plus,
  Trash2
} from 'lucide-angular';
import { UtilisateurRoleService } from '../../../../services/utilisateur-role.service';
import { UtilisateurRoleResponse } from '../../../../core/models/utilisateur-role-response.model';
import { RoleResponse } from '../../../../core/models';
import { ConfirmationService } from '../../../../core/services/confirmation.service';

@Component({
  selector: 'app-manage-user-roles-modal',
  standalone: true,
  imports: [CommonModule, FormsModule, LucideAngularModule],
  templateUrl: './manage-user-roles-modal.component.html',
  styleUrls: ['./manage-user-roles-modal.component.scss']
})
export class ManageUserRolesModalComponent implements OnInit {
  @Input() utilisateurId!: number;
  @Input() utilisateurPseudo!: string;
  @Output() close = new EventEmitter<void>();
  @Output() rolesUpdated = new EventEmitter<void>();

  private utilisateurRoleService = inject(UtilisateurRoleService);
  private confirmationService = inject(ConfirmationService);

  readonly FileUser = FileUser;
  readonly ShieldCheck = ShieldCheck;
  readonly Plus = Plus;
  readonly Trash2 = Trash2;

  isVisible = false;
  isLoading = false;

  utilisateurRoles: UtilisateurRoleResponse[] = [];
  allRolesDisponibles: RoleResponse[] = [];
  rolesNonAttribues: RoleResponse[] = [];

  selectedRoleIdToAdd: number | null = null;
  errorMessage = '';
  successMessage = '';

  ngOnInit(): void {}

  @HostListener('document:keydown.escape')
  onEscapePress(): void {
    if (this.isVisible) {
      this.closeModal();
    }
  }

  open(): void {
    this.isVisible = true;
    this.selectedRoleIdToAdd = null;
    this.clearMessages();
    this.loadData();
  }

  closeModal(): void {
    this.isVisible = false;
    this.selectedRoleIdToAdd = null;
    this.clearMessages();
    this.close.emit();
  }

  loadData(): void {
    if (!this.utilisateurId) return;

    this.isLoading = true;
    forkJoin({
      userRoles: this.utilisateurRoleService.getRolesWithDetailsByUtilisateur(this.utilisateurId),
      allRoles: this.utilisateurRoleService.getAllRolesDisponibles()
    }).subscribe({
      next: ({ userRoles, allRoles }) => {
        this.utilisateurRoles = userRoles || [];
        this.allRolesDisponibles = allRoles || [];
        this.updateRolesNonAttribues();
        this.isLoading = false;
      },
      error: (error) => {
        this.errorMessage = error.error?.message || 'Erreur lors du chargement des rôles';
        console.error('Erreur chargement rôles:', error);
        this.isLoading = false;
      }
    });
  }

  updateRolesNonAttribues(): void {
    const rolesAttribuesIds = this.utilisateurRoles.map(ur => ur.idRole);
    this.rolesNonAttribues = this.allRolesDisponibles.filter(
      role => !rolesAttribuesIds.includes(role.id) && role.active !== false
    );
  }

  addRole(): void {
    if (!this.selectedRoleIdToAdd) {
      this.errorMessage = 'Veuillez sélectionner un rôle à attribuer';
      return;
    }

    this.isLoading = true;
    this.clearMessages();

    this.utilisateurRoleService
      .addRoleToUtilisateur(this.utilisateurId, Number(this.selectedRoleIdToAdd))
      .subscribe({
        next: () => {
          this.successMessage = 'Rôle attribué avec succès';
          this.selectedRoleIdToAdd = null;
          this.loadData();
          this.rolesUpdated.emit();
        },
        error: (error) => {
          this.errorMessage = error.error?.message || 'Erreur lors de l\'attribution du rôle';
          this.isLoading = false;
        }
      });
  }

  async deleteRole(utilisateurRole: UtilisateurRoleResponse): Promise<void> {
    if (this.utilisateurRoles.length <= 1) {
      this.errorMessage = 'L\'utilisateur doit conserver au moins un rôle';
      return;
    }

    const confirmed = await this.confirmationService.confirm({
      title: 'Retirer le rôle',
      message: `Êtes-vous sûr de vouloir retirer le rôle <strong>"${utilisateurRole.nomRole}"</strong> à <strong>${this.utilisateurPseudo}</strong> ?`,
      confirmText: 'Retirer',
      cancelText: 'Annuler',
      type: 'danger'
    });

    if (!confirmed) return;

    this.isLoading = true;
    this.clearMessages();

    this.utilisateurRoleService
      .deleteUtilisateurRole(utilisateurRole.idUtilisateurRole)
      .subscribe({
        next: () => {
          this.successMessage = 'Rôle retiré avec succès';
          this.loadData();
          this.rolesUpdated.emit();
        },
        error: (error) => {
          this.errorMessage = error.error?.message || 'Erreur lors de la suppression du rôle';
          this.isLoading = false;
        }
      });
  }

  getRoleBadgeClass(nomRole: string): string {
    const role = (nomRole || '').toUpperCase();
    if (role === 'ADMIN') return 'role-admin';
    if (role === 'CLIENT') return 'role-client';
    if (role === 'EMPLOYE') return 'role-employe';
    if (role === 'MANAGER') return 'role-manager';
    return 'role-custom';
  }

  formatDate(dateString: string): string {
    if (!dateString) return '—';
    const date = new Date(dateString);
    return date.toLocaleDateString('fr-FR', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    });
  }

  clearMessages(): void {
    this.errorMessage = '';
    this.successMessage = '';
  }
}
