import BetterSqlite3 from "better-sqlite3";
import { startEmbyFixture } from "./real-upstream";

export const orderViews = {
  movies: { Id: "order-movies", Guid: "a".repeat(32), Name: "联动电影库" },
  series: { Id: "order-series", Guid: "b".repeat(32), Name: "联动剧集库" },
  hidden: { Id: "order-hidden", Guid: "c".repeat(32), Name: "隐藏原生库" },
  injected: { Id: "order-trending", Guid: "d".repeat(32), Name: "TgtoDrive 注入榜单" },
};

const { movies, series, hidden, injected } = orderViews;
const native = [movies, series, hidden];
const accounts = [
  { Id: "order-admin", Name: "排序管理员", Policy: { IsAdministrator: true } },
  { Id: "order-member", Name: "排序会员", Policy: { IsAdministrator: false } },
  { Id: "order-new", Name: "新排序会员", Policy: { IsAdministrator: false } },
];

export const orderMembers = [
  { email: "order-member@example.test", id: "order-member", name: "排序会员" },
  { email: "order-new@example.test", id: "order-new", name: "新排序会员" },
];

export function seedLibraryOrderMembers(databasePath: string) {
  const db = new BetterSqlite3(databasePath, { fileMustExist: true });
  try {
    const now = new Date().toISOString();
    const expiresAt = new Date(Date.now() + 600_000).toISOString();
    const addMember = db.prepare(
      "INSERT INTO submission_users (email, emby_user_id, emby_username, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
    );
    const addCode = db.prepare(
      "INSERT INTO verification_codes (email, code, expires_at, created_at) VALUES (?, ?, ?, ?)",
    );
    for (const { email, id, name } of orderMembers) {
      addMember.run(email, id, name, now, now);
      addCode.run(email, "314159", expiresAt, now);
    }
  } finally {
    db.close();
  }
}

export function startLibraryOrderUpstreams() {
  const preferences = new Map(
    accounts.map(({ Id }) => [
      Id,
      {
        OrderedViews: native.map(({ Guid }) => Guid),
        MyMediaExcludes: [hidden.Guid],
        AudioLanguagePreference: "zho",
      },
    ]),
  );
  const writes: Array<{ id: string; viaTgtoDrive: boolean; body: unknown }> = [];
  let failTgtoDrive = false;

  const open = (viaTgtoDrive: boolean) =>
    startEmbyFixture({
      handle(request, response, url, path) {
        const send = (body: unknown, status = 200) => {
          response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
          return true;
        };
        if (path === "/Users/AuthenticateByName" && request.method === "POST") {
          const chunks: Buffer[] = [];
          request.on("data", (chunk: Buffer) => chunks.push(chunk));
          request.once("end", () => {
            try {
              const { Username, Pw } = JSON.parse(Buffer.concat(chunks).toString("utf8"));
              const user = accounts.find(({ Name }) => Name === Username);
              if (!user || Pw !== "order-fixture-password") return void send({}, 401);
              send({ AccessToken: `${user.Id}-token`, User: user });
            } catch {
              send({}, 400);
            }
          });
          return true;
        }
        const userPath = /^\/Users\/([^/]+)(\/.*)?$/.exec(path);
        const account = accounts.find(({ Id }) => Id === userPath?.[1]);
        const directoryRoutes = ["/Users", "/Users/Query", "/Library/VirtualFolders", "/Library/MediaFolders"];
        if (!account && !directoryRoutes.includes(path)) return false;
        const token = request.headers["x-emby-token"];
        const adminKey = token === "local-fixture-only";
        if (!adminKey && (!account || token !== `${account.Id}-token`)) return send({}, 401);
        if (viaTgtoDrive && failTgtoDrive) return send({}, 503);
        if (path === "/Users") return send(accounts);
        if (path === "/Users/Query") return send({ Items: accounts, TotalRecordCount: accounts.length });
        if (path === "/Library/VirtualFolders") {
          return send(native.map(({ Id, Name }) => ({ ItemId: Id, Name, CollectionType: "movies", Locations: [] })));
        }
        const dto = (view: (typeof native)[number]) => ({ ...view, Type: "CollectionFolder", IsFolder: true });
        if (path === "/Library/MediaFolders") {
          return send({ Items: (viaTgtoDrive ? [injected, ...native] : native).map(dto) });
        }
        if (!account) return send({}, 404);
        const configuration = preferences.get(account.Id)!;
        if (!userPath?.[2]) return send({ ...account, Configuration: configuration });
        if (userPath[2] === "/Configuration/Partial" && request.method === "POST") {
          const chunks: Buffer[] = [];
          request.on("data", (chunk: Buffer) => chunks.push(chunk));
          request.once("end", () => {
            try {
              const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as { OrderedViews: string[] };
              writes.push({ id: account.Id, viaTgtoDrive, body });
              configuration.OrderedViews = body.OrderedViews.filter((id) => native.some(({ Guid }) => Guid === id));
              response.writeHead(204).end();
            } catch {
              response.writeHead(400).end();
            }
          });
          return true;
        }
        if (userPath[2] !== "/Views") return send({}, 404);
        const visible = [movies, series];
        if (url.searchParams.get("IncludeHidden") === "true") visible.push(hidden);
        const ordered = configuration.OrderedViews.flatMap((id) => visible.filter(({ Guid }) => Guid === id));
        const list = [...new Set([...ordered, ...visible])];
        if (viaTgtoDrive && url.searchParams.get("IncludeExternalContent") !== "false") list.unshift(injected);
        const start = Number(url.searchParams.get("StartIndex") ?? 0);
        const limit = Number(url.searchParams.get("Limit") ?? list.length);
        return send({ Items: list.slice(start, start + limit).map(dto), TotalRecordCount: list.length });
      },
    });

  return {
    open,
    preferences,
    writes,
    setTgtoDriveFailure: (failed: boolean) => {
      failTgtoDrive = failed;
    },
  };
}
