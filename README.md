<div align="center">

# Emby Task Center

**把闲置的 Emby 媒体库，变成和朋友一起使用的共享片库。**

一个自托管的 Emby 分享管理面板，用于管理会员、有效期、卡密、邮箱门户、虚拟媒体库、库存、在线会话与使用记录。

[![License](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Image](https://img.shields.io/badge/ghcr.io-emby--task--center-2496ED?logo=docker&logoColor=white)](https://github.com/users/hellohongyun/packages/container/package/emby-task-center)
[![Node](https://img.shields.io/badge/Node.js-24-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![Platform](https://img.shields.io/badge/platform-linux%2Famd64-lightgrey)]()

[快速部署](#部署) · [功能](#功能) · [工作方式](#工作方式) · [文档](#文档) · [源码](https://github.com/hellohongyun/emby-task-center)

</div>

---

自己的 Emby 媒体库只给自己看，总觉得有些浪费。这个项目把媒体库分享给朋友一起使用，并把会员、有效期、卡密、虚拟媒体库和在线会话收进一个后台，管理起来更省心。

## 功能

### 会员与访问

在「系统设置 → 账号与访问」可预览并切换会员模式和用户模式。会员模式使用以下会员规则。用户模式自动从 Emby 同步符合条件的普通和管理员账号，使用 QQ 用户名识别 QQ 邮箱与头像，通过邮箱验证码登录门户。用户模式暂停卡密、日期和本项目的并发处置，保留门户的媒体功能。切换和同步规则见 [账号与访问](docs/member-access.md)。

| 功能 | 说明 |
| --- | --- |
| 会员管理 | 查看联系 QQ、头像和入会来源，管理 Emby 账号关联、启停状态和备注。 |
| 访问有效期 | 设置到期时间，到期前发送提醒；配置 Emby 集成后，过期会员会自动停用对应账号。 |
| 过期账号自动删除 | 可设置过期宽限天数，预览并启用会员和关联 Emby 账号清理。 |
| 保号 | 按最近播放时间清理长期未观看的已绑定会员，预览后启用，默认填 15 天。 |
| 网盘到期上限 | 在会员管理设置网盘到期日，超出的会员时长由后台暂存，延长上限后自动补回。 |
| 卡密系统 | 批量管理卡密。新会员可使用数字 QQ 邮箱和卡密自助开通，可选要求群公告中的通用邀请码。已有会员可兑换续期。 |
| 管理员续期 | 增加天数或续到指定日期，支持自定义到期名称，记录变更并发送邮件通知。 |
| 减少会员天数 | 优先扣减待激活时长，再缩短实际有效期；支持扣减至过期，记录变更并发送邮件通知。 |
| 邮箱门户 | 会员使用邮箱验证码登录，查看有效期和账号状态，自助修改密码、兑换卡密和设置邮件偏好。 |

### 媒体库与内容

| 功能 | 说明 |
| --- | --- |
| 媒体库存 | 从 Emby 同步电影和剧集，展示海报、媒体库归属、来源、扫描状态和分集详情。 |
| 腾讯视频 | 独立目录页，按动漫、电视剧、电影、综艺和纪录片读取官方可用榜单，自动关联 Emby 并核对缺片、缺集和综艺正片缺期；官方未提供的榜种明确标示。详见[腾讯视频](docs/tencent-video.md)。 |
| 腾讯榜单虚拟库 | 热播榜、热搜榜、飙升榜、期待榜以四个系统虚拟库接入现有媒体库市场，按账号启用、关闭和排序，成员由后台按当前在榜与可播放结论自动维护。详见[腾讯榜单系统虚拟库](docs/tencent-system-libraries.md)。 |
| 媒体库顺序 | 管理员提供默认模板，用户统一排列自己可见的实体库、自有库和订阅库；个人选择优先且重启保留。 |
| 虚拟媒体库市场 | 管理员和会员维护自己的库，自主上下架；支持发现并批量接入 TgtoDrive 虚拟库。用户按需启停、统一排序，支持独立海报、管理员只读查看及新用户默认启用。 |
| 虚拟库反代 | 为 Emby 客户端提供独立的虚拟库入口，未映射的内容继续透传给上游 Emby，支持接 TgtoDrive。 |
| 门户内容 | 会员门户提供热榜和影视库浏览，标注内容是否已在库，方便朋友发现可看的内容。 |
| 求片与补集 | 会员确认作品及剧集分季后提交申请，管理员人工处理并反馈进度。 |
| 115 分享转存 | 会员和管理员可粘贴分享文案或批量提交 115 链接，系统通过配置的 TgtoDrive 地址和 OpenAPI 令牌提交转存。 |

### 运营与监控

| 功能 | 说明 |
| --- | --- |
| 在线会话 | 查看正在播放的内容、设备和播放状态。会员模式可按会员规则限制并发，支持冻结与解冻。 |
| 使用记录 | 按会员和时段查看累计观看情况，了解谁在使用、用了多少。 |
| 通知提醒 | 通过 SMTP 发送账号、续期、到期和并发限制等邮件，支持后台预览模板和测试发送，续期通知失败后自动补发。 |
| 系统日志 | 实时查看扫描、同步和接口结果，按模块、级别或执行编号筛选并下载。 |
| 系统管理 | 在后台维护 Emby、TMDB、SMTP、扫描调度、日志保留和登录安全等配置，统一保存到数据库。 |

## 工作方式

```text
浏览器
  └─ Emby Task Center :12333
       ├─ /login    管理后台
       └─ /         会员门户

Emby 客户端（可选）
  └─ 虚拟库反代 :8097
       └─ Emby / TgtoDrive
```

应用通过 Emby API 读取媒体库和会话信息，使用 SQLite 保存配置、库存和使用记录。启用 115 分享转存后，应用将转存任务交给 TgtoDrive。应用无需挂载媒体目录，播放、字幕和 WebSocket 由上游 Emby 处理。

## 部署

**环境要求：** Linux `amd64`，Docker Engine 与 Docker Compose。

将以下内容保存为 `compose.yaml`：

```yaml
name: emby-task-center

services:
  app:
    image: ghcr.io/hellohongyun/emby-task-center:latest
    platform: linux/amd64
    network_mode: host
    init: true
    restart: unless-stopped
    stop_grace_period: 30s
    environment:
      TZ: Asia/Shanghai
    volumes:
      - ./data:/data
    read_only: true
    tmpfs:
      - /tmp:size=64m,mode=1777
    security_opt:
      - no-new-privileges:true
```

创建数据目录并启动：

```bash
mkdir -p data
sudo chown -R 1000:1000 data
docker compose up -d
```

首次启动后访问 `http://服务器IP:12333/login`，使用初始账号 `admin`、口令 `admin123` 登录。请先修改管理员口令，再到系统设置填写 Emby 地址和 API Key。

| 入口 | 地址 | 说明 |
| --- | --- | --- |
| 管理后台 | `http://服务器IP:12333/login` | 管理账号、媒体库和系统配置 |
| 会员门户 | `http://服务器IP:12333/` | 朋友登录、浏览内容和自助管理 |
| Emby 虚拟库 | `http://服务器IP:8097` | 在后台启用虚拟库反代后使用 |

数据保存在 `compose.yaml` 同目录的 `./data`，包含数据库、配置和密钥，请按敏感文件备份。升级前备份 `data/`，然后执行：

```bash
docker compose pull
docker compose up -d
```

## 从源码运行

本地开发需要 Node.js 24、Corepack 和 pnpm 11.16.0：

```bash
corepack enable
pnpm install --frozen-lockfile
pnpm build
pnpm start
```

源码启动器用于本地开发和预览，强制禁用邮件发送，包括验证码、测试邮件、通知与补发，即使本地数据库保留真实 SMTP 配置也不会投递。容器生产入口不经过此启动器，仍按生产 SMTP 配置发送。

后台「系统设置」顶部提供「开发调试模式」一键开关，暂停邮件和自动账号处置、115 转存，保留浏览与扫描。本地源码启动首次默认开启，后续保留已保存的模式；本地邮件强制禁发独立于此开关。

如需自行构建镜像，使用 `compose.build.yaml`：

```bash
docker compose -f compose.build.yaml up -d --build
```

## 文档

| 文档 | 内容 |
| --- | --- |
| [功能说明](docs/features.md) | 功能规则、统计口径和操作边界 |
| [部署、备份与升级](docs/deployment.md) | 安装、数据目录、备份恢复和版本回滚 |
| [虚拟媒体库](docs/virtual-libraries.md) | 选片、映射和 Emby 客户端接入 |
| [腾讯视频目录](docs/tencent-video.md) | 五类榜单来源、同步、Emby 关联和缺集／缺期口径 |
| [腾讯榜单系统虚拟库](docs/tencent-system-libraries.md) | 四个榜单系统库的榜单映射、身份、内容规则、账号权限、同步和接口边界 |
| [虚拟媒体库市场需求](docs/virtual-library-market-requirements.md) | 市场订阅、作者权限、个人排序、迁移规则及验收要求 |
| [TgtoDrive 虚拟库接入](docs/tgtodrive-library-market.md) | 来源识别、批量接入、初始订阅及同步边界 |
| [会员访问](docs/member-access.md) | 有效期、停用、冻结和账号恢复 |
| [求片与补集](docs/media-requests.md) | 电影与分季申请、补集说明和人工处理 |
| [115 分享转存](docs/share-115.md) | TgtoDrive 配置、会员和管理员提交、转存状态与异常核实 |
| [测试说明](tests/README.md) | 单元测试、浏览器测试和 Docker 冒烟 |
| [贡献指南](CONTRIBUTING.md) | 开发环境、提交规范和检查命令 |
| [开发与发布流程](docs/development-release.md) | 从问题定位、本地验收到源码推送、镜像发布及服务器更新 |

## 许可

本项目采用 [MIT 许可证](LICENSE)。Emby、TMDB、TgtoDrive 等上游项目和服务保留各自的许可证与使用条件。
