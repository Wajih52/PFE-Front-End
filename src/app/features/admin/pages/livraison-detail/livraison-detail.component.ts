// src/app/features/admin/pages/livraison-detail/livraison-detail.component.ts
// 🚚 Composant ADMIN/EMPLOYE - Détails d'une livraison

import {Component, inject, OnInit, signal} from '@angular/core';
import {CommonModule} from '@angular/common';
import {FormBuilder, FormGroup, FormsModule, ReactiveFormsModule, Validators} from '@angular/forms';
import {ActivatedRoute, Router, RouterLink} from '@angular/router';
import {LivraisonService} from '../../../../services/livraison.service';
import {UtilisateurService} from '../../../../services/utilisateur.service';
import {
  AffectationLivraisonRequestDto,
  canMarquerEnCours, canMarquerEnRetour,
  canMarquerLivree,
  canModifierLivraison,
  formatDateHeureLivraison,
  LivraisonResponseDto,
  StatutLivraisonColors,
  StatutLivraisonLabels
} from '../../../../core/models/livraison.model';
import {StatutCompte, UserResponse} from '../../../../core/models';
import {NotificationPersistantService} from '../../../../services/notification-persistant.service';
import {StorageService} from '../../../../core/services/storage.service';
import {ConfirmationService} from '../../../../core/services/confirmation.service';

@Component({
  selector: 'app-livraison-detail',
  standalone: true,
  imports: [CommonModule, FormsModule, ReactiveFormsModule, RouterLink],
  templateUrl: './livraison-detail.component.html',
  styleUrls: ['./livraison-detail.component.scss']
})
export class LivraisonDetailComponent implements OnInit {
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private livraisonService = inject(LivraisonService);
  private utilisateurService = inject(UtilisateurService);
  private fb = inject(FormBuilder);
  private notificationPersist = inject(NotificationPersistantService)
  private storage = inject(StorageService);
  private confirmationService = inject(ConfirmationService);

  // Données
  livraison = signal<LivraisonResponseDto | null>(null);
  employes = signal<UserResponse[]>([]);

  // États
  isLoading = signal<boolean>(true);
  actionEnCours = signal<string | null>(null);
  errorMessage = signal<string>('');
  successMessage = signal<string>('');

  // Modal d'affectation
  showAffectationModal = signal<boolean>(false);
  affectationForm!: FormGroup;
  submittedAffectation = signal<boolean>(false);
  lignesSelectionnees = signal<Set<number>>(new Set());

  // Labels
  readonly statutLabels = StatutLivraisonLabels;
  readonly statutColors = StatutLivraisonColors;

  // Fonctions utilitaires
  canModifier = canModifierLivraison;
  canMarquerEnCoursFunc = canMarquerEnCours;
  canMarquerLivreeFunc = canMarquerLivree;
  formatDateHeure = formatDateHeureLivraison;

  canMarquerEnRetourFunc = canMarquerEnRetour;

  ngOnInit(): void {
    this.initAffectationForm();
    this.chargerLivraison();
    this.chargerEmployes();
  }

  /**
   * Initialiser le formulaire d'affectation
   */
  initAffectationForm(): void {

    this.affectationForm = this.fb.group({
      idEmploye: ['', Validators.required],
      notes: ['']
    });
  }

  /**
   * Charger la livraison
   */
  chargerLivraison(): void {
    const id = Number(this.route.snapshot.paramMap.get('id'));

    if (!id) {
      this.errorMessage.set('ID de livraison invalide');
      this.isLoading.set(false);
      return;
    }

    this.isLoading.set(true);
    this.errorMessage.set('');

    this.livraisonService.getLivraisonById(id).subscribe({
      next: (data) => {
        this.livraison.set(data);
        this.lignesSelectionnees.set(new Set())
        this.isLoading.set(false);
      },
      error: (error) => {
        console.error('Erreur:', error);
        this.errorMessage.set('Impossible de charger la livraison.');
        this.isLoading.set(false);
      }
    });
  }

  /**
   * Charger les employés
   */
  chargerEmployes(): void {
    this.utilisateurService.getAllUtilisateurs().subscribe({
      next: (users) => {
        console.log(users);
        const employesFiltres = users.filter(u => {
          // roles est un string[], pas un UserRole[]
          const hasEmployeRole = u.roles.some(role =>
            role === 'EMPLOYE' ||
            role === 'MANAGER' ||
            role === 'ADMIN'
          );
            console.log('has employe Role ? {}',hasEmployeRole)
          // etatCompte est un StatutCompte enum
          const isActif = u.etatCompte === StatutCompte.ACTIVE;
          console.log('isActif ? {}',isActif)

          return isActif && hasEmployeRole;
        });

        this.employes.set(employesFiltres);
      }
    });
  }

  /**
   * Marquer la livraison en cours
   */
  async marquerEnCours(): Promise<void> {
    const livraison = this.livraison();
    if (!livraison || !this.canMarquerEnCoursFunc(livraison)) {
      return;
    }

    const confirmed = await this.confirmationService.confirm({
      title: 'Démarrer la livraison',
      message: 'Confirmer le départ de cette livraison (statut <strong>EN COURS</strong>) ?',
      confirmText: 'Oui, démarrer',
      cancelText: 'Annuler',
      type: 'warning'
    });

    if (!confirmed) return;

    this.actionEnCours.set('marquer-en-cours');
    this.errorMessage.set('');
    this.successMessage.set('');

    this.livraisonService.marquerEnCours(livraison.idLivraison).subscribe({
      next: (updated) => {
        this.successMessage.set('Livraison marquée en cours !');
        this.livraison.set(updated);
        this.actionEnCours.set(null);
        this.notificationPersist.refreshCount();
        setTimeout(() => this.successMessage.set(''), 3000);
      },
      error: (error) => {
        console.error('Erreur:', error);
        this.errorMessage.set(error.error?.message || 'Erreur lors du changement de statut.');
        this.actionEnCours.set(null);
      }
    });
  }

  /**
   * Marquer la livraison comme livrée
   */
  async marquerLivree(): Promise<void> {
    const livraison = this.livraison();
    if (!livraison || !this.canMarquerLivreeFunc(livraison)) {
      return;
    }

    const confirmed = await this.confirmationService.confirm({
      title: 'Confirmer la livraison complète',
      message: 'Voulez-vous vraiment marquer toute cette livraison comme <strong>LIVRÉE</strong> ?<br>Toutes les lignes associées passeront automatiquement au statut livrée.',
      confirmText: 'Oui, tout est livré',
      cancelText: 'Annuler',
      type: 'info'
    });

    if (!confirmed) return;

    this.actionEnCours.set('marquer-livree');
    this.errorMessage.set('');
    this.successMessage.set('');

    this.livraisonService.marquerLivree(livraison.idLivraison).subscribe({
      next: (updated) => {
        this.successMessage.set('Livraison marquée comme livrée !');
        this.livraison.set(updated);
        this.annulerSelection();
        this.actionEnCours.set(null);
        this.notificationPersist.refreshCount();
        setTimeout(() => this.successMessage.set(''), 3000);
      },
      error: (error) => {
        console.error('Erreur:', error);
        this.errorMessage.set(error.error?.message || 'Erreur lors du changement de statut.');
        this.actionEnCours.set(null);
      }
    });
  }

  /**
   * Télécharger le bon de livraison
   */
  telechargerBonLivraison(): void {
    const livraison = this.livraison();
    if (!livraison) return;

    this.livraisonService.downloadBonLivraison(
      livraison.idLivraison,
      livraison.titreLivraison
    );
  }

  /**
   * Ouvrir le modal d'affectation
   */
  ouvrirModalAffectation(): void {
    this.showAffectationModal.set(true);
    this.affectationForm.reset({
      idEmploye: '',
      notes: ''
    });
    this.submittedAffectation.set(false);
  }

  /**
   * Fermer le modal d'affectation
   */
  fermerModalAffectation(): void {
    this.showAffectationModal.set(false);
    this.submittedAffectation.set(false);
  }

  /**
   * Affecter un employé
   */
  affecterEmploye(): void {
    this.submittedAffectation.set(true);

    if (this.affectationForm.invalid) {
      return;
    }

    const livraison = this.livraison();
    if (!livraison) return;

    this.actionEnCours.set('affecter-employe');
    this.errorMessage.set('');
    this.successMessage.set('');

    const formValue = this.affectationForm.value;

    const request: AffectationLivraisonRequestDto = {
      idLivraison: livraison.idLivraison,
      idEmploye: Number(formValue.idEmploye),
      notes: formValue.notes || undefined
    };

    this.livraisonService.affecterEmploye(request).subscribe({
      next: () => {
        this.successMessage.set('Employé affecté avec succès !');
        this.fermerModalAffectation();
        this.chargerLivraison(); // Recharger pour avoir les affectations à jour
        this.actionEnCours.set(null);
        this.notificationPersist.refreshCount();
        setTimeout(() => this.successMessage.set(''), 3000);
      },
      error: (error) => {
        console.error('Erreur:', error);
        this.errorMessage.set(error.error?.message || 'Erreur lors de l\'affectation.');
        this.actionEnCours.set(null);
      }
    });
  }

  /**
   * Retirer une affectation
   */
  async retirerAffectation(idAffectation: number): Promise<void> {
    const confirmed = await this.confirmationService.confirm({
      title: 'Retirer l\'affectation',
      message: 'Êtes-vous sûr de vouloir retirer cet employé de cette livraison ?',
      confirmText: 'Oui, retirer',
      cancelText: 'Annuler',
      type: 'danger'
    });

    if (!confirmed) return;

    this.actionEnCours.set(`retirer-${idAffectation}`);
    this.errorMessage.set('');
    this.successMessage.set('');

    this.livraisonService.retirerEmploye(idAffectation).subscribe({
      next: () => {
        this.successMessage.set('Affectation retirée avec succès !');
        this.chargerLivraison();
        this.actionEnCours.set(null);
        this.notificationPersist.refreshCount();
        setTimeout(() => this.successMessage.set(''), 3000);
      },
      error: (error) => {
        console.error('Erreur:', error);
        this.errorMessage.set(error.error?.message || 'Erreur lors de la suppression.');
        this.actionEnCours.set(null);
      }
    });
  }
  /**
   * Retourner à la liste
   */
  retourListe(): void {
    this.router.navigate(['/admin/livraisons']);
  }


  /**
   * Vérifier si une action est en cours
   */
  isActionEnCours(action: string): boolean {
    return this.actionEnCours() === action;
  }

  /**
   * Getters pour le formulaire
   */
  get af() {
    return this.affectationForm.controls;
  }

  /**
   * Marquer une ligne spécifique comme livrée
   */
  async marquerLigneLivree(idLigne: number): Promise<void> {
    const livraison = this.livraison();
    if (!livraison) return;

    const confirmed = await this.confirmationService.confirm({
      title: 'Confirmer la livraison',
      message: 'Confirmer que cette ligne de matériel a bien été livrée au client ?',
      confirmText: 'Oui, livrée',
      cancelText: 'Annuler',
      type: 'info'
    });

    if (!confirmed) return;

    this.actionEnCours.set(`ligne-${idLigne}`);
    this.errorMessage.set('');
    this.successMessage.set('');

    this.livraisonService.marquerLigneLivree(idLigne).subscribe({
      next: () => {
        this.successMessage.set('Ligne marquée comme livrée avec succès !');
        this.chargerLivraison();
        this.actionEnCours.set(null);
        setTimeout(() => this.successMessage.set(''), 3000);
      },
      error: (error) => {
        console.error('Erreur:', error);
        this.errorMessage.set(error.error?.message || 'Erreur lors du marquage de la ligne.');
        this.actionEnCours.set(null);
      }
    });
  }

  /**
   * Vérifier si une ligne peut être marquée comme livrée
   */
  canMarquerLigneLivree(ligne: any): boolean {
    const livraison = this.livraison();
    if (!livraison) return false;

    // La ligne peut être marquée livrée si:
    // - La livraison est EN_COURS
    // - La ligne n'est pas déjà LIVREE
    return livraison.statutLivraison === 'EN_COURS' &&
      ligne.statutLivraisonLigne !== 'LIVREE';
  }


  /**
   * Vérifier si une action est en cours pour une ligne spécifique
   */
  isLigneActionEnCours(idLigne: number): boolean {
    return this.actionEnCours() === `ligne-${idLigne}`;
  }

  //=============================
  // Gestion des Retours
  //============================

  /**
   * Marquer une ligne comme "En retour"
   */
  async marquerLigneEnRetour(idLigne: number): Promise<void> {
    const livraison = this.livraison();
    if (!livraison) return;

    const confirmed = await this.confirmationService.confirm({
      title: 'Début du retour',
      message: 'Confirmer le début du retour de cette ligne de matériel ?',
      confirmText: 'Confirmer',
      cancelText: 'Annuler',
      type: 'warning'
    });

    if (!confirmed) return;

    this.actionEnCours.set(`retour-${idLigne}`);
    this.errorMessage.set('');
    this.successMessage.set('');

    this.livraisonService.marquerLigneEnRetour(idLigne).subscribe({
      next: () => {
        this.successMessage.set('Ligne marquée en retour avec succès !');
        this.chargerLivraison();
        this.actionEnCours.set(null);
        this.notificationPersist.refreshCount();
        setTimeout(() => this.successMessage.set(''), 3000);
      },
      error: (error) => {
        console.error('Erreur:', error);
        this.errorMessage.set(error.error?.message || 'Erreur lors du marquage en retour.');
        this.actionEnCours.set(null);
      }
    });
  }

  /**
   * Marquer une ligne comme "Retournée" (complète)
   */
  async marquerLigneRetournee(idLigne: number): Promise<void> {
    const livraison = this.livraison();
    if (!livraison) return;

    const confirmed = await this.confirmationService.confirm({
      title: 'Confirmer le retour complet',
      message: 'Confirmer que cette ligne est complètement retournée ?<br><strong>Le stock sera réintégré automatiquement.</strong>',
      confirmText: 'Oui, confirmer le retour',
      cancelText: 'Annuler',
      type: 'info'
    });

    if (!confirmed) return;

    this.actionEnCours.set(`retournee-${idLigne}`);
    this.errorMessage.set('');
    this.successMessage.set('');

    this.livraisonService.marquerLigneRetournee(idLigne).subscribe({
      next: () => {
        this.successMessage.set('Ligne retournée avec succès ! Stock réintégré.');
        this.chargerLivraison();
        this.actionEnCours.set(null);
        this.notificationPersist.refreshCount();
        setTimeout(() => this.successMessage.set(''), 3000);
      },
      error: (error) => {
        console.error('Erreur:', error);
        this.errorMessage.set(error.error?.message || 'Erreur lors du retour de la ligne.');
        this.actionEnCours.set(null);
      }
    });
  }

  /**
   * démarrer le retour de toute la livraison
   */
  async marquerEnRetour(): Promise<void> {
    const livraison = this.livraison();
    if (!livraison || !this.canMarquerEnRetourFunc(livraison)) {
      return;
    }

    const confirmed = await this.confirmationService.confirm({
      title: 'Commencer le retour du matériel',
      message: 'Confirmer le début du retour pour <strong>tous les articles livrés</strong> de cette livraison ?',
      confirmText: 'Oui, commencer le retour',
      cancelText: 'Annuler',
      type: 'warning'
    });

    if (!confirmed) return;

    this.actionEnCours.set('marquer-en-retour');
    this.errorMessage.set('');
    this.successMessage.set('');

    this.livraisonService.marquerEnRetour(livraison.idLivraison).subscribe({
      next: (updated) => {
        this.successMessage.set('Retour du matériel démarré avec succès !');
        this.livraison.set(updated);
        this.annulerSelection();
        this.actionEnCours.set(null);
        this.notificationPersist.refreshCount();
        setTimeout(() => this.successMessage.set(''), 3000);
      },
      error: (error) => {
        console.error('Erreur:', error);
        this.errorMessage.set(error.error?.message || 'Erreur lors du démarrage du retour.');
        this.actionEnCours.set(null);
      }
    });
  }

  /**
   * Lignes éligibles à une action selon l'étape actuelle de la livraison
   */
  getLignesActionnables(): any[] {
    const livraison = this.livraison();
    if (!livraison) return [];

    const lignes = livraison.lignesReservation || [];
    switch (livraison.statutLivraison) {
      case 'EN_COURS':
        return lignes.filter((l: any) => l.statutLivraisonLigne !== 'LIVREE');
      case 'LIVREE':
        return lignes.filter((l: any) => l.statutLivraisonLigne === 'LIVREE');
      case 'RETOUR':
      case 'RETOUR_PARTIEL':
        return lignes.filter(
          (l: any) => l.statutLivraisonLigne === 'RETOUR' || l.statutLivraisonLigne === 'LIVREE'
        );
      default:
        return [];
    }
  }

  isLigneActionnable(ligne: any): boolean {
    return this.getLignesActionnables().some((l: any) => l.idLigne === ligne.idLigne);
  }

  toggleToutesLignes(): void {
    const actionnables = this.getLignesActionnables();
    if (actionnables.length > 0 && this.lignesSelectionnees().size === actionnables.length) {
      this.lignesSelectionnees.set(new Set());
    } else {
      this.lignesSelectionnees.set(new Set(actionnables.map((l: any) => l.idLigne)));
    }
  }

  /**
   * Multi-sélection : passer les lignes cochées en RETOUR
   */
  async marquerSelectionEnRetour(): Promise<void> {
    const ids = Array.from(this.lignesSelectionnees());
    if (ids.length === 0) return;

    const confirmed = await this.confirmationService.confirm({
      title: 'Début du retour groupé',
      message: `Confirmer le début du retour pour les <strong>${ids.length}</strong> ligne(s) sélectionnée(s) ?`,
      confirmText: `Oui, mettre en retour (${ids.length})`,
      cancelText: 'Annuler',
      type: 'warning'
    });

    if (!confirmed) return;

    this.actionEnCours.set('lignes-retour-batch');
    this.errorMessage.set('');
    this.successMessage.set('');

    this.livraisonService.marquerPlusieursLignesEnRetour(ids).subscribe({
      next: () => {
        this.successMessage.set(`${ids.length} ligne(s) passée(s) en retour avec succès !`);
        this.lignesSelectionnees.set(new Set());
        this.chargerLivraison();
        this.actionEnCours.set(null);
        this.notificationPersist.refreshCount();
        setTimeout(() => this.successMessage.set(''), 3000);
      },
      error: (error) => {
        console.error('Erreur:', error);
        this.errorMessage.set(error.error?.message || 'Erreur lors du marquage en retour.');
        this.actionEnCours.set(null);
      }
    });
  }

  /**
   * Multi-sélection : confirmer le retour au stock des lignes cochées (RETOURNEE)
   */
  async marquerSelectionRetournee(): Promise<void> {
    const ids = Array.from(this.lignesSelectionnees());
    if (ids.length === 0) return;

    const confirmed = await this.confirmationService.confirm({
      title: 'Confirmer le retour au stock',
      message: `Confirmer le retour complet des <strong>${ids.length}</strong> ligne(s) sélectionnée(s) ?<br><strong>Le stock sera réintégré automatiquement.</strong>`,
      confirmText: `Oui, réintégrer au stock (${ids.length})`,
      cancelText: 'Annuler',
      type: 'info'
    });

    if (!confirmed) return;

    this.actionEnCours.set('lignes-retournees-batch');
    this.errorMessage.set('');
    this.successMessage.set('');

    this.livraisonService.marquerPlusieursLignesRetournees(ids).subscribe({
      next: () => {
        this.successMessage.set(`${ids.length} ligne(s) retournée(s) et stock réintégré !`);
        this.lignesSelectionnees.set(new Set());
        this.chargerLivraison();
        this.actionEnCours.set(null);
        this.notificationPersist.refreshCount();
        setTimeout(() => this.successMessage.set(''), 3000);
      },
      error: (error) => {
        console.error('Erreur:', error);
        this.errorMessage.set(error.error?.message || 'Erreur lors de la réintégration au stock.');
        this.actionEnCours.set(null);
      }
    });
  }

  // Vérifier si l'utilisateur est employé
  isEmploye(): boolean {
    return this.storage.hasRole('EMPLOYE') &&
      !this.storage.isAdmin() &&
      !this.storage.hasRole('MANAGER');
  }

  // Vérifier si on peut modifier
  peutModifier(): boolean {
    return !this.isEmploye();
  }

  getLignesLivrables(): any[] {
    const livraison = this.livraison();
    if (!livraison || livraison.statutLivraison !== 'EN_COURS') {
      return [];
    }
    return (livraison.lignesReservation || []).filter(
      (l: any) => l.statutLivraisonLigne !== 'LIVREE'
    );
  }

  toggleSelectionLigne(idLigne: number): void {
    const copie = new Set(this.lignesSelectionnees());
    if (copie.has(idLigne)) {
      copie.delete(idLigne);
    } else {
      copie.add(idLigne);
    }
    this.lignesSelectionnees.set(copie);
  }

  isLigneSelectionnee(idLigne: number): boolean {
    return this.lignesSelectionnees().has(idLigne);
  }

  toggleToutesLignesLivrables(): void {
    const livrables = this.getLignesLivrables();
    if (livrables.length > 0 && this.lignesSelectionnees().size === livrables.length) {
      this.lignesSelectionnees.set(new Set());
    } else {
      this.lignesSelectionnees.set(new Set(livrables.map((l: any) => l.idLigne)));
    }
  }

  async marquerSelectionLivree(): Promise<void> {
    const ids = Array.from(this.lignesSelectionnees());
    if (ids.length === 0) return;

    const confirmed = await this.confirmationService.confirm({
      title: 'Confirmer la livraison groupée',
      message: `Confirmer que les <strong>${ids.length}</strong> ligne(s) sélectionnée(s) ont bien été livrées au client ?`,
      confirmText: `Oui, livrer (${ids.length})`,
      cancelText: 'Annuler',
      type: 'info'
    });

    if (!confirmed) return;

    this.actionEnCours.set('lignes-batch');
    this.errorMessage.set('');
    this.successMessage.set('');

    this.livraisonService.marquerPlusieursLignesLivrees(ids).subscribe({
      next: () => {
        this.successMessage.set(`${ids.length} ligne(s) marquée(s) comme livrée(s) avec succès !`);
        this.lignesSelectionnees.set(new Set());
        this.chargerLivraison();
        this.actionEnCours.set(null);
        setTimeout(() => this.successMessage.set(''), 3000);
      },
      error: (error) => {
        console.error('Erreur:', error);
        this.errorMessage.set(error.error?.message || 'Erreur lors de la livraison groupée.');
        this.actionEnCours.set(null);
      }
    });
  }

  annulerSelection(): void {
    this.lignesSelectionnees.set(new Set<number>());
  }

  /**
   * Vérifier si le bouton d'action doit être désactivé
   */
  isLigneActionDisabled(ligne: any): boolean {
    const livraison = this.livraison();
    if (!livraison) return true;

    switch (ligne.statutLivraisonLigne) {
      case 'EN_COURS':
        return livraison.statutLivraison !== 'EN_COURS';
      case 'LIVREE':
        return !(livraison.statutLivraison === 'LIVREE' ||
          livraison.statutLivraison === 'RETOUR' ||
          livraison.statutLivraison === 'RETOUR_PARTIEL');
      case 'RETOUR':
        return false;
      default:
        return true;
    }
  }
}
