import { Component, Input, OnChanges, OnInit, SimpleChanges, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ActivatedRoute } from '@angular/router';
import { AvisService } from '../../../services/avis.service';
import { AvisResponseDto, StatistiquesAvisDto } from '../../../core/models/avis.model';

@Component({
  selector: 'app-produit-avis-public',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './produit-avis-public.component.html',
  styleUrl: './produit-avis-public.component.scss'
})
export class ProduitAvisPublicComponent implements OnInit, OnChanges {
  private avisService = inject(AvisService);
  private route = inject(ActivatedRoute);

  avisList = signal<AvisResponseDto[]>([]);
  statistiques = signal<StatistiquesAvisDto | null>(null);
  loading = signal(false);
  Math = Math;

  @Input() idProduit?: number;
  @Input() embedded = false;

  ngOnInit(): void {
    if (!this.idProduit) {
      const routeId = this.route.snapshot.paramMap.get('id');
      if (routeId) {
        this.idProduit = +routeId;
      }
    }
    this.chargerDonnees();
  }

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['idProduit'] && !changes['idProduit'].firstChange) {
      this.chargerDonnees();
    }
  }

  private chargerDonnees(): void {
    this.avisList.set([]);
    this.statistiques.set(null);

    if (this.idProduit && this.idProduit > 0) {
      this.chargerAvis();
      this.chargerStatistiques();
    }
  }

  chargerAvis(): void {
    if (!this.idProduit) return;
    this.loading.set(true);
    this.avisService.getAvisProduit(this.idProduit).subscribe({
      next: (avis) => {
        this.avisList.set(avis || []);
        this.loading.set(false);
      },
      error: () => {
        this.loading.set(false);
      }
    });
  }

  chargerStatistiques(): void {
    if (!this.idProduit) return;
    this.avisService.getStatistiquesProduit(this.idProduit).subscribe({
      next: (stats) => {
        this.statistiques.set(stats);
      },
      error: () => {
        this.statistiques.set(null);
      }
    });
  }

  getAuteurAffiche(avis: AvisResponseDto): string {
    const prenom = (avis.prenomClient || '').trim();
    const nom = (avis.nomClient || '').trim();
    if (prenom && nom) {
      return `${prenom} ${nom.charAt(0).toUpperCase()}.`;
    }
    return prenom || nom || 'Client vérifié';
  }

  getInitiales(avis: AvisResponseDto): string {
    const p = (avis.prenomClient || '').trim().charAt(0);
    const n = (avis.nomClient || '').trim().charAt(0);
    return (p + n).toUpperCase() || 'EH';
  }

  getPourcentage(etoile: number): number {
    const stats = this.statistiques();
    if (!stats) return 0;
    let pct = 0;
    switch (etoile) {
      case 5:
        pct = stats.pourcentage5Etoiles;
        break;
      case 4:
        pct = stats.pourcentage4Etoiles;
        break;
      case 3:
        pct = stats.pourcentage3Etoiles;
        break;
      case 2:
        pct = stats.pourcentage2Etoiles;
        break;
      case 1:
        pct = stats.pourcentage1Etoile;
        break;
    }
    return Math.max(0, Math.min(100, pct || 0));
  }

  getNombre(etoile: number): number {
    const stats = this.statistiques();
    if (!stats) return 0;
    switch (etoile) {
      case 5:
        return stats.nombre5Etoiles || 0;
      case 4:
        return stats.nombre4Etoiles || 0;
      case 3:
        return stats.nombre3Etoiles || 0;
      case 2:
        return stats.nombre2Etoiles || 0;
      case 1:
        return stats.nombre1Etoile || 0;
      default:
        return 0;
    }
  }
}
