# VibeForge — サービス構想・システム設計

> AI-Powered Collaborative Development Marketplace  
> アイデアに予算を。開発に自由を。貢献に報酬を。

- ステータス：構想・PoC検討段階
- 更新日：2026-11-27
- VibeForgeは仮称（商標・ドメイン・既存サービス名の調査は未実施）

## 1. サービス概要

VibeForgeは、AIを活用した共同開発とクラウドソーシングを組み合わせたプラットフォームである。発注者は作りたいものと予算を提示し、参加者は興味や報酬に応じて自由に開発に参加する。成果物へのアクセスは決済と連動し、報酬は各参加者の貢献度に応じて分配する。

特定の開発者に完成を約束させるのではなく、プロジェクトそのものに予算を投入する。エンジニアだけでなく、AIへの指示、デザイン、テスト、レビュー、開発環境の提供などでも参加できる。

```mermaid
flowchart LR
    C[発注者] -->|依頼・予算| P[VibeForge]
    R[案件紹介者] -->|顧客紹介| P
    D[エンジニア] -->|実装・レビュー| P
    N[非エンジニア] -->|AIへの指示・テスト| P
    I[環境提供者] -->|AI・計算資源| P
    P -->|成果物| C
    P -->|報酬| D
    P -->|報酬| N
    P -->|報酬| I
    P -->|紹介Fee| R
```

## 2. 従来のクラウドソーシングとの違い

| 項目 | 従来型の典型例 | VibeForge |
|---|---|---|
| 発注対象 | 個人・企業 | プロジェクト |
| 価格 | 見積もり・交渉 | 発注者が自由に提示 |
| 開発者 | 契約時に決定 | 募集後に随時参加・離脱 |
| 開発手段 | 主に専門家による作業 | AIと人間の共同開発 |
| 報酬 | 契約金額・作業単価 | 事前合意した貢献度算定ルール |
| 完成保証 | 契約による | 運営者は完成を保証しない |
| 開発環境 | 個別に準備 | GitHub・AI環境を連携 |
| 顧客獲得 | プラットフォーム中心 | 紹介報酬による分散型営業も可能 |

運営者は原則として取引・共同開発環境を提供する仲介者を想定する。実際の契約関係と責任範囲は法務確認後に確定する。

## 3. 利用者とアカウント

| 利用者 | 必要な連携 | 主な機能 |
|---|---|---|
| 発注者 | 一般ログイン・Stripe決済 | 案件登録、予算変更、通知、成果物取得 |
| 開発参加者 | GitHub、報酬受取用Stripe Connect | 開発、レビュー、AI操作、報酬受取 |
| 案件紹介者 | 一般ログイン、Stripe Connect | 紹介コード発行、紹介報酬受取 |
| 運営者 | 管理者認証 | 案件管理、紛争対応、決済監視 |

発注者・紹介者にはGitHubアカウントを必須としない。報酬受取人はConnectのオンボーディングと必要な本人確認を完了する。既存のStripeアカウント保有は必須としない。Discordは共同開発の入口の一つとする。

```mermaid
flowchart TD
    A[ユーザー登録] --> B{利用目的}
    B -->|発注| C[案件登録・カード決済]
    B -->|開発| D[GitHub連携]
    B -->|紹介| E[紹介コード発行]
    D --> F[Stripe Connect本人確認]
    E --> F
    F --> G[報酬受取可能]
```

## 4. 案件登録と市場による価格形成

発注者は依頼内容、予算、納期、単発または継続課金を指定する。紹介コードは登録時または決済前に入力できる。最低価格による強制的な見積もりは行わない（決済サービスの最低決済額等は除く）。

予算が低すぎる場合、開発者が集まらない、参加しても離脱する、開発が進まないといった市場の反応が生じる。発注者には参加人数、コミット数、最終更新日時などを通知する。ソースコードや試作品の内容は決済前には公開しない。

```mermaid
flowchart TD
    A[依頼内容・予算を登録] --> B[案件公開]
    B --> C{参加者がいるか}
    C -->|いいえ| D[募集継続・発注者へ通知]
    D --> E{募集期限内か}
    E -->|はい| C
    E -->|いいえ| F[仮押さえ解除・終了]
    C -->|はい| G[開発開始]
    G --> H{開発が継続するか}
    H -->|はい| I[進捗通知]
    H -->|いいえ| J[離脱・再募集・予算変更の提案]
    J --> E
```

参加・離脱は自由とする。ただし、既に発生した契約上の報酬や秘密保持義務は消滅しない。AIによる価格の参考情報は将来機能とする。

## 5. GitHubを利用した共同開発

案件ごとにOrganization内のPrivate RepositoryとTeamを自動生成する。参加者のみTeamに追加し、離脱・終了時に権限を解除する。Organizationの基本権限はNoneとし、他案件へのアクセスを禁止する。

```mermaid
flowchart TD
    O[GitHub Organization: VibeForge]
    O --> T1[Team A]
    O --> T2[Team B]
    O --> T3[Team C]
    T1 --> R1[Private Repository A]
    T2 --> R2[Private Repository B]
    T3 --> R3[Private Repository C]
    U1[参加者1・2] --> T1
    U2[参加者3・4] --> T2
    U3[参加者2・5] --> T3
```

GitHub Appでリポジトリ・Team・権限・Webhookを管理し、GitHub OAuth等でユーザーを識別する。Issue、Pull Request、レビュー、CIを利用する。Private Repositoryの保護ルール等は契約プランに依存する。権限解除後も既に取得されたコードは回収できないため、秘密保持契約と成果物の権利処理が必要となる。

## 6. AIによる共同開発

DiscordまたはWeb UIからAIへ指示し、開発環境で実行する。エンジニアはGitHubから直接参加することも可能とする。

```mermaid
sequenceDiagram
    actor U as 開発参加者
    participant D as Discord / Web UI
    participant B as 開発オーケストレーター
    participant A as AI Agent
    participant G as GitHub
    U->>D: 開発指示
    D->>B: ユーザーID・案件ID・タスク
    B->>A: 依頼仕様と隔離された作業環境
    A->>G: ブランチ・コミット・PR
    G-->>B: Webhook・CI結果
    B-->>D: 実行結果・レビュー依頼
    D-->>U: 結果通知
```

並行作業はGit worktreeや個別コンテナで分離し、PRを通じて統合する。AIの実行者と指示者を記録し、貢献度評価に利用する。個人アカウントや認証情報の貸し借りは前提とせず、各自のAI利用、許諾されたプロジェクト用API、ローカルLLMや計算資源の提供を想定する。資源提供への報酬は事前合意する。

## 7. 単発案件の決済

案件登録時にStripe Manual Captureで予算を仮押さえする。参加者やコミットの通知だけでは決済しない。発注者が成果物を確認する場合は、決済確定後にアクセスを許可する。中間成果物の無料閲覧やマイルストーン承認は必須としない。

仮押さえ期限が近づいた場合、事前に定めた有効な開発実績があれば決済し、参加者不在・実績なしの場合は解除する。READMEのみのコミット等は通知対象になり得るが、それだけで成果物閲覧とはみなさない。期限時の有効な実績の判定基準は未確定。

```mermaid
stateDiagram-v2
    [*] --> Authorized: 案件登録・仮押さえ成功
    Authorized --> Developing: 参加者が1人以上
    Authorized --> Canceled: 募集期限・参加者なし
    Developing --> Captured: 成果物閲覧要求・決済成功
    Developing --> Captured: 仮押さえ期限前・有効な実績あり
    Developing --> Canceled: 期限前・実績なし
    Captured --> Delivered: 納品・案件終了
    Captured --> Refunded: 中止・返金条件成立
    Delivered --> Allocated: 貢献度と報酬確定
    Allocated --> Paid: Transfer・Payout確認
    Canceled --> [*]
    Refunded --> [*]
    Paid --> [*]
```

```mermaid
sequenceDiagram
    actor C as 発注者
    participant P as VibeForge
    participant S as Stripe
    participant G as GitHub
    C->>P: 成果物を確認する
    P->>S: Capture
    alt 決済成功
        S-->>P: 決済成功Webhook
        P->>G: 成果物アクセス権を付与
        P-->>C: 閲覧・ダウンロード可能
    else 決済失敗
        P-->>C: 再決済案内
    end
```

日本の対象JPYカード決済では最大30日の仮押さえが候補となるが、カードごとの `capture_before` を正とし、期限より前に処理する。期限切れ後に同じオーソリをCaptureすることはできない。決済後はSeparate Charges and Transfersで報酬確定までTransferを遅延させる構想とする。

単発案件は90日以上の納期を設定できない方針とし、実際の上限はStripeが認めるTransfer前の保留期間、法定支払期限、検収・紛争対応の余裕に合わせて短縮する。90日間のManual Payoutsは連結アカウントの出金制限であり、Transfer前の保留を保証しない。

## 8. 継続開発型のサブスクリプション

長期案件は月ごとの開発予算を設定する。Stripe Billingを利用し、次回課金額を変更できるようにする。月途中の差額精算は原則行わず、変更は次回請求に反映する。納品完了時には将来の課金を停止する。

```mermaid
sequenceDiagram
    actor C as 発注者
    participant P as VibeForge
    participant S as Stripe Billing
    participant D as 開発チーム
    C->>P: 月額予算を設定
    P->>S: Subscription作成
    loop 課金期間ごと
        S-->>P: invoice.paid
        P->>D: 当期予算を通知
        D->>P: 開発・貢献履歴
        P->>P: 当期貢献度と報酬を確定
        P->>S: 報酬分配
        opt 次月予算変更
            C->>P: 新しい予算
            P->>S: 次回請求額変更
        end
    end
    C->>P: 納品完了・契約終了
    P->>S: 将来の課金停止
```

| 項目 | 単発 | 継続 |
|---|---|---|
| 予算 | 案件単位 | 課金期間単位 |
| 初期決済 | 仮押さえ | 原則自動決済 |
| 報酬集計 | 案件終了時 | 各課金期間 |
| 予算変更 | 再オーソリ等 | 次回請求から |
| 終了 | 納品・期限・中止 | 納品・解約 |

通常のBillingは自動決済であり、毎月の仮押さえを保証しない。初回参加者不在時の課金開始条件、当月進捗なしの返金、請求失敗時の開発停止、解約時の当期精算は別途仕様化する。

## 9. 貢献度評価と報酬算定

AIに最初の依頼内容、コード差分、PR、レビュー、テスト結果、AIへの指示履歴等を入力し、仕様との整合性や有効な貢献を評価する。コミット数・コード行数だけで報酬を決めない。

```mermaid
flowchart LR
    A[依頼仕様] --> E[AI評価]
    B[コード差分・PR] --> E
    C[テスト・レビュー] --> E
    D[AI指示・資源提供履歴] --> E
    E --> F[案件達成度]
    E --> G[個人貢献度]
    E --> H[仕様逸脱の通知]
    F --> I[分配可能額・返金額]
    G --> J[参加者別配分率]
    I --> K[報酬確定]
    J --> K
    K --> L[異議申立て・監査]
```

案件達成度は予算のうち有効な成果に割り当てる金額を決め、個人貢献度はその金額を参加者間で分配する。具体的な算定方法は参加前に明示する。評価は暫定値として表示し、仕様逸脱を早期通知する。AI評価は誤判定や不正操作があり得るため、人間による再審査を可能にする。確定済み報酬を恣意的に減額しない。

## 10. 報酬分配・紹介Fee・返金

発注者の決済金額から、事前合意した運営手数料、決済費用、紹介Fee、資源提供費、返金等を整理し、開発報酬を分配する。紹介者は開発者である必要はない。紹介は無料・一段階・実取引に紐づく方式とし、自己紹介や不正な紹介を防止する。

```mermaid
flowchart TD
    A[発注者の決済] --> B[Stripeプラットフォーム残高]
    B --> C[報酬・返金額の確定]
    C --> D[開発者A]
    C --> E[開発者B]
    C --> F[レビュー・資源提供者]
    C --> G[案件紹介者]
    C --> H[運営手数料・決済費用]
    C --> I[発注者への部分返金]
```

例：10万円の決済（割合は仮定）。

| 項目 | 金額 |
|---|---:|
| 開発者A | 35,000円 |
| 開発者B | 20,000円 |
| レビュー・資源提供 | 10,000円 |
| 紹介Fee | 5,000円 |
| 運営手数料・決済費用 | 10,000円 |
| 部分返金 | 20,000円 |
| 合計 | 100,000円 |

返金と報酬支払義務は別に扱う。Transfer後の返金では必要に応じてTransfer Reversal等を検討するが、回収できない場合もある。チャージバック、残高不足、送金失敗を管理する。ユーザーが自由に入出金できる独自ウォレットは設けない。

## 11. システム構成案

```mermaid
flowchart TB
    U[発注者・開発者・紹介者] --> W[Web UI / Next.js]
    U --> D[Discord Bot]
    W --> API[Hono API / Cloudflare Workers]
    D --> API
    API --> DB[(D1 / 業務データ)]
    API --> Q[Queues / 非同期処理]
    API --> GH[GitHub App / API]
    API --> ST[Stripe Checkout / Connect / Billing]
    GH -->|Webhook| API
    ST -->|Webhook| API
    Q --> AG[AI Agent実行基盤]
    AG --> GH
    AG --> L[商用API・ローカルLLM]
    GH --> CI[GitHub Actions]
    CI --> PV[非公開プレビュー環境]
    API --> PV
    API --> R2[(R2 / 成果物保管)]
```

| レイヤー | 技術候補 |
|---|---|
| フロントエンド | Next.js / React / TypeScript |
| API | Hono / Cloudflare Workers |
| データベース | Cloudflare D1 |
| 非同期処理 | Cloudflare Queues / Cron Triggers |
| 成果物保管 | R2 |
| 共同開発 | GitHub Organization / GitHub App / Actions |
| コミュニケーション | Discord.js / Web UI |
| AI実行 | Codex App Server等、Docker、ローカルLLM |
| 決済 | Stripe Checkout / Connect / Billing |
| PoC実行環境 | 自宅NAS等の隔離環境 |

技術選定は候補であり、特にAIの長時間実行はWorkers内ではなく専用実行環境に委譲する。

## 12. データモデル案

```mermaid
erDiagram
    USER ||--o{ PROJECT : creates
    USER ||--o{ MEMBERSHIP : joins
    PROJECT ||--o{ MEMBERSHIP : has
    PROJECT ||--o{ BILLING_PERIOD : funds
    PROJECT ||--o{ CONTRIBUTION : records
    USER ||--o{ CONTRIBUTION : makes
    BILLING_PERIOD ||--o{ CONTRIBUTION : groups
    BILLING_PERIOD ||--o{ PAYMENT : charges
    BILLING_PERIOD ||--o{ ALLOCATION : allocates
    USER ||--o{ ALLOCATION : receives
    ALLOCATION ||--o{ TRANSFER : pays
    PAYMENT ||--o{ REFUND : reverses
    USER ||--o{ REFERRAL : refers
    PROJECT ||--o| REFERRAL : attributes
```

決済、配分確定、Transfer、Payoutを別状態として記録する。金額は最小通貨単位の整数で管理し、Webhook署名検証、冪等性キー、再試行、監査ログ、Stripe残高との照合を実装する。案件別の内部台帳は実際の資金分離保管を意味しない。

## 13. セキュリティと不正対策

```mermaid
flowchart LR
    A[案件AのAIコンテナ] --> R1[Repository A]
    B[案件BのAIコンテナ] --> R2[Repository B]
    C[決済管理サービス] --> S[Stripe API]
    A -. アクセス禁止 .-> C
    B -. アクセス禁止 .-> C
    A -. アクセス禁止 .-> R2
    B -. アクセス禁止 .-> R1
```

- 案件単位の権限・実行環境分離、最小権限トークン、秘密情報の隔離。
- 発注者への成果物公開は決済成功確認後。署名付きURL等でアクセスを制御。
- AI生成コード、依存ライブラリ、ライセンス、秘密情報流出の検査。
- 水増しコミット、共謀、評価へのプロンプトインジェクション、紹介不正の検知。
- 決済操作はAIから分離し、高リスク操作は管理者確認を要求。
- 開発者離脱後の権限解除、監査ログ保全、紛争時の証跡確保。

## 14. 法務・決済上の制約

本節は構想段階の整理であり、法的適合性を確定したものではない。

| 論点 | 方針・確認事項 |
|---|---|
| 資金移動業 | 日本のマーケットプレイス・収納代行等の適用除外に該当するか確認。Stripe利用だけでは登録不要とはならない |
| 資金保留 | Transfer前の許容期間をStripeに確認。Manual Payoutsの90日とは区別する |
| エスクロー | Stripeは法律上のエスクロー口座を提供するものではない。資金分離機能の日本対応も要確認 |
| 報酬支払期限 | フリーランス法等の適用と起算日を確認。該当する場合は原則60日以内等の法定期限を優先 |
| 貢献度報酬 | 算定方法・支払期日を事前合意。確定後の不当減額を禁止 |
| 完成保証 | 運営者は開発の完成を保証しない設計。ただし運営自身の過失等の責任は残る |
| 知的財産 | 権利移転・利用許諾、著作者人格権、OSS、AI生成物、秘密保持を契約で整理 |
| 個人情報 | 海外アクセス・第三者提供・AIサービスへの送信を管理 |
| 法人 | 個人でPoC開始。本番Connect審査、契約、責任分離に応じて法人化を検討 |
| 暗号資産 | トラベルルール・取引所のリスク管理・会計等を踏まえペンディング |

### 対応地域

初期は日本を中心とし、発注可能国と報酬受取可能国を別々の許可リストで管理する。EU・EEA、英国、タイは当面対象外とする案。米国・その他の地域も、Stripeの国際Transfer制約および現地法を確認したうえで追加する。海外ユーザーが登録しただけで必ず現地ライセンスが必要になるわけではないが、域外適用は個別判断となる。

```mermaid
flowchart TD
    A[登録・決済・報酬受取要求] --> B[居住国・請求先・Connect登録国を確認]
    B --> C{対象国か}
    C -->|はい| D{決済経路・本人確認が有効か}
    D -->|はい| E[利用許可]
    D -->|いいえ| F[保留・確認]
    C -->|いいえ| G[取引制限]
    F --> H[管理者確認]
    G --> H
```

IP判定は補助とし、対象外地域からの利用が判明した場合は新規取引を停止し、既存債務・返金を適切に処理する。行政からの指摘には対応するが、警告だけで済むとは想定しない。

## 15. 収益モデルと事業展開

主な収益は成立した案件からのプラットフォーム手数料。紹介FeeによってGitHub利用者以外にも顧客獲得を広げる。将来的にはAI実行環境の利用料等も検討できるが、初期の必須機能にはしない。

```mermaid
flowchart LR
    A[紹介者・営業パートナー] --> B[発注者増加]
    B --> C[案件増加]
    C --> D[開発参加者増加]
    D --> E[成果物・実績増加]
    E --> B
    C --> F[運営手数料]
    C --> G[紹介Fee]
    G --> A
```

例として月100件、平均50万円、手数料率10%なら月間取扱高5,000万円、手数料売上500万円となる。これは仮定による計算であり、需要予測や利益予測ではない。

## 16. 開発ステップ

```mermaid
flowchart TD
    A[Phase 1: 案件登録・GitHub自動生成] --> B[Phase 2: 共同AI開発・通知]
    B --> C[Phase 3: Stripeテスト決済・閲覧制御]
    C --> D[Phase 4: 貢献度評価・分配・返金]
    D --> E[Phase 5: 継続課金・紹介コード]
    E --> F[Phase 6: 限定有料ベータ]
    L[Stripe・法務確認] --> F
    F --> G[Phase 7: 対応国拡大]
```

最初は知人や小規模な開発チームを対象に、案件登録から共同開発・納品までの動作を検証する。実資金を扱う前にStripe審査と契約・規制の確認を完了する。PoCでは完成率、参加率、離脱率、貢献度評価への納得度、AI利用コスト、決済失敗率を測定する。

## 17. 未確定事項・リリース前の確認

- Stripe：日本のプラットフォーム残高で受取人未確定の資金を保留できる期間、個人事業主のConnect本番利用、紹介Feeの送金可否、国際Transfer対応国。
- 法務：仲介契約と収納代行の適用除外、報酬発生時点・法定支払期限、完成保証なしの表示、海外展開条件。
- プロダクト：仮押さえ期限時の有効な開発実績の定義、継続課金開始条件、部分返金と紛争解決、納品・権利移転の条件。
- 技術：AI評価の精度と不正耐性、AIサービスの商用利用条件、GitHubプラン費用、隔離実行環境。
- 事業：サービス名の商標・ドメイン、顧客需要、手数料率、紹介Fee率。

## 18. 参考ドキュメント

以下は実装・法務確認時の参照先。今回の文書作成では最新の利用条件を再調査していない。

- [Stripe — Separate Charges and Transfers](https://docs.stripe.com/connect/separate-charges-and-transfers)
- [Stripe — Manual Payouts](https://docs.stripe.com/connect/manual-payouts)
- [Stripe — Funds Segregation](https://docs.stripe.com/connect/funds-segregation)
- [Stripe — Place a hold on a payment method](https://docs.stripe.com/payments/place-a-hold-on-a-payment-method)
- [Stripe — Subscriptions](https://docs.stripe.com/billing/subscriptions/overview)
- [GitHub REST API](https://docs.github.com/en/rest)
- [GitHub Apps](https://docs.github.com/en/apps)
- [Cloudflare Workers](https://developers.cloudflare.com/workers/)
- [金融庁 FinTechサポートデスク](https://www.fsa.go.jp/fintech/)
- [公正取引委員会 — フリーランス法](https://www.jftc.go.jp/fllaw_limited.html)
