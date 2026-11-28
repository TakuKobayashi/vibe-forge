# VibeForge

AIと人が参加する共同開発プラットフォーム。現在は、パスキーによるアカウント登録・ログインと、案件の公開・検索・閲覧を実装しています。構想と段階別の計画は [VibeForge.md](docs/VibeForge.md) と [development-plan.md](docs/development-plan.md) にあります。

## ローカルで起動する

Node.js 22.12 以降、pnpm 12.6.0、Docker Compose が必要です。最初に `pnpm install` を実行し、`.dev.vars.example` を `.dev.vars` にコピーしてください。

```sh
docker compose up -d tidb
docker compose run --rm init
pnpm db:migrate
pnpm build
pnpm dev:worker
```

ブラウザで `http://localhost:8787` を開きます。Workerが静的HTMLとAPIを同じオリジンで配信します。パスキーの登録にはメールアドレスと、端末またはブラウザで利用できるパスキーが必要です。次回からはブラウザでパスキーを選ぶとログインできます。

フロントエンドの変更を即時反映する場合は、`.dev.vars` の `APP_ORIGIN` を `http://localhost:3000` に変更してWorkerを再起動し、別のターミナルで `pnpm dev` を開始します。Viteが `/api` をローカルWorkerに転送します。`APP_ORIGIN` とブラウザで開くURLのオリジンを揃えてください。

TiDBデータはDockerのボリュームに保存されます。コンテナを停止するには `docker compose stop` を実行します。スキーマ変更時は `pnpm db:generate` でマイグレーションを生成し、`pnpm db:migrate` で適用します。

## 構成とCloudflareでの実行

- TanStack StartとTypeScriptで生成したHTML、JavaScript、CSSは `dist/assets` に出力されます。Cloudflare Workers Static Assetsが配信し、`/api` 以下は同じWorkerのHonoで処理します。案件データは配信後にブラウザから読み込みます。
- HeroUIのReactコンポーネントを独自CSSでスタイルし、Motionでアニメーションを付けています。
- ローカルはMySQLプロトコルでDocker上のTiDBへ接続します。CloudflareではTiDBのMySQLエンドポイントに接続するHyperdriveを用意し、`wrangler.jsonc` の `hyperdrive` に `HYPERDRIVE` というバインディングを登録します。ログアウト直後のセッション失効などをDBから読み取るため、このHyperdriveのクエリキャッシュは無効にしてください。マイグレーションには、実行環境から到達できるTiDBの接続先とTLS付きの `DATABASE_URL` を使います。
- Workerの `APP_ORIGIN` には利用者がアクセスするHTTPSオリジンを設定します。パスキーは登録先のホストに紐づくため、本番で使用するホストは登録開始前に決めてください。
- Stripeの署名付きPOSTは `/api/webhooks/stripe` で受け付けます。利用時は署名用シークレットを `STRIPE_WEBHOOK_SECRET` に設定してください。署名が通ったイベントのIDと種別をTiDBに保存し、再配信は一件として扱います。
- `pnpm check` で型を検証し、`pnpm build` の後に `pnpm exec wrangler deploy --dry-run` でWorkerを検証できます。`pnpm deploy` は設定済みのCloudflare環境へ実際にデプロイします。

## 現在の範囲

登録時のメールアドレスはアカウントに保存します。メール所有確認、パスキー紛失時の復旧、GitHub権限管理、AI実行、Stripe決済・報酬分配は今後の実装です。R2とPartyKitは、成果物の保管やリアルタイム通信が必要な段階で追加を検討します。データベースが空または未設定の場合は、一覧にサンプルと明示した案件を表示します。
