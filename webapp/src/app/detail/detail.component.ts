import { Component, ElementRef, OnInit, ViewChild } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { AppPackage, AppType, FeedConfig, WorkspaceInfo, WorkspaceInstallation, WebappCapabilities } from '../models/plugin-manager.models';
import { PluginManagerService } from '../services/plugin-manager.service';
import { TelemetryService } from '../services/telemetry.service';
import { formatBytes } from '../utils/semver';
import { isNewerVersion } from '../utils/semver';

interface WorkspaceInstallOption {
  workspaceId: string;
  workspaceName: string;
  isCurrentWorkspace: boolean;
  alreadyInstalled: boolean;
  webappCapabilities: WebappCapabilities;
}

@Component({
  selector: 'app-detail',
  standalone: false,
  templateUrl: './detail.component.html',
  styleUrl: './detail.component.scss',
})
export class AppDetailComponent implements OnInit {
  pkg: AppPackage | null = null;
  activeScreenshot: string | null = null;
  /** Installation record for the current workspace (null if not installed here). */
  installed: WorkspaceInstallation | null = null;
  feedId: string | null = null;
  feedConfig: FeedConfig | null = null;
  currentWorkspace = '';
  /** Installations of this package in workspaces the user can access. */
  workspaceInstallations: WorkspaceInstallation[] = [];
  installOptions: WorkspaceInstallOption[] = [];
  pendingWorkspaceIds: string[] = [];
  selectedWorkspaceId = '';
  isEditMode = false;
  private originalInstalledIds = new Set<string>();
  private allInstallations: WorkspaceInstallation[] = [];

  @ViewChild('installDialog') private installDialogEl?: ElementRef;
  @ViewChild('confirmDialog') private confirmDialogEl?: ElementRef;

  hasPermission = true;
  loading = true;
  actionLoading = false;
  error = '';

  constructor(
    private route: ActivatedRoute,
    private appStoreService: PluginManagerService,
    private router: Router,
    private telemetry: TelemetryService,
  ) {}

  async ngOnInit(): Promise<void> {
    const packageName = this.route.snapshot.paramMap.get('packageName') ?? '';
    try {
      // Permission check
      try {
        await this.appStoreService.listWebapps();
      } catch {
        this.hasPermission = false;
      }

      this.currentWorkspace = await this.appStoreService.getWorkspace();

      let readableWorkspaces: WorkspaceInfo[] = [];
      try {
        readableWorkspaces = await this.appStoreService.listReadableWorkspaces();
      } catch {
        readableWorkspaces = [];
      }

      // Load feed configs, installed webapps, and workspaces in parallel
      const [feedConfigs, allInstallations] = await Promise.all([
        this.appStoreService.loadFeedConfigs(),
        this.appStoreService.listInstalledWebapps(),
      ]);
      this.allInstallations = allInstallations;

      // Derive feed info
      this.feedId = feedConfigs[0]?.feedId ?? null;
      this.feedConfig = feedConfigs[0] ?? null;

      if (feedConfigs.length === 0) {
        this.router.navigate(['/onboarding']);
        return;
      }

      // Load packages from ALL configured feeds and find by packageName
      const packages = await this.appStoreService.listPackagesFromFeeds(feedConfigs);
      this.pkg = packages.find(p => p.packageName === packageName) ?? null;

      if (!this.pkg) {
        this.error = `Package "${packageName}" not found in the catalog.`;
        return;
      }

      this.activeScreenshot = this.pkg.screenshots[0] ?? null;

      this.refreshWorkspaceState(packageName, readableWorkspaces);
      this.telemetry.trackPackageDetailView(this.telemetry.packageFromAppPackage(this.pkg), {
        installedWorkspaceCount: this.workspaceInstallations.length,
      });
    } catch (e: any) {
      this.error = e.message ?? 'Failed to load package details';
    } finally {
      this.loading = false;
    }
  }

  get upgradeAvailable(): boolean {
    return !!this.installed
      && !!this.pkg
      && isNewerVersion(this.pkg.version, this.installed.version)
      && this.canUpgradeCurrentInstallation;
  }

  get formattedSize(): string {
    return this.pkg ? formatBytes(this.pkg.size) : '';
  }

  get installedSomewhere(): boolean {
    return this.workspaceInstallations.length > 0;
  }

  get canUpgradeCurrentInstallation(): boolean {
    const installation = this.workspaceInstallations.find(item => item.isCurrentWorkspace);
    return installation?.hasWorkspaceAccess === true
      && this.appStoreService.canUpgradeApp(installation.webappCapabilities, installation.type);
  }

  get canUninstallAllInstallations(): boolean {
    return this.workspaceInstallations.length > 0
      && this.workspaceInstallations.every(installation =>
        installation.hasWorkspaceAccess
        && this.appStoreService.canUninstallApp(installation.webappCapabilities, installation.type)
      );
  }

  get canEditWorkspaceAssignments(): boolean {
    return this.installableWorkspaces.length > 0
      || this.workspaceInstallations.some(installation =>
        installation.hasWorkspaceAccess
        && this.appStoreService.canUninstallApp(installation.webappCapabilities, installation.type)
      );
  }

  get hasScreenshots(): boolean {
    return !!this.pkg?.screenshots.length;
  }

  get installableWorkspaces(): WorkspaceInstallOption[] {
    return this.installOptions.filter(option => !option.alreadyInstalled && this.canInstall(option));
  }

  get selectableOptions(): WorkspaceInstallOption[] {
    const pending = new Set(this.pendingWorkspaceIds);
    return this.installOptions.filter(option => this.canInstall(option) && !pending.has(option.workspaceId));
  }

  get applyActionLabel(): string {
    if (this.actionLoading) return 'Applying…';
    if (!this.isEditMode) {
      const count = this.pendingWorkspaceIds.length;
      return count === 1 ? 'Install to 1 Workspace' : `Install to ${count} Workspaces`;
    }
    const toInstall = this.pendingWorkspaceIds.filter(id => !this.originalInstalledIds.has(id));
    const toRemove = [...this.originalInstalledIds].filter(id => !this.pendingWorkspaceIds.includes(id));
    const parts: string[] = [];
    if (toInstall.length) parts.push(`Add ${toInstall.length}`);
    if (toRemove.length) parts.push(`Remove ${toRemove.length}`);
    return parts.length ? parts.join(', ') : 'Apply';
  }

  get applyDisabled(): boolean {
    if (this.actionLoading) return true;
    if (!this.isEditMode) return this.pendingWorkspaceIds.length === 0;
    const toInstall = this.pendingWorkspaceIds.filter(id => !this.originalInstalledIds.has(id));
    const toRemove = [...this.originalInstalledIds].filter(id => !this.pendingWorkspaceIds.includes(id));
    return toInstall.length === 0 && toRemove.length === 0;
  }

  getResourceUrl(installation: WorkspaceInstallation): string {
    if (installation.type === 'notebook') {
      return `/jupyter/`;
    } else if (installation.type === 'dashboard') {
      return `/dashboardhost/d/${encodeURIComponent(installation.webappId)}`;
    }
    // webapp: /webapps/app/{workspace-name}/{webapp-name}
    const ws = encodeURIComponent(installation.workspaceName);
    const name = encodeURIComponent(installation.resourceName || installation.packageName);
    return `/webapps/app/${ws}/${name}`;
  }

  get installedWorkspaceNames(): string {
    return this.workspaceInstallations.map(installation => installation.workspaceName).join(', ');
  }

  openInstallDialog(): void {
    if (!this.pkg || !this.canEditWorkspaceAssignments) return;

    this.isEditMode = this.installedSomewhere;
    this.selectedWorkspaceId = '';
    this.originalInstalledIds = new Set(this.workspaceInstallations.map(i => i.workspaceId));

    if (this.isEditMode) {
      // Pre-populate with all currently installed workspaces
      this.pendingWorkspaceIds = this.workspaceInstallations.map(i => i.workspaceId);
    } else {
      // Pre-select current workspace if installable, otherwise nothing
      const currentOption = this.installableWorkspaces.find(o => o.isCurrentWorkspace);
      this.pendingWorkspaceIds = currentOption ? [currentOption.workspaceId] : [];
    }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (this.installDialogEl?.nativeElement as any)?.show();
  }

  closeInstallDialog(): void {
    if (this.actionLoading) {
      return;
    }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (this.installDialogEl?.nativeElement as any)?.close();
  }

  onWorkspaceSelected(id: string): void {
    const option = this.installOptions.find(item => item.workspaceId === id);
    if (option && this.canInstall(option) && !this.pendingWorkspaceIds.includes(id)) {
      this.pendingWorkspaceIds = [...this.pendingWorkspaceIds, id];
    }
    this.selectedWorkspaceId = '';
  }

  removeWorkspace(id: string): void {
    if (!this.canRemoveWorkspace(id)) return;
    this.pendingWorkspaceIds = this.pendingWorkspaceIds.filter(w => w !== id);
  }

  getWorkspaceName(id: string): string {
    const option = this.installOptions.find(o => o.workspaceId === id);
    const installation = this.workspaceInstallations.find(i => i.workspaceId === id);
    if (option) {
      return option.workspaceName;
    }
    if (installation?.hasWorkspaceAccess) {
      return installation.workspaceName;
    }
    return id;
  }

  getInstallationWorkspaceName(installation: WorkspaceInstallation): string {
    return installation.hasWorkspaceAccess
      ? installation.workspaceName
      : installation.workspaceId || installation.workspaceName;
  }

  canRemoveWorkspace(id: string): boolean {
    const installation = this.workspaceInstallations.find(item => item.workspaceId === id);
    if (installation) {
      return installation.hasWorkspaceAccess
        && this.appStoreService.canUninstallApp(installation.webappCapabilities, installation.type);
    }
    const option = this.installOptions.find(item => item.workspaceId === id);
    return option ? this.canInstall(option) : false;
  }

  isCurrentWorkspace(id: string): boolean {
    return this.installOptions.find(o => o.workspaceId === id)?.isCurrentWorkspace ?? false;
  }

  isAlreadyInstalled(id: string): boolean {
    return this.originalInstalledIds.has(id);
  }

  setActiveScreenshot(screenshot: string): void {
    this.activeScreenshot = screenshot;
  }

  isActiveScreenshot(screenshot: string): boolean {
    return this.activeScreenshot === screenshot;
  }

  getScreenshotAlt(index: number): string {
    const displayName = this.pkg?.displayName ?? 'Package';
    return `${displayName} screenshot ${index + 1}`;
  }

  async applyWorkspaceChanges(): Promise<void> {
    if (!this.pkg || this.actionLoading) return;
    const feedId = this.pkg.sourceFeedId ?? this.feedId;
    if (!feedId) return;
    const pkgType = (this.pkg.type || 'webapp').toLowerCase();
    const feedConfig = this.feedConfig?.feedId === feedId
      ? this.feedConfig
      : null;
    const toInstallIds = this.pendingWorkspaceIds.filter(id =>
      !this.originalInstalledIds.has(id) && this.canInstallWorkspace(id)
    );
    const toUninstall = this.workspaceInstallations.filter(inst =>
      !this.pendingWorkspaceIds.includes(inst.workspaceId) && this.canRemoveWorkspace(inst.workspaceId)
    );
    const telemetryPackage = this.telemetry.packageFromAppPackage(this.pkg);
    this.actionLoading = true;
    this.error = '';
    if (toInstallIds.length > 0) {
      this.telemetry.trackPackageAction('PackageInstall', 'Started', telemetryPackage, {
        source: this.isEditMode ? 'DetailWorkspaceEditor' : 'DetailInstallDialog',
        workspaceCount: toInstallIds.length,
      });
    }
    if (toUninstall.length > 0) {
      this.telemetry.trackPackageAction('PackageUninstall', 'Started', telemetryPackage, {
        source: 'DetailWorkspaceEditor',
        workspaceCount: toUninstall.length,
      });
    }
    try {
      if (toInstallIds.length > 0) {
        if (pkgType === 'dashboard' && this.isEditMode && this.workspaceInstallations.length > 0) {
          const sourceInstallation = this.installed?.type === 'dashboard'
            ? this.installed
            : this.workspaceInstallations.find(installation => installation.type === 'dashboard');
          if (!sourceInstallation) {
            throw new Error('No existing dashboard installation is available to duplicate');
          }
          await this.appStoreService.duplicateDashboardAcrossWorkspaces(sourceInstallation.webappId, toInstallIds);
        } else {
          await this.appStoreService.installAppAcrossWorkspaces(
            feedId,
            this.pkg,
            toInstallIds,
            feedConfig,
          );
        }
      }
      if (toUninstall.length > 0) {
        await this.appStoreService.uninstallAppAcrossWorkspaces(toUninstall);
      }
      if (toInstallIds.length > 0) {
        this.telemetry.trackPackageAction('PackageInstall', 'Succeeded', telemetryPackage, {
          source: this.isEditMode ? 'DetailWorkspaceEditor' : 'DetailInstallDialog',
          workspaceCount: toInstallIds.length,
        });
      }
      if (toUninstall.length > 0) {
        this.telemetry.trackPackageAction('PackageUninstall', 'Succeeded', telemetryPackage, {
          source: 'DetailWorkspaceEditor',
          workspaceCount: toUninstall.length,
        });
      }
      await this.reloadWorkspaceState();
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (this.installDialogEl?.nativeElement as any)?.close();
    } catch (e: any) {
      if (toInstallIds.length > 0) {
        this.telemetry.trackPackageAction('PackageInstall', 'Failed', telemetryPackage, {
          source: this.isEditMode ? 'DetailWorkspaceEditor' : 'DetailInstallDialog',
          workspaceCount: toInstallIds.length,
        });
      }
      if (toUninstall.length > 0) {
        this.telemetry.trackPackageAction('PackageUninstall', 'Failed', telemetryPackage, {
          source: 'DetailWorkspaceEditor',
          workspaceCount: toUninstall.length,
        });
      }
      this.error = `Operation failed: ${e.message}`;
    } finally {
      this.actionLoading = false;
    }
  }

  async upgrade(): Promise<void> {
    if (!this.pkg || !this.installed || !this.canUpgradeCurrentInstallation || this.actionLoading) return;
    const feedId = this.pkg.sourceFeedId ?? this.feedId;
    if (!feedId) return;
    const telemetryPackage = this.telemetry.packageFromAppPackage(this.pkg);
    this.actionLoading = true;
    this.error = '';
    this.telemetry.trackPackageAction('PackageUpgrade', 'Started', telemetryPackage, {
      source: 'DetailPage',
      workspaceCount: 1,
    });
    try {
      await this.appStoreService.upgradeApp(feedId, this.pkg, this.installed);
      this.telemetry.trackPackageAction('PackageUpgrade', 'Succeeded', telemetryPackage, {
        source: 'DetailPage',
        workspaceCount: 1,
      });
      await this.reloadWorkspaceState();
    } catch (e: any) {
      this.telemetry.trackPackageAction('PackageUpgrade', 'Failed', telemetryPackage, {
        source: 'DetailPage',
        workspaceCount: 1,
      });
      this.error = `Upgrade failed: ${e.message}`;
    } finally {
      this.actionLoading = false;
    }
  }

  openUninstallDialog(): void {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (this.confirmDialogEl?.nativeElement as any)?.show();
  }

  closeUninstallDialog(): void {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (this.confirmDialogEl?.nativeElement as any)?.close();
  }

  get pendingWorkspaceSummary(): string {
    if (this.pendingWorkspaceIds.length === 0) {
      return this.isEditMode
        ? 'No workspaces selected. Applying changes will uninstall this package from every workspace where it is currently installed.'
        : 'Select at least one workspace to continue.';
    }

    return `${this.pendingWorkspaceIds.length} workspace${this.pendingWorkspaceIds.length === 1 ? '' : 's'} selected.`;
  }

  async uninstall(): Promise<void> {
    if (!this.pkg || !this.canUninstallAllInstallations || this.actionLoading) return;
    const telemetryPackage = this.telemetry.packageFromAppPackage(this.pkg);
    this.actionLoading = true;
    this.error = '';
    this.closeUninstallDialog();
    this.telemetry.trackPackageAction('PackageUninstall', 'Started', telemetryPackage, {
      source: 'DetailUninstallDialog',
      workspaceCount: this.workspaceInstallations.length,
    });
    try {
      await this.appStoreService.uninstallAppAcrossWorkspaces(this.workspaceInstallations);
      this.telemetry.trackPackageAction('PackageUninstall', 'Succeeded', telemetryPackage, {
        source: 'DetailUninstallDialog',
        workspaceCount: this.workspaceInstallations.length,
      });
      await this.reloadWorkspaceState();
    } catch (e: any) {
      this.telemetry.trackPackageAction('PackageUninstall', 'Failed', telemetryPackage, {
        source: 'DetailUninstallDialog',
        workspaceCount: this.workspaceInstallations.length,
      });
      this.error = `Uninstall failed: ${e.message}`;
    } finally {
      this.actionLoading = false;
    }
  }

  trackWorkspaceById(_: number, option: WorkspaceInstallOption): string {
    return option.workspaceId;
  }

  trackScreenshot(_: number, screenshot: string): string {
    return screenshot;
  }

  private async reloadWorkspaceState(): Promise<void> {
    if (!this.pkg) return;

    let readableWorkspaces: WorkspaceInfo[] = [];
    try {
      readableWorkspaces = await this.appStoreService.listReadableWorkspaces();
    } catch {
      readableWorkspaces = [];
    }

    this.allInstallations = await this.appStoreService.listInstalledWebapps();
    this.refreshWorkspaceState(this.pkg.packageName, readableWorkspaces);
  }

  private refreshWorkspaceState(packageName: string, readableWorkspaces: WorkspaceInfo[]): void {
    const installations = this.allInstallations
      .filter(inst => inst.packageName === packageName && inst.hasWorkspaceAccess)
      .sort((left, right) => {
        if (left.isCurrentWorkspace !== right.isCurrentWorkspace) {
          return left.isCurrentWorkspace ? -1 : 1;
        }
        return left.workspaceName.localeCompare(right.workspaceName);
      });

    this.workspaceInstallations = installations;
    this.installed = installations.find(i => i.isCurrentWorkspace) ?? null;

    const installedWorkspaceIds = new Set(installations.map(i => i.workspaceId));

    this.installOptions = readableWorkspaces.map(workspace => ({
      workspaceId: workspace.id,
      workspaceName: workspace.name,
      isCurrentWorkspace: workspace.id === this.currentWorkspace,
      alreadyInstalled: installedWorkspaceIds.has(workspace.id),
      webappCapabilities: workspace.webappCapabilities,
    })).sort((left, right) => {
      if (left.isCurrentWorkspace !== right.isCurrentWorkspace) {
        return left.isCurrentWorkspace ? -1 : 1;
      }
      return left.workspaceName.localeCompare(right.workspaceName) || left.workspaceId.localeCompare(right.workspaceId);
    });

    if (!this.installOptions.length && this.currentWorkspace) {
      this.installOptions = [{
        workspaceId: this.currentWorkspace,
        workspaceName: this.currentWorkspace,
        isCurrentWorkspace: true,
        alreadyInstalled: installedWorkspaceIds.has(this.currentWorkspace),
        webappCapabilities: {},
      }];
    }
  }

  private canInstall(option: WorkspaceInstallOption): boolean {
    return !!this.pkg && this.appStoreService.canInstallApp(option.webappCapabilities, this.packageType);
  }

  private get packageType(): AppType {
    const packageType = this.pkg?.type?.toLowerCase();
    return packageType === 'notebook' || packageType === 'dashboard' ? packageType : 'webapp';
  }

  private canInstallWorkspace(id: string): boolean {
    const option = this.installOptions.find(item => item.workspaceId === id);
    return option ? this.canInstall(option) : false;
  }
}
