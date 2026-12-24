import {
  Component,
  DestroyRef,
  EventEmitter,
  HostListener,
  OnInit,
  Output,
  PLATFORM_ID,
  inject
} from '@angular/core';
import { CommonModule, isPlatformBrowser } from '@angular/common';
import { NavigationEnd, Router, RouterModule } from '@angular/router';
import { filter } from 'rxjs';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { SidebarMenuService } from '../../services/sidebar-menu.service';
import { AuthService } from '../../core/services/auth.service';
import { MenuItem, MenuSection } from '../../core/models/menu-item.model';

type SidebarTheme = 'admin' | 'employe' | 'client';

@Component({
  selector: 'app-sidebar',
  standalone: true,
  imports: [CommonModule, RouterModule],
  templateUrl: './sidebar.component.html',
  styleUrls: ['./sidebar.component.scss']
})
export class SidebarComponent implements OnInit {
  private sidebarMenuService = inject(SidebarMenuService);
  private authService = inject(AuthService);
  private router = inject(Router);
  private destroyRef = inject(DestroyRef);
  private platformId = inject(PLATFORM_ID);

  menuSections: MenuSection[] = [];
  currentRoute = '';
  userRoles: string[] = [];

  /** État réduit par défaut  */
  isCollapsed = true;

  /** Permet de verrouiller la sidebar ouverte  */
  isPinned = false;

  /** État du tiroir sur mobile  */
  isMobileOpen = false;

  /** Émet l'état collapsed vers LayoutWithSidebarComponent */
  @Output() collapsedChange = new EventEmitter<boolean>();

  ngOnInit(): void {
    this.collapsedChange.emit(this.isCollapsed);
    this.loadMenus();
    this.loadUserTheme();

    this.currentRoute = this.router.url;
    this.router.events
      .pipe(
        filter((event): event is NavigationEnd => event instanceof NavigationEnd),
        takeUntilDestroyed(this.destroyRef)
      )
      .subscribe((event) => {
        this.currentRoute = event.urlAfterRedirects || event.url;
        this.isMobileOpen = false;
      });
  }

  private loadMenus(): void {
    this.sidebarMenuService
      .getSidebarMenus()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((sections) => {
        this.menuSections = sections;
      });
  }

  private loadUserTheme(): void {
    this.authService.currentUser$
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((user) => {
        this.userRoles = this.normalizeRoles(user?.roles);
      });
  }

  private normalizeRoles(roles: any[] | null | undefined): string[] {
    const normalized = (roles ?? [])
      .map((r: any) => String(r?.nom ?? r ?? '').trim().toUpperCase().replace(/^ROLE_/, ''))
      .filter(Boolean);
    return Array.from(new Set(normalized));
  }

  get theme(): SidebarTheme {
    if (this.userRoles.includes('ADMIN') || this.userRoles.includes('MANAGER')) {
      return 'admin';
    }
    if (this.userRoles.includes('EMPLOYE')) {
      return 'employe';
    }
    return 'client';
  }

  get themeClass(): string {
    return `theme-${this.theme}`;
  }

  private isMobileViewport(): boolean {
    return isPlatformBrowser(this.platformId) && window.innerWidth <= 768;
  }

  @HostListener('document:keydown.escape')
  onEscapePress(): void {
    if (this.isMobileOpen) {
      this.closeMobileDrawer();
    }
  }

  onMouseEnter(): void {
    if (this.isMobileViewport() || this.isPinned) return;
    if (this.isCollapsed) {
      this.isCollapsed = false;
      this.collapsedChange.emit(this.isCollapsed);
    }
  }

  onMouseLeave(): void {
    if (this.isMobileViewport() || this.isPinned) return;
    if (!this.isCollapsed) {
      this.isCollapsed = true;
      this.collapsedChange.emit(this.isCollapsed);
    }
  }

  togglePinOrCollapse(): void {
    if (this.isMobileViewport()) {
      this.closeMobileDrawer();
      return;
    }

    if (this.isPinned) {
      this.isPinned = false;
      this.isCollapsed = true;
    } else {
      this.isPinned = true;
      this.isCollapsed = false;
    }
    this.collapsedChange.emit(this.isCollapsed);
  }

  toggleMobileDrawer(): void {
    this.isMobileOpen = !this.isMobileOpen;
  }

  closeMobileDrawer(): void {
    this.isMobileOpen = false;
  }

  onMenuItemClick(event: Event, item: MenuItem): void {
    if (item.disabled || item.label === '---') {
      event.preventDefault();
      return;
    }

    if (this.isMobileViewport()) {
      this.closeMobileDrawer();
    }

    if (item.action) {
      event.preventDefault();
      item.action();
    }
  }

  isActive(item: MenuItem): boolean {
    if (!item.route) return false;
    const cleanCurrent = this.currentRoute.split('?')[0].split('#')[0];
    if (item.route === cleanCurrent) {
      return true;
    }
    return cleanCurrent.startsWith(item.route + '/');
  }

  getItemClasses(item: MenuItem): string {
    const classes: string[] = ['sidebar-item'];
    if (this.isActive(item)) {
      classes.push('active');
    }
    if (item.disabled) {
      classes.push('disabled');
    }
    if (item.customClass) {
      classes.push(item.customClass);
    }
    return classes.join(' ');
  }
}
