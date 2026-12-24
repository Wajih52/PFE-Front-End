import { Component, OnInit, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import {
  FormBuilder,
  FormGroup,
  Validators,
  ReactiveFormsModule,
  FormsModule
} from '@angular/forms';
import { Router, ActivatedRoute } from '@angular/router';
import { InstanceProduitService } from '../../../../services/instance-produit.service';
import { ProduitService } from '../../../../services/produit.service';
import { NotificationService } from '../../../../services/notification.service';
import {
  InstanceProduitRequest,
  InstanceProduitResponse,
  ProduitResponse,
  StatutInstance,
  StatutInstanceLabels,
  EtatPhysique,
  EtatPhysiqueLabels,
  CategorieLabels
} from '../../../../core/models';

@Component({
  selector: 'app-instance-form',
  standalone: true,
  imports: [CommonModule, ReactiveFormsModule, FormsModule],
  templateUrl: './instance-form.component.html',
  styleUrls: ['./instance-form.component.scss']
})
export class InstanceFormComponent implements OnInit {
  private fb = inject(FormBuilder);
  private router = inject(Router);
  private route = inject(ActivatedRoute);
  private instanceService = inject(InstanceProduitService);
  private produitService = inject(ProduitService);
  private notificationService = inject(NotificationService);

  instanceForm!: FormGroup;
  isEditMode = false;
  instanceId: number | null = null;
  currentInstance: InstanceProduitResponse | null = null;

  produitsAvecReference: ProduitResponse[] = [];
  selectedProduit: ProduitResponse | null = null;

  isLoading = false;
  isSubmitting = false;
  errorMessage = '';

  // Enums & Labels pour le template
  readonly StatutInstance = StatutInstance;
  readonly StatutInstanceLabels = StatutInstanceLabels;
  readonly EtatPhysique = EtatPhysique;
  readonly EtatPhysiqueLabels = EtatPhysiqueLabels;
  readonly CategorieLabels = CategorieLabels;

  readonly etatPhysiqueList = Object.values(EtatPhysique);
  readonly statutsEditables = [
    StatutInstance.DISPONIBLE,
    StatutInstance.HORS_SERVICE,
    StatutInstance.PERDU
  ];

  // Options de création en lot
  showBatchCreation = false;
  batchIdProduit: number | null = null;
  batchQuantity = 5;
  readonly batchPresets = [5, 10, 20, 50];

  protected readonly Math = Math;

  ngOnInit(): void {
    this.initForm();
    this.loadProduitsAvecReference();
    this.checkEditMode();
  }

  initForm(): void {
    this.instanceForm = this.fb.group({
      idProduit: ['', Validators.required],
      numeroSerie: [''],
      statut: [StatutInstance.DISPONIBLE, Validators.required],
      etatPhysique: [EtatPhysique.BON_ETAT, Validators.required],
      observation: ['', Validators.maxLength(1000)]
    });

    // Pré-sélection du produit si ?idProduit=... est présent dans l'URL
    this.route.queryParams.subscribe(params => {
      if (params['idProduit'] && !this.isEditMode) {
        const idProd = +params['idProduit'];
        this.instanceForm.patchValue({ idProduit: idProd });
        this.batchIdProduit = idProd;
        this.onProduitChange();
      }
    });
  }

  loadProduitsAvecReference(): void {
    this.produitService.getAllProduits().subscribe({
      next: (produits) => {
        this.produitsAvecReference = produits.filter(
          p => p.typeProduit === 'AVEC_REFERENCE'
        );
        this.onProduitChange();
      },
      error: (error) => {
        console.error('Erreur lors du chargement des produits:', error);
        this.errorMessage = 'Impossible de charger la liste des produits avec référence.';
      }
    });
  }

  checkEditMode(): void {
    const id = this.route.snapshot.paramMap.get('id');
    if (id) {
      this.isEditMode = true;
      this.instanceId = +id;
      this.showBatchCreation = false;

      // En édition, le produit parent ne peut pas être changé et le N° de série est requis
      this.instanceForm.get('idProduit')?.disable();
      this.instanceForm.get('numeroSerie')?.setValidators([
        Validators.required,
        Validators.maxLength(50)
      ]);
      this.instanceForm.get('numeroSerie')?.updateValueAndValidity();

      this.loadInstance();
    }
  }

  loadInstance(): void {
    if (!this.instanceId) return;
    this.isLoading = true;

    this.instanceService.getInstanceById(this.instanceId).subscribe({
      next: (instance) => {
        this.currentInstance = instance;
        this.instanceForm.patchValue({
          idProduit: instance.idProduit,
          numeroSerie: instance.numeroSerie,
          statut: instance.statut,
          etatPhysique: instance.etatPhysique || EtatPhysique.BON_ETAT,
          observation: instance.observation || ''
        });

        // Verrouiller le changement manuel de statut si l'instance est engagée dans un flux actif
        if (!this.statutsEditables.includes(instance.statut)) {
          this.instanceForm.get('statut')?.disable();
        }

        this.onProduitChange();
        this.isLoading = false;
      },
      error: (error) => {
        console.error('Erreur lors du chargement de l\'instance:', error);
        this.errorMessage = 'Instance introuvable ou inaccessible.';
        this.isLoading = false;
      }
    });
  }

  onProduitChange(): void {
    const rawId = this.instanceForm.getRawValue().idProduit;
    if (rawId) {
      const idNum = +rawId;
      this.selectedProduit =
        this.produitsAvecReference.find(p => p.idProduit === idNum) || null;
      this.batchIdProduit = idNum;
    } else {
      this.selectedProduit = null;
      this.batchIdProduit = null;
    }
  }

  onBatchProduitChange(idProduit: number | null): void {
    this.batchIdProduit = idProduit ? +idProduit : null;
    this.instanceForm.patchValue({ idProduit: this.batchIdProduit || '' });
    this.onProduitChange();
  }

  setBatchQuantity(qty: number): void {
    this.batchQuantity = Math.min(100, Math.max(1, qty));
  }

  switchMode(batchMode: boolean): void {
    if (this.isEditMode) return;
    this.showBatchCreation = batchMode;
    this.errorMessage = '';
  }

  isStatutVerrouille(): boolean {
    return (
      this.isEditMode &&
      !!this.currentInstance &&
      !this.statutsEditables.includes(this.currentInstance.statut)
    );
  }

  onSubmit(): void {
    if (this.instanceForm.invalid) {
      this.markFormGroupTouched(this.instanceForm);
      return;
    }

    this.isSubmitting = true;
    this.errorMessage = '';

    const rawValues = this.instanceForm.getRawValue();
    const formData: InstanceProduitRequest = {
      idProduit: +rawValues.idProduit,
      numeroSerie: this.isEditMode
        ? (rawValues.numeroSerie || '').trim()
        : undefined,
      statut: rawValues.statut,
      etatPhysique: rawValues.etatPhysique,
      observation: rawValues.observation?.trim() || undefined
    };

    const operation =
      this.isEditMode && this.instanceId
        ? this.instanceService.modifierInstance(this.instanceId, formData)
        : this.instanceService.creerInstance(formData);

    operation.subscribe({
      next: (instance) => {
        const message = this.isEditMode
          ? `Instance ${instance.numeroSerie} modifiée avec succès`
          : `Instance ${instance.numeroSerie} créée avec succès`;
        this.notificationService.success(message);
        this.isSubmitting = false;

        this.router.navigate(['/admin/instances'], {
          queryParams: { idProduit: instance.idProduit }
        });
      },
      error: (error) => {
        console.error('Erreur enregistrement instance:', error);
        this.isSubmitting = false;
        const msg =
          error.error?.message || "Erreur lors de l'enregistrement de l'instance";
        this.errorMessage = msg;
        this.notificationService.error(msg);
      }
    });
  }

  onBatchCreate(): void {
    if (!this.selectedProduit) {
      this.notificationService.warning('Veuillez sélectionner un produit.');
      return;
    }

    if (!this.batchQuantity || this.batchQuantity < 1 || this.batchQuantity > 100) {
      this.notificationService.warning(
        'La quantité doit être comprise entre 1 et 100 instances.'
      );
      return;
    }

    this.isSubmitting = true;
    this.errorMessage = '';

    this.instanceService
      .creerInstancesEnLot(
        this.selectedProduit.idProduit,
        this.batchQuantity,
        this.selectedProduit.codeProduit
      )
      .subscribe({
        next: (instances) => {
          this.isSubmitting = false;
          this.notificationService.success(
            `${instances.length} instance(s) créée(s) avec succès !`
          );
          this.router.navigate(['/admin/instances'], {
            queryParams: { idProduit: this.selectedProduit!.idProduit }
          });
        },
        error: (error) => {
          console.error('Erreur création en lot:', error);
          this.isSubmitting = false;
          const msg =
            error.error?.message || 'Erreur lors de la création en lot';
          this.errorMessage = msg;
          this.notificationService.error(msg);
        }
      });
  }

  onCancel(): void {
    const targetProduitId =
      this.selectedProduit?.idProduit || this.currentInstance?.idProduit;
    if (targetProduitId) {
      this.router.navigate(['/admin/instances'], {
        queryParams: { idProduit: targetProduitId }
      });
    } else {
      this.router.navigate(['/admin/instances']);
    }
  }

  getPreviewSerialNumbers(): string[] {
    if (!this.selectedProduit || !this.batchQuantity || this.batchQuantity < 1) {
      return [];
    }
    const count = Math.min(this.batchQuantity, 5);
    return Array.from({ length: count }, (_, idx) =>
      `${this.selectedProduit!.codeProduit}-${(idx + 1).toString().padStart(4, '0')}`
    );
  }

  private markFormGroupTouched(formGroup: FormGroup): void {
    Object.keys(formGroup.controls).forEach(key => {
      formGroup.get(key)?.markAsTouched();
    });
  }

  hasError(fieldName: string, errorType?: string): boolean {
    const field = this.instanceForm.get(fieldName);
    if (!field || !field.touched) return false;
    return errorType ? field.hasError(errorType) : field.invalid;
  }
}3
