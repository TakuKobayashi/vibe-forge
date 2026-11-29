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

`pnpm dev:local` ではブラウザから `http://localhost:3000` と `http://localhost:8787` のどちらでも開けます。どちらのURLでもReactとCSSの変更はViteのHMRで反映されます。`/api` はポート8788のローカルWorkerへ転送します。Workerの変更はWranglerが検知し、再読み込みが完了すると次のAPIリクエストから反映されます。

ローカルのログインでは、VibeForgeのDBに登録済みのパスキーを認証候補としてブラウザへ渡します。登録時は、保存画面で見分けられるように `VibeForge` とメールアドレスを表示名として渡します。パスキーの保存先や保存画面の表示内容はブラウザやOSが管理します。以前の `vibeforge.localhost` で登録したパスキーしかない場合は、同じメールアドレスの確認コードで新しいパスキーを追加できます。

「パスキーでログイン」を押すと、そのままパスキーを選べます。メールアドレスは「メールコードで登録・端末追加」を選んだときに入力します。ローカル開発では確認コードを画面に表示します。コードを確認すると、新規アカウントを作成するか、既存アカウントにパスキーを追加できます。登録済みのパスキーはログイン後の設定画面で確認・解除できます。

パスキーの登録では「この端末でパスキーを作成」を選ぶと、Windows HelloのPINやMacのTouch IDなど、端末で設定済みの認証方法を使えます。対応するFIDO2セキュリティキーを使う場合は「セキュリティキーなど別の方法で登録」を選びます。

| `.env` の項目           | ローカル開発で使う値                                  |
| ----------------------- | ----------------------------------------------------- |
| `DATABASE_URL`          | `mysql://root@127.0.0.1:4000/vibeforge`               |
| `STRIPE_WEBHOOK_SECRET` | 任意。ローカルでStripeのWebhookを受信するときだけ設定 |

`pnpm db:seed` はローカルTiDBに4件のサンプル案件を保存します。案件一覧の検索や絞り込みに使えます。再実行すると不足分だけ追加します。サンプル案件の所有者は表示検証用です。ログインを試す場合は、画面からメールアドレスとパスキーを登録してください。

`pnpm dev:local` と `pnpm dev:worker` では、ローカルDBに対してAPIが発行したSQLがターミナルに `[SQL]` 付きで表示されます。パラメータは `?` のまま表示します。

ViteとWorkerは Ctrl+C で停止します。TiDBのコンテナを停止するには `docker compose stop` を実行します。TiDBデータはDockerのボリュームに保存されます。スキーマ変更時は `pnpm db:generate` でマイグレーションを生成し、`pnpm db:migrate` で適用します。

### ローカルDBをリセットする

旧マイグレーションを適用済みの場合は、ViteとWorkerを停止し、TiDBを起動したまま以下を実行します。`pnpm db:reset` は `DATABASE_URL` が指すローカルDBの全テーブルとデータを削除します。Drizzleのマイグレーション履歴も削除するため、続けて `pnpm db:migrate` を実行すると `0000_initial_schema.sql` から作り直せます。

```sh
pnpm db:reset
pnpm db:migrate
pnpm db:seed
```

`pnpm db:seed` はサンプル案件が必要な場合に実行します。TiDB Cloudで旧スキーマを適用済みの場合は、新しい空のデータベースを用意し、マイグレーション用とWorker用の接続先をそろえてください。

## 構成とCloudflareでの実行

- TanStack StartとTypeScriptで生成したHTML、JavaScript、CSSは `dist/assets` に出力されます。Cloudflare Workers Static Assetsが配信し、`/api` 以下は同じWorkerのHonoで処理します。案件データは配信後にブラウザから読み込みます。
- HeroUIのReactコンポーネントを独自CSSでスタイルし、Motionでアニメーションを付けています。
- ローカルはMySQLプロトコルでDocker上のTiDBへ接続します。本番Workerは、TiDB Cloud StarterまたはEssentialの公開エンドポイントに公式のServerless DriverでHTTPS接続します。マイグレーションはMySQLプロトコルで直接接続し、ローカル以外ではTLSで証明書とホスト名を検証します。
- パスキーの検証にはWorkerへ届いたリクエストのURLを使います。本番ではHTTPSでアクセスし、ログインには登録時と同じホスト名を使ってください。
- Stripeの署名付きPOSTは `/api/webhooks/stripe` で受け付けます。利用時は署名用シークレットを `STRIPE_WEBHOOK_SECRET` に設定してください。署名が通ったイベントのIDと種別をTiDBに保存し、再配信は一件として扱います。
- `pnpm check` で型を、`pnpm test` で単体テストを実行できます。TiDBにマイグレーションとseedを適用すると `pnpm test:integration` でAPIも検証できます。Workerは `pnpm build` の後に `pnpm exec wrangler deploy --dry-run` で検証できます。
- `pnpm format` でPrettierによる整形を実行し、`pnpm format:check` で整形差分を確認します。

## 案件のGitHub連携

案件の作成者は、詳細画面からGitHub Organizationに非公開リポジトリを作成できます。同じ案件で再試行すると、前回リポジトリが作成されていれば既存のものに接続します。詳細画面にはリンクと、受信したPR・レビュー・CIチェックの直近10件が表示されます。GitHub上でリポジトリを開くには、Organization側でアクセス権限が必要です。

1. リポジトリを作成するOrganizationでGitHub Appを登録します。案件間のアクセスを分離するため、Organizationの基本権限は `None` に設定します。GitHub Appのリポジトリ権限は `Repository creation` を `Read and write`、`Pull requests` と `Checks` を `Read-only` にします。`Metadata` はGitHubが必須にする読み取り権限です。 [リポジトリ作成の権限](https://docs.github.com/en/rest/repos/repos#create-an-organization-repository)
2. GitHub AppをOrganizationの `All repositories` にインストールし、設定画面からClient IDと秘密鍵を取得します。インストールを管理する画面のURL末尾にある数値がInstallation IDです。開発環境と本番環境には、それぞれ専用のOrganizationとアプリを使えます。 [GitHub Appの作成](https://docs.github.com/en/apps/creating-github-apps/registering-a-github-app/registering-a-github-app)
3. WebhookのURLに `https://<Workerのホスト>/api/webhooks/github` を設定し、Webhook secretを作成します。イベントは `Pull request`、`Pull request review`、`Check run` を選びます。ローカルでGitHubから受信する場合は、開発用の公開HTTPS URLから同じパスをWorkerへ転送します。 [Webhookの署名検証](https://docs.github.com/en/webhooks/using-webhooks/validating-webhook-deliveries)
4. ローカルでは `.env` に以下を設定して `pnpm dev:local` を起動します。本番では、CIでマイグレーションとデプロイが完了した後、Workerの **Settings → Variables and Secrets** に同じ名前で登録します。

| 設定名                       | 値                                                                   |
| ---------------------------- | -------------------------------------------------------------------- |
| `GITHUB_ORGANIZATION`        | リポジトリを作成するOrganizationのログイン名                         |
| `GITHUB_APP_CLIENT_ID`       | GitHub AppのClient ID                                                |
| `GITHUB_APP_INSTALLATION_ID` | 対象OrganizationへのインストールID                                   |
| `GITHUB_APP_PRIVATE_KEY`     | ダウンロードした秘密鍵のPEM全文。`.env` の例は `.env.example` を参照 |
| `GITHUB_WEBHOOK_SECRET`      | GitHub Appに設定したWebhook secret                                   |

### GitHubログインとSSO

GitHubログインを有効にするには、同じGitHub Appでアカウント権限の `Email addresses` を `Read-only` に設定し、発行したClient secretを `GITHUB_APP_CLIENT_SECRET` に登録します。AppのコールバックURLには、ブラウザで使用するURLに `/api/auth/external/github/callback` を付けたものを登録します。 [GitHub Appの認証フロー](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-a-user-access-token-for-a-github-app)

SSOを有効にするには、OpenID ConnectプロバイダーでAuthorization CodeとPKCE S256に対応するクライアントを作成します。`OIDC_ISSUER` にHTTPSのIssuer URL、`OIDC_CLIENT_ID` と `OIDC_CLIENT_SECRET` にクライアント情報を設定します。クライアント認証は `client_secret_basic` を使います。コールバックURLは `/api/auth/external/oidc/callback` です。たとえば `http://localhost:3000` で試す場合は、そのURLをコールバックの先頭に付けます。本番ではWorkerのHTTPS URLを登録します。 [OpenID Connect仕様](https://openid.net/specs/openid-connect-core-1_0.html)

既存アカウントはパスキーなどでログインし、アカウント設定からGitHubまたはSSOを連携してください。外部サービスで新規登録する場合は、提供元で確認済みのメールアドレスが必要です。設定値はローカルの `.env`、本番ではWorkerの **Variables and Secrets** に登録します。

## Stripeテスト決済

`STRIPE_TEST_SECRET_KEY` と同じテスト環境の `STRIPE_WEBHOOK_SECRET` を設定すると、案件作成者の詳細画面に **予算の仮押さえを試す** が表示されます。Checkoutでは案件予算をJPYで仮押さえします。Stripeから署名付きWebhookを受信すると、案件詳細の状態に反映します。 [Stripeの手動売上確定](https://docs.stripe.com/payments/place-a-hold-on-a-payment-method)

ローカルではStripe CLIでWebhookを転送し、表示された署名用シークレットを `.env` に設定します。

```sh
stripe listen --events payment_intent.amount_capturable_updated,payment_intent.succeeded,payment_intent.canceled,checkout.session.expired --forward-to http://localhost:3000/api/webhooks/stripe
```

テストキーを使って `pnpm dev:local` を起動し、StripeのテストカードでCheckoutを完了します。戻った画面でWebhookの到着を待ち、必要なら **状態を更新** を押してください。アプリからの売上確定・解除操作、成果物アクセス、Stripe Connectは今後の段階です。 [Stripeのテストカード](https://docs.stripe.com/testing)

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

Teamの権限管理、AI実行、Stripeの本番決済・報酬分配は今後の実装です。R2とPartyKitは、成果物の保管やリアルタイム通信が必要な段階で追加を検討します。データベースが空または未設定の場合は、一覧にサンプルと明示した案件を表示します。
