# VibeForge

AIと人が参加する共同開発プラットフォーム。現在は、パスキーによるアカウント登録・ログインと、案件の公開・検索・閲覧を実装しています。構想と段階別の計画は [VibeForge.md](docs/VibeForge.md) と [development-plan.md](docs/development-plan.md) にあります。

## ローカルで起動する

Node.js 26 LTS、pnpm、Docker Compose を用意してください。最初に `pnpm install` を実行し、`.env.example` を `.env` にコピーしてください。WranglerとローカルのDBコマンドは、このファイルを読み込みます。

```sh
docker compose up -d tidb
docker compose run --rm init
pnpm db:migrate
pnpm db:seed
pnpm build
pnpm dev:worker
```

ブラウザで `http://localhost:8787` を開きます。Workerが静的HTMLとAPIを同じオリジンで配信します。パスキーの登録にはメールアドレスと、端末またはブラウザで利用できるパスキーが必要です。次回からはブラウザでパスキーを選ぶとログインできます。

`pnpm db:seed` はローカルTiDBに4件のサンプル案件を保存します。案件一覧の検索や絞り込みに使えます。再実行すると不足分だけ追加します。サンプル案件の所有者は表示検証用です。ログインを試す場合は、画面からメールアドレスとパスキーを登録してください。

フロントエンドの変更を即時反映する場合は、`.env` の `APP_ORIGIN` を `http://localhost:3000` に変更してWorkerを再起動し、別のターミナルで `pnpm dev` を開始します。Viteが `/api` をローカルWorkerに転送します。`APP_ORIGIN` とブラウザで開くURLのオリジンを揃えてください。

TiDBデータはDockerのボリュームに保存されます。コンテナを停止するには `docker compose stop` を実行します。スキーマ変更時は `pnpm db:generate` でマイグレーションを生成し、`pnpm db:migrate` で適用します。

## 構成とCloudflareでの実行

- TanStack StartとTypeScriptで生成したHTML、JavaScript、CSSは `dist/assets` に出力されます。Cloudflare Workers Static Assetsが配信し、`/api` 以下は同じWorkerのHonoで処理します。案件データは配信後にブラウザから読み込みます。
- HeroUIのReactコンポーネントを独自CSSでスタイルし、Motionでアニメーションを付けています。
- ローカルはMySQLプロトコルでDocker上のTiDBへ接続します。CloudflareではTiDBのMySQLエンドポイントに接続するHyperdriveを用意します。ログアウト直後のセッション失効などをDBから読み取るため、このHyperdriveのクエリキャッシュは無効にしてください。マイグレーションは `DATABASE_URL` でTiDBに直接接続し、ローカル以外ではTLSで証明書とホスト名を検証します。
- Workerの `APP_ORIGIN` には利用者がアクセスするHTTPSオリジンを設定します。パスキーは登録先のホストに紐づくため、本番で使用するホストは登録開始前に決めてください。
- Stripeの署名付きPOSTは `/api/webhooks/stripe` で受け付けます。利用時は署名用シークレットを `STRIPE_WEBHOOK_SECRET` に設定してください。署名が通ったイベントのIDと種別をTiDBに保存し、再配信は一件として扱います。
- `pnpm check` で型を、`pnpm test` で単体テストを実行できます。TiDBにマイグレーションとseedを適用すると `pnpm test:integration` でAPIも検証できます。Workerは `pnpm build` の後に `pnpm exec wrangler deploy --dry-run` で検証できます。
- `pnpm format` でPrettierによる整形を実行し、`pnpm format:check` で整形差分を確認します。

## GitHub Actionsでのデプロイ

[CI](.github/workflows/ci.yml) はプルリクエストと手動実行で起動し、Prettierによる整形チェック、型チェック、単体テスト、Docker上のTiDBを用いたマイグレーション・seed・APIテスト、SSGビルド、Workerのドライランを実行します。`main` へのpushでは、[デプロイワークフロー](.github/workflows/deploy.yml)が同じCIを実行します。CI成功後に本番TiDBのマイグレーションを適用し、Cloudflare公式のWrangler ActionでWorkerをデプロイします。

GitHubの **Settings → Environments → production** に以下を登録します。

| 種別     | 名前                       | 値                                                                      |
| -------- | -------------------------- | ----------------------------------------------------------------------- |
| Secret   | `CLOUDFLARE_ACCOUNT_ID`    | デプロイ先のCloudflareアカウントID                                      |
| Secret   | `CLOUDFLARE_API_TOKEN`     | 対象アカウントのWorkersへデプロイできるトークン                         |
| Secret   | `TIDB_MIGRATION_URL`       | マイグレーション用ユーザーの `mysql://USER:PASSWORD@HOST:PORT/DATABASE` |
| Secret   | `TIDB_MIGRATION_CA_PEM`    | TiDBの認証局証明書がシステムで信頼されていない場合のPEM                 |
| Variable | `APP_ORIGIN`               | 利用者が開くHTTPSオリジン。例は `https://vibeforge.example.workers.dev` |
| Variable | `CLOUDFLARE_HYPERDRIVE_ID` | 本番TiDBにつながるHyperdriveのID                                        |

マイグレーション用URLのユーザー名やパスワードに予約文字がある場合はURLエンコードします。接続先のデータベースは事前に作成し、GitHub Actionsのランナーから接続できるようTiDBのネットワーク設定を整えてください。ワークフローは上記の変数から本番用のWrangler設定を生成し、アプリ実行時にはHyperdriveを使用します。Stripe受信に使う `STRIPE_WEBHOOK_SECRET` はCloudflare Worker側のシークレットに設定します。

マイグレーションが失敗した場合、Workerデプロイは実行されません。マイグレーション後にデプロイが失敗した場合は適用済みの変更が残るため、スキーマ変更は稼働中のWorkerでも使える順序で追加します。

## 現在の範囲

新規登録時はメールアドレスを保存し、パスキー登録が成功したアカウントを `mock_verified` として記録します。確認メールは送信せず、既存のアカウントは `pending` です。実際のメール所有確認はメール送信サービスの導入時に実装します。

パスキー紛失時の復旧、GitHub権限管理、AI実行、Stripe決済・報酬分配は今後の実装です。R2とPartyKitは、成果物の保管やリアルタイム通信が必要な段階で追加を検討します。データベースが空または未設定の場合は、一覧にサンプルと明示した案件を表示します。
