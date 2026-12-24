import { Component, OnInit, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormBuilder, FormGroup, Validators, ReactiveFormsModule } from '@angular/forms';
import { Router, ActivatedRoute } from '@angular/router';
import { ProduitService } from '../../../../services/produit.service';
import { ImageService } from '../../../../core/services/image.service';
import { ConfirmationService } from '../../../../core/services/confirmation.service';
import { ScrollService } from '../../../../services/scroll.service';
import { variables } from '../../../../core/environement/variables';
import {
  ProduitRequest,
  ProduitResponse,
  Categorie,
  TypeProduit,
  CategorieLabels,
  TypeProduitLabels
} from '../../../../core/models';

@Component({
  selector: 'app-produit-form',
  standalone: true,
  imports: [CommonModule, ReactiveFormsModule],
  templateUrl: './produit-form.component.html',
  styleUrls: ['./produit-form.component.scss']
})
export class ProduitFormComponent implements OnInit {
  private fb = inject(FormBuilder);
  private router = inject(Router);
  private route = inject(ActivatedRoute);
  private produitService = inject(ProduitService);
  private imageService = inject(ImageService);
  private confirmationService = inject(ConfirmationService);
  private scrollService = inject(ScrollService);

  produitForm!: FormGroup;
  produitId: number | null = null;
  produit: ProduitResponse | null = null;
  previewImage = '';

  // États UI
  isEditMode = false;
  isLoading = false;
  isSubmitting = false;
  isLoadingImage = false;
  isDragOver = false;
  errorMessage = '';
  successMessage = '';

  // Enums et labels pour le template
  readonly Categorie = Categorie;
  readonly TypeProduit = TypeProduit;
  readonly CategorieLabels = CategorieLabels;
  readonly TypeProduitLabels = TypeProduitLabels;
  readonly categoriesList = Object.values(Categorie);
  readonly typesList = Object.values(TypeProduit);

  protected readonly variables = variables;

  ngOnInit(): void {
    this.initForm();
    this.checkEditMode();
  }

  /**
   * Initialiser le formulaire avec validations
   */
  initForm(): void {
    this.produitForm = this.fb.group({
      nomProduit: ['', [Validators.required, Validators.minLength(3), Validators.maxLength(100)]],
      descriptionProduit: ['', [Validators.required, Validators.minLength(10), Validators.maxLength(1000)]],
      categorieProduit: ['', Validators.required],
      prixUnitaire: ['', [Validators.required, Validators.min(0.01)]],
      quantiteInitial: ['', [Validators.required, Validators.min(0)]],
      typeProduit: ['', Validators.required],
      maintenanceRequise: [false],
      imageProduit: [''],
      seuilCritique: [null, [Validators.min(0)]]
    });

    this.produitForm.get('typeProduit')?.valueChanges.subscribe((type) => {
      this.onTypeProduitChange(type);
    });
  }

  checkEditMode(): void {
    this.route.params.subscribe((params) => {
      const id = params['id'];
      if (id) {
        this.produitId = +id;
        this.isEditMode = true;
        this.loadProduit(this.produitId);
      }
    });
  }

  loadProduit(id: number): void {
    this.isLoading = true;
    this.errorMessage = '';

    this.produitService.getProduitById(id).subscribe({
      next: (data) => {
        this.produit = data;
        this.populateForm(data);
        this.isLoading = false;
      },
      error: (error) => {
        console.error('Erreur chargement produit:', error);
        this.errorMessage = error.error?.message || 'Erreur lors du chargement du produit';
        this.isLoading = false;
      }
    });
  }

  populateForm(produit: ProduitResponse): void {
    this.produitForm.patchValue({
      nomProduit: produit.nomProduit,
      descriptionProduit: produit.descriptionProduit,
      categorieProduit: produit.categorieProduit,
      prixUnitaire: produit.prixUnitaire,
      quantiteInitial: produit.quantiteInitial,
      typeProduit: produit.typeProduit,
      maintenanceRequise: produit.maintenanceRequise,
      seuilCritique: produit.seuilCritique ?? null
    });

    if (produit.imageProduit) {
      this.previewImage = `${variables.apiImg}${produit.imageProduit}`;
    }
  }

  selectTypeProduit(type: TypeProduit): void {
    if (this.isEditMode) return;
    this.produitForm.get('typeProduit')?.setValue(type);
    this.produitForm.get('typeProduit')?.markAsTouched();
  }

  onTypeProduitChange(type: TypeProduit): void {
    const quantiteControl = this.produitForm.get('quantiteInitial');

    if (type === TypeProduit.AVEC_REFERENCE) {
      quantiteControl?.clearValidators();
      quantiteControl?.setValue(0);
      quantiteControl?.disable();
      this.produitForm.get('maintenanceRequise')?.setValue(false);
    } else {
      quantiteControl?.setValidators([Validators.required, Validators.min(0)]);
      quantiteControl?.enable();
    }

    quantiteControl?.updateValueAndValidity();
  }

  // ==========================================
  // GESTION DE L'IMAGE (FICHIER & DRAG-DROP)
  // ==========================================
  onDragOver(event: DragEvent): void {
    event.preventDefault();
    event.stopPropagation();
    this.isDragOver = true;
  }

  onDragLeave(event: DragEvent): void {
    event.preventDefault();
    event.stopPropagation();
    this.isDragOver = false;
  }

  async onDrop(event: DragEvent): Promise<void> {
    event.preventDefault();
    event.stopPropagation();
    this.isDragOver = false;

    const file = event.dataTransfer?.files?.[0];
    if (file) {
      await this.processImageFile(file);
    }
  }

  async onFileSelect(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;

    await this.processImageFile(file);
    input.value = '';
  }

  private async processImageFile(file: File): Promise<void> {
    if (!file.type.startsWith('image/')) {
      this.errorMessage = 'Veuillez sélectionner un fichier image valide (JPG, PNG, WEBP ou GIF).';
      return;
    }

    if (file.size > 5 * 1024 * 1024) {
      this.errorMessage = 'Image trop volumineuse (taille maximale autorisée : 5 Mo).';
      return;
    }

    try {
      this.isLoadingImage = true;
      this.errorMessage = '';

      const base64 = await this.imageService.compressImage(file);
      this.produitForm.patchValue({ imageProduit: base64 });
      this.produitForm.markAsDirty();
      this.previewImage = base64;
    } catch (error) {
      console.error('Erreur compression image:', error);
      this.errorMessage = "Erreur lors du traitement de l'image.";
    } finally {
      this.isLoadingImage = false;
    }
  }

  removeImage(): void {
    this.produitForm.patchValue({ imageProduit: '' });
    this.produitForm.markAsDirty();
    this.previewImage = '';
  }

  // ==========================================
  // SOUMISSION & ANNULATION
  // ==========================================
  async onSubmit(): Promise<void> {
    if (this.produitForm.invalid) {
      Object.keys(this.produitForm.controls).forEach((key) => {
        const control = this.produitForm.get(key);
        if (control?.invalid) {
          control.markAsTouched();
        }
      });
      this.errorMessage = 'Veuillez corriger les champs en erreur avant de valider.';
      setTimeout(() => this.scrollService.scrollToFirstError(), 100);
      return;
    }

    const action = this.isEditMode ? 'modifier' : 'créer';

    const confirmed = await this.confirmationService.confirm({
      title: `${action.charAt(0).toUpperCase() + action.slice(1)} le produit`,
      message: `Voulez-vous vraiment ${action} le produit <strong>"${this.produitForm.get('nomProduit')?.value}"</strong> ?`,
      confirmText: `Oui, ${action}`,
      cancelText: 'Annuler',
      type: 'info'
    });

    if (!confirmed) return;

    this.isSubmitting = true;
    this.errorMessage = '';
    this.successMessage = '';

    const formValue = this.produitForm.getRawValue();
    const produitData: ProduitRequest = {
      nomProduit: formValue.nomProduit,
      descriptionProduit: formValue.descriptionProduit,
      categorieProduit: formValue.categorieProduit,
      prixUnitaire: formValue.prixUnitaire,
      quantiteInitial: formValue.quantiteInitial || 0,
      typeProduit: formValue.typeProduit,
      maintenanceRequise: formValue.maintenanceRequise || false,
      imageProduit: formValue.imageProduit || undefined,
      seuilCritique: formValue.seuilCritique ?? undefined
    };

    const request$ = this.isEditMode
      ? this.produitService.modifierProduit(this.produitId!, produitData)
      : this.produitService.creerProduit(produitData);

    request$.subscribe({
      next: (response) => {
        this.successMessage = `Produit ${this.isEditMode ? 'modifié' : 'créé'} avec succès !`;
        this.isSubmitting = false;

        setTimeout(() => {
          this.scrollService.scrollToTop();
        }, 100);

        setTimeout(() => {
          if (this.isEditMode) {
            this.router.navigate(['/admin/produits']);
          } else {
            if (response.typeProduit === TypeProduit.AVEC_REFERENCE) {
              this.confirmGoToInstances(response.idProduit);
            } else {
              this.router.navigate(['/admin/produits']);
            }
          }
        }, 1200);
      },
      error: (error) => {
        console.error('Erreur soumission:', error);
        this.errorMessage = error.error?.message || `Erreur lors de l'enregistrement`;
        this.isSubmitting = false;

        if (error.error?.errors) {
          const backendErrors = Object.values(error.error.errors).join(', ');
          this.errorMessage += ` : ${backendErrors}`;
        }

        setTimeout(() => {
          this.scrollService.scrollToFirstError();
        }, 100);
      }
    });
  }

  async confirmGoToInstances(produitId: number): Promise<void> {
    const goToInstances = await this.confirmationService.confirm({
      title: 'Créer les instances maintenant ?',
      message:
        'Ce produit utilise un suivi <strong>Avec référence (numéros de série)</strong>. Souhaitez-vous générer ou ajouter ses instances physiques dès maintenant ?',
      confirmText: 'Oui, créer les instances',
      cancelText: 'Non, plus tard',
      type: 'info'
    });

    if (goToInstances) {
      this.router.navigate(['/admin/instances/new'], {
        queryParams: { idProduit: produitId }
      });
    } else {
      this.router.navigate(['/admin/produits']);
    }
  }

  async onCancel(): Promise<void> {
    if (this.produitForm.dirty) {
      const confirmed = await this.confirmationService.confirm({
        title: 'Annuler les modifications',
        message: 'Vous avez des modifications non enregistrées. Voulez-vous vraiment quitter ?',
        confirmText: 'Oui, quitter',
        cancelText: 'Rester sur la page',
        type: 'warning'
      });

      if (!confirmed) return;
    }

    this.router.navigate(['/admin/produits']);
  }

  // ==========================================
  // VALIDATION & GETTERS
  // ==========================================
  hasError(fieldName: string, errorType?: string): boolean {
    const field = this.produitForm.get(fieldName);
    if (!field || (!field.touched && !field.dirty)) return false;
    return errorType ? field.hasError(errorType) : field.invalid;
  }

  getErrorMessage(fieldName: string): string {
    const field = this.produitForm.get(fieldName);
    if (!field?.errors || (!field.touched && !field.dirty)) return '';

    const errors = field.errors;
    if (errors['required']) return 'Ce champ est obligatoire';
    if (errors['minlength']) return `Minimum ${errors['minlength'].requiredLength} caractères requis`;
    if (errors['maxlength']) return `Maximum ${errors['maxlength'].requiredLength} caractères autorisés`;
    if (errors['min']) return `Valeur minimale : ${errors['min'].min}`;
    if (errors['max']) return `Valeur maximale : ${errors['max'].max}`;
    if (errors['email']) return 'Format d’email invalide';
    return 'Valeur invalide';
  }

  getCategorieLabel(categorie: string | null | undefined): string {
    if (!categorie) return '';
    return this.CategorieLabels[categorie as Categorie] || categorie;
  }

  get pageTitle(): string {
    return this.isEditMode ? 'Modifier le produit' : 'Créer un nouveau produit';
  }

  get submitButtonText(): string {
    if (this.isSubmitting) {
      return this.isEditMode ? 'Enregistrement...' : 'Création en cours...';
    }
    return this.isEditMode ? 'Enregistrer les modifications' : 'Créer le produit';
  }
}
