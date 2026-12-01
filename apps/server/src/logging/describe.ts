export function describeRequest(method: string, path: string): string {
  if (method === "POST" && path === "/api/auth/login") return "登录";
  if (method === "POST" && path === "/api/auth/logout") return "退出登录";
  if (path.startsWith("/api/library")) return "媒体库操作";
  if (path.startsWith("/api/tencent-anime")) return "腾讯视频操作";
  if (method === "GET" && path === "/api/system/status") return "读取系统状态";
  if (path.startsWith("/api/integrations")) return "外部集成操作";
  if (path.startsWith("/api/webhooks")) {
    if (path === "/api/webhooks") {
      if (method === "GET") return "读取 Webhook 配置";
      if (method === "POST") return "新增 Webhook";
    }
    if (method === "POST" && path.endsWith("/test")) return "测试 Webhook";
    if (method === "PUT") return "更新 Webhook";
    if (method === "DELETE") return "删除 Webhook";
  }
  return "收到请求";
}
