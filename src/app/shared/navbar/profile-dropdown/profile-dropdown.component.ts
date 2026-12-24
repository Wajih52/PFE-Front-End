import {
  Component,
  DestroyRef,
  ElementRef,
  HostListener,
  OnInit,
  PLATFORM_ID,
  inject
} from '@angular/core';
import { CommonModule, isPlatformBrowser } from '@angular/common';
import { NavigationEnd, Router, RouterModule } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { filter } from 'rxjs/operators';
import { SidebarMenuService } from '../../../services/sidebar-menu.service';
import { AuthService } from '../../../core/services/auth.service';
import { MenuItem } from '../../../core/models/menu-item.model';
import { variables } from '../../../core/environement/variables';

type ProfileTheme = 'admin' | 'employe' | 'client';

@Component({
  selector: 'app-profile-dropdown',
  standalone: true,
  imports: [CommonModule, RouterModule],
  templateUrl: './profile-dropdown.component.html',
  styleUrls: ['./profile-dropdown.component.scss']
})
export class ProfileDropdownComponent implements OnInit {
  private sidebarMenuService = inject(SidebarMenuService);
  private authService = inject(AuthService);
  private router = inject(Router);
  private platformId = inject(PLATFORM_ID);
  private elementRef = inject(ElementRef);
  private destroyRef = inject(DestroyRef);

  dropdownItems: MenuItem[] = [];
  userName = '';
  userEmail = '';
  userImage: string | null = null;
  userRoles: string[] = [];
  imageLoadError = false;
  isOpen = false;

  readonly IMAGE_BASE_URL = `${variables.apiImg}`;

  @HostListener('document:click', ['$event'])
  onClickOutside(event: MouseEvent): void {
    if (isPlatformBrowser(this.platformId) && this.isOpen) {
      const clickedInside = this.elementRef.nativeElement.contains(event.target);
      if (!clickedInside) {
        this.closeDropdown();
      }
    }
  }

  @HostListener('document:keydown.escape')
  onEscapePress(): void {
    if (this.isOpen) {
      this.closeDropdown();
    }
  }

  ngOnInit(): void {
    this.loadDropdownItems();
    this.loadUserInfo();
    this.watchNavigation();
  }

  private loadDropdownItems(): void {
    this.sidebarMenuService
      .getProfileDropdownItems()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((items) => {
        this.dropdownItems = items || [];
      });
  }

  private loadUserInfo(): void {
    this.authService.currentUser$
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((user) => {
        if (!user) {
          this.resetUserState();
          return;
        }

        this.userName = `${user.prenom || ''} ${user.nom || ''}`.trim() || 'Utilisateur';
        this.userEmail = user.email || '';

        const nextImage = user.image?.trim() || null;
        if (nextImage !== this.userImage) {
          this.userImage = nextImage;
          this.imageLoadError = false;
        }

        this.userRoles = this.normalizeRoles(user.roles);
      });
  }

  private watchNavigation(): void {
    this.router.events
      .pipe(
        filter((event) => event instanceof NavigationEnd),
        takeUntilDestroyed(this.destroyRef)
      )
      .subscribe(() => {
        if (this.isOpen) {
          this.closeDropdown();
        }
      });
  }

  private resetUserState(): void {
    this.userName = '';
    this.userEmail = '';
    this.userImage = null;
    this.userRoles = [];
    this.imageLoadError = false;
    this.closeDropdown();
  }

  private normalizeRoles(roles: any[] | null | undefined): string[] {
    const normalized = (roles ?? [])
      .map((r: any) => String(r?.nom ?? r ?? '').trim().toUpperCase().replace(/^ROLE_/, ''))
      .filter(Boolean);
    return Array.from(new Set(normalized));
  }

  // ==========================================
  // RÔLES & THÈME DYNAMIQUE
  // ==========================================

  get isAdmin(): boolean {
    return this.userRoles.includes('ADMIN');
  }

  get isManager(): boolean {
    return this.userRoles.includes('MANAGER');
  }

  get isEmploye(): boolean {
    return this.userRoles.includes('EMPLOYE');
  }

  get isClient(): boolean {
    return this.userRoles.includes('CLIENT');
  }

  get theme(): ProfileTheme {
    if (this.isAdmin || this.isManager) return 'admin';
    if (this.isEmploye) return 'employe';
    return 'client';
  }

  get themeClass(): string {
    return `theme-${this.theme}`;
  }

  private get primaryRoleKey(): string {
    if (this.isAdmin) return 'ADMIN';
    if (this.isManager) return 'MANAGER';
    if (this.isEmploye) return 'EMPLOYE';
    if (this.isClient) return 'CLIENT';
    return this.userRoles[0] || '';
  }

  get primaryRoleLabel(): string {
    return this.formatRoleLabel(this.primaryRoleKey);
  }

  get primaryRoleIcon(): string {
    switch (this.primaryRoleKey) {
      case 'ADMIN':
        return 'shield_person';
      case 'MANAGER':
        return 'supervisor_account';
      case 'EMPLOYE':
        return 'badge';
      case 'CLIENT':
        return 'diamond';
      default:
        return 'person';
    }
  }

  get secondaryRoles(): string[] {
    const primary = this.primaryRoleKey;
    return this.userRoles
      .filter((role) => role !== primary)
      .map((role) => this.formatRoleLabel(role));
  }

  private formatRoleLabel(role: string): string {
    switch (role) {
      case 'ADMIN':
        return 'Administrateur';
      case 'MANAGER':
        return 'Manager';
      case 'EMPLOYE':
        return 'Employé';
      case 'CLIENT':
        return 'Client';
      default:
        return role;
    }
  }

  // ==========================================
  // AVATAR & URL D'IMAGE
  // ==========================================

  get hasValidImage(): boolean {
    return !!this.userImage && !this.imageLoadError;
  }

  getImageUrl(imagePath?: string | null): string {
    if (!imagePath) return '';
    if (
      imagePath.startsWith('http://') ||
      imagePath.startsWith('https://') ||
      imagePath.startsWith('data:') ||
      imagePath.startsWith('blob:')
    ) {
      return imagePath;
    }
    const base = this.IMAGE_BASE_URL.replace(/\/+$/, '');
    const path = imagePath.startsWith('/') ? imagePath : `/${imagePath}`;
    return `${base}${path}`;
  }

  onImageError(): void {
    this.imageLoadError = true;
  }

  getUserInitials(): string {
    const names = this.userName.trim().split(/\s+/).filter(Boolean);
    if (names.length >= 2) {
      return (names[0].charAt(0) + names[1].charAt(0)).toUpperCase();
    }
    return (names[0]?.charAt(0) || '?').toUpperCase();
  }

  // ==========================================
  // INTERACTIONS MENU
  // ==========================================

  toggleDropdown(): void {
    this.isOpen = !this.isOpen;
  }

  closeDropdown(): void {
    this.isOpen = false;
  }

  onLinkClick(event: MouseEvent, item: MenuItem): void {
    if (item.disabled) {
      event.preventDefault();
      return;
    }
    this.closeDropdown();
  }

  onActionClick(item: MenuItem): void {
    if (item.disabled || item.label === '---') {
      return;
    }

    this.closeDropdown();

    if (item.action) {
      item.action();
      return;
    }

    if (item.route) {
      this.router.navigate([item.route]);
    }
  }

  isExactRoute(route?: string): boolean {
    if (!route) return false;
    const normalized = route.replace(/\/+$/, '') || '/';
    return ['/', '/admin', '/admin/dashboard', '/employe', '/client'].includes(normalized);
  }

  getItemClasses(item: MenuItem): string {
    const classes: string[] = ['dropdown-item'];
    if (item.disabled) {
      classes.push('disabled');
    }
    if (item.customClass) {
      classes.push(item.customClass);
    }
    return classes.join(' ');
  }
}
