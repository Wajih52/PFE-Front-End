// src/app/features/pages/profile/profile.component.ts

import { Component, DestroyRef, inject, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormBuilder, FormGroup, Validators, ReactiveFormsModule } from '@angular/forms';
import { HttpClient } from '@angular/common/http';
import { Router } from '@angular/router';
import { StorageService } from '../../../core/services/storage.service';
import { ImageService } from '../../../core/services/image.service';
import { AuthService } from '../../../core/services/auth.service';
import { ConfirmationService } from '../../../core/services/confirmation.service';
import { ScrollService } from '../../../services/scroll.service';
import { variables } from '../../../core/environement/variables';
import { ActionSensibleService } from '../../../core/services/action-sensible.service';
import { NotificationService } from '../../../services/notification.service';

export type ProfileTheme = 'admin' | 'employe' | 'client';

@Component({
  selector: 'app-profile',
  standalone: true,
  imports: [CommonModule, ReactiveFormsModule],
  templateUrl: './profile.component.html',
  styleUrl: './profile.component.scss'
})
export class ProfileComponent implements OnInit {
  private fb = inject(FormBuilder);
  private http = inject(HttpClient);
  private storage = inject(StorageService);
  private imageService = inject(ImageService);
  private authService = inject(AuthService);
  private router = inject(Router);
  private confirmationService = inject(ConfirmationService);
  private scrollService = inject(ScrollService);
  private actionSensibleService = inject(ActionSensibleService);
  private notificationService = inject(NotificationService);
  private destroyRef = inject(DestroyRef);

  // Formulaires
  profileForm: FormGroup;
  passwordForm: FormGroup;

  // Données
  user: any = null;
  previewImage = '';
  imageLoadError = false;

  // États UI
  isEditingProfile = false;
  isEditingPassword = false;
  isLoadingProfile = false;
  isLoadingImage = false;
  isLoadingPassword = false;
  isLoggingOut = false;
  isLoading = true;

  // Visibilité des mots de passe
  showOldPassword = false;
  showNewPassword = false;
  showConfirmPassword = false;

  // Messages
  successMessage = '';
  errorMessage = '';
  private messageTimer: ReturnType<typeof setTimeout> | null = null;

  API_URL = `${variables.apiUrl}/utilisateurs`;

  constructor() {
    // Formulaire profil (verrouillé par défaut hors mode édition)
    this.profileForm = this.fb.group({
      nom: ['', [Validators.required, Validators.minLength(2)]],
      prenom: ['', [Validators.required, Validators.minLength(2)]],
      pseudo: ['', [Validators.required, Validators.minLength(3)]],
      email: ['', [Validators.required, Validators.email]],
      genre: [''],
      telephone: ['', Validators.required],
      adresse: [''],
      bio: ['', Validators.maxLength(500)]
    });
    this.profileForm.disable();

    // Formulaire mot de passe
    this.passwordForm = this.fb.group({
      ancienMotDePasse: ['', Validators.required],
      nouveauMotDePasse: [
        '',
        [
          Validators.required,
          Validators.minLength(8),
          Validators.pattern(
            /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[@$!%*?&.#_-])[A-Za-z\d@$!%*?&.#_-]{8,}$/
          )
        ]
      ],
      confirmMotDePasse: ['', Validators.required]
    });

    this.destroyRef.onDestroy(() => {
      if (this.messageTimer) {
        clearTimeout(this.messageTimer);
      }
    });
  }

  ngOnInit(): void {
    // Pré-chargement immédiat pour appliquer le bon thème sans flash visuel
    const cachedUser = this.storage.getUser();
    if (cachedUser) {
      this.user = cachedUser;
      this.previewImage = this.buildImageUrl(cachedUser.image);
      this.patchProfileForm(cachedUser);
    }

    this.loadProfile();
  }

  // ========== THÈME DYNAMIQUE SELON LE RÔLE ==========

  get normalizedRoles(): string[] {
    const rawRoles: any[] = this.user?.roles || [];
    return rawRoles
      .map((r: any) => {
        const name = typeof r === 'string' ? r : (r?.nom || r?.name || r?.authority || '');
        return String(name).toUpperCase().replace(/^ROLE_/, '').trim();
      })
      .filter(Boolean);
  }

  get profileTheme(): ProfileTheme {
    const roles = this.normalizedRoles;
    if (roles.includes('ADMIN') || roles.includes('MANAGER')) return 'admin';
    if (roles.includes('EMPLOYE')) return 'employe';
    // CLIENT et tout autre rôle personnalisé créé par l'admin
    return 'client';
  }

  get profileThemeClass(): string {
    return `theme-${this.profileTheme}`;
  }

  get isAdmin(): boolean {
    return this.normalizedRoles.includes('ADMIN');
  }

  get isManager(): boolean {
    return this.normalizedRoles.includes('MANAGER');
  }

  get isClient(): boolean {
    return this.normalizedRoles.includes('CLIENT');
  }

  get spaceLabel(): string {
    if (this.profileTheme === 'admin') {
      return this.isAdmin ? 'Administration' : 'Espace Manager';
    }
    if (this.profileTheme === 'employe') {
      return 'Espace Employé';
    }
    return this.isClient ? 'Espace Client' : 'Espace Personnel';
  }

  get spaceIcon(): string {
      return 'badge';
  }

  get spaceSubtitle(): string {
    if (this.profileTheme === 'admin') {
      return this.isAdmin
        ? "Paramètres de votre compte administrateur et sécurité d'accès"
        : 'Paramètres de votre compte manager et sécurité de votre espace de gestion';
    }
    if (this.profileTheme === 'employe') {
      return 'Gérez vos informations collaborateur et vos paramètres de sécurité';
    }
    return 'Vos informations personnelles et la sécurité de votre compte Elegant Hive';
  }

  getRoleBadgeClass(role: string): string {
    const upper = role.toUpperCase();
    if (upper === 'ADMIN') return 'role-admin';
    if (upper === 'MANAGER') return 'role-manager';
    if (upper === 'EMPLOYE') return 'role-employe';
    if (upper === 'CLIENT') return 'role-client';
    return 'role-custom';
  }

  getStatutLabel(statut?: string): string {
    const upper = (statut || '').toUpperCase();
    if (upper === 'ACTIVE' || upper === 'ACTIF') return 'Compte actif';
    if (upper === 'DESACTIVE') return 'Désactivé';
    if (upper === 'SUSPENDU') return 'Suspendu';
    if (upper === 'ARCHIVE') return 'Archivé';
    return statut || '';
  }

  getStatutClass(statut?: string): string {
    const upper = (statut || '').toUpperCase();
    if (upper === 'ACTIVE' || upper === 'ACTIF') return 'statut-actif';
    if (upper === 'DESACTIVE') return 'statut-desactive';
    if (upper === 'SUSPENDU') return 'statut-suspendu';
    return 'statut-archive';
  }

  // ========== INDICATEURS MOT DE PASSE ==========

  get passwordChecks() {
    const newPwd: string = this.passwordForm.get('nouveauMotDePasse')?.value || '';
    const confirmPwd: string = this.passwordForm.get('confirmMotDePasse')?.value || '';

    return {
      minLength: newPwd.length >= 8,
      hasUpper: /[A-Z]/.test(newPwd),
      hasLower: /[a-z]/.test(newPwd),
      hasNumber: /\d/.test(newPwd),
      hasSpecial: /[@$!%*?&.#_-]/.test(newPwd),
      matches: !!confirmPwd && newPwd === confirmPwd
    };
  }

  get bioLength(): number {
    const val = this.profileForm.get('bio')?.value;
    return typeof val === 'string' ? val.length : 0;
  }

  // ========== CHARGEMENT & DÉCONNEXION ==========

  async logout(): Promise<void> {
    const confirmed = await this.confirmationService.confirm({
      title: 'Déconnexion',
      message: 'Voulez-vous vraiment vous déconnecter ?',
      confirmText: 'Oui, me déconnecter',
      type: 'info'
    });
    if (!confirmed) return;

    this.isLoggingOut = true;

    this.authService.logout().subscribe({
      next: () => {
        console.log('Déconnexion réussie');
        this.router.navigate(['/auth/login'], {
          queryParams: { logout: 'true' }
        });
      },
      error: (error) => {
        console.error('Erreur de déconnexion', error);
        this.storage.clear();
        this.router.navigate(['/auth/login']);
      },
      complete: () => {
        this.isLoggingOut = false;
      }
    });
  }

  loadProfile(): void {
    const userId = this.storage.getUser()?.idUtilisateur;
    if (!userId) {
      this.showError("Impossible d'identifier l'utilisateur connecté.");
      this.isLoading = false;
      return;
    }

    this.isLoading = !this.user;

    this.http.get(`${this.API_URL}/${userId}`).subscribe({
      next: (data: any) => {
        this.user = data;
        this.imageLoadError = false;
        this.previewImage = this.buildImageUrl(data.image);
        this.patchProfileForm(data);
        if (!this.isEditingProfile) {
          this.profileForm.disable();
        }
        this.isLoading = false;
      },
      error: (err) => {
        this.showError('Impossible de charger le profil');
        console.error(err);
        this.isLoading = false;
      }
    });
  }

  // ========== PHOTO DE PROFIL ==========

  buildImageUrl(imagePath?: string | null): string {
    if (!imagePath) return '';
    if (imagePath.startsWith('http') || imagePath.startsWith('data:')) {
      return imagePath;
    }
    return `${variables.apiImg}${imagePath}`;
  }

  onImageError(): void {
    this.imageLoadError = true;
  }

  async onFileSelect(event: any): Promise<void> {
    const input = event.target as HTMLInputElement;
    const file = input?.files?.[0];
    if (!file) return;

    if (!file.type.startsWith('image/')) {
      this.showError('Veuillez sélectionner un fichier image valide.');
      input.value = '';
      return;
    }

    if (file.size > 5 * 1024 * 1024) {
      this.showError('Image trop volumineuse (max 5 Mo).');
      input.value = '';
      return;
    }

    const previousImage = this.previewImage;

    try {
      this.imageLoadError = false;
      this.previewImage = await this.imageService.compressImage(file);
      this.clearMessages();
      this.saveImage(previousImage);
    } catch (error) {
      this.previewImage = previousImage;
      this.showError("Erreur lors du traitement de l'image.");
      console.error(error);
    } finally {
      input.value = '';
    }
  }

  saveImage(previousImage = ''): void {
    this.isLoadingImage = true;
    this.clearMessages();

    this.http
      .patch(`${this.API_URL}/${this.user.idUtilisateur}/image`, {
        image: this.previewImage
      })
      .subscribe({
        next: (response: any) => {
          this.showSuccess('Photo de profil mise à jour avec succès.');
          this.user.image = response.image;
          this.imageLoadError = false;
          this.previewImage = this.buildImageUrl(response.image);

          const currentUser = this.storage.getUser();
          if (currentUser) {
            currentUser.image = response.image;
            this.storage.saveUser(currentUser);
          }
        },
        error: (err) => {
          this.previewImage = previousImage || this.buildImageUrl(this.user?.image);
          this.showError(err.error?.message || "Erreur lors de la sauvegarde de l'image.");
          console.error(err);
          this.isLoadingImage = false;
        },
        complete: () => {
          this.isLoadingImage = false;
        }
      });
  }

  async deleteImage(): Promise<void> {
    const confirmed = await this.confirmationService.confirm({
      title: 'Supprimer la photo',
      message: 'Voulez-vous vraiment supprimer votre photo de profil ?',
      confirmText: 'Supprimer',
      type: 'danger'
    });
    if (!confirmed) return;

    this.isLoadingImage = true;

    this.http
      .patch(`${this.API_URL}/${this.user.idUtilisateur}/image`, {
        image: null
      })
      .subscribe({
        next: () => {
          this.showSuccess('Photo de profil supprimée.');
          this.user.image = null;
          this.previewImage = '';
          this.imageLoadError = false;

          const currentUser = this.storage.getUser();
          if (currentUser) {
            currentUser.image = undefined;
            this.storage.saveUser(currentUser);
          }
        },
        error: (err) => {
          this.showError(err.error?.message || 'Erreur lors de la suppression.');
          this.isLoadingImage = false;
        },
        complete: () => {
          this.isLoadingImage = false;
        }
      });
  }

  // ========== MODIFICATION PROFIL ==========

  toggleEditProfile(): void {
    if (!this.isEditingProfile) {
      this.isEditingProfile = true;
      this.profileForm.enable();
    } else {
      this.cancelEditProfile();
    }
  }

  cancelEditProfile(): void {
    this.isEditingProfile = false;
    if (this.user) {
      this.patchProfileForm(this.user);
    }
    this.profileForm.markAsPristine();
    this.profileForm.markAsUntouched();
    this.profileForm.disable();
  }

  updateProfile(): void {
    if (this.profileForm.invalid) {
      this.markFormGroupTouched(this.profileForm);
      return;
    }

    this.isLoadingProfile = true;
    this.clearMessages();

    const data = this.profileForm.getRawValue();

    this.http
      .patch(`${this.API_URL}/modifierPartiel/${this.user.idUtilisateur}`, data)
      .subscribe({
        next: (response: any) => {
          this.user = { ...this.user, ...response };
          this.patchProfileForm(this.user);
          this.isEditingProfile = false;
          this.profileForm.disable();

          const currentUser = this.storage.getUser();
          if (currentUser) {
            this.storage.saveUser({ ...currentUser, ...response });
          }

          this.showSuccess('Profil mis à jour avec succès.');
          this.scrollService.scrollToTop();
        },
        error: (err) => {
          this.showError(err.error?.message || 'Erreur lors de la mise à jour.');
          console.error(err);
          this.isLoadingProfile = false;
          this.scrollService.scrollToTop();
        },
        complete: () => {
          this.isLoadingProfile = false;
        }
      });
  }

  // ========== MOT DE PASSE ==========

  toggleEditPassword(): void {
    if (!this.isEditingPassword) {
      this.isEditingPassword = true;
    } else {
      this.cancelEditPassword();
    }
  }

  cancelEditPassword(): void {
    this.isEditingPassword = false;
    this.showOldPassword = false;
    this.showNewPassword = false;
    this.showConfirmPassword = false;
    this.passwordForm.reset();
  }

  changePassword(): void {
    if (this.passwordForm.invalid) {
      this.markFormGroupTouched(this.passwordForm);
      return;
    }

    const { nouveauMotDePasse, confirmMotDePasse } = this.passwordForm.value;

    if (nouveauMotDePasse !== confirmMotDePasse) {
      this.showError('Les mots de passe ne correspondent pas.');
      this.scrollService.scrollToTop();
      return;
    }

    this.isLoadingPassword = true;
    this.clearMessages();

    const data = {
      ancienMotDePasse: this.passwordForm.value.ancienMotDePasse,
      nouveauMotDePasse: this.passwordForm.value.nouveauMotDePasse
    };

    this.http
      .post(`${this.API_URL}/${this.user.idUtilisateur}/change-password`, data)
      .subscribe({
        next: () => {
          this.showSuccess('Mot de passe modifié avec succès.');
          this.cancelEditPassword();
          this.scrollService.scrollToTop();
        },
        error: (err) => {
          this.showError(err.error?.message || 'Erreur lors du changement de mot de passe.');
          console.error(err);
          this.scrollService.scrollToTop();
          this.isLoadingPassword = false;
        },
        complete: () => {
          this.isLoadingPassword = false;
        }
      });
  }

  // ========== ACTIONS CRITIQUES ==========

  async deactivateAccount(): Promise<void> {
    const confirmed = await this.confirmationService.confirm({
      title: 'Désactiver le compte',
      message:
        'Votre compte sera désactivé et vous serez déconnecté. Vous pourrez le réactiver en vous reconnectant.',
      confirmText: 'Désactiver',
      cancelText: 'Annuler',
      type: 'danger'
    });
    if (!confirmed) return;

    this.actionSensibleService
      .executer(
        'Vérification de sécurité',
        'Saisissez votre mot de passe pour confirmer la désactivation de votre compte :',
        (headers) =>
          this.http.post(`${this.API_URL}/${this.user.idUtilisateur}/desactiver`, {}, { headers })
      )
      .subscribe({
        next: () => {
          this.notificationService.info('Compte désactivé. Vous allez être déconnecté.');
          this.authService.logout().subscribe({
            next: () => this.router.navigate(['/auth/login']),
            error: () => {
              this.storage.clear();
              this.router.navigate(['/auth/login']);
            }
          });
        },
        error: (err) => {
          this.showError(err.error?.message || 'Erreur lors de la désactivation.');
          this.scrollService.scrollToTop();
        }
      });
  }

  async supprimerAccount(): Promise<void> {
    const confirmed = await this.confirmationService.confirm({
      title: 'Supprimer le compte',
      message:
        'Votre compte sera supprimé et vous serez déconnecté. Vous ne pourrez plus vous connecter par la suite.',
      confirmText: 'Supprimer',
      cancelText: 'Annuler',
      type: 'danger'
    });
    if (!confirmed) return;

    this.actionSensibleService
      .executer(
        'Vérification de sécurité',
        'Saisissez votre mot de passe pour confirmer la suppression de votre compte :',
        (headers) =>
          this.http.post(`${this.API_URL}/${this.user.idUtilisateur}/archiver`, {}, { headers })
      )
      .subscribe({
        next: () => {
          this.notificationService.info('Compte supprimé. Vous allez être déconnecté.');
          this.authService.logout().subscribe({
            next: () => this.router.navigate(['/auth/login']),
            error: () => {
              this.storage.clear();
              this.router.navigate(['/auth/login']);
            }
          });
        },
        error: (err) => {
          this.showError(err.error?.message || 'Erreur lors de la suppression.');
          this.scrollService.scrollToTop();
        }
      });
  }

  // ========== UTILITAIRES ==========

  private patchProfileForm(data: any): void {
    this.profileForm.patchValue({
      nom: data?.nom ?? '',
      prenom: data?.prenom ?? '',
      pseudo: data?.pseudo ?? '',
      email: data?.email ?? '',
      genre: data?.genre ?? '',
      telephone: data?.telephone ?? '',
      adresse: data?.adresse ?? '',
      bio: data?.bio ?? ''
    });
  }

  getUserInitials(): string {
    if (!this.user) return '?';
    const prenom = this.user.prenom?.charAt(0) || '';
    const nom = this.user.nom?.charAt(0) || '';
    return (prenom + nom).toUpperCase() || '?';
  }

  private markFormGroupTouched(formGroup: FormGroup): void {
    Object.keys(formGroup.controls).forEach((key) => {
      formGroup.get(key)?.markAsTouched();
    });
  }

  hasError(formName: 'profile' | 'password', fieldName: string): boolean {
    const form = formName === 'profile' ? this.profileForm : this.passwordForm;
    const field = form.get(fieldName);
    return !!(field && field.invalid && field.touched);
  }

  getError(formName: 'profile' | 'password', fieldName: string, errorType: string): boolean {
    const form = formName === 'profile' ? this.profileForm : this.passwordForm;
    const field = form.get(fieldName);
    return !!(field && field.hasError(errorType) && field.touched);
  }

  private showSuccess(msg: string): void {
    this.clearMessages();
    this.successMessage = msg;
    this.scheduleMessageClear();
  }

  private showError(msg: string): void {
    this.clearMessages();
    this.errorMessage = msg;
    this.scheduleMessageClear();
  }

  clearMessages(): void {
    if (this.messageTimer) {
      clearTimeout(this.messageTimer);
      this.messageTimer = null;
    }
    this.successMessage = '';
    this.errorMessage = '';
  }

  private scheduleMessageClear(): void {
    this.messageTimer = setTimeout(() => {
      this.successMessage = '';
      this.errorMessage = '';
    }, 4000);
  }
}
