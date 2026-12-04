# 测试入口与隔离范围

## 单元与组件回归

虚拟库追更的服务、数据源和分季分析测试位于 `apps/server/src/follow/`。构建后运行 `pnpm exec playwright test -c playwright.deep.config.ts tests/e2e/virtual-follow.spec.ts`，使用已编译服务、临时 SQLite 和本地 Emby、TMDB 夹具验证 320 像素布局、筛选、分季归组、Emby 原海报读取和缺图切换、已播和预告集区分、补齐后更新、重启持久化及关闭。

追更专项回归另覆盖 TMDB 官方别名、同年重名区分、按分季名称或多项播出与演职员证据对独立续作归组、一个 Emby 条目内分季拆分，以及 Emby 跨剧集 ID 的分集证据校验。

分季核验覆盖分集 ID 与简介、连续编号对应 TMDB 的替代分季顺序、重复分集去重、互斥证据保留待核验和旧快照自动复查。浏览器回归检查尚未公布排期的新季、已公布排期分季以及移动布局。

目录覆盖率回归区分「目录已齐」和「已播已齐」，并覆盖已知分集齐全但日期缺失、目录外集号去重和实际库存仍需核验的情形。浏览器用例分别核对目录入库进度条和已播入库进度条的分母。

独立分季补充排期回归覆盖目录等价、已有日期保留、同名但分集不一致、未来播出日期保护，以及追更页面的补充来源链接。

逐集明细回归覆盖匹配方法、局部季集编号、目录外记录、防止路径出现在接口、分页与筛选，并验证旧快照中缺少播出日期的未入库目录条目可与真实匹配问题分开显示。复查调度测试覆盖上海时间播出边界、部分失败保留与定向重试，以及重试不推迟全库检查。浏览器验证日期未知分集的独立筛选、已播入库进度、移动端明细和最近变化在重启后保留。

`packages/database/src/missing-episode-history.test.ts` 验证旧缺集快照保留全部原始字段和值，关联作品删除后快照仍可读取，重复迁移保持相同结果。全新数据库只创建现有功能的表。

`apps/server/src/routes/account-mode.test.ts` 使用临时 SQLite、Emby 用户目录和邮件夹具，验证模式切换预览、旧权益保留、普通及管理员 QQ 账号导入与门户邮箱登录、门户与管理后台会话隔离、定时同步的拒绝条件、虚拟库访问及 Emby 并发策略来源校验。

`apps/server/src/subscriptions/emby-user-source.test.ts` 覆盖旧设置首次确认、空名单和无法验证的服务器保留上次结果、换服后旧 ID 与 QQ 身份复核、过时预览拒绝和进行中结果隔离。

`apps/server/src/subscriptions/emby-user-avatar-repair.test.ts` 使用模拟的 QQ 图片与 Emby HTTP 接口，验证用户模式自动补传空头像、上传失败后的重试回读、QQ 默认头像的跨重启冷却和手动重试，以及保留已有头像。

`tests/e2e/account-mode.spec.ts` 在 390 像素视口使用编译后的服务、临时 SQLite、回环 Emby 和 SMTP 夹具。覆盖切换用户模式、确认首次同步、Emby 管理员使用邮箱验证码登录、保存 Emby 开关后启动自动同步、空目录保留权限和显式确认换服。构建后可用 `pnpm exec playwright test -c playwright.deep.config.ts tests/e2e/account-mode.spec.ts` 单独运行。

市场与个人排序使用临时 SQLite 和本地 HTTP 上游验证：`market-service.test.ts`、`virtual-library-market.test.ts`、`market-proxy-http.test.ts`、`personal-library-order.test.ts`、`personal-library-order-legacy.test.ts`、`market-registration.test.ts` 及数据库 `virtual-library-market-reconcile.test.ts`。覆盖同源更新、作者独占编辑、管理员只读查看、订阅启停、下架及重上架撤权、账号状态、新注册默认幂等、跨类型排序及旧个人 Guid／Id 锚点迁移。管理员与会员使用同一个 Emby 账号时，开关共用订阅，作者写权限仍分开。旧全量同步模块的独立兼容测试使用专用测试应用，生产应用不再注册该接口。

`admin-market-proxy-http.test.ts` 单独验证没有会员记录、仅显式绑定 Emby 账号的管理员：通过反代登录后，Views、MediaFolders 和根目录可显示自有库及已启用的系统库；未记录的旧令牌不取得市场范围，重新登录后恢复。测试还检查普通会员隔离和管理员冒用其他用户 ID 的拒绝，使用本地 HTTP 夹具，不连接真实播放器或服务器。

构建后可运行真实浏览器回归：

```powershell
pnpm build
pnpm exec playwright test --config playwright.real.config.ts tests/e2e/market-libraries.spec.ts tests/e2e/private-libraries.spec.ts tests/e2e/virtual-libraries.spec.ts
```

市场用例使用实际页面和 API 完成创建、上架、启停、排序、管理员查看与默认设置，检查重启持久化、下架后直接库 ID 拒绝及重新上架不自动恢复，并验证 320／390／1440 像素无横向溢出。它不使用生产数据库，不访问外网、不投递真实邮件，也不代表各款播放器已通过实机验收。

TgtoDrive 市场接入由 `upstream-market-service.test.ts`、`external-library-proxy.test.ts` 和 `VirtualUpstreamMarket.test.ts` 验证。真实浏览器回归运行 `pnpm exec playwright test --config playwright.real.config.ts tests/e2e/upstream-market.spec.ts`，使用两个本地 HTTP 来源模拟同一 Emby 的直连及 TgtoDrive 注入，检查原生库排除、批量接入、按账号初始化、启停及撤权、原始 DTO 保留、默认名单、排序和重启。目录和用户范围读取均为夹具 GET，不登录真实 TgtoDrive、不发送邮件或修改上游数据。

该流程还检查 Emby 与反代配置为同一个 TgtoDrive 入口时的目录识别，以及上游只向 Views 注入虚拟库时根目录发现的补齐；补齐使用播放器原凭据，关闭或未授权的库不参与。

`market-discovery-pagination.test.ts` 使用 25 个实体库、8 个自有库和 15 个外部库的夹具，验证只订阅 2 个外部库时的完整列表与分页。来源忽略 Limit 并返回完整目录时保留此行为，避免排序末尾的订阅库被再次截断；来源实际分页时仍按页返回并保留正确总数。同时检查 TgtoDrive 自定义首页分区只保留已启用库及其原始 DTO。

`market-discovery-http.test.ts` 通过实际 HTTP 代理登录验证相同的 35 库场景，覆盖 Views、MediaFolders、根 Items 和动态首页媒体库分区。另检查启用库的首页分区与影片原样返回、关闭后立即撤权，以及上游空库仍返回空列表；全程使用本地夹具和播放器原凭据，不使用管理 API Key 扩大播放范围。

市场 UI 状态回归由 `VirtualMarketUX.test.ts` 和 `VirtualLibraryWorkflowUX.test.ts` 覆盖搜索／筛选、启用徽标与独立忙态、请求失败保持原状态、排序及默认设置保存失败保留草稿、切换标签的未保存提示，以及管理员播放器账号独立保存。`virtual-library-market-defaults.test.ts` 使用真实 HTTP 验证 PATCH 仅更新提交字段，绑定与默认名单互不覆盖，空请求、未知字段及会员越权被拒绝。市场浏览器用例另验证未保存排序切换前必须处理草稿。

媒体库封面采用上传图片优先、未上传时使用内置海报的规则。封面组件回归覆盖缺图、加载失败回退及更换图片后恢复加载；海报接口和代理回归检查默认 PNG、上传／移除、缓存 tag 切换，以及默认封面仍受身份和订阅范围限制。排序接口另检查自己的库、订阅库、其他用户私人库、关闭订阅及作者下架后的封面权限。

用户库只读查看由 `VirtualUserLibraries.test.ts` 验证首库自动选择、切库不残留旧内容、请求失败重试和影片筛选／缺图。`virtual-user-library-images.test.ts` 使用临时数据库与本地图片源验证管理员和关联范围校验、非数字 ID、缺图片 tag、无副作用读取及移除关联后拒绝访问；市场浏览器回归另检查真实图片请求加载成功。此处不修复作者关联，不使用公开海报端点放宽访问范围。

市场详情由 `virtual-library-market-preview.test.ts` 和 `VirtualMarketDetails.test.ts` 验证：已上架但未启用的库可分页预览，订阅状态不变；未上架私人库、下架或作者不可用时拒绝详情和图片。系统库按查看者绑定范围查询，并发图片只合并进行中的目录核验，不缓存授权结果。作者头像使用认证代理，后台用户库显示头像，市场不暴露联系方式。组件回归覆盖中文错误、来源空态、分页、关闭与焦点恢复。

真实浏览器用例为 `pnpm exec playwright test --config playwright.real.config.ts tests/e2e/market-library-details.spec.ts`（先 `pnpm build`），使用临时 SQLite、43 项本地影片及本地 QQ 图片夹具，验证未启用预览、真实头像和海报、分页／本页筛选、移动端布局、键盘焦点和下架撤权；不访问公网、不操作真实账号或片单。

开发调试保护通过 `email-delivery-policy.test.ts`、`renewal-smtp.integration.test.ts`、`local-launcher.test.ts`、`development-mode.test.ts` 和自动操作专项测试验证：禁发时不创建 SMTP 连接、保留待发记录；本地启动不能通过环境中的 false 绕过禁发；模式切换立即生效且不改变原业务配置。SMTP 验证仅连接本地夹具，不向真实用户投递。`DevelopmentModePanel.test.ts` 覆盖独立保存和错误回退；浏览器回归命令为 `pnpm exec playwright test --config playwright.real.config.ts tests/e2e/development-mode.spec.ts`（先 `pnpm build`）。

`query-descendant-types.test.ts` 验证 SenPlayer 类型组合的子项读取范围、合法视频子项、分集、未限定类型展开及原剧归组海报，使用隔离上游夹具，不代替播放器实测。

在项目根目录运行 `pnpm test`。服务端使用 Vitest，前端使用 Vue 组件和请求夹具；这些测试不代表真实 Emby、TMDB、SMTP 或反向代理已经验证。

`apps/web/src/pwa.test.ts` 执行实际的 Service Worker 脚本，验证 503 错误页和健康检查的 JSON 响应不会覆盖离线应用页面。

会员注册的浏览器回归 `activate-repro.spec.ts` 用请求夹具验证群公告指引、验证码验证后的资料页及最终开通请求，保留已有会员登录和续费页面回归。服务端使用临时 SQLite 验证群邀请码配置、资料保存和头像同步规则，Emby 上传使用测试夹具。

`member-registration.spec.ts` 也在手机宽度验证邮件模板预览、网站配色和纯文本，并通过本地 SMTP 检查测试邮件的 HTML 与纯文本。后台预览权限、无 SMTP 时的预览和投递错误在 `routes/settings.test.ts` 覆盖。

名单逐项选片通过 `useVirtualNameQueue.test.ts`、`VirtualNameQueue.test.ts` 和 `VirtualLibrariesPage.test.ts` 验证：仅自动填入搜索词，成功加入后推进，失败保留选择，跳过不写关联，切库后的旧请求不推进新名单。

`apps/server/src/routes/http-direct-login.test.ts` 使用生产模式、临时 SQLite 与本地 HTTP 服务验证管理员和会员登录 Cookie 不带 `Secure`、携带 Cookie 可访问各自接口、退出会清除两类 Cookie，以及响应不下发 HSTS。另验证伪造 `X-Forwarded-For` / `X-Forwarded-Proto` 不能绕过直连 IP 登录锁定；通过检查实际 Cookie 响应头，避免浏览器对 localhost 的特殊处理掩盖问题。这些用例不监听生产端口、不写真实数据库，也不调用外网。

`settings.test.ts` 使用临时 SQLite 和真实口令校验，验证通用设置接口隐藏口令哈希与默认口令标记并拒绝直接写入。混合提交中的其他有效设置仍可保存，管理员通过专用接口校验旧口令并改密后，可用新口令登录。

虚拟媒体库的聚焦回归可运行：

```powershell
pnpm exec vitest run apps/server/src/virtual-libraries apps/server/src/routes/virtual-libraries.test.ts packages/database/src/schema-drift.test.ts
```

私人库另由 `private-store.test.ts`、`public-virtual-libraries.test.ts`、`private-access.test.ts` 和 `private-proxy-http.test.ts` 验证所属用户、公共库兼容、越权读写、绑定账号选片、真实凭据身份、私人封面 tag、账号状态与绑定变化，以及私人库前置后的分页。HTTP 代理用本地上游和临时 SQLite，不调用真实 Emby。

身份回归明确模拟 Emby 的 `/Users/Me` 不存在，通过真实登录响应建立令牌归属；覆盖旧令牌未确认时不暴露私人库、冒充用户 ID 拒绝、账号改绑与令牌失效，以及服务重启后的归属保留。成功登录夹具不再虚构 Emby 不支持的身份端点。

`authentication-response-http.test.ts` 验证压缩／BOM 登录响应的有界解析与原始 wire 保留，覆盖 gzip、deflate、br、异常编码、破损响应及解压大小限制。身份及 HTTP 代理回归另覆盖空 Token 与有效独立令牌并存、非空冲突、可空 SessionInfo 和带 `/emby`、`.json` 的登录地址。`private-diagnostics-http.test.ts` 使用 SenPlayer、Yamby、Hills、VidHub 的声明头验证缺少登录证明、确认私人范围与上游复核失败的日志，检查日志不含凭据或账号；这些声明头夹具不代表实际播放器版本已通过验收。

`discovery-diagnostics.test.ts` 检查已计算可见范围与实际返回数量分开记录，覆盖 Id／Guid、首页分区、根目录识别缺口、分页、错误或非 JSON 响应及隐私。`admin-market-proxy-http.test.ts` 另通过 HTTP 检查已绑定管理员和未确认旧令牌的最终响应计数；诊断不参与授权，不缓冲播放响应，日志回调异常不得改变返回。

`PersonalVirtualLibraries.test.ts` 验证门户入口与复用管理页面的私有 API、选片、排序和海报操作。完整浏览器回归运行前先构建：

```powershell
pnpm build
pnpm exec playwright test --config playwright.real.config.ts tests/e2e/private-libraries.spec.ts
```

此流程启动独立应用、本地 Emby 夹具和临时数据库，使用真实会员及管理员会话，检查创建选片、海报、账号隔离、私人排序及重启保留，并检查 320／390／1440 像素页面无横向溢出。它不代表实际播放器已验收；私人库海报需要客户端携带凭据，缺少凭据时拒绝读取。

海报上传的浏览器回归另使用 2400×1600 的 PNG 验证网页压缩后传输字节减少、存储图片最长边为 1600 像素，并将上传响应延迟 16 秒，确认可越过原有 15 秒截止时间。请求层的假时钟测试验证 120 秒上传截止、普通请求仍为 15 秒，以及取消和重试行为；不需要在测试中实际等待两分钟。

`upstream-preservation.test.ts` 和 `owned-library-overlay.test.ts` 验证上游 DTO、扩展字段、相对顺序和原始查询参数保留，只有自有新增条目参与隐藏与插入；混合 ID 请求保留上游返回结果。

`root-library-discovery.test.ts` 覆盖网易爆米花实际使用的根级媒体库查询，仅在确认上游返回纯媒体库列表时追加自有库；验证非库、空结果、鉴权失败、递归和其他内容筛选不被改写。

这些用例覆盖关联持久化、选片查询仅包含电影和整部剧、新增季与分集的整批拒绝、类型匹配、历史关联保留、查询映射、完整分页、默认关闭无监听、普通请求与链接透传、Range/HEAD、真实删除结果、WebSocket 和配置失败回退。前端另覆盖作品过滤、禁选与提示、历史告警及类型修改校验。媒体库作品归组测试另覆盖同库内按类型与有效 TMDB ID 识别、缺失 ID 兜底及完整详情。仅使用临时数据库和本地 HTTP 上游，不替代 TgtoDrive 与实际客户端联调。

关联恢复回归覆盖 TMDB 身份持久化、旧库加列升级、原 ID 失效或复用、唯一候选恢复、多来源歧义、身份缺失、401/网络失败及并发移除保护。真实本地 HTTP 代理测试验证原客户端凭据、播放 DTO 与普通请求透传；前端覆盖关联告警和切库后的旧响应隔离。

`queries-view-order.test.ts`、`view-order-proxy.test.ts`、`ttd-order-roundtrip.test.ts` 和 `owned-view-preferences.test.ts` 验证仅移动自有虚拟库、保留上游顺序及分页、偏好失败回退、原配置写入及凭据透传、用户隔离和代理重启后恢复。仅使用临时 SQLite 与本地 HTTP 上游，不修改真实 Emby 用户设置。

`modern-discovery-proxy.test.ts` 使用真实本地 HTTP 与临时数据库，按 Emby 4.10 的动态首页分区、真实 Id 与 Guid 不同、`text/plain` 的 Partial 配置保存，以及上游错误返回无关条目的行为验证发现链路。首页分类缓存只存分区 ID 和类型，并验证凭据隔离、内容继续鉴权及未知分区透传。`home-sections`、`discovery-items` 和 `home-section-cache` 的聚焦用例补充分页、隐藏后数量、缓存过期和父范围约束。

`emby-library-order.test.ts` 使用真实管理端 HTTP 和模拟 Emby 会话，验证鉴权、草稿与审计、直连和反代预览、全量及单账号范围、可见库顺序、未知令牌保留、新增媒体库和过期草稿冲突。连续同步回归覆盖直连接口返回注入库、Emby 丢弃注入库标识、可见库列表换序及账号实际修改顺序。`emby-library-order-client.test.ts` 使用本地 HTTP 验证仅通过 Emby 部分配置接口提交 `OrderedViews`。`emby-library-order-plan.test.ts` 验证 GUID 归一化、未知令牌保留，以及写入后必须回读到显式保存的顺序。`LibraryOrderPage.test.ts` 验证排序、搜索、草稿、双预览、仅反代变化时的确认和部分成功结果。

`emby-library-order-proxy-linkage.test.ts` 使用真实管理 API、独立的本地 Emby 和 TgtoDrive HTTP 上游，以及本项目反代。验证 Emby Web「首页设置」实际使用的 `/Views` 查询按模板排列原生库、上游注入库和本项目虚拟库，覆盖隐藏项、单账号同步边界、反代重启、客户端鉴权及 206 分段读取。管理 API 测试另覆盖上游部分失败时保留已有模板及逐账号的反代预览错误提示。上游和 SQLite 均为测试夹具。

库存回归覆盖合并集闭区间持久化、完整扫描与重扫、停用库的历史保留，以及公开 Emby 库 ID 的隔离。使用临时数据库与本地上游夹具。

`apps/server/src/library/emby-unnumbered-specials.test.ts` 另覆盖无集号 S00 的保留与严格边界：正季、未知季缺号及非法数字仍拒绝；同真实 ID 去重，不同特别篇保留。临时文件 SQLite 验证库存文件数、正常合并集行、重扫稳定和重开持久化，不写真实 Emby。

性能回归使用包含 1200 个分集的本地夹具，断言整部剧列表和作品筛选只执行一次上游查询，并验证季、分集、Counts、Latest/Resume、NextUp 及旧容器的范围。身份检查缓存测试覆盖分页和展示头复用、并发合并、用户/凭据/上游隔离、映射变更失效与取消重试；这些用例验证请求数量和行为，不用不稳定的耗时阈值代替正确性检查。

## 求片与管理员续期回归

```powershell
pnpm exec vitest run apps/server/src/routes/media-requests.test.ts apps/server/src/routes/media-requests-auth.test.ts apps/server/src/media-requests/persistence.test.ts apps/server/src/routes/member-renewal.test.ts packages/database/src/schema-drift.test.ts
pnpm --filter @emby-task-center/web test src/components/MediaRequestForm.test.ts src/components/PublicRequestsView.mobile-flow.test.ts src/components/MediaRequestEditor.test.ts src/components/MediaRequestQuickActions.test.ts src/components/MediaRequestList.test.ts src/components/MediaRequestList.actions.test.ts src/composables/media-request-api.test.ts src/components/MemberRenewalDialog.test.ts src/components/PublicPortal-policy.test.ts
```

求片测试验证真实 `createApp` 管理员／会员会话用途隔离、动态权限、会员记录与说明编辑隔离、TMDB 身份及真实季号校验、同季重复保护、管理员反馈与编辑冲突。临时文件库测试验证表对账幂等、重开持久化及历史申请重新开启的重复保护。组件测试覆盖搜索、分季确认、补集必填说明、步骤间键盘焦点、页签切换保留草稿、重复申请提示、处理冲突和离页取消。

会话回归通过真实邮箱验证码登录、删号、同邮箱重建及重新登录，验证旧会话不能读取或编辑新账号的申请。另覆盖旧版会话对既有会员的兼容，以及历史申请含时区偏移或异常版本值时的安全编辑、过期版本冲突与清理起点保留。卡密回归验证长期会员拒绝兑换新卡、卡密保持未使用以及旧卡幂等回执。

已入库申请保留期可聚焦运行：

```powershell
pnpm exec vitest run apps/server/src/media-requests/retention.test.ts apps/server/src/scheduling/media-request-retention.test.ts packages/database/src/media-requests-retention-upgrade.test.ts apps/server/src/routes/media-requests.test.ts
```

这些测试使用临时 SQLite 和受控时间，验证仅已入库满 7 天可删除、精确时间边界、非法时间保留、反馈编辑不重置计时、重新打开取消计时、批次上限及删除与审计同事务。升级测试验证历史时间只回填一次且迁移不删记录；调度测试验证启动检查、每小时检查、互斥、失败重试及停止行为。另在独立本地验收库通过真实 HTTP 和 320／390 像素浏览器验证清理前后管理员与会员列表、保留提示、时间详情和旧记录修改被拒绝；仅删除本轮专属夹具申请，并核对会员与媒体库存不变。

移动端界面回归另验证状态快捷筛选沿用服务端查询、处理面板的焦点与 Escape／取消行为、保存期间防重复及禁止关闭、正文滚动锁还原和冲突恢复；分步提交保留剧集必选分季及补集说明校验。界面调整不改变求片身份、去重或状态更新规则。

快捷处理回归验证开始处理与标为已入库保留原反馈、版本检查、同卡写操作互斥、双击不跨两个阶段、失败不改状态和离页取消。列表回归验证确认后原位更新、不整页重读、保留筛选和搜索、移出当前筛选时更新数量并提示结果，以及旧刷新响应不能覆盖新状态。真实本地 HTTP／浏览器验收另通过延迟响应检查忙状态、真实并发修改检查 409、四个状态选项只改草稿并在保存时提交；仍仅使用独立测试会员和资源夹具。

会员页专项组件测试覆盖切换提交／记录页签保留草稿、返回修改、提交回执与新申请，以及海报失败占位。真实网页另完成 320／390／1440 像素的搜索、填写、核对、记录及后台处理验收，核对主要触控区域至少 44px、长说明和长邮箱不横向溢出。手机处理面板在 600px 高视口下仍可滚动正文并点击底部保存，未被底部导航遮挡；缩小视口只模拟可用高度，不代替真实手机软键盘验证。

另以本地独立文件数据库和真实网页 HTTP 完成会员单季补集、后台反馈、会员查看结果，以及两种管理员续期方式的浏览器验收。320、390、1440 像素宽度下检查门户、管理页和续期弹窗，未见横向溢出或页面异常；手机端通过「更多」进入求片管理。TMDB 与会员使用本地夹具，邮件仅本地捕获；播放器反代仅验证无凭据公共信息请求可转发，未验证真实账号登录或播放。

管理员续期测试验证增加天数与服务器时区固定日期、旧有效期校验、跨数据库重开的幂等重放、停用／冻结限制及 Emby 恢复失败的部分成功提示。前端另验证 HTTP 局域网可用的操作 UUID、重复提交保护、请求超时和卸载后的迟到响应隔离。测试仅操作临时 SQLite 与本地夹具，不调用真实 Emby、TMDB 或 SMTP。

续期名称与邮件投递可聚焦运行：

```powershell
pnpm exec vitest run apps/server/src/routes/member-renewal.test.ts apps/server/src/routes/renewal-notifications.test.ts apps/server/src/subscriptions/renewal-outbox.test.ts apps/server/src/subscriptions/renewal-receipt.test.ts apps/server/src/notifications/renewal-email-notifier.test.ts apps/server/src/notifications/renewal-smtp.integration.test.ts packages/database/src/schema-drift.test.ts
pnpm --filter @emby-task-center/web test src/components/MemberRenewalDialog.test.ts src/composables/portal-renewal-email.test.ts src/composables/usePortalSession-races.test.ts src/components/PublicProfileView.test.ts
```

后端验证两种续费通过现有通知器发送、必发凭证不受临期提醒开关影响、自定义名称与真实日期、HTML 转义、正常重放不重复投递、失败／未配置待发、重启持久化、跨连接租约互斥与慢发送续租。另用 SQLite 触发器模拟入队／开户写入失败，验证卡密、有效期和通知一起回滚；发送完成后的状态标记失败不误报投递成功。前端验证名称填写及清空、待发提示不误报已发送、会员切换后的旧投递状态隔离。

`renewal-smtp.integration.test.ts` 使用实际 `createEmailNotifier`／Nodemailer、真实 HTTP 续期接口、临时内存 SQLite 和本地 TCP SMTP 服务，核对实际信封收件人与解码后的 MIME 正文；模拟 SMTP 451 拒信，验证有效期保留、现有 `retryPending` 补发和正常重放去重。该测试不模拟通知器方法，不连接外部 SMTP，也不证明真实邮件提供商的认证、TLS 或最终收件箱投递已通过。

## 过期账号自动删除

```powershell
pnpm exec vitest run apps/server/src/routes/member-expiry-cleanup.test.ts apps/server/src/routes/member-expiry-cleanup-guards.test.ts apps/server/src/integrations/emby-member-cleanup-client.test.ts apps/server/src/scheduling/member-expiry-cleanup.test.ts packages/database/src/schema-drift.test.ts
pnpm --filter @emby-task-center/web test src/components/MemberExpiryCleanupDialog.test.ts src/components/MembersView.test.ts
```

隔离 SQLite、管理端 HTTP 与回环 Emby 测试覆盖默认关闭、旧会员、精确到期边界、无绑定会员、管理员与冻结权益保护、连接切换、预览冲突、删除失败和响应丢失后的重试核对，以及续期、卡密和网盘上限修改与清理并发时的保护。定时测试验证启动检查、下一轮读取新设置及停止行为。构建后的网页使用真实管理端 API 和回环 Emby，在 320／390／1440 像素下验证预览、启用、定向清理和关闭。删除仅作用于测试数据。

## 减少会员天数

```powershell
pnpm exec vitest run apps/server/src/subscriptions/admin-reduction.test.ts apps/server/src/subscriptions/admin-reduction-deep.test.ts apps/server/src/routes/member-reduction.test.ts apps/server/src/routes/member-reduction-races.test.ts
pnpm --filter @emby-task-center/web test src/components/MemberReductionDialog.test.ts src/components/MemberReductionDialog.boundaries.test.ts src/components/MembersView.reduction.test.ts src/components/MembersView.test.ts
pnpm build
pnpm exec playwright test -c playwright.deep.config.ts tests/e2e/member-reduction.spec.ts tests/e2e/member-reduction-boundaries.spec.ts
```

覆盖先扣待激活余额、余额不足时缩短原实际到期时间、超额扣减及已过期会员、旧预览冲突、长期会员与正在清理账号保护、重复请求与重启后的幂等、通知入队失败回滚、Emby 停用及失败补偿。浏览器联动使用临时 SQLite、回环 SMTP 和本地 Emby 夹具，核对扣减入口、预览、保存与刷新后的权益，以及扣减邮件正文；不操作真实会员和外部服务。

深度回归用两个 SQLite 连接验证扣减与续期、网盘改期之间的旧快照拒绝，连续 90 次混合操作与多次重开验证毫秒权益守恒。受控慢 Emby 停用请求验证续期和补偿任务先完成时，旧请求稍后落地仍会重新排队同步最新权限，不解除管理员停用或冻结。邮件验证 SMTP 缺失时保留原扣减结果，后续续期不改写待发正文。

组件边界覆盖非法与最大天数、半天余额、并发刷新时预览快照、异常响应不自动重试、忙时禁止关闭、卸载后的迟到成功及键盘焦点。浏览器另验证双管理员旧弹窗冲突、320 像素布局、扣减后旧门户会话立即失去内容访问但保留资料与续费入口、卡密恢复，以及 SMTP 失败不撤销已保存扣减。

## 网盘到期上限

```powershell
pnpm exec vitest run apps/server/src/subscriptions/drive-expiry.test.ts apps/server/src/subscriptions/drive-expiry-conservation.test.ts apps/server/src/subscriptions/drive-expiry-emby-sync.test.ts apps/server/src/routes/membership-drive-expiry.test.ts apps/server/src/notifications/renewal-smtp.integration.test.ts
pnpm --filter @emby-task-center/web test src/components/MembershipDriveExpirySettings.test.ts src/components/MemberRenewalDialog.test.ts src/components/MembersView.test.ts
```

覆盖升级前后的权益保留、首次设置及缩短上限、断档后部分补回、长期跟随、权限、重复兑换和续期幂等，以及 Emby 同步失败后补偿。独立本地验收以临时数据库、真实 HTTP 和 320／390 像素浏览器验证会员列表、续期预览及门户隐私。邮件仅在本地捕获，Emby 权限测试使用上游夹具。

深度回归用文件 SQLite 核对多会员在反复续期、上限变更和重启后的毫秒权益守恒，并用触发器验证事务回滚。并发回归覆盖旧上限续期预览被拒绝，以及 Emby 旧停用请求写入成功但响应丢失时按新有效期恢复。SMTP 回归在回环 TCP 服务模拟拒信和补发，解码实际投递正文验证仅显示当次实际到期日。

## 浏览器测试

默认入口为 `pnpm test:e2e`，使用 `playwright.config.ts`，主要通过浏览器路由夹具验证界面。默认配置可能复用 3000 端口上的现有服务；需要完全隔离的应用服务时使用下面的独立套件。

```powershell
pnpm build
pnpm exec playwright test -c playwright.real.config.ts
```

独立套件启动编译后的应用、临时 SQLite 与本地 HTTP 测试服务，使用真实应用 HTTP 和浏览器交互。Emby 和 TMDB 上游均为本地夹具：测试启动器将 TMDB 请求重定向到本地，拒绝其他外网请求；浏览器也禁止外网访问。不使用生产数据库或真实 Emby、TMDB、SMTP。

临时库关闭热榜来源，登录失败阈值设为 10，以便连续验证错误口令提示和正确登录。套件覆盖健康与 PWA 静态资源、管理端会话校验、Emby 扫描与库存分页、设置脱敏、退出及管理员与会员会话隔离。虚拟媒体库流程验证创建、源库搜索与映射、刷新持久化、真实反代展示原库与虚拟库、原影片 ID 保留，以及解除关联后原片仍可读取。浏览器运行时需预先安装。

`mobile-library.spec.ts` 在 320、390、768 像素宽度检查媒体库搜索、筛选展开、详情关闭、移动导航和虚拟库创建、选片与编辑，断言内容不横向溢出、主要按钮触摸尺寸；1440 像素验证桌面筛选与侧栏布局。390 像素截图保存在 `.local/mobile-library.png` 和 `.local/mobile-virtual-libraries.png`，仅含隔离夹具数据。这些检查使用浏览器设备模拟，不代替真实手机、软键盘或 Emby 客户端验收。

同一浏览器套件还核对管理员登录页与后台顶栏显示的版本来自根 `package.json`，各宽度均可见。镜像发布脚本另外核对前端 `version.json` 与 OCI 版本一致；实际版本命名和发布步骤见 [版本规范](../docs/versioning.md)。

移动导航还验证「更多 → 卡密」可进入实际卡密页面、显示正确标题并保持导航高亮，390 像素截图为 `.local/mobile-card-keys.png`；不生成、删除或兑换卡密。

`real-flows.spec.ts` 验证旧任务中心、缺集总览和腾讯视频链接返回数据总览，桌面与移动端入口已移除，旧接口返回 404。管理员会话通过独立接口检查。

`mobile-card-keys.spec.ts` 使用另一套临时数据库，在 320、390、768、1440 像素宽度验证卡密表单、自定义日期选择、按天数生成，以及长名称和到期文案的展示、行内编辑取消与保存。它只生成和修改隔离测试卡，保存后核对到期日和天数未被编辑改变；不调用 AI、兑换或删除。界面截图位于 `.local/card-keys-ui-mobile.png`、`.local/card-keys-ui-mobile-list.png` 和 `.local/card-keys-ui-desktop.png`。

## 深度联动

`share-115.spec.ts` 使用编译后的应用、临时 SQLite 和本地 TgtoDrive OpenAPI HTTP 夹具。测试配置填写 TgtoDrive 地址、OpenAPI 令牌并启用 115 自动转存，在手机宽度的会员门户与桌面管理员后台验证批量粘贴、访问码归属、部分成功与重提、权限隔离、异常核对和重启后的记录。可在 `pnpm build` 后执行 `pnpm exec playwright test -c playwright.deep.config.ts tests/e2e/share-115.spec.ts`。

```powershell
pnpm exec vitest run apps/server/src/library/deep-scan-linkage.test.ts apps/server/src/routes/member-lifecycle-linkage.test.ts apps/server/src/shutdown.test.ts apps/server/src/fatal-errors.test.ts
pnpm build
pnpm exec playwright test -c playwright.deep.config.ts
```

后端联动使用临时文件 SQLite、真实应用 HTTP、本地 Emby HTTP 与实际扫描/会员媒体库 worker，验证慢分页和写锁期间读取、重复扫描合并、不完整扫描保留库存、缓存更新、停用媒体库的可见性与历史保留，以及会员开通、停用、过期、续费和冻结限制。邮件仅在内存捕获；会员冻结状态由夹具写入，自动冻结触发由已有并发策略测试覆盖。

浏览器深度套件覆盖扫描中切页、读取中退出再登录、390 像素移动端导航和媒体库排序。应用 API 由编译后的服务处理，上游等待由本地 HTTP 夹具控制。组件回归还检查管理端会话超时、销毁后取消和迟到响应隔离。

`library-order.spec.ts` 使用本地 Emby 与 TgtoDrive HTTP 上游。浏览器绑定管理员播放器账号并调整默认模板，核对保存前后以及新账号和已有个人排序的差异。通过 `/Views` 验证反代顺序、权限、隐藏项和分页，并核对没有写入上游排序。复用临时 SQLite 重启后验证顺序保留，在 390 像素视口验证恢复默认。可单独运行：

```powershell
pnpm build
pnpm exec playwright test -c playwright.deep.config.ts tests/e2e/library-order.spec.ts
```

### 会员注册、群邀请码与头像

```powershell
pnpm build
pnpm exec playwright test -c playwright.deep.config.ts tests/e2e/member-registration.spec.ts tests/e2e/member-registration-boundaries.spec.ts
```

用例运行编译后的门户和服务端、临时文件 SQLite、回环 TCP SMTP，以及本地 QQ 头像和 Emby HTTP 夹具。浏览器调用应用实际接口，验证码从本地收到的邮件正文取得。用例覆盖群公告指引、资料确认前保留卡密、正式开通与 Emby 头像写入、会员自助编辑、管理员查询和同步操作。HTTP 用例另验证邀请码更换、进程重启、凭证与邮箱和卡密的绑定、同一卡密并发核销、SMTP 拒收，以及非 QQ 邮箱老会员登录和续期。

Emby 夹具校验用户 ID、API Key 请求头、头像上传内容和回读结果。生产数据库、真实 QQ、外部 SMTP 和实际 Emby 部署权限均在此套件范围之外。

### 保号清理

```powershell
pnpm build
pnpm exec playwright test -c playwright.deep.config.ts tests/e2e/member-inactivity-cleanup.spec.ts
pnpm exec vitest run apps/server/src/routes/member-inactivity-cleanup.test.ts apps/server/src/subscriptions/member-inactivity-cleanup-races.test.ts apps/server/src/routes/member-expiry-cleanup-guards.test.ts apps/server/src/scheduling/member-inactivity-cleanup.test.ts
```

浏览器用例通过编译后的服务、临时 SQLite、回环 SMTP 和 Emby HTTP 夹具，验证管理员预览与确认、播放恢复后旧预览失效、重启后执行已保存的规则、删除待确认时拒绝续费、Emby 和本地删除顺序、门户会话失效及审计。390 像素视口覆盖关闭规则，随后重启核对关闭状态和会员保留情况。

服务端联动覆盖有效期内的会员、15 天边界、并发清理、删除前恢复播放或提升为管理员、切换 Emby 服务后的身份复核，以及删除结果不明时的补查。删号仅针对测试夹具账号。

### 系统日志与头像刷新

```powershell
pnpm build
pnpm exec playwright test -c playwright.deep.config.ts tests/e2e/system-logs.spec.ts
pnpm exec vitest run apps/server/src/routes/logs.test.ts apps/server/src/subscriptions/member-qq-avatar.test.ts
pnpm --filter @emby-task-center/web test src/components/LogsView.test.ts
```

浏览器在隔离服务中通过实际会员注册和扫描接口核对新日志追加、暂停与恢复、执行编号筛选、文件下载和审计入口。服务端用例覆盖增量游标、筛选跨页、下载鉴权和一小时头像检查，使用不同的图片字节验证同一 QQ 换头像、内容相同跳过上传以及 Emby 自定义头像保护。

## Docker 冒烟

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File tests/docker-smoke.ps1
```

脚本使用源码构建模板 `compose.build.yaml`、本轮专属 Compose 项目和临时数据目录，通过桥接网络隔离测试端口。`-Keep` 保留本轮容器和目录供排查；通常运行后清理本轮资源。容器验证需要可用的 Docker daemon；缺少 daemon 时，只能报告静态配置和构建检查，不能算容器验证成功。

验证已构建的待发布镜像时追加 `-Image emby-task-center:<固定版本标签>`。脚本复用该镜像、验证它的实际容器行为，并保留它；不会另建或删除传入的镜像。静态配置和本地应用构建检查仍执行。

冒烟检查覆盖构建产物、健康检查、SPA、生产镜像 HTTP 管理员会话（Cookie 无 `Secure`、响应无 HSTS）、数据库重建持久化和容器文件系统边界。应用通过 Emby API 读取媒体库，不挂载 STRM 目录。真实上游及生产数据库另行验证。

`ttd-order-roundtrip.test.ts` 模拟上游保存排序时丢弃 TTD 条目 ID，验证本项目库仍可跨 TTD 调整位置、配置原字节透传、用户隔离和重启恢复。`query-latest-content.test.ts` 与性能用例验证默认首页仅返回作品和原海报、113 条映射仅用两次批量查询，并保留显式分集与继续观看行为；自动测试本身不代替 Hills 实机验收；本次发布另由使用者完成本地测试确认。

自定义虚拟库海报回归覆盖独立存储、数据库重开与旧表升级、格式结构／尺寸／大小验证、替换更新 tag、移除仅影响自定义图、当前 tag 图片免 Token 读取、缺失／旧 tag 使用客户端原凭据鉴权、GET／HEAD／ETag 和原媒体图片透传。前端组件覆盖预览、保存、错误与切库取消；另用隔离临时数据库和实际管理端 HTTP 完成桌面／320px 浏览器上传、刷新及移除验证。该验证不代表所有第三方客户端均已实机验收。

`owned-home-sections.test.ts` 覆盖标准首页展开行、仅新增本项目分区、隐藏设置、拒绝凭据、未知上游原样返回，以及自有分区内容使用原用户凭据；隔离 HTTP 联调验证原有分区字段和顺序保留。

`query-latest-media-types.test.ts` 模拟 Series 无 MediaType、电影和分集为 Video 的上游行为，验证首页分组视频请求保留整部剧及原海报，同时保留音频、显式分集和普通浏览筛选。
