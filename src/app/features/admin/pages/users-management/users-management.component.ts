// src/app/features/admin/pages/users-management/users-management.component.ts

import { Component, DestroyRef, HostListener, OnInit, ViewChild, inject } from '@angular/core';
import { CommonModule, DatePipe } from '@angular/common';
import { FormBuilder, FormGroup, FormsModule, ReactiveFormsModule, Validators } from '@angular/forms';
import { HttpClient } from '@angular/common/http';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
  LucideAngularModule,
  UsersRound,
  UserPlus,
  ShieldX,
  ShieldCheck,
  ShieldMinus,
  Eye,
  FileUser,
  Trash2,
  FilePenLine
} from 'lucide-angular';

import { ConfirmationService } from '../../../../core/services/confirmation.service';
import { ImageService } from '../../../../core/services/image.service';
import { ActionSensibleService } from '../../../../core/services/action-sensible.service';
import { RealtimeSyncService } from '../../../../core/services/realtime-sync.service';
import { NotificationService } from '../../../../services/notification.service';
import { ManageUserRolesModalComponent } from '../manage-user-roles-modal/manage-user-roles-modal.component';
import { variables } from '../../../../core/environement/variables';

interface User {
  idUtilisateur: number;
  codeUtilisateur: string;
  nom: string;
  prenom: string;
  pseudo: string;
  email: string;
  telephone: number;
  genre?: string;
  adresse?: string;
  image?: string;
  etatCompte: string;
  roles: string[];
  poste?: string;
  dateEmbauche?: string;
  dateFinContrat?: string;
  statutEmploye?: string;
  bio?: string;
  dateCreation?: string;
}

interface Stats {
  total: number;
  actifs: number;
  suspendus: number;
  desactives: number;
}

@Component({
  selector: 'app-users-management',
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    ReactiveFormsModule,
    ManageUserRolesModalComponent,
    LucideAngularModule
  ],
  providers: [DatePipe],
  templateUrl: './users-management.component.html',
  styleUrl: './users-management.component.scss'
})
export class UsersManagementComponent implements OnInit {
  @ViewChild('manageRolesModal') manageRolesModal!: ManageUserRolesModalComponent;

  private http = inject(HttpClient);
  private confirmationService = inject(ConfirmationService);
  private fb = inject(FormBuilder);
  private imageService = inject(ImageService);
  private datePipe = inject(DatePipe);
  private actionSensibleService = inject(ActionSensibleService);
  private notificationService = inject(NotificationService);
  private realtimeSync = inject(RealtimeSyncService);
  private destroyRef = inject(DestroyRef);

  readonly API_URL = `${variables.apiUrl}/utilisateurs`;
  readonly IMAGE_BASE_URL = `${variables.apiImg}`;

  // Icônes Lucide
  readonly UsersRound = UsersRound;
  readonly UserPlus = UserPlus;
  readonly ShieldX = ShieldX;
  readonly ShieldCheck = ShieldCheck;
  readonly ShieldMinus = ShieldMinus;
  readonly Eye = Eye;
  readonly FileUser = FileUser;
  readonly Trash2 = Trash2;
  readonly FilePenLine = FilePenLine;

  // Données
  allUsers: User[] = [];
  filteredUsers: User[] = [];
  selectedUser: User | null = null;

  // Statistiques
  stats: Stats = { total: 0, actifs: 0, suspendus: 0, desactives: 0 };

  // Recherche et filtres
  searchTerm = '';
  filterRole = '';
  filterStatut = '';
  filterPoste = '';

  // Pagination
  currentPage = 1;
  itemsPerPage = 10;
  totalPages = 1;

  // Tri
  sortColumn = '';
  sortDirection: 'asc' | 'desc' = 'asc';

  // États UI
  isLoading = true;
  isRefreshing = false;
  errorMessage = '';
  successMessage = '';

  // Modal Détails
  showDetailsModal = false;

  // Modal Édition
  showEditModal = false;
  editForm!: FormGroup;
  isSubmitting = false;
  editPreviewImage = '';
  currentUserRoles: string[] = [];
  editErrorMessage = '';
  editSuccessMessage = '';

  // Modal Ajout
  showAddModal = false;
  addForm!: FormGroup;
  isSubmittingAdd = false;
  addErrorMessage = '';
  addSuccessMessage = '';
  previewImage = '';

  // Modal Image agrandie
  selectedImage = '';
  showImageModal = false;
  isZoomed = false;

  ngOnInit(): void {
    this.loadUsers();
    this.initAddForm();

    this.realtimeSync
      .onModuleUpdate(['UTILISATEUR', 'USER'])
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => {
        if (!this.showAddModal && !this.showEditModal) {
          this.loadUsers(true);
        }
      });
  }

  @HostListener('document:keydown.escape')
  onEscapePress(): void {
    if (this.showImageModal) {
      this.closeImageModal();
    } else if (this.showDetailsModal) {
      this.closeDetails();
    } else if (this.showEditModal) {
      this.closeEditModal();
    } else if (this.showAddModal) {
      this.closeAddModal();
    }
  }

  /**
   * Charger tous les utilisateurs
   */
  loadUsers(silent: boolean = false): void {
    if (!silent) {
      this.isLoading = true;
    } else {
      this.isRefreshing = true;
    }
    this.errorMessage = '';

    this.http.get<User[]>(`${this.API_URL}/all`).subscribe({
      next: (data) => {
        this.allUsers = data || [];
        this.calculateStats();
        this.applyFilters();
        this.isLoading = false;
        this.isRefreshing = false;
      },
      error: (err) => {
        this.errorMessage = 'Erreur lors du chargement des utilisateurs';
        this.isLoading = false;
        this.isRefreshing = false;
        console.error(err);
      }
    });
  }

  /**
   * Filtrer rapidement en cliquant sur une carte KPI
   */
  filterByStatutCard(statut: string): void {
    this.filterStatut = this.filterStatut === statut ? '' : statut;
    this.applyFilters();
  }

  /**
   * Appliquer recherche et filtres
   */
  applyFilters(): void {
    let result = [...this.allUsers];

    if (this.searchTerm.trim()) {
      const term = this.searchTerm.toLowerCase().trim();
      result = result.filter(u => {
        const nom = u.nom?.toLowerCase() ?? '';
        const prenom = u.prenom?.toLowerCase() ?? '';
        const pseudo = u.pseudo?.toLowerCase() ?? '';
        const email = u.email?.toLowerCase() ?? '';
        const code = u.codeUtilisateur?.toLowerCase() ?? '';
        const telephone = u.telephone?.toString() ?? '';

        return (
          nom.includes(term) ||
          prenom.includes(term) ||
          `${prenom} ${nom}`.includes(term) ||
          pseudo.includes(term) ||
          email.includes(term) ||
          code.includes(term) ||
          telephone.includes(term)
        );
      });
    }

    if (this.filterRole) {
      result = result.filter(u => u.roles?.includes(this.filterRole));
    }

    if (this.filterStatut) {
      result = result.filter(u => u.etatCompte === this.filterStatut);
    }

    if (this.filterPoste) {
      result = result.filter(u => u.poste === this.filterPoste);
    }

    if (this.sortColumn) {
      this.sortArray(result, this.sortColumn, this.sortDirection);
    }

    this.filteredUsers = result;
    this.totalPages = Math.max(1, Math.ceil(this.filteredUsers.length / this.itemsPerPage));
    if (this.currentPage > this.totalPages) {
      this.currentPage = 1;
    }
  }

  /**
   * Calculer les statistiques KPI
   */
  calculateStats(): void {
    this.stats.total = this.allUsers.length;
    this.stats.actifs = this.allUsers.filter(u => u.etatCompte === 'ACTIVE').length;
    this.stats.suspendus = this.allUsers.filter(u => u.etatCompte === 'SUSPENDU').length;
    this.stats.desactives = this.allUsers.filter(u => u.etatCompte === 'DESACTIVE').length;
  }

  get paginatedUsers(): User[] {
    const start = (this.currentPage - 1) * this.itemsPerPage;
    return this.filteredUsers.slice(start, start + this.itemsPerPage);
  }

  goToPage(page: number): void {
    if (page >= 1 && page <= this.totalPages) {
      this.currentPage = page;
    }
  }

  get pageNumbers(): number[] {
    return Array.from({ length: this.totalPages }, (_, i) => i + 1);
  }

  /**
   * Tri colonne
   */
  sortBy(column: string): void {
    if (this.sortColumn === column) {
      this.sortDirection = this.sortDirection === 'asc' ? 'desc' : 'asc';
    } else {
      this.sortColumn = column;
      this.sortDirection = 'asc';
    }
    this.sortArray(this.filteredUsers, this.sortColumn, this.sortDirection);
  }

  private sortArray(list: User[], column: string, direction: 'asc' | 'desc'): void {
    list.sort((a: any, b: any) => {
      let valA = a[column] ?? '';
      let valB = b[column] ?? '';

      if (typeof valA === 'string') valA = valA.toLowerCase();
      if (typeof valB === 'string') valB = valB.toLowerCase();

      if (valA < valB) return direction === 'asc' ? -1 : 1;
      if (valA > valB) return direction === 'asc' ? 1 : -1;
      return 0;
    });
  }

  /**
   * Réinitialiser les filtres
   */
  resetFilters(): void {
    this.searchTerm = '';
    this.filterRole = '';
    this.filterStatut = '';
    this.filterPoste = '';
    this.sortColumn = '';
    this.currentPage = 1;
    this.applyFilters();
  }

  get hasActiveFilters(): boolean {
    return !!(this.searchTerm || this.filterRole || this.filterStatut || this.filterPoste);
  }

  /**
   * Initiales utilisateur pour avatar par défaut
   */
  getUserInitials(user: User): string {
    const p = user.prenom?.charAt(0) || '';
    const n = user.nom?.charAt(0) || '';
    return `${p}${n}`.toUpperCase() || 'U';
  }

  /**
   * Afficher détails
   */
  showDetails(user: User): void {
    this.selectedUser = user;
    this.showDetailsModal = true;
  }

  closeDetails(): void {
    this.showDetailsModal = false;
    this.selectedUser = null;
  }

  /**
   * Obtenir l'URL complète de l'image
   */
  getImageUrl(imagePath?: string): string {
    if (!imagePath) return '';
    if (imagePath.startsWith('http') || imagePath.startsWith('data:image')) {
      return imagePath;
    }
    return `${this.IMAGE_BASE_URL}${imagePath.startsWith('/') ? '' : '/'}${imagePath}`;
  }

  onImageError(event: Event): void {
    (event.target as HTMLImageElement).style.display = 'none';
  }

  openImageModal(imageUrl: string): void {
    this.selectedImage = this.getImageUrl(imageUrl);
    this.isZoomed = false;
    this.showImageModal = true;
  }

  closeImageModal(): void {
    this.showImageModal = false;
    this.selectedImage = '';
    this.isZoomed = false;
  }

  downloadImage(imageUrl: string): void {
    const link = document.createElement('a');
    link.href = imageUrl;
    link.download = `profile-${Date.now()}.jpg`;
    link.target = '_blank';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  }

  formatDate(date?: string): string {
    if (!date) return 'Non renseigné';
    try {
      return this.datePipe.transform(date, 'dd/MM/yyyy à HH:mm') || 'Non renseigné';
    } catch {
      return 'Non renseigné';
    }
  }

  getStatutClass(statut: string): string {
    const classes: Record<string, string> = {
      ACTIVE: 'statut-actif',
      SUSPENDU: 'statut-suspendu',
      DESACTIVE: 'statut-desactive',
      ARCHIVE: 'statut-archive'
    };
    return classes[statut] || '';
  }

  getStatutLabel(statut: string): string {
    const labels: Record<string, string> = {
      ACTIVE: 'Actif',
      SUSPENDU: 'Suspendu',
      DESACTIVE: 'Désactivé',
      ARCHIVE: 'Archivé'
    };
    return labels[statut] || statut;
  }

  getStatutIcon(statut: string): string {
    const icons: Record<string, string> = {
      ACTIVE: 'check_circle',
      SUSPENDU: 'block',
      DESACTIVE: 'remove_circle',
      ARCHIVE: 'archive'
    };
    return icons[statut] || 'help';
  }

  get uniqueRoles(): string[] {
    const roles = new Set<string>();
    this.allUsers.forEach(user => user.roles?.forEach(role => roles.add(role)));
    return Array.from(roles).sort();
  }

  get uniquePostes(): string[] {
    const postes = new Set<string>();
    this.allUsers.forEach(user => {
      if (user.poste) postes.add(user.poste);
    });
    return Array.from(postes).sort();
  }

  // ==========================================
  // ACTIONS SENSIBLES SUR COMPTE
  // ==========================================

  async suspendAccount(user: User): Promise<void> {
    const confirmed = await this.confirmationService.confirm({
      title: 'Suspendre le compte',
      message: `Voulez-vous suspendre le compte de <strong>${user.prenom} ${user.nom}</strong> ?`,
      confirmText: 'Suspendre',
      cancelText: 'Annuler',
      type: 'warning'
    });

    if (!confirmed) return;

    this.actionSensibleService
      .executer(
        'Vérification de sécurité',
        `Saisissez votre mot de passe pour suspendre le compte de ${user.prenom} ${user.nom} :`,
        (headers) => this.http.patch(`${this.API_URL}/${user.idUtilisateur}/suspendre`, {}, { headers })
      )
      .subscribe({
        next: () => {
          this.notificationService.success(`Compte de ${user.prenom} ${user.nom} suspendu`);
          this.loadUsers(true);
        },
        error: (err) => {
          this.notificationService.error(err.error?.message || 'Erreur lors de la suspension');
        }
      });
  }

  async deactivateAccount(user: User): Promise<void> {
    const confirmed = await this.confirmationService.confirm({
      title: 'Désactiver le compte',
      message: `Voulez-vous désactiver le compte de <strong>${user.prenom} ${user.nom}</strong> ?`,
      confirmText: 'Désactiver',
      cancelText: 'Annuler',
      type: 'warning'
    });

    if (!confirmed) return;

    this.actionSensibleService
      .executer(
        'Vérification de sécurité',
        `Saisissez votre mot de passe pour désactiver le compte de ${user.prenom} ${user.nom} :`,
        (headers) => this.http.post(`${this.API_URL}/${user.idUtilisateur}/desactiver`, {}, { headers })
      )
      .subscribe({
        next: () => {
          this.notificationService.success(`Compte de ${user.prenom} ${user.nom} désactivé`);
          this.loadUsers(true);
        },
        error: (err) => {
          this.notificationService.error(err.error?.message || 'Erreur lors de la désactivation');
        }
      });
  }

  async activateAccount(user: User): Promise<void> {
    const confirmed = await this.confirmationService.confirm({
      title: 'Activer le compte',
      message: `Voulez-vous activer le compte de <strong>${user.prenom} ${user.nom}</strong> ?`,
      confirmText: 'Activer',
      cancelText: 'Annuler',
      type: 'info'
    });

    if (!confirmed) return;

    this.actionSensibleService
      .executer(
        'Vérification de sécurité',
        `Saisissez votre mot de passe pour activer le compte de ${user.prenom} ${user.nom} :`,
        (headers) => this.http.post(`${this.API_URL}/${user.idUtilisateur}/activer`, {}, { headers })
      )
      .subscribe({
        next: () => {
          this.notificationService.success(`Compte de ${user.prenom} ${user.nom} activé`);
          this.loadUsers(true);
        },
        error: (err) => {
          this.notificationService.error(err.error?.message || "Erreur lors de l'activation");
        }
      });
  }

  async deleteUser(user: User): Promise<void> {
    const confirmed = await this.confirmationService.confirm({
      title: 'Supprimer définitivement',
      message: `Voulez-vous supprimer définitivement <strong>${user.prenom} ${user.nom}</strong> ? Cette action est irréversible.`,
      confirmText: 'Supprimer',
      cancelText: 'Annuler',
      type: 'danger'
    });

    if (!confirmed) return;

    this.actionSensibleService
      .executer(
        'Vérification de sécurité',
        `Saisissez votre mot de passe pour supprimer définitivement ${user.prenom} ${user.nom} :`,
        (headers) =>
          this.http.delete(`${this.API_URL}/${user.idUtilisateur}`, {
            headers,
            responseType: 'text'
          })
      )
      .subscribe({
        next: () => {
          this.notificationService.success(`Utilisateur ${user.prenom} ${user.nom} supprimé`);
          this.loadUsers(true);
        },
        error: (err) => {
          let msg = 'Erreur lors de la suppression';
          try {
            const parsed = typeof err.error === 'string' ? JSON.parse(err.error) : err.error;
            msg = parsed?.message || msg;
          } catch {
            msg = err.error || msg;
          }
          this.notificationService.error(msg);
        }
      });
  }

  // ==========================================
  // GESTION DES RÔLES
  // ==========================================

  openManageRolesModal(utilisateur: User): void {
    if (!this.manageRolesModal || !utilisateur?.idUtilisateur) return;

    this.manageRolesModal.utilisateurId = utilisateur.idUtilisateur;
    this.manageRolesModal.utilisateurPseudo = utilisateur.pseudo;
    this.manageRolesModal.open();
  }

  onRolesUpdated(): void {
    this.loadUsers(true);
  }

  // ==========================================
  // MODAL AJOUT UTILISATEUR
  // ==========================================

  initAddForm(): void {
    this.addForm = this.fb.group({
      nom: ['', [Validators.required, Validators.minLength(2), Validators.maxLength(50)]],
      prenom: ['', [Validators.required, Validators.minLength(2), Validators.maxLength(50)]],
      pseudo: [
        '',
        [
          Validators.required,
          Validators.minLength(3),
          Validators.maxLength(20),
          Validators.pattern(/^[a-zA-Z0-9_-]+$/)
        ]
      ],
      email: ['', [Validators.required, Validators.email, Validators.maxLength(100)]],
      telephone: ['', [Validators.required, Validators.min(10000000), Validators.max(999999999999999)]],
      genre: ['', [Validators.required, Validators.pattern(/^(Homme|Femme|Autre)$/)]],
      adresse: ['', [Validators.maxLength(200)]],
      bio: ['', [Validators.maxLength(500)]],
      etatCompte: ['ACTIVE', Validators.required],
      role: ['', Validators.required],
      poste: ['', [Validators.maxLength(100)]],
      dateEmbauche: [null],
      dateFinContrat: [null],
      statutEmploye: [''],
      image: ['']
    });
  }

  openAddModal(): void {
    this.addForm.reset({
      nom: '',
      prenom: '',
      pseudo: '',
      email: '',
      telephone: '',
      genre: '',
      adresse: '',
      bio: '',
      etatCompte: 'ACTIVE',
      role: '',
      poste: '',
      dateEmbauche: null,
      dateFinContrat: null,
      statutEmploye: '',
      image: ''
    });
    this.previewImage = '';
    this.addErrorMessage = '';
    this.addSuccessMessage = '';
    this.showAddModal = true;
  }

  closeAddModal(): void {
    this.showAddModal = false;
    this.addErrorMessage = '';
    this.addSuccessMessage = '';
  }

  isAddFormEmployeOrAdmin(): boolean {
    const role = this.addForm?.get('role')?.value;
    return role === 'EMPLOYE' || role === 'ADMIN';
  }

  async onAddImageSelect(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;

    if (!file.type.startsWith('image/')) {
      this.addErrorMessage = 'Veuillez sélectionner un fichier image valide (JPG, PNG, GIF)';
      return;
    }

    if (file.size > 5 * 1024 * 1024) {
      this.addErrorMessage = 'Image trop volumineuse (max 5 Mo)';
      return;
    }

    try {
      this.addErrorMessage = '';
      this.previewImage = await this.imageService.compressImage(file);
      this.addForm.patchValue({ image: this.previewImage });
    } catch (error) {
      this.addErrorMessage = "Erreur lors du traitement de l'image";
      console.error(error);
    }
  }

  clearAddImage(): void {
    this.previewImage = '';
    this.addForm.patchValue({ image: '' });
  }

  saveNewUser(): void {
    if (this.addForm.invalid) {
      this.addForm.markAllAsTouched();
      this.addErrorMessage = 'Veuillez corriger les erreurs indiquées dans le formulaire';
      setTimeout(() => (this.addErrorMessage = ''), 5000);
      return;
    }

    this.isSubmittingAdd = true;
    this.addErrorMessage = '';
    this.addSuccessMessage = '';

    const newUser = {
      ...this.addForm.value,
      telephone: Number(this.addForm.value.telephone),
      dateEmbauche: this.addForm.value.dateEmbauche ? new Date(this.addForm.value.dateEmbauche) : null,
      dateFinContrat: this.addForm.value.dateFinContrat ? new Date(this.addForm.value.dateFinContrat) : null,
      statutEmploye: this.addForm.value.statutEmploye || null,
      image: this.previewImage && this.previewImage.startsWith('data:image') ? this.previewImage : null
    };

    this.http.post(`${this.API_URL}/ajouter`, newUser).subscribe({
      next: () => {
        this.isSubmittingAdd = false;
        this.showAddModal = false;
        this.notificationService.success('Nouvel utilisateur créé avec succès');
        this.loadUsers(true);
      },
      error: (err) => {
        this.addErrorMessage = err.error?.message || 'Erreur lors de la création de l’utilisateur';
        this.isSubmittingAdd = false;
      }
    });
  }

  // ==========================================
  // MODAL ÉDITION UTILISATEUR
  // ==========================================

  private formatDateForInput(date?: string): string {
    if (!date) return '';
    return date.length >= 10 ? date.slice(0, 10) : date;
  }

  initEditForm(user: User): void {
    this.currentUserRoles = user.roles || [];
    this.editPreviewImage = '';

    this.editForm = this.fb.group({
      idUtilisateur: [user.idUtilisateur],
      image: [user.image],
      nom: [user.nom, [Validators.required, Validators.minLength(2), Validators.maxLength(50)]],
      prenom: [user.prenom, [Validators.required, Validators.minLength(2), Validators.maxLength(50)]],
      pseudo: [
        user.pseudo,
        [
          Validators.required,
          Validators.minLength(3),
          Validators.maxLength(20),
          Validators.pattern(/^[a-zA-Z0-9_-]+$/)
        ]
      ],
      email: [
        user.email,
        [
          Validators.required,
          Validators.email,
          Validators.pattern(/^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/)
        ]
      ],
      telephone: [
        user.telephone,
        [Validators.required, Validators.min(10000000), Validators.max(999999999999999)]
      ],
      genre: [user.genre || '', Validators.required],
      adresse: [user.adresse, [Validators.maxLength(200)]],
      bio: [user.bio],
      etatCompte: [user.etatCompte, Validators.required],
      roles: [{ value: user.roles, disabled: true }],
      poste: [user.poste],
      dateEmbauche: [this.formatDateForInput(user.dateEmbauche)],
      dateFinContrat: [this.formatDateForInput(user.dateFinContrat)],
      statutEmploye: [user.statutEmploye || '']
    });
  }

  editUser(user: User): void {
    this.initEditForm(user);
    this.editErrorMessage = '';
    this.editSuccessMessage = '';
    this.showEditModal = true;
  }

  closeEditModal(): void {
    this.showEditModal = false;
    this.editErrorMessage = '';
    this.editSuccessMessage = '';
  }

  async onEditImageSelect(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;

    if (!file.type.startsWith('image/')) {
      this.editErrorMessage = 'Veuillez sélectionner une image valide';
      return;
    }

    if (file.size > 5 * 1024 * 1024) {
      this.editErrorMessage = 'Image trop volumineuse (max 5 Mo)';
      return;
    }

    try {
      this.editErrorMessage = '';
      this.editPreviewImage = await this.imageService.compressImage(file);
    } catch (error) {
      this.editErrorMessage = "Erreur lors du traitement de l'image";
      console.error(error);
    }
  }

  clearEditImage(): void {
    this.editPreviewImage = '';
  }

  saveImage(): void {
    if (!this.editPreviewImage || !this.editForm.value.idUtilisateur) {
      this.editErrorMessage = 'Aucune image sélectionnée';
      return;
    }

    const userId = this.editForm.value.idUtilisateur;

    this.http.patch(`${this.API_URL}/${userId}/image`, { image: this.editPreviewImage }).subscribe({
      next: (response: any) => {
        this.editSuccessMessage = 'Photo de profil mise à jour';
        const userIndex = this.allUsers.findIndex(u => u.idUtilisateur === userId);
        if (userIndex !== -1) {
          this.allUsers[userIndex] = { ...this.allUsers[userIndex], image: response.image };
        }
        this.editForm.patchValue({ image: response.image + '?t=' + Date.now() });
        this.editPreviewImage = '';
        this.applyFilters();
        setTimeout(() => (this.editSuccessMessage = ''), 3000);
      },
      error: (err) => {
        this.editErrorMessage = err.error?.message || "Erreur lors de la mise à jour de l'image";
      }
    });
  }

  getRolesDisplay(): string {
    return this.currentUserRoles.join(', ');
  }

  isEmployeOrAdmin(): boolean {
    const roles = this.editForm?.get('roles')?.value || [];
    return roles.includes('EMPLOYE') || roles.includes('ADMIN');
  }

  saveUserChanges(): void {
    if (this.editForm.invalid) {
      this.editForm.markAllAsTouched();
      this.editErrorMessage = 'Veuillez remplir tous les champs obligatoires correctement';
      setTimeout(() => (this.editErrorMessage = ''), 5000);
      return;
    }

    this.isSubmitting = true;
    this.editErrorMessage = '';
    this.editSuccessMessage = '';

    const updatedUser = this.editForm.getRawValue();

    // Si une nouvelle image a été choisie sans cliquer sur "Enregistrer l'image", on la sauvegarde aussi
    if (this.editPreviewImage) {
      this.http
        .patch(`${this.API_URL}/${updatedUser.idUtilisateur}/image`, { image: this.editPreviewImage })
        .subscribe();
    }

    this.http.patch(`${this.API_URL}/modifierPartiel/${updatedUser.idUtilisateur}`, updatedUser).subscribe({
      next: () => {
        this.isSubmitting = false;
        this.showEditModal = false;
        this.editPreviewImage = '';
        this.notificationService.success('Utilisateur modifié avec succès');
        this.loadUsers(true);
      },
      error: (err) => {
        this.editErrorMessage = err.error?.message || 'Erreur lors de la mise à jour';
        this.isSubmitting = false;
      }
    });
  }

  getErrorMessage(fieldName: string, formGroup?: FormGroup): string {
    const form = formGroup || this.editForm;
    const control = form?.get(fieldName);
    if (!control || !control.errors || !control.touched) {
      return '';
    }

    const errors = control.errors;

    if (fieldName === 'nom') {
      if (errors['required']) return 'Le nom est obligatoire';
      if (errors['minlength']) return `Minimum ${errors['minlength'].requiredLength} caractères`;
      if (errors['maxlength']) return `Maximum ${errors['maxlength'].requiredLength} caractères`;
    }

    if (fieldName === 'prenom') {
      if (errors['required']) return 'Le prénom est obligatoire';
      if (errors['minlength']) return `Minimum ${errors['minlength'].requiredLength} caractères`;
      if (errors['maxlength']) return `Maximum ${errors['maxlength'].requiredLength} caractères`;
    }

    if (fieldName === 'pseudo') {
      if (errors['required']) return 'Le pseudo est obligatoire';
      if (errors['minlength']) return `Minimum ${errors['minlength'].requiredLength} caractères`;
      if (errors['maxlength']) return `Maximum ${errors['maxlength'].requiredLength} caractères`;
      if (errors['pattern']) return 'Lettres, chiffres, tirets et underscores uniquement';
    }

    if (fieldName === 'email') {
      if (errors['required']) return "L'email est obligatoire";
      if (errors['email'] || errors['pattern']) return "Format d'email invalide";
      if (errors['maxlength']) return `Maximum ${errors['maxlength'].requiredLength} caractères`;
    }

    if (fieldName === 'telephone') {
      if (errors['required']) return 'Le téléphone est obligatoire';
      if (errors['min']) return 'Au moins 8 chiffres requis';
      if (errors['max']) return 'Numéro de téléphone trop long';
    }

    if (fieldName === 'genre') {
      if (errors['required']) return 'Le genre est obligatoire';
    }

    if (fieldName === 'role') {
      if (errors['required']) return 'Le rôle est obligatoire';
    }

    if (fieldName === 'adresse') {
      if (errors['maxlength']) return `Maximum ${errors['maxlength'].requiredLength} caractères`;
    }

    return '';
  }
}
