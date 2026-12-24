import { Component, HostListener, OnInit, PLATFORM_ID, inject } from '@angular/core';
import { CommonModule, isPlatformBrowser } from '@angular/common';
import {
  FormBuilder,
  FormGroup,
  FormsModule,
  ReactiveFormsModule,
  Validators
} from '@angular/forms';
import {
  LucideAngularModule,
  Shield,
  ShieldCheck,
  ShieldOff,
  Lock,
  Plus,
  Search,
  Users,
  Edit3,
  Trash2,
  Power,
  X,
  Download,
  RotateCcw
} from 'lucide-angular';
import { RoleService } from '../../../../services/role.service';
import {
  RoleRequest,
  RoleResponse,
  UtilisateurRoleWithUserDto
} from '../../../../core/models';
import { ConfirmationService } from '../../../../core/services/confirmation.service';
import { ActionSensibleService } from '../../../../core/services/action-sensible.service';
import { variables } from '../../../../core/environement/variables';

@Component({
  selector: 'app-roles-management',
  standalone: true,
  imports: [CommonModule, FormsModule, ReactiveFormsModule, LucideAngularModule],
  templateUrl: './roles-management.component.html',
  styleUrls: ['./roles-management.component.scss']
})
export class RolesManagementComponent implements OnInit {
  private roleService = inject(RoleService);
  private fb = inject(FormBuilder);
  private confirmationService = inject(ConfirmationService);
  private actionSensibleService = inject(ActionSensibleService);
  private platformId = inject(PLATFORM_ID);

  readonly IMAGE_BASE_URL = `${variables.apiImg}`;
  readonly SYSTEM_ROLES = ['ADMIN', 'CLIENT', 'MANAGER', 'EMPLOYE'];

  // Icônes Lucide
  readonly Shield = Shield;
  readonly ShieldCheck = ShieldCheck;
  readonly ShieldOff = ShieldOff;
  readonly Lock = Lock;
  readonly Plus = Plus;
  readonly Search = Search;
  readonly Users = Users;
  readonly Edit3 = Edit3;
  readonly Trash2 = Trash2;
  readonly Power = Power;
  readonly X = X;
  readonly Download = Download;
  readonly RotateCcw = RotateCcw;

  roles: RoleResponse[] = [];
  filteredRoles: RoleResponse[] = [];
  selectedRole: RoleResponse | null = null;
  usersForSelectedRole: UtilisateurRoleWithUserDto[] = [];

  stats = {
    total: 0,
    actifs: 0,
    inactifs: 0,
    systemes: 0
  };

  isLoading = false;
  isSubmitting = false;

  // Filtres & recherche
  searchTerm = '';
  statusFilter: 'ALL' | 'ACTIF' | 'INACTIF' = 'ALL';

  // Modales
  showAddModal = false;
  showEditModal = false;
  showUsersModal = false;
  showImageModal = false;
  selectedImage = '';
  isZoomed = false;
  failedUserImages = new Set<number>();

  // Messages
  successMessage = '';
  errorMessage = '';

  // Formulaires
  roleForm!: FormGroup;
  editForm!: FormGroup;

  // Pagination
  currentPage = 1;
  itemsPerPage = 10;

  // Tri
  sortColumn: keyof RoleResponse = 'id';
  sortDirection: 'asc' | 'desc' = 'asc';

  get paginatedRoles(): RoleResponse[] {
    const start = (this.currentPage - 1) * this.itemsPerPage;
    return this.filteredRoles.slice(start, start + this.itemsPerPage);
  }

  get totalPages(): number {
    return Math.max(1, Math.ceil(this.filteredRoles.length / this.itemsPerPage));
  }

  get pageNumbers(): number[] {
    return Array.from({ length: this.totalPages }, (_, i) => i + 1);
  }

  ngOnInit(): void {
    this.initForms();
    this.loadRoles();
  }

  @HostListener('document:keydown.escape')
  onEscapePress(): void {
    if (this.showImageModal) {
      this.closeImageModal();
    } else if (this.showUsersModal) {
      this.closeUsersModal();
    } else if (this.showEditModal) {
      this.closeEditModal();
    } else if (this.showAddModal) {
      this.closeAddModal();
    }
  }

  initForms(): void {
    this.roleForm = this.fb.group({
      nom: ['', [Validators.required, Validators.minLength(2), Validators.maxLength(50)]],
      description: ['', [Validators.maxLength(255)]]
    });

    this.editForm = this.fb.group({
      nom: ['', [Validators.required, Validators.minLength(2), Validators.maxLength(50)]],
      description: ['', [Validators.maxLength(255)]]
    });
  }

  loadRoles(): void {
    this.isLoading = true;
    this.roleService.getAllRoles().subscribe({
      next: (data) => {
        this.roles = data || [];
        this.calculateStats();
        this.applyFilters();
        this.isLoading = false;
      },
      error: (error) => {
        console.error('Erreur lors du chargement des rôles:', error);
        this.showError(this.extractErrorMessage(error, 'Erreur lors du chargement des rôles'));
        this.isLoading = false;
      }
    });
  }

  calculateStats(): void {
    this.stats.total = this.roles.length;
    this.stats.actifs = this.roles.filter((r) => r.active).length;
    this.stats.inactifs = this.roles.filter((r) => !r.active).length;
    this.stats.systemes = this.roles.filter((r) => this.isSystemRole(r.nom)).length;
  }

  setStatusFilter(filter: 'ALL' | 'ACTIF' | 'INACTIF'): void {
    this.statusFilter = filter;
    this.applyFilters();
  }

  resetFilters(): void {
    this.searchTerm = '';
    this.statusFilter = 'ALL';
    this.applyFilters();
  }

  applyFilters(): void {
    const query = this.searchTerm.trim().toLowerCase();

    const filtered = this.roles.filter((role) => {
      const matchesStatus =
        this.statusFilter === 'ALL' ||
        (this.statusFilter === 'ACTIF' && role.active) ||
        (this.statusFilter === 'INACTIF' && !role.active);

      const matchesSearch =
        !query ||
        (role.nom || '').toLowerCase().includes(query) ||
        (role.description || '').toLowerCase().includes(query) ||
        String(role.id).includes(query);

      return matchesStatus && matchesSearch;
    });

    this.filteredRoles = this.sortList(filtered);
    this.currentPage = 1;
  }

  sortBy(column: keyof RoleResponse): void {
    if (this.sortColumn === column) {
      this.sortDirection = this.sortDirection === 'asc' ? 'desc' : 'asc';
    } else {
      this.sortColumn = column;
      this.sortDirection = 'asc';
    }
    this.filteredRoles = this.sortList([...this.filteredRoles]);
  }

  private sortList(list: RoleResponse[]): RoleResponse[] {
    return list.sort((a, b) => {
      const valA = a[this.sortColumn];
      const valB = b[this.sortColumn];

      if (valA == null && valB == null) return 0;
      if (valA == null) return 1;
      if (valB == null) return -1;

      let comparison = 0;
      if (typeof valA === 'string' && typeof valB === 'string') {
        comparison = valA.localeCompare(valB, 'fr', { sensitivity: 'base' });
      } else if (typeof valA === 'boolean' && typeof valB === 'boolean') {
        comparison = valA === valB ? 0 : valA ? -1 : 1;
      } else {
        comparison = valA < valB ? -1 : valA > valB ? 1 : 0;
      }

      return this.sortDirection === 'asc' ? comparison : -comparison;
    });
  }

  goToPage(page: number): void {
    if (page >= 1 && page <= this.totalPages) {
      this.currentPage = page;
    }
  }

  // ==========================================
  // CRÉATION D'UN RÔLE
  // ==========================================
  openAddModal(): void {
    this.roleForm.reset({ nom: '', description: '' });
    this.clearMessages();
    this.showAddModal = true;
  }

  closeAddModal(): void {
    this.showAddModal = false;
    this.roleForm.reset();
  }

  addRole(): void {
    if (this.roleForm.invalid) {
      this.roleForm.markAllAsTouched();
      return;
    }

    this.isSubmitting = true;
    const rawValue = this.roleForm.value;
    const roleData: RoleRequest = {
      nom: (rawValue.nom || '').trim().toUpperCase(),
      description: (rawValue.description || '').trim()
    };

    this.roleService.createRole(roleData).subscribe({
      next: () => {
        this.isSubmitting = false;
        this.closeAddModal();
        this.showSuccess(`Le rôle "${roleData.nom}" a été créé avec succès.`);
        this.loadRoles();
      },
      error: (error) => {
        this.isSubmitting = false;
        this.showError(this.extractErrorMessage(error, 'Erreur lors de la création du rôle'));
      }
    });
  }

  // ==========================================
  // ÉDITION D'UN RÔLE
  // ==========================================
  openEditModal(role: RoleResponse): void {
    this.selectedRole = role;
    this.editForm.patchValue({
      nom: role.nom,
      description: role.description || ''
    });

    if (this.isSystemRole(role.nom)) {
      this.editForm.get('nom')?.disable();
    } else {
      this.editForm.get('nom')?.enable();
    }

    this.clearMessages();
    this.showEditModal = true;
  }

  closeEditModal(): void {
    this.showEditModal = false;
    this.selectedRole = null;
    this.editForm.reset();
  }

  updateRole(): void {
    if (this.editForm.invalid || !this.selectedRole) {
      this.editForm.markAllAsTouched();
      return;
    }

    this.isSubmitting = true;
    const rawValue = this.editForm.getRawValue();
    const roleData: RoleRequest = {
      nom: this.isSystemRole(this.selectedRole.nom)
        ? this.selectedRole.nom
        : (rawValue.nom || '').trim().toUpperCase(),
      description: (rawValue.description || '').trim()
    };

    this.roleService.updateRole(this.selectedRole.id, roleData).subscribe({
      next: () => {
        this.isSubmitting = false;
        this.closeEditModal();
        this.showSuccess(`Le rôle "${roleData.nom}" a été mis à jour.`);
        this.loadRoles();
      },
      error: (error) => {
        this.isSubmitting = false;
        this.showError(this.extractErrorMessage(error, 'Erreur lors de la modification du rôle'));
      }
    });
  }

  // ==========================================
  // ACTIVATION / DÉSACTIVATION & SUPPRESSION
  // ==========================================
  toggleRoleStatus(role: RoleResponse): void {
    if (role.nom === 'ADMIN') {
      this.showError('Le rôle ADMIN ne peut pas être désactivé par sécurité.');
      return;
    }

    const action = role.active ? 'désactiver' : 'activer';
    const actionParticipe = role.active ? 'désactivé' : 'activé';

    this.confirmationService
      .confirm({
        title: `${role.active ? 'Désactiver' : 'Activer'} le rôle ${role.nom}`,
        message: role.active
          ? `Êtes-vous sûr de vouloir désactiver le rôle <strong>"${role.nom}"</strong> ? Tous les utilisateurs possédant ce rôle perdront immédiatement les accès associés.`
          : `Souhaitez-vous réactiver le rôle <strong>"${role.nom}"</strong> et rétablir les accès associés ?`,
        confirmText: role.active ? 'Désactiver' : 'Activer',
        cancelText: 'Annuler',
        type: role.active ? 'danger' : 'warning'
      })
      .then((confirmed) => {
        if (!confirmed) return;

        this.actionSensibleService
          .executer(
            'Vérification de sécurité',
            `Saisissez votre mot de passe pour ${action} le rôle "${role.nom}" :`,
            (headers) => this.roleService.toggleRoleStatus(role.id, headers)
          )
          .subscribe({
            next: () => {
              this.showSuccess(`Le rôle "${role.nom}" a été ${actionParticipe} avec succès.`);
              this.loadRoles();
            },
            error: (err) => {
              this.showError(
                this.extractErrorMessage(err, 'Erreur lors du changement de statut du rôle')
              );
            }
          });
      });
  }

  deleteRole(role: RoleResponse): void {
    if (this.isSystemRole(role.nom)) {
      this.showError(`Le rôle système "${role.nom}" est protégé et ne peut pas être supprimé.`);
      return;
    }

    this.confirmationService
      .confirm({
        title: 'Supprimer le rôle',
        message: `Êtes-vous sûr de vouloir supprimer définitivement le rôle <strong>"${role.nom}"</strong> ?`,
        confirmText: 'Supprimer',
        cancelText: 'Annuler',
        type: 'danger'
      })
      .then((confirmed) => {
        if (!confirmed) return;

        this.actionSensibleService
          .executer(
            'Vérification de sécurité',
            `Saisissez votre mot de passe pour supprimer le rôle "${role.nom}" :`,
            (headers) => this.roleService.deleteRole(role.id, headers)
          )
          .subscribe({
            next: () => {
              this.showSuccess(`Le rôle "${role.nom}" a été supprimé.`);
              this.loadRoles();
            },
            error: (err) => {
              this.showError(
                this.extractErrorMessage(err, 'Erreur lors de la suppression du rôle')
              );
            }
          });
      });
  }

  // ==========================================
  // UTILISATEURS ASSOCIÉS & APERÇU IMAGE
  // ==========================================
  showUsersForRole(role: RoleResponse): void {
    this.selectedRole = role;
    this.failedUserImages.clear();
    this.isLoading = true;

    this.roleService.getUsersByRole(role.id).subscribe({
      next: (data) => {
        this.usersForSelectedRole = data || [];
        this.showUsersModal = true;
        this.isLoading = false;
      },
      error: (err) => {
        console.error('Erreur chargement utilisateurs du rôle:', err);
        this.showError(
          this.extractErrorMessage(err, 'Erreur lors du chargement des utilisateurs associés')
        );
        this.isLoading = false;
      }
    });
  }

  closeUsersModal(): void {
    this.showUsersModal = false;
    this.selectedRole = null;
    this.usersForSelectedRole = [];
  }

  getUserImageUrl(imagePath?: string): string {
    if (!imagePath) return '';
    if (imagePath.startsWith('http') || imagePath.startsWith('data:')) {
      return imagePath;
    }
    return `${this.IMAGE_BASE_URL}${imagePath}`;
  }

  hasValidUserImage(userRole: UtilisateurRoleWithUserDto): boolean {
    return !!userRole.image && !this.failedUserImages.has(userRole.idUtilisateur);
  }

  onUserImageError(userId: number): void {
    this.failedUserImages.add(userId);
  }

  openImageModal(imagePath: string): void {
    const fullUrl = this.getUserImageUrl(imagePath);
    if (!fullUrl) return;
    this.selectedImage = fullUrl;
    this.isZoomed = false;
    this.showImageModal = true;
  }

  closeImageModal(): void {
    this.showImageModal = false;
    this.selectedImage = '';
    this.isZoomed = false;
  }

  downloadImage(imageUrl: string): void {
    if (!isPlatformBrowser(this.platformId) || !imageUrl) return;
    const link = document.createElement('a');
    link.href = imageUrl;
    link.target = '_blank';
    link.download = 'profil-utilisateur.jpg';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  }

  // ==========================================
  // UTILITAIRES
  // ==========================================
  isSystemRole(nom?: string): boolean {
    return this.SYSTEM_ROLES.includes((nom || '').toUpperCase());
  }

  getRoleBadgeClass(nom?: string): string {
    const upper = (nom || '').toUpperCase();
    if (upper === 'ADMIN') return 'role-admin';
    if (upper === 'CLIENT') return 'role-client';
    if (upper === 'EMPLOYE') return 'role-employe';
    if (upper === 'MANAGER') return 'role-manager';
    return 'role-custom';
  }

  formatDate(dateValue?: Date | string): string {
    if (!dateValue) return '—';
    const date = new Date(dateValue);
    if (Number.isNaN(date.getTime())) return '—';
    return date.toLocaleDateString('fr-FR', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    });
  }

  private extractErrorMessage(err: any, fallback: string): string {
    if (!err) return fallback;
    if (typeof err.error === 'string' && err.error.trim()) return err.error;
    return err.error?.message || err.error?.error || fallback;
  }

  showSuccess(message: string): void {
    this.errorMessage = '';
    this.successMessage = message;
    setTimeout(() => {
      if (this.successMessage === message) {
        this.successMessage = '';
      }
    }, 5000);
  }

  showError(message: string): void {
    this.successMessage = '';
    this.errorMessage = message;
  }

  clearMessages(): void {
    this.successMessage = '';
    this.errorMessage = '';
  }
}
