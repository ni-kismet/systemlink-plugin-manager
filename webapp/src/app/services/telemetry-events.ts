/**
 * Catalog of every Gainsight custom event emitted by Plugin Manager.
 *
 * Naming and privacy rules are in webapp/docs/telemetry.md. In short:
 * - Event names are `PluginManager_<Object>_<Action>` with PascalCase sections and a past-tense action.
 * - A workflow logs `<Object>_Started` and one `<Object>_Completed` with an `outcome` for every terminal
 *   outcome; there are no separate `_Succeeded` / `_Failed` events.
 * - Property names are camelCase; enumerated values defined by this app are PascalCase.
 * - Never report text a user or feed author can specify (URLs, names, search terms, error messages).
 *   Report IDs, counts, booleans, and app-defined enumerations instead.
 */

export type TelemetryValue = string | number | boolean | null;

/** Shared terminal outcomes for `*_Completed` events. Workflows may add PascalCase domain outcomes. */
export type TelemetryOutcome = 'Succeeded' | 'Failed';

export type TelemetryPage = 'Catalog' | 'Detail' | 'Installed' | 'Settings' | 'Onboarding';

/** UI entry point that started a package workflow. */
export type PackageActionSource =
  | 'CatalogCard'
  | 'DetailPage'
  | 'DetailInstallDialog'
  | 'DetailWorkspaceEditor'
  | 'DetailUninstallDialog'
  | 'InstalledPage';

export type PackageWorkflow = 'PackageInstall' | 'PackageUninstall' | 'PackageUpgrade';

export type MockPhaseValue = 'LiveData' | 'NotOnboarded' | 'Catalog' | 'Installed' | 'Upgrade';

/**
 * Package identity. Name, display name, and version are only present for packages from the
 * official NI feed; private feed package names are user-specified and must not be reported.
 */
export type PackageProperties = {
  officialFeed: boolean;
  packageName?: string;
  packageDisplayName?: string;
  packageVersion?: string | null;
  packageType: string;
  sourceFeedId: string | null;
};

type NoProperties = Record<never, never>;

type Completed<TBase, TSucceeded = NoProperties, TFailed = NoProperties> =
  | (TBase & TSucceeded & { outcome: 'Succeeded' })
  | (TBase & TFailed & { outcome: 'Failed' });

type PackageActionProperties = PackageProperties & {
  source: PackageActionSource;
  workspaceCount: number;
};

type BulkUpgradeProperties = { source: 'InstalledPage'; packageCount: number };
type FeedProperties = { feedId: string; officialFeed: boolean };
type FeedRemoveProperties = FeedProperties & { deleteReplicatedFeed: boolean };
type FeedAddProperties = { replicate: boolean; officialFeed: boolean };
type OnboardingFeedProperties = { officialFeed: boolean };
type OnboardingExistingFeedProperties = OnboardingFeedProperties & { existingFeedId: string };

type EventAction = 'Viewed' | 'Changed' | 'Opened' | 'Started' | 'Completed';
type ConventionalEventName = `PluginManager_${string}_${EventAction}`;
type EventProperties = { readonly [key: string]: TelemetryValue | undefined };

/** Compile-time guard: rejects names outside the convention and `_Completed` events without `outcome`. */
type ConventionalEventMap<T extends {
  [K in keyof T]: K extends `PluginManager_${string}_Completed`
    ? EventProperties & { outcome: string }
    : K extends ConventionalEventName
      ? EventProperties
      : never;
}> = T;

export type TelemetryEventMap = ConventionalEventMap<{
  PluginManager_Page_Viewed: { page: TelemetryPage };
  PluginManager_PackageDetails_Viewed: PackageProperties & {
    source: 'DetailPage';
    installedWorkspaceCount: number;
  };

  PluginManager_PackageInstall_Started: PackageActionProperties;
  PluginManager_PackageInstall_Completed: Completed<PackageActionProperties>;
  PluginManager_PackageUninstall_Started: PackageActionProperties;
  PluginManager_PackageUninstall_Completed: Completed<PackageActionProperties>;
  PluginManager_PackageUpgrade_Started: PackageActionProperties;
  PluginManager_PackageUpgrade_Completed: Completed<PackageActionProperties>;
  PluginManager_BulkUpgrade_Started: BulkUpgradeProperties;
  PluginManager_BulkUpgrade_Completed: Completed<BulkUpgradeProperties>;

  /** `filterValue` is `All`, an app type, an official-feed category, or `Custom` for other categories. */
  PluginManager_CatalogFilter_Changed: {
    filterName: 'Type' | 'Category';
    filterValue: string;
    resultCount: number;
  };
  PluginManager_CatalogSearch_Changed: { searchLength: number; resultCount: number };

  PluginManager_Onboarding_Started: OnboardingFeedProperties;
  PluginManager_Onboarding_Completed: OnboardingFeedProperties & { outcome: 'Succeeded'; feedId: string };
  PluginManager_OnboardingFeedReplication_Started: OnboardingFeedProperties;
  PluginManager_OnboardingFeedReplication_Completed:
    | (OnboardingFeedProperties & { outcome: 'Succeeded'; feedId: string })
    | (OnboardingFeedProperties & { outcome: 'Failed' })
    | (OnboardingFeedProperties & { outcome: 'Conflict'; existingFeedId: string });
  PluginManager_OnboardingFeedReuse_Started: OnboardingExistingFeedProperties;
  PluginManager_OnboardingFeedReuse_Completed: Completed<OnboardingExistingFeedProperties>;
  PluginManager_OnboardingFeedReplacement_Started: OnboardingExistingFeedProperties;
  PluginManager_OnboardingFeedReplacement_Completed: Completed<
    OnboardingFeedProperties,
    { feedId: string },
    { existingFeedId: string }
  >;

  PluginManager_FeedRefresh_Started: FeedProperties;
  PluginManager_FeedRefresh_Completed: Completed<FeedProperties, { updateCount: number }>;
  PluginManager_FeedAddDialog_Opened: NoProperties;
  PluginManager_FeedAdd_Started: FeedAddProperties;
  PluginManager_FeedAdd_Completed: Completed<FeedAddProperties, { feedId: string }>;
  PluginManager_FeedRemoveDialog_Opened: FeedProperties;
  PluginManager_FeedRemove_Started: FeedRemoveProperties;
  PluginManager_FeedRemove_Completed: Completed<FeedRemoveProperties>;
  PluginManager_NiFeedAdd_Started: NoProperties;
  PluginManager_NiFeedAdd_Completed: Completed<NoProperties, { feedId: string; created: boolean }>;

  /** Development-mode lifecycle preview selector in Settings. */
  PluginManager_MockPhase_Changed: { mockPhase: MockPhaseValue; source: 'Settings' };
}>;

export type TelemetryEventName = keyof TelemetryEventMap;
