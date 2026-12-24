import {
  Component,
  DestroyRef,
  HostListener,
  OnInit,
  PLATFORM_ID,
  computed,
  inject,
  signal
} from '@angular/core';
import { CommonModule, isPlatformBrowser } from '@angular/common';
import { ActivatedRoute, Router, RouterModule } from '@angular/router';
import { Title } from '@angular/platform-browser';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FooterComponent } from '../../../shared/footer/footer.component';

interface ServiceEquipment {
  icon: string;
  label: string;
  detail: string;
}

interface ServiceAdvantage {
  num: string;
  title: string;
  text: string;
}

interface GalleryItem {
  src: string;
  caption: string;
  tag: string;
}

interface ColorTone {
  name: string;
  hex: string;
}

interface ServiceMetric {
  value: string;
  label: string;
}

interface ServiceData {
  id: string;
  navLabel: string;
  badge: string;
  icon: string;
  titre: string;
  sousTitre: string;
  motEditorial: string;
  descriptionComplete: string;
  citation: string;
  imageHero: string;
  imageEditorial: string;
  ambianceTag: string;
  palette: ColorTone[];
  metrics: ServiceMetric[];
  equipements: ServiceEquipment[];
  pointsForts: ServiceAdvantage[];
  gallery: GalleryItem[];
}

interface GoldParticle {
  left: number;
  bottom: number;
  size: number;
  duration: number;
  delay: number;
  drift: number;
}

interface ProcessStep {
  num: string;
  icon: string;
  title: string;
  text: string;
}

@Component({
  selector: 'app-service-detail',
  standalone: true,
  imports: [CommonModule, RouterModule, FooterComponent],
  templateUrl: './service-detail.component.html',
  styleUrls: ['./service-detail.component.scss']
})
export class ServiceDetailComponent implements OnInit {
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private titleService = inject(Title);
  private destroyRef = inject(DestroyRef);
  private platformId = inject(PLATFORM_ID);

  readonly serviceIds = ['mariages', 'anniversaires', 'fiancailles', 'evenements-pros'] as const;

  readonly processSteps: ProcessStep[] = [
    {
      num: '01',
      icon: 'event_available',
      title: 'Date & Inspiration',
      text: 'Choisissez la date de votre réception et repérez les pièces adaptées à votre ambiance.'
    },
    {
      num: '02',
      icon: 'request_quote',
      title: 'Devis sur mesure',
      text: 'Composez votre sélection dans le catalogue en ligne et obtenez un chiffrage clair.'
    },
    {
      num: '03',
      icon: 'local_shipping',
      title: 'Installation & Reprise',
      text: 'Notre équipe assure le transport ponctuel, la mise en scène soignée et la reprise.'
    }
  ];

  // Particules dorées inspirées de la scène visuelle Login
  readonly particles: GoldParticle[] = [
    { left: 6, bottom: 10, size: 4, duration: 11.2, delay: 0.3, drift: 18 },
    { left: 15, bottom: 26, size: 3, duration: 9.4, delay: 1.4, drift: -15 },
    { left: 24, bottom: 8, size: 5, duration: 13.0, delay: 2.6, drift: 22 },
    { left: 34, bottom: 22, size: 2.5, duration: 8.8, delay: 0.9, drift: -12 },
    { left: 46, bottom: 12, size: 4, duration: 12.1, delay: 3.8, drift: 16 },
    { left: 58, bottom: 24, size: 3, duration: 10.2, delay: 1.9, drift: -18 },
    { left: 68, bottom: 9, size: 4.5, duration: 12.8, delay: 0.6, drift: 20 },
    { left: 79, bottom: 28, size: 3, duration: 9.8, delay: 3.1, drift: -14 },
    { left: 88, bottom: 14, size: 5, duration: 13.5, delay: 2.1, drift: 15 },
    { left: 94, bottom: 20, size: 2.5, duration: 10.6, delay: 4.2, drift: -11 }
  ];

  readonly catalogData: Record<string, ServiceData> = {
    mariages: {
      id: 'mariages',
      navLabel: 'Mariages',
      badge: 'Signature Prestige',
      icon: 'favorite',
      titre: 'Mariages de Prestige',
      sousTitre: 'Scénographie raffinée & atmosphère féerique pour une réception inoubliable.',
      motEditorial: 'L’art de célébrer l’union',
      descriptionComplete:
        'Nous concevons l’agencement complet de votre mariage jusque dans les moindres nuances : espace des mariés, tables d’honneur nappées avec soin, assises Napoléon, compositions florales et éclairages chaleureux qui subliment chaque instant de votre soirée.',
      citation: 'Chaque détail lumineux et floral raconte une histoire d’élégance intemporelle.',
      imageHero: 'assets/images/hero-wedding.jpg',
      imageEditorial: 'assets/images/mariage-2.jpg',
      ambianceTag: 'Haute Scénographie',
      palette: [
        { name: 'Ivoire', hex: '#FAF8F5' },
        { name: 'Champagne', hex: '#C8A882' },
        { name: 'Or Antique', hex: '#9E7E56' },
        { name: 'Nuit Ardoise', hex: '#0F172A' }
      ],
      metrics: [
        { value: 'Sur mesure', label: 'Scénographie & plan de salle' },
        { value: 'Clé en main', label: 'Livraison, pose & reprise' },
        { value: 'Certifié', label: 'Matériel inspecté & préparé' }
      ],
      equipements: [
        {
          icon: 'table_restaurant',
          label: 'Tables d’honneur & banquet',
          detail: 'Formats ronds ou rectangulaires adaptés à votre plan de réception.'
        },
        {
          icon: 'chair',
          label: 'Chaises Napoléon cristal ou dorées',
          detail: 'Assises emblématiques avec galettes confort coordonnées.'
        },
        {
          icon: 'local_florist',
          label: 'Arches florales illuminées',
          detail: 'Structures décoratives élégantes pour la cérémonie et les photos.'
        },
        {
          icon: 'restaurant',
          label: 'Art de la table & centres dorés',
          detail: 'Pièces décoratives, vaisselle et bougeoirs raffinés.'
        }
      ],
      pointsForts: [
        {
          num: '01',
          title: 'Installation & démontage sur site',
          text: 'Une équipe dédiée orchestre la mise en place complète avant l’arrivée de vos invités.'
        },
        {
          num: '02',
          title: 'Conseil scénographique personnalisé',
          text: 'Accompagnement dans le choix des volumes, des matières et de l’harmonie lumineuse.'
        },
        {
          num: '03',
          title: 'Coordination technique rigoureuse',
          text: 'Respect des horaires du lieu et contrôle qualité de chaque référence livrée.'
        }
      ],
      gallery: [
        {
          src: 'assets/images/image-mariage.jpg',
          caption: 'Mise en scène de réception nuptiale',
          tag: 'Réception'
        },
        {
          src: 'assets/images/products/chair-napoleon.jpg',
          caption: 'Assises Napoléon transparentes',
          tag: 'Mobilier'
        },
        {
          src: 'assets/images/products/decoration.jpg',
          caption: 'Compositions florales & art de la table',
          tag: 'Décoration'
        }
      ]
    },
    anniversaires: {
      id: 'anniversaires',
      navLabel: 'Anniversaires',
      badge: 'Édition Festive',
      icon: 'cake',
      titre: 'Anniversaires & Soirées Festives',
      sousTitre: 'Style, convivialité & énergie pétillante pour célébrer chaque cap avec éclat.',
      motEditorial: 'Célébrer la joie en grand',
      descriptionComplete:
        'Donnez vie à un anniversaire à votre image : espace lounge accueillant, fonds décoratifs et photocall stylisé, comptoirs de réception éphémères, pistes de danse et éclairages dynamiques pensés aussi bien pour un jardin que pour une salle privée.',
      citation: 'Une scénographie joyeuse, équilibrée et parfaitement rythmée jusqu’au dernier toast.',
      imageHero: 'assets/images/image-anniversaire.jpg',
      imageEditorial: 'assets/images/products/lighting.jpg',
      ambianceTag: 'Lounge & Lumière',
      palette: [
        { name: 'Crème', hex: '#F6EFE3' },
        { name: 'Doré Doux', hex: '#D4B083' },
        { name: 'Cuivre', hex: '#B47B4B' },
        { name: 'Charbon', hex: '#1E293B' }
      ],
      metrics: [
        { value: '100 %', label: 'Thèmes personnalisables' },
        { value: 'Int. / Ext.', label: 'Adapté jardin & salle' },
        { value: 'Rapide', label: 'Déploiement le jour J' }
      ],
      equipements: [
        {
          icon: 'lightbulb',
          label: 'Pistes de danse & jeux de lumière',
          detail: 'Mise en lumière d’ambiance et effets dynamiques pour la soirée.'
        },
        {
          icon: 'deck',
          label: 'Mange-debouts & tabourets hauts',
          detail: 'Mobilier convivial pour cocktails, bars et espaces lounge.'
        },
        {
          icon: 'photo_camera',
          label: 'Photocall & fonds décoratifs',
          detail: 'Décors signatures et arches festives pour immortaliser l’instant.'
        },
        {
          icon: 'graphic_eq',
          label: 'Sonorisation & micros sans fil',
          detail: 'Équipement audio clair pour discours, musique et animations.'
        }
      ],
      pointsForts: [
        {
          num: '01',
          title: 'Univers thématiques sur mesure',
          text: 'Des combinaisons de couleurs, textures et luminaires accordées à votre style.'
        },
        {
          num: '02',
          title: 'Formules intérieur & plein air',
          text: 'Du dîner intimiste en terrasse à la grande fête dansante, le matériel s’adapte.'
        },
        {
          num: '03',
          title: 'Mise en place rapide & soignée',
          text: 'Logistique fluide pour que vous profitiez pleinement de vos proches.'
        }
      ],
      gallery: [
        {
          src: 'assets/images/image-anniversaire.jpg',
          caption: 'Ambiance festive & touches dorées',
          tag: 'Soirée'
        },
        {
          src: 'assets/images/table-basse-ronde-plexiglass-transparent.jpg',
          caption: 'Tables basses & mobilier lounge',
          tag: 'Mobilier'
        },
        {
          src: 'assets/images/service-4.jpeg',
          caption: 'Agencement lumineux & convivial',
          tag: 'Scénographie'
        }
      ]
    },
    fiancailles: {
      id: 'fiancailles',
      navLabel: 'Fiançailles',
      badge: 'Atmosphère Intimiste',
      icon: 'diamond',
      titre: 'Fiançailles & Soirées Intimistes',
      sousTitre: 'Élégance douce, lumières tamisées & poésie pour marquer votre engagement.',
      motEditorial: 'La délicatesse d’un premier chapitre',
      descriptionComplete:
        'Imaginez une atmosphère chaleureuse et romantique dédiée à votre engagement : fauteuils d’honneur élégants, compositions florales aériennes, bougies, dorures délicates et coins photo intimes pensés pour magnifier l’émotion de la rencontre.',
      citation: 'La beauté réside dans la douceur des matières et la justesse de la lumière.',
      imageHero: 'assets/images/image-fiancaille.jpg',
      imageEditorial: 'assets/images/mariage-3.jpg',
      ambianceTag: 'Romantisme Chic',
      palette: [
        { name: 'Lin Pur', hex: '#FDFBF7' },
        { name: 'Champagne', hex: '#C8A882' },
        { name: 'Bois Poudré', hex: '#A98A69' },
        { name: 'Sable Rosé', hex: '#E6D5C7' }
      ],
      metrics: [
        { value: 'Sur mesure', label: 'Harmonie fleurs & mobilier' },
        { value: 'Douceur', label: 'Éclairage tamisé chaleureux' },
        { value: 'Soigné', label: 'Accueil élégant des familles' }
      ],
      equipements: [
        {
          icon: 'auto_awesome',
          label: 'Coins photo romantiques & éclairages',
          detail: 'Décors photogéniques et touches lumineuses délicates pour les couples.'
        },
        {
          icon: 'local_florist',
          label: 'Centres de table & bougies dorées',
          detail: 'Détails floraux et photophores créant une atmosphère feutrée.'
        },
        {
          icon: 'weekend',
          label: 'Canapés & fauteuils d’honneur',
          detail: 'Assises confort chic pour sublimer l’espace des fiancés.'
        },
        {
          icon: 'table_bar',
          label: 'Tables d’accueil & douceurs',
          detail: 'Mise en valeur raffinée du buffet de bienvenue et des présentoirs.'
        }
      ],
      pointsForts: [
        {
          num: '01',
          title: 'Agencement intime & équilibré',
          text: 'Chaque mètre carré est pensé pour favoriser la convivialité et la proximité.'
        },
        {
          num: '02',
          title: 'Harmonie des couleurs et matières',
          text: 'Accord délicat entre plexiglass transparent, textiles ivoire et accents dorés.'
        },
        {
          num: '03',
          title: 'Accueil soigné des invités',
          text: 'Circulation fluide et finitions nettes pour recevoir vos proches sereinement.'
        }
      ],
      gallery: [
        {
          src: 'assets/images/image-fiancaille.jpg',
          caption: 'Décor de fiançailles tout en finesse',
          tag: 'Fiançailles'
        },
        {
          src: 'assets/images/products/decoration.jpg',
          caption: 'Détails floraux & bougies d’ambiance',
          tag: 'Décoration'
        },
        {
          src: 'assets/images/products/chair-napoleon.jpg',
          caption: 'Assises élégantes pour dîner intime',
          tag: 'Mobilier'
        }
      ]
    },
    'evenements-pros': {
      id: 'evenements-pros',
      navLabel: 'Événements Pros',
      badge: 'Corporate & Galas',
      icon: 'business_center',
      titre: 'Événements Professionnels & Séminaires',
      sousTitre: 'Rigueur, standing & maîtrise logistique pour valoriser votre image de marque.',
      motEditorial: 'L’exigence au service de vos projets',
      descriptionComplete:
        'Pour vos conférences, lancements de produits, réceptions institutionnelles ou galas d’entreprise, nous déployons une logistique fiable et du mobilier haut standing offrant à vos collaborateurs et partenaires une expérience irréprochable.',
      citation: 'Précision du calendrier, sobriété esthétique et fiabilité technique à chaque étape.',
      imageHero: 'assets/images/image-seminaire.jpg',
      imageEditorial: 'assets/images/service-4.jpeg',
      ambianceTag: 'Standing Corporate',
      palette: [
        { name: 'Ardoise', hex: '#0F172A' },
        { name: 'Acier', hex: '#334155' },
        { name: 'Laiton Mat', hex: '#B8986F' },
        { name: 'Albâtre', hex: '#F8FAFC' }
      ],
      metrics: [
        { value: 'Strict', label: 'Respect des plannings' },
        { value: 'Certifié', label: 'Parc matériel entretenu' },
        { value: 'Dédié', label: 'Interlocuteur entreprise' }
      ],
      equipements: [
        {
          icon: 'podium',
          label: 'Estrades de scène & pupitres',
          detail: 'Installations structurées pour conférences, plénières et prises de parole.'
        },
        {
          icon: 'light',
          label: 'Projecteurs architecturaux & lumière',
          detail: 'Mise en valeur sobre des espaces de réception et de la scène.'
        },
        {
          icon: 'foundation',
          label: 'Tentes & structures modulaires',
          detail: 'Solutions évolutives pour séminaires, salons et cocktails extérieurs.'
        },
        {
          icon: 'meeting_room',
          label: 'Mobilier de conférence & networking',
          detail: 'Assises harmonisées, tables d’accueil et espaces d’échange.'
        }
      ],
      pointsForts: [
        {
          num: '01',
          title: 'Respect strict des plannings',
          text: 'Livraison, montage et démontage synchronisés avec vos impératifs horaires.'
        },
        {
          num: '02',
          title: 'Matériel contrôlé & certifié',
          text: 'Parc récent, vérifié et préparé avec soin avant chaque déploiement.'
        },
        {
          num: '03',
          title: 'Support dédié aux entreprises',
          text: 'Suivi centralisé des devis, factures et coordinations sur votre espace client.'
        }
      ],
      gallery: [
        {
          src: 'assets/images/image-seminaire.jpg',
          caption: 'Configuration conférence & séminaire',
          tag: 'Séminaire'
        },
        {
          src: 'assets/images/service-4.jpeg',
          caption: 'Réception & espace networking',
          tag: 'Corporate'
        },
        {
          src: 'assets/images/products/lighting.jpg',
          caption: 'Éclairage architectural de gala',
          tag: 'Lumière'
        }
      ]
    }
  };

  readonly allServices = computed<ServiceData[]>(() =>
    this.serviceIds.map(id => this.catalogData[id])
  );

  service = signal<ServiceData>(this.catalogData['mariages']);
  activeServiceList = computed<ServiceData[]>(() => [this.service()]);
  otherServices = computed<ServiceData[]>(() =>
    this.allServices().filter(item => item.id !== this.service().id)
  );

  heroImageFailed = signal<boolean>(false);
  scrollProgress = signal<number>(0);
  parallaxX = signal<number>(0);
  parallaxY = signal<number>(0);
  lightboxImage = signal<GalleryItem | null>(null);

  ngOnInit(): void {
    this.route.paramMap
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(params => {
        const rawId = params.get('id') || 'mariages';
        const data = this.catalogData[rawId] || this.catalogData['mariages'];

        this.service.set(data);
        this.heroImageFailed.set(false);
        this.lightboxImage.set(null);
        this.titleService.setTitle(`${data.titre} — Elegant Hive`);

        if (isPlatformBrowser(this.platformId)) {
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }
      });
  }

  @HostListener('window:scroll')
  onWindowScroll(): void {
    if (!isPlatformBrowser(this.platformId)) return;
    const scrollTop = window.scrollY || document.documentElement.scrollTop;
    const docHeight =
      document.documentElement.scrollHeight - document.documentElement.clientHeight;
    const progress = docHeight > 0 ? Math.min(100, Math.max(0, (scrollTop / docHeight) * 100)) : 0;
    this.scrollProgress.set(progress);
  }

  @HostListener('document:keydown.escape')
  onEscapeKey(): void {
    if (this.lightboxImage()) {
      this.fermerLightbox();
    }
  }

  onHeroMouseMove(event: MouseEvent): void {
    if (!isPlatformBrowser(this.platformId)) return;
    const target = event.currentTarget as HTMLElement | null;
    if (!target) return;
    const rect = target.getBoundingClientRect();
    if (!rect.width || !rect.height) return;

    const relX = (event.clientX - rect.left) / rect.width - 0.5;
    const relY = (event.clientY - rect.top) / rect.height - 0.5;
    this.parallaxX.set(Number((relX * 26).toFixed(1)));
    this.parallaxY.set(Number((relY * 20).toFixed(1)));
  }

  onHeroMouseLeave(): void {
    this.parallaxX.set(0);
    this.parallaxY.set(0);
  }

  onHeroImageError(): void {
    this.heroImageFailed.set(true);
  }

  onImageError(event: Event): void {
    const img = event.target as HTMLImageElement;
    if (img.dataset['fallbackApplied']) return;
    img.dataset['fallbackApplied'] = 'true';
    img.src = 'assets/images/placeholder-product.jpg';
  }

  ouvrirService(id: string): void {
    if (id === this.service().id) return;
    this.router.navigate(['/services', id]);
  }

  retourAccueil(): void {
    this.router.navigate(['/home']);
  }

  contacterAgence(): void {
    this.router.navigate(['/home']).then(() => {
      if (!isPlatformBrowser(this.platformId)) return;
      setTimeout(() => {
        document.getElementById('contact')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 180);
    });
  }

  ouvrirLightbox(item: GalleryItem): void {
    this.lightboxImage.set(item);
  }

  fermerLightbox(): void {
    this.lightboxImage.set(null);
  }
}
