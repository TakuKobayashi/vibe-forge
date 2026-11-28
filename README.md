# VibeForge

公開URLは [VibeForge](https://vibeforge.taptappun.workers.dev/) です。

AIと人が参加する共同開発プラットフォーム。現在は、パスキーによるアカウント登録・ログインと、案件の公開・検索・閲覧を実装しています。構想と段階別の計画は [VibeForge.md](docs/VibeForge.md) と [development-plan.md](docs/development-plan.md) にあります。

## ローカルで起動する

Node.js 26 LTS、pnpm 12、Docker Compose を用意し、Dockerを起動してから実行してください。

```sh
pnpm install
pnpm dev:local
```

`pnpm dev:local` は `.env` がなければ `.env.example` から作成し、DockerのTiDB起動、マイグレーション、seed、初回ビルドを行います。その後、ViteとローカルWorkerを同じターミナルで起動します。DBの準備だけ行う場合は `pnpm setup:local` を使います。

開発中はブラウザで `http://localhost:3000` を開きます。ReactやCSSの変更はViteのHMRで反映され、Worker側の変更はWranglerが検知して再読み込みします。Viteは `/api` をポート8787のWorkerへ転送します。開発画面をループバックIPや以前の `vibeforge.localhost` のHTTP URLで開くと、同じポートの `localhost` に移動します。

ローカルのログインでは、VibeForgeのDBに登録済みのパスキーを認証候補としてブラウザへ渡します。登録時は、保存画面で見分けられるように `VibeForge` とメールアドレスを表示名として渡します。パスキーの保存先や保存画面の表示内容はブラウザやOSが管理します。以前の `vibeforge.localhost` で登録したパスキーしかない場合は、同じメールアドレスの確認コードで新しいパスキーを追加できます。

ログイン画面から、メールアドレスの入力を省略してパスキーを選ぶことも、入力して対象アカウントのパスキーを選ぶこともできます。この端末で使えるパスキーがない場合はメールアドレスを入力し、確認コードを発行します。ローカル開発ではコードを画面に表示します。コードを確認すると、新規アカウントのパスキーを作成するか、既存アカウントにパスキーを追加できます。登録済みのパスキーはログイン後の設定画面で確認・解除できます。

パスキーの登録では「この端末でパスキーを作成」を選ぶと、Windows HelloのPINやMacのTouch IDなど、端末で設定済みの認証方法を使えます。対応するFIDO2セキュリティキーを使う場合は「セキュリティキーなど別の方法で登録」を選びます。

| `.env` の項目           | ローカル開発で使う値                                  |
| ----------------------- | ----------------------------------------------------- |
| `DATABASE_URL`          | `mysql://root@127.0.0.1:4000/vibeforge`               |
| `STRIPE_WEBHOOK_SECRET` | 任意。ローカルでStripeのWebhookを受信するときだけ設定 |

`pnpm db:seed` はローカルTiDBに4件のサンプル案件を保存します。案件一覧の検索や絞り込みに使えます。再実行すると不足分だけ追加します。サンプル案件の所有者は表示検証用です。ログインを試す場合は、画面からメールアドレスとパスキーを登録してください。

`pnpm dev:local` と `pnpm dev:worker` では、ローカルDBに対してAPIが発行したSQLがターミナルに `[SQL]` 付きで表示されます。パラメータは `?` のまま表示します。

ViteとWorkerは Ctrl+C で停止します。TiDBのコンテナを停止するには `docker compose stop` を実行します。TiDBデータはDockerのボリュームに保存されます。スキーマ変更時は `pnpm db:generate` でマイグレーションを生成し、`pnpm db:migrate` で適用します。

## 構成とCloudflareでの実行

- TanStack StartとTypeScriptで生成したHTML、JavaScript、CSSは `dist/assets` に出力されます。Cloudflare Workers Static Assetsが配信し、`/api` 以下は同じWorkerのHonoで処理します。案件データは配信後にブラウザから読み込みます。
- HeroUIのReactコンポーネントを独自CSSでスタイルし、Motionでアニメーションを付けています。
- ローカルはMySQLプロトコルでDocker上のTiDBへ接続します。本番Workerは、TiDB Cloud StarterまたはEssentialの公開エンドポイントに公式のServerless DriverでHTTPS接続します。マイグレーションはMySQLプロトコルで直接接続し、ローカル以外ではTLSで証明書とホスト名を検証します。
- パスキーの検証にはWorkerへ届いたリクエストのURLを使います。本番ではHTTPSでアクセスし、ログインには登録時と同じホスト名を使ってください。
- Stripeの署名付きPOSTは `/api/webhooks/stripe` で受け付けます。利用時は署名用シークレットを `STRIPE_WEBHOOK_SECRET` に設定してください。署名が通ったイベントのIDと種別をTiDBに保存し、再配信は一件として扱います。
- `pnpm check` で型を、`pnpm test` で単体テストを実行できます。TiDBにマイグレーションとseedを適用すると `pnpm test:integration` でAPIも検証できます。Workerは `pnpm build` の後に `pnpm exec wrangler deploy --dry-run` で検証できます。
- `pnpm format` でPrettierによる整形を実行し、`pnpm format:check` で整形差分を確認します。

## GitHub Actionsでのデプロイ

[CI](.github/workflows/ci.yml) はプルリクエストと手動実行で起動し、Prettierによる整形チェック、型チェック、単体テスト、Docker上のTiDBを用いたマイグレーション・seed・APIテスト、SSGビルド、Workerのドライランを実行します。`main` へのpushでは、[デプロイワークフロー](.github/workflows/deploy.yml)が同じCIを実行します。CI成功後に本番TiDBのマイグレーションを適用し、Cloudflare公式のWrangler ActionでWorkerをデプロイします。

GitHubの **Settings → Environments → production** に以下を登録します。

| 種別   | 名前                    | 値                                                                      |
| ------ | ----------------------- | ----------------------------------------------------------------------- |
| Secret | `CLOUDFLARE_ACCOUNT_ID` | デプロイ先のCloudflareアカウントID                                      |
| Secret | `CLOUDFLARE_API_TOKEN`  | 対象アカウントのWorkersへデプロイできるトークン                         |
| Secret | `TIDB_MIGRATION_URL`    | マイグレーション用ユーザーの `mysql://USER:PASSWORD@HOST:PORT/DATABASE` |
| Secret | `TIDB_MIGRATION_CA_PEM` | TiDBの認証局証明書がシステムで信頼されていない場合のPEM                 |
| Secret | `TIDB_DATABASE_URL`     | Worker実行用の `mysql://USER:PASSWORD@HOST/DATABASE`                    |

TiDB Cloudの **Connect → Public** に表示されるMySQLホストと、接頭辞を含むDBユーザー名から `TIDB_DATABASE_URL` を作ります。Workerには対象DBの読み書き権限を持つユーザーを使用します。URLに含めるユーザー名やパスワードの予約文字はURLエンコードします。

接続先のデータベースは事前に作成し、GitHub ActionsのランナーからMySQLポートへ接続できるようTiDBのネットワーク設定を整えてください。ワークフローは `TIDB_DATABASE_URL` をWorkerのシークレットとしてコードと同時にアップロードします。Stripe受信に使う `STRIPE_WEBHOOK_SECRET` はCloudflare Worker側のシークレットに設定します。

マイグレーションが失敗した場合、Workerデプロイは実行されません。マイグレーション後にデプロイが失敗した場合は適用済みの変更が残るため、スキーマ変更は稼働中のWorkerでも使える順序で追加します。

### 手元からWorkerをデプロイする

Cloudflareダッシュボードの **Workers & Pages → vibeforge → Settings → Variables and Secrets** に `TIDB_DATABASE_URL` が登録済みなら、次のコマンドでデプロイできます。

```sh
pnpm exec wrangler login
pnpm run deploy --dry-run
pnpm run deploy
```

初回にコードとシークレットを一緒にアップロードする場合は、`.env.production.example` を `.env.production` にコピーし、`TIDB_DATABASE_URL` を設定してから、ファイルを指定します。このファイルにはWorkerに渡すシークレットだけを記載してください。

```sh
pnpm run deploy --secrets-file .env.production --dry-run
pnpm run deploy --secrets-file .env.production
```

`--dry-run` はビルドと設定の確認に使えます。実際にDBを使うには、Workerの `TIDB_DATABASE_URL` とマイグレーション適用済みのTiDBが必要です。本番TiDBの初回マイグレーションから進める場合は、GitHub Actionsのデプロイワークフローを使います。

## 現在の範囲

メール確認コードのモックは `localhost` のローカルDB環境で利用できます。モックの確認を経てパスキー登録が成功すると、アカウントに `mock_verified` を記録します。本番の新規登録と、メールによる既存アカウントへのパスキー追加にはメール送信サービスの導入が必要です。本番では登録済みパスキーでログインでき、最後の1件は端末を失う前に別のパスキーを用意できるよう解除できないようにしています。

GitHub権限管理、AI実行、Stripe決済・報酬分配は今後の実装です。R2とPartyKitは、成果物の保管やリアルタイム通信が必要な段階で追加を検討します。データベースが空または未設定の場合は、一覧にサンプルと明示した案件を表示します。
