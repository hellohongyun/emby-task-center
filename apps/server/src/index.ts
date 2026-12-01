import { createApp } from "./app";
import { writeSync } from "node:fs";
import { installFatalErrorHandlers } from "./fatal-errors";
import { readBootstrapEnv } from "./bootstrap/env";
import { startRuntime } from "./scheduling/runtime";
import { ensureDefaultAdminAccount, verifyAdminCredentials } from "./settings/admin-account";
import { migrateLegacyConfig } from "./settings/legacy-migration";
import { ensureSessionSecret, readSettings, redactSecrets, seedSettingsFromEnv } from "./settings/store";
import { createDatabase } from "@emby-task-center/database/client";
import { createLibraryService } from "./library/service";
import { createEmbyScan } from "./library/emby-scanner";
import { createEmbyRootsSource } from "./library/emby-roots";
import { createTmdbClient } from "./tmdb/client";
import { createEmbyClient } from "./integrations/emby-client";
import { getRuntimeSettings, initRuntimeSettings } from "./settings/runtime";
import { createEmailNotifier } from "./notifications/email-service";
import { createLogger } from "./logging/logger";
import { createTrendingService } from "./trending/service";
import { installShutdown } from "./shutdown";
import { createVirtualLibraryProxy } from "./virtual-libraries/proxy";
import { startQqAvatarRefresh } from "./subscriptions/qq-avatar-refresh";
import { drainQqAvatarSync } from "./subscriptions/member-qq-avatar";
import { startShare115Worker } from "./share-115/worker";
import { isDevelopmentMode } from "./settings/development-mode";
import { privateDiagnosticMessage } from "./virtual-libraries/private-diagnostics";
import { createTencentSource } from "./tencent/source";
import { createTencentAnimeService } from "./tencent/service";
import { createTencentIdentityProvider } from "./tencent/identity-provider";
import { startTencentAnimeRuntime } from "./scheduling/tencent-anime";
import { createTencentSystemLibraryService } from "./virtual-libraries/tencent-system/service";
import { startTencentSystemLibraryRuntime } from "./scheduling/tencent-system-libraries";

// P3：bootstrap 变量集中解析（其余配置一律来自数据库设置）。
const bootstrap = readBootstrapEnv();
const database = createDatabase(bootstrap.databasePath, bootstrap.migrationsPath);

// ── P1 配置后台化（阶段二）：配置一律以数据库为准 ───────────────────────────
// 读取优先级：DB → env（仅在键缺失时作为首次种子）→ 注册表默认值。
// 只有 bootstrap 变量仍读 env：PORT / DATABASE_PATH / MIGRATIONS_PATH / WEB_DIST_PATH
// （以及 compose 层的 APP_BIND_ADDRESS / APP_PORT / DATA_PATH）。
const settingsSeed = seedSettingsFromEnv(database.db);
// P1.4：把旧配置表（concurrency_policy / submission / notify_retention / mail_default）
// 一次性导入设置存储；只补缺、不覆盖，可反复执行。
const legacyMigration = migrateLegacyConfig(database.db);
const sessionSecretState = ensureSessionSecret(database.db);
const adminAccount = ensureDefaultAdminAccount(database.db);
const settingsRead = readSettings(database.db);
const settings = settingsRead.values;
const logger = createLogger(database.db, {
  databasePath: bootstrap.databasePath,
  retentionDays: settings["logs.retentionDays"],
  maxRows: settings["logs.maxRows"],
  // 设置里的密钥明文不得落进日志。
  redact: (text) => redactSecrets(settings, text),
});
installFatalErrorHandlers({ logger, redact: (text) => redactSecrets(settings, text) });
if (
  settingsSeed.seeded.length > 0 ||
  legacyMigration.migrated.length > 0 ||
  legacyMigration.repaired.length > 0 ||
  sessionSecretState.generated ||
  adminAccount.created
) {
  logger.info({
    event: "settings_initialised",
    message: "应用设置已初始化",
    detail: JSON.stringify({
      seededFromEnv: settingsSeed.seeded.length,
      migratedFromLegacyTables: legacyMigration.migrated.length,
      repairedCopyKeys: legacyMigration.repaired.length,
      sessionSecretGenerated: sessionSecretState.generated,
      adminCreated: adminAccount.created,
    }),
  });
}
for (const warning of settingsRead.warnings) {
  logger.warn({ event: "settings_warning", message: "设置项回落默认值", detail: warning });
}

const port = bootstrap.port;
const embyBaseUrl = settings["emby.baseUrl"] || undefined;
const embyApiKey = settings["emby.apiKey"] || undefined;
// 运行时快照：后台改 Emby 地址/密钥后保存即生效，不必重启（见 settings/runtime.ts）。
initRuntimeSettings(database.db);
const emby = createEmbyClient({
  resolve: () => {
    const live = getRuntimeSettings();
    return { baseUrl: live.embyBaseUrl || undefined, apiKey: live.embyApiKey || undefined };
  },
});
// 媒体库只有一个信息源：Emby。
// 库根不写死，而是"每次都能重新问 Emby"的来源（Emby 侧增删库、改名都会跟随）。
const library = createLibraryService(createEmbyRootsSource(emby), createEmbyScan(emby), database.db, {
  databasePath: bootstrap.databasePath,
  logger,
});
const tmdb = createTmdbClient({ token: settings["tmdb.token"] });
// TgtoDrive 执行 115 转存，应用记录提交与处理结果。
// 并发限播由会话看门狗执行（见 scheduling/runtime.ts），不在请求层拦截。
// 旧版 AI 通知/队列（LitePan + AI 自动化）已移除。
const embyEnabled = settings["emby.enabled"] && Boolean(embyBaseUrl && embyApiKey);
const publicEmbyBaseUrl = embyBaseUrl;
const trendingService = createTrendingService({
  database: database.db,
  tmdbToken: settings["tmdb.token"],
  log: (event, message) => logger.info({ event, message: message ?? event }),
});
const tencentAnime = createTencentAnimeService({
  database: database.db,
  source: createTencentSource(),
  identityProvider: createTencentIdentityProvider(emby, settings["tmdb.token"] ? tmdb : undefined),
  inventoryCache: true,
  inventoryPolicy: () => ({
    enabled: getRuntimeSettings().embyEnabled && emby.configured,
    maxAgeMs:
      Math.max(
        60,
        15 +
          2 *
            (settings["library.scanIntervalMinutes"] > 0
              ? settings["library.scanMode"] === "fixed"
                ? settings["library.scanIntervalMinutes"]
                : settings["library.idleScanIntervalMinutes"]
              : 0),
      ) * 60_000,
  }),
  log: (entry) => {
    const event = { ...entry, module: "tencent-video" };
    if (entry.event.endsWith("failed")) logger.warn(event);
    else logger.info(event);
  },
});

// 腾讯榜单系统虚拟库：复用上面腾讯服务的分类快照（同一套采集、智能匹配与库存结论），
// 只把「当前在榜 + 可靠关联 + 实际可播放」的成员发布为共享快照，播放器读取时再按账号权限过滤。
const tencentSystemLibraries = createTencentSystemLibraryService({
  database: database.db,
  readCatalog: (category) => tencentAnime.catalogSnapshot(category),
  log: (entry) => {
    const event = { ...entry, module: "virtual-library" };
    if (entry.event.endsWith("failed")) logger.warn(event);
    else logger.info(event);
  },
});
tencentSystemLibraries.ensureInitialized();

// 保存即生效：SMTP 参数每次发信时从运行时快照现取（与 Emby 客户端同一套机制）。
// 以前是启动时读一次快照，后台配好 SMTP 后状态卡片仍显示"未配置"、测试邮件也发不出去，直到重启。
const email = createEmailNotifier({
  resolve: () => getRuntimeSettings().email,
  isDeliveryDisabled: () => isDevelopmentMode(database.db),
});
if (isDevelopmentMode(database.db)) {
  logger.warn({
    event: "development_mode_enabled",
    message: "开发调试模式已开启，暂停邮件、账号自动停用／删除／冻结和 115 自动转存；浏览与扫描继续运行。",
  });
}
if (email.deliveryDisabled) {
  logger.warn({
    event: "email_delivery_disabled",
    message: "当前环境已禁用邮件发送，验证码、测试邮件、通知及补发均不会投递。",
  });
}

const share115 = startShare115Worker({
  database: database.db,
  logger,
  readConfig: () => getRuntimeSettings().share115,
});
const virtualLibraryProxy = createVirtualLibraryProxy({
  database: database.db,
  appPort: port,
  report: (message) => logger.warn({ event: "virtual_proxy_failed", message }),
  reportIdentity: (entry) => {
    const event = {
      event: "virtual_library_identity",
      module: "virtual-library",
      message: privateDiagnosticMessage(entry),
      detail: JSON.stringify(entry),
    };
    if (
      [
        "recorded",
        "decoded",
        "private_scope_ready",
        "no_personal_library",
        "discovery_result",
        "discovery_passthrough",
      ].includes(entry.reason)
    )
      logger.info(event);
    else logger.warn(event);
  },
});
const app = createApp({
  tencentAnime,
  tencentSystemLibraries,
  virtualLibraryProxy,
  database: database.db,
  auth: {
    sessionSecret: settings["session.secret"],
    lifetimeSeconds: settings["session.validityDays"] * 86_400,
    // 管理员凭据来自数据库设置（首启 admin / admin123）。
    verifyCredentials: (username, password) => {
      const result = verifyAdminCredentials(database.db, username, password);
      return result.status === "ok"
        ? { username: result.username, mustChangePassword: result.mustChangePassword }
        : null;
    },
  },
  authLimits: settings["security.lockoutMinutes"]
    ? {
        maxFailedAttempts: settings["security.maxFailedAttempts"],
        lockoutMinutes: settings["security.lockoutMinutes"],
      }
    : {
        maxFailedAttempts: settings["security.maxFailedAttempts"],
        lockoutBaseSeconds: settings["security.lockoutBaseSeconds"],
      },
  tmdb,
  library,
  logger,
  webDistPath: bootstrap.webDistPath,
  // 状态现取（函数而不是快照）：后台改完 Emby 开关/SMTP，状态卡片当场跟着变，不必重启。
  integrationStatus: {
    emby: () => getRuntimeSettings().embyEnabled && emby.configured,
    email: () => email.configured,
  },
  integrationServices: { emby, email },
  onEmbySettingsChanged: () => void runtime.runEmbyAccountSync(),
  trending: trendingService,
  publicEmbyBaseUrl,
  share115,
  usageSampleIntervalMs: Math.max(10_000, settings["usage.sampleSeconds"] * 1_000),
});

const runtime = startRuntime({
  database: database.db,
  logger,
  settings,
  library,
  tmdb,
  emby,
  email,
  embyEnabled,
  accountSyncEnabled: () => getRuntimeSettings().embyEnabled && emby.configured,
  trending: trendingService,
});
const avatarRefresh = startQqAvatarRefresh({
  database: database.db,
  emby,
  logger,
  enabled: () => getRuntimeSettings().embyEnabled && !isDevelopmentMode(database.db),
});

const server = app.listen(port, () => {
  logger.info({ event: "server_started", message: "服务启动", detail: JSON.stringify({ port }) });
  void runtime.runLibraryScan("startup").catch(() => {
    // runLibraryScan 内部已记录失败；这里只是避免未处理的拒绝。
  });
});
trendingService.start();
const tencentRuntime = startTencentAnimeRuntime(tencentAnime, () => {
  logger.warn({ event: "tencent_anime_check_failed", module: "tencent-video", message: "腾讯视频同步检查失败" });
});
const tencentSystemRuntime = startTencentSystemLibraryRuntime(tencentSystemLibraries, () => {
  logger.warn({
    event: "tencent_system_libraries_check_failed",
    module: "virtual-library",
    message: "腾讯榜单系统库成员更新检查失败",
  });
});
void virtualLibraryProxy.start();

installShutdown({
  server,
  stopRuntime: () => {
    tencentRuntime.stop();
    tencentSystemRuntime.stop();
    runtime.stop();
    avatarRefresh.stop();
    share115.stop();
  },
  cleanup: [
    { name: "tencent_anime", close: () => tencentAnime.close() },
    { name: "tencent_system_libraries", close: () => tencentSystemLibraries.close() },
    { name: "virtual_library_proxy", close: () => virtualLibraryProxy.close() },
    { name: "public_library", close: () => app.locals.closePublicLibrary?.() },
    { name: "library", close: () => library.close?.() },
    { name: "share_115", close: () => share115.close() },
    {
      name: "qq_avatar_refresh",
      close: async () => {
        await avatarRefresh.close();
        await drainQqAvatarSync(database.db);
      },
    },
    { name: "logger", close: () => logger.close?.() },
  ],
  closeDatabase: () => database.close(),
  exit: (code) => process.exit(code),
  // Use stderr: the normal logger may already be closed or unable to write.
  report: (event, stage) => writeSync(2, `${JSON.stringify({ event, stage })}\n`),
  signals: process,
});
