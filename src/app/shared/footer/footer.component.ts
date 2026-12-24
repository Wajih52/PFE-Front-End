import {
  Component,
  HostListener,
  OnDestroy,
  PLATFORM_ID,
  inject
} from '@angular/core';
import {CommonModule, isPlatformBrowser, NgOptimizedImage} from '@angular/common';
import { Router, RouterModule } from '@angular/router';

interface FooterServiceLink {
  label: string;
  path: string;
}

interface FooterInfoLink {
  label: string;
  path?: string;
  sectionId?: string;
}

interface SocialLink {
  id: 'facebook' | 'instagram' | 'x' | 'linkedin' | 'youtube';
  url: string;
  name: string;
}

interface LegalDocument {
  id: 'mentions' | 'privacy' | 'cgv' | 'cgu';
  label: string;
  title: string;
  updatedAt: string;
  sections: { heading: string; content: string }[];
}

@Component({
  selector: 'app-footer',
  standalone: true,
  imports: [CommonModule, RouterModule, NgOptimizedImage],
  templateUrl: './footer.component.html',
  styleUrls: ['./footer.component.scss']
})
export class FooterComponent implements OnDestroy {
  private router = inject(Router);
  private platformId = inject(PLATFORM_ID);

  currentYear = new Date().getFullYear();
  logoError = false;
  activeLegalDoc: LegalDocument | null = null;

  // Liens vers les 4 pages de détail déjà déclarées (/services/:id)
  servicesLinks: FooterServiceLink[] = [
    { label: 'Mariages', path: '/services/mariages' },
    { label: 'Anniversaires', path: '/services/anniversaires' },
    { label: 'Fiançailles', path: '/services/fiancailles' },
    { label: 'Événements Professionnels', path: '/services/evenements-pros' }
  ];

  // Liens fonctionnels alignés avec la Navbar et les sections de /home
  infoLinks: FooterInfoLink[] = [
    { label: 'Accueil', sectionId: 'hero' },
    { label: 'Catalogue', path: '/client/catalogue' },
    { label: 'À propos', sectionId: 'about' },
    { label: 'Contact & Suivi', sectionId: 'contact' }
  ];

  // Documents légaux consultables dans une modale intégrée (zéro lien mort)
  legalLinks: LegalDocument[] = [
    {
      id: 'mentions',
      label: 'Mentions Légales',
      title: 'Mentions Légales',
      updatedAt: 'Édition 2026',
      sections: [
        {
          heading: 'Éditeur de la plateforme',
          content:
            'Elegant Hive — Agence événementielle spécialisée dans la location de matériel de mariage, réception et événements professionnels, située Avenue Habib Bourguiba, Mahdia, Tunisie.'
        },
        {
          heading: 'Contact officiel',
          content:
            'Téléphone : +216 98 661 402 / +216 98 701 757 — E-mail : contact@eleganthive.tn.'
        },
        {
          heading: 'Propriété intellectuelle',
          content:
            'L’ensemble des textes, visuels, logos et éléments graphiques présents sur cette plateforme sont la propriété d’Elegant Hive et ne peuvent être reproduits sans autorisation préalable.'
        }
      ]
    },
    {
      id: 'privacy',
      label: 'Politique de Confidentialité',
      title: 'Politique de Confidentialité',
      updatedAt: 'Édition 2026',
      sections: [
        {
          heading: 'Données collectées',
          content:
            'Nous collectons uniquement les informations nécessaires à la création de compte, au traitement de vos devis, réservations, factures, livraisons et demandes de réclamation.'
        },
        {
          heading: 'Sécurité & Authentification',
          content:
            'Les accès utilisateurs sont protégés par jetons d’authentification sécurisés (JWT) et gestion des sessions côté serveur afin d’empêcher tout accès non autorisé.'
        },
        {
          heading: 'Vos droits',
          content:
            'Vous pouvez demander la mise à jour ou la suppression de vos données personnelles à tout moment en écrivant à contact@eleganthive.tn.'
        }
      ]
    },
    {
      id: 'cgv',
      label: 'CGV',
      title: 'Conditions Générales de Vente et de Location',
      updatedAt: 'Édition 2026',
      sections: [
        {
          heading: 'Devis & Réservation',
          content:
            'Toute demande de location fait l’objet d’un devis détaillé tenant compte des disponibilités réelles du stock aux dates sélectionnées. La réservation est confirmée après validation et versement de l’acompte convenu.'
        },
        {
          heading: 'Livraison & Reprise',
          content:
            'La livraison, l’installation et la reprise du matériel sont assurées par nos équipes aux créneaux confirmés sur le bon de réservation.'
        },
        {
          heading: 'Restitution & État du matériel',
          content:
            'Le matériel doit être restitué dans l’état initial constaté lors de la mise à disposition. Tout dommage ou manquant fera l’objet d’une facturation complémentaire selon la grille en vigueur.'
        }
      ]
    },
    {
      id: 'cgu',
      label: 'CGU',
      title: 'Conditions Générales d’Utilisation',
      updatedAt: 'Édition 2026',
      sections: [
        {
          heading: 'Accès aux services',
          content:
            'La consultation publique de la vitrine et des services est libre. L’accès au catalogue complet, au panier, au suivi des réservations et à l’assistant nécessite un compte client authentifié.'
        },
        {
          heading: 'Responsabilité du compte',
          content:
            'Chaque utilisateur s’engage à préserver la confidentialité de ses identifiants et à signaler immédiatement toute utilisation suspecte à l’équipe Elegant Hive.'
        }
      ]
    }
  ];

  // Réseaux sociaux (icônes SVG monochromes intégrées dans le template)
  socialLinks: SocialLink[] = [
    { id: 'facebook', url: 'https://facebook.com', name: 'Facebook' },
    { id: 'instagram', url: 'https://instagram.com', name: 'Instagram' },
    { id: 'x', url: 'https://x.com', name: 'X (Twitter)' },
    { id: 'linkedin', url: 'https://linkedin.com', name: 'LinkedIn' },
    { id: 'youtube', url: 'https://youtube.com', name: 'YouTube' }
  ];

  @HostListener('document:keydown.escape')
  onEscapePress(): void {
    if (this.activeLegalDoc) {
      this.closeLegalModal();
    }
  }

  ngOnDestroy(): void {
    if (isPlatformBrowser(this.platformId)) {
      document.body.style.overflow = '';
    }
  }

  onLogoError(): void {
    this.logoError = true;
  }

  navigateToSection(sectionId: string): void {
    if (!isPlatformBrowser(this.platformId)) return;

    const currentPath = this.router.url.split('#')[0].split('?')[0];
    if (currentPath === '/home') {
      this.performSmoothScroll(sectionId);
    } else {
      this.router.navigate(['/home']).then(() => {
        setTimeout(() => this.performSmoothScroll(sectionId), 150);
      });
    }
  }

  private performSmoothScroll(sectionId: string): void {
    const element = document.getElementById(sectionId);
    if (element) {
      element.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }

  openLegalModal(doc: LegalDocument): void {
    this.activeLegalDoc = doc;
    if (isPlatformBrowser(this.platformId)) {
      document.body.style.overflow = 'hidden';
    }
  }

  closeLegalModal(): void {
    this.activeLegalDoc = null;
    if (isPlatformBrowser(this.platformId)) {
      document.body.style.overflow = '';
    }
  }

  scrollToTop(): void {
    if (!isPlatformBrowser(this.platformId)) return;
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }
}
