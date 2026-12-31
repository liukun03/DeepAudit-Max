# DeepAudit-Max

[简体中文](README.md) | [English](README_EN.md) | **日本語**

[![Version](https://img.shields.io/badge/version-5.0.0-blue.svg)](https://github.com/liukun03/DeepAudit-Max/releases)
[![License](https://img.shields.io/badge/License-AGPL--3.0-blue.svg)](LICENSE)
[![Python](https://img.shields.io/badge/Python-3.11%2B-3776ab.svg)](https://www.python.org/)
[![FastAPI](https://img.shields.io/badge/FastAPI-0.100%2B-009688.svg)](https://fastapi.tiangolo.com/)
[![React](https://img.shields.io/badge/React-18-61dafb.svg)](https://reactjs.org/)

**DeepAudit-Max** は [lintsinghua/DeepAudit](https://github.com/lintsinghua/DeepAudit) の **Max 強化版フォーク**であり、[liukun03/DeepAudit-Max](https://github.com/liukun03/DeepAudit-Max) で管理されています。現在のバージョンは **5.0.0** です。

原プロジェクトには、決定論的コード索引、6 段階マルチエージェント監査、HardGate、Joern/CodeQL、Docker サンドボックス、基本レポート機能がすでにあります。DeepAudit-Max はそれらを再実装せず、**本番運用・マルチユーザー・タスク信頼性・モデルガバナンス・監視・障害調査**の不足部分を強化しています。

> この README では、DeepAudit-Max が原プロジェクトから何を追加・変更・修正したかに焦点を当てます。コードと個別コミットは [commits/master](https://github.com/liukun03/DeepAudit-Max/commits/master/) で確認できます。
>
> アップグレード互換性のため、`deepaudit` パッケージ名、DB 名、Docker イメージリポジトリ名、環境変数プレフィックス、API パスは原プロジェクトのまま維持しています。DeepAudit-Max は本フォークの対外的なプロジェクト名です。

---

## 原プロジェクトとの主な違い

| 項目 | 原プロジェクト | DeepAudit-Max の変更 |
| --- | --- | --- |
| タスク実行 | 主に API プロセス内で実行され、完全なリース・再試行・復旧モデルが不足 | PostgreSQL `task_jobs` キュー + 独立 `worker.py`。優先度、リース更新、再試行バックオフ、正常終了、孤立コンテナ清掃、プロセス間キャンセル |
| タスクモデル | 新旧タスク基盤が併存し、監査・ファイル・即時分析が分散 | `AgentTask` + `task_jobs` に統合し、`agent_audit`・`file_scan`・`instant_analysis` を管理。旧タスク基盤を削除（migration 026） |
| 即時分析 | 単発リクエスト型で、ライフサイクル全体が永続化されない | キュー実行、履歴永続化、queued/running/completed/failed/cancelled、ページング、キャンセル、終了レコード保護、PDF 出力 |
| ファイルスキャン | Agent 全行程または旧スキャン入口に依存 | `analysis_mode=file_scan` を追加。ファイル単位の有界 LLM 分析を、Finding・イベント・レポート・再スキャンと共通化 |
| モデル設定 | ユーザー単位の単一設定が中心 | 複数 `LLMConfigProfile`（非公開/公開）、管理者による公開設定管理、既定設定、モデル検出、エンドポイント許可リスト、推論強度・履歴ポリシー、ロール別モデル上書き |
| ユーザーと権限 | メール登録中心で、承認・工号式ユーザー名・所有権境界が弱い | ユーザー名またはメールログイン、メール任意、工号式ユーザー名、登録切替・承認、パスワード変更強制、初期管理者・リセットコマンド、タスク所有者・可視性チェック |
| 運用可観測性 | 完全な実行監視・統合ログが不足 | 管理者向け Runtime Monitor（キュー、Worker リース、コンテナ、サービス、DB 健全性、推移、コンテナ制御）と Log Center（監査・モデル・サンドボックス・システムログ、検索、出力、保持） |
| レポート | 基本レポートがあり、クライアント/サーバーの責務が混在 | サーバー側で Markdown / JSON / HTML / PDF を統一生成。共通エクスポート設定、非同期レポートジョブ、Finding 翻訳・キャッシュ（中国語レポートの可読性向上）、ファイル名正規化、WeasyPrint 不可時のヘッドレスブラウザ代替 |
| 監査エンジン | 6 段階エンジンと基本 HardGate | HardGate 前のソーススニペットアンカー、Architect スライス分割、SAST 一括トリアージ、タスク横断ベースラインキャッシュ、Token/キャッシュ最適化、Java ルールパック、Joern/CodeQL 修正、VulnGym 評価 |
| UI | 従来型画面で、タスク比較ビューが限定的 | ダッシュボード、プロジェクト、統合タスク一覧、タスク詳細ワークベンチ、監査ルール/プロンプト統合、システム/個人設定、実行監視、ログセンターを再設計 |
| 本番デプロイ | 主に単一バックエンドイメージと GHCR | Alibaba Cloud ACR の `linux/amd64` 5.0.0 イメージ。本番 Compose を `db-migrate`・`backend`・`worker`・`frontend` に分割し、ヘルスチェックとキューモードを追加 |

---

## 追加した機能

### 1. PostgreSQL 永続タスクキューと独立 Worker

実装：`backend/app/worker.py`、`backend/app/services/task_queue.py`、`backend/app/services/task_execution.py`、`backend/app/services/task_lifecycle.py`、`backend/app/models/task_job.py`。

- PostgreSQL をジョブ、リース、試行回数、再試行状態の唯一の情報源として使用；
- `SKIP LOCKED` で取得し、優先度、実行可能時刻、期限切れリース復旧に対応；
- 開発/テスト用 `embedded` と本番用 `queue` を分離。本番 Compose は独立 `worker` を使用；
- 即時分析用の対話枠を予約し、長時間 Agent 監査による枯渇を防止；
- ユーザー/モデル Profile ごとのリソース枠、Worker ハートビート、最大試行回数、再試行バックオフをサポート；
- Redis Pub/Sub でプロセス間キャンセルを通知し、PostgreSQL イベントで再生可能な履歴を保持；
- 終了ジョブ、イベント、チェックポイント、サンドボックスコンテナの保持期間清掃と、クラッシュ時の復旧・チェックポイント再開に対応。

**解決する課題 / 改善点**：長時間タスクで API が詰まる問題、再起動によるタスク消失、単一障害点を防ぎ、同時実行率・復旧性・本番安定性を高めます。

### 2. 統一タスクモデルとファイル単位スキャン

実装：`backend/app/models/agent_task.py`、`backend/app/services/audit_engine/fast_scan.py`、`backend/app/services/task_lifecycle.py`。

- Agent 監査、ファイルスキャン、即時分析を共通ライフサイクルと状態表示へ統合；
- `analysis_mode=file_scan` を追加し、完全なマルチエージェント編成なしでファイル単位の有界 LLM 分析を実行；
- ルールセット、プロンプトテンプレート、対象ファイル、除外パターン、失敗復旧、再スキャンに対応；
- 1 ファイルを 1 監査スライスとして扱い、結果を共通 `AgentFinding`、イベント、統計、レポートへ出力；
- 旧 `audit_tasks` / `audit_issues` 基盤を削除し、バックエンドとフロントエンドを `AgentTask` API に統一；
- タスク一覧で Agent 監査とファイルスキャンの種別、状態、品質スコア、重大度、作成日時を比較可能。

**解決する課題 / 改善点**：新旧タスク基盤の重複、状態モデルの不統一、小変更にも重い Agent 全行程を走らせるコストを解消し、ファイルスキャンを高速・低コストにします。

### 3. 即時分析のキュー・履歴・出力

実装：`backend/app/services/instant_analysis.py`、`backend/app/api/v1/endpoints/scan.py`、`frontend/src/pages/InstantAnalysis.tsx`。

- 単発リクエストからキュー実行へ変更し、状態を DB に永続化；
- `queued → analyzing → completed / failed / cancelled` のライフサイクルに対応；
- 全体/自分の履歴、ページング、検索、キャンセル、終了レコード削除、一括清掃を提供；
- queued/running レコードの削除を禁止し、削除前に確認ダイアログを表示；
- 投入時にモデル Profile を固定し、実行中の設定変更を防止；
- 同一ユーザー + モデル Profile の同時実行枠を共有し、無限並列化を防止；
- サーバー側 PDF レポート出力を追加。

**解決する課題 / 改善点**：即時分析のタイムアウト、結果消失、状態追跡不能、キャンセル不能を解消し、キュー実行・履歴・復旧・出力を可能にします。

### 4. 複数モデル Profile とモデルガバナンス

実装：`backend/app/models/llm_config.py`、`backend/app/services/llm/config_profiles.py`、`backend/app/services/llm/model_discovery.py`、`backend/app/services/llm/reasoning_policy.py`。

- 複数の LLM 設定 Profile を保存し、個人設定と管理者が作成する公開設定を分離；
- 一般ユーザーは自分の設定のみ管理でき、公開設定は管理者のみ作成・変更可能；
- 既定 Profile、モデル検出、モデル選択、接続テスト、Agent ロール別モデル上書きを追加；
- 編集可能なモデルエンドポイント許可リストと、構造化された接続診断を追加；
- OpenAI 互換 URL の `/v1` 欠落・重複を正規化し、Ollama は OpenAI 互換 API を使用；
- `auto / keep / drop / recent` の推論履歴ポリシーで、不要な `reasoning_content` による Token 消費とキャッシュ無効化を削減；
- USD 使用量から人民元コストを推定し、プロバイダー別の費用フィールドにも対応。

**解決する課題 / 改善点**：複数モデル切替の混乱、公開/非公開設定の境界不明、エンドポイント設定エラーの調査困難を解消し、モデル導入と保守の負担を下げます。

### 5. アカウント、登録承認、マルチユーザー権限

実装：`backend/app/api/v1/endpoints/auth.py`、`backend/app/api/v1/endpoints/users.py`、`backend/app/services/system_settings.py`。

- ユーザー名（工号）またはメールでログイン可能。メールは必須ではなくなる；
- 管理者が公開登録の有無と承認要否を設定可能；
- ユーザー承認、有効化/無効化、最後の管理者保護を追加；
- 初回管理者ブートストラップと `reset-admin-password` CLI を追加；
- パスワード変更強制、Token バージョンによる旧セッション失効、ログイン制限、認証監査ログを追加；
- タスク可視性、プロジェクト作成者検索、メンバー検索、公開モデル設定権限を修正；
- 管理者はユーザー、ロール、承認状態、最近のアクティビティを確認でき、ユーザーは個人 Git 認証情報と SSH キーを管理可能。

**解決する課題 / 改善点**：チーム利用で問題となる登録の無制御、アカウント引継ぎ、パスワード再設定、権限越境を防ぎ、複数ユーザー運用の安全性と監査性を高めます。

### 6. Runtime Monitor、Log Center、システム設定

実装：`backend/app/services/runtime_monitor.py`、`backend/app/services/log_center.py`、`backend/app/services/log_retention.py`、`backend/app/services/system_settings.py`、`backend/app/api/v1/endpoints/runtime.py`、`backend/app/api/v1/endpoints/logs.py`。

- **Runtime Monitor**：エンジンバージョン、対応モード、Docker サービス/サンドボックス、キュー深度、Worker リース、実行中タスク、DB 健全性、リソース指標、性能推移を表示。管理者は管理対象コンテナの起動・停止・再起動が可能；
- **Log Center**：操作、認証、タスク、モデル呼び出し、サンドボックス、システム、セキュリティログを統合。カテゴリ/レベル/ユーザー/モジュール/日時/キーワード検索、ページング、CSV/JSON 出力；
- **ログ保護と保持**：API Key、Token、パスワードをマスクし、ログ保持期間、タスクログ清掃、書き込みサーキットブレーカーに対応；
- **システム設定**：モデルと翻訳、分析とエンジン、実行とリソース、アクセス制御、キュー同時実行、サンドボックス上限、ログ保持、登録方針を DB に永続化；
- **個人設定とシステム設定の分離**：個人モデル、分析設定、Git、SSH、個人データを管理者設定と分離。

**解決する課題 / 改善点**：タスク停止、コンテナ異常、モデル呼び出し失敗のたびにサーバーへ入ってログ調査する負担を減らし、障害調査時間を短縮します。

### 7. サーバー側レポート、Finding 翻訳、レポート可読性

実装：`backend/app/services/report_jobs.py`、`backend/app/services/report_generator.py`、`backend/app/services/audit_engine/reports.py`、`backend/app/services/audit_engine/report_html.py`、`backend/app/services/finding_translation.py`、`frontend/src/pages/AgentAudit/components/ReportExportDialog.tsx`。

- サーバー側で Markdown、JSON、HTML、PDF を統一生成し、フロントエンドと共通フィールド・設定を利用；
- コードスニペット、修正提案、メタデータ、コンパクトモードの出力設定に対応；
- `AgentReportJob` で queued/translating/generating/completed を管理し、状態照会とダウンロードが可能；
- **Finding ワンクリック翻訳**：タスク詳細の各 Finding に「中国語へ翻訳」ボタンを用意します。タイトル、説明、攻撃前提、証拠説明、反証、PoC 手順、修正提案を翻訳し、ソースコード、パス、識別子、CWE/OWASP/CVE 番号は変更しません；
- **レポート可読性の向上**：翻訳が有効な場合、出力前に未翻訳の Finding を一括翻訳します。レポートは脆弱性の原因、証拠チェーン、修正提案を読みやすい中国語で表示しつつ、元のコード位置、構造化証拠、最小修正 diff を保持します。翻訳結果はソースのハッシュ単位でキャッシュされ、内容変更時のみ再生成されます；
- **翻訳ガバナンス**：管理者はシステム設定で Finding 翻訳の有効/無効と翻訳モデル Profile を指定できます。既存の翻訳は出力時に再利用され、重複モデル呼び出しを防ぎます；
- HTML レポートで Finding テキストをエスケープし、ファイル名を正規化；
- ファイルスキャン専用レポートと再スキャンライフサイクルを追加；
- WeasyPrint のシステムライブラリがない場合は、ヘッドレス Chrome/Chromium による PDF 生成へフォールバック。

**解決する課題 / 改善点**：英語 Finding の読みにくさ、レポート形式の不統一、長時間出力のブロック、重複翻訳による無駄なモデル呼び出しを解消し、中国語チームのレビュー・納品・再現を速くします。

### 8. 監査エンジンと評価の強化

実装：`backend/app/services/audit_engine/`、`backend/eval/vulngym.py`、`backend/app/services/audit_engine/blackboard/hard_gate.py`。

- **HardGate ソーススニペットアンカー**：語彙検証前に、正規化行の完全一致 → 字句 Token 部分列 → 現在スライス内の一意なクロスファイル一致の順で参照箇所を探索。一意一致のみ自動補正し、複数候補は `ambiguous` として保持；
- **スライスとトリアージ**：Architect の大きなスライスを分割し、入口点とシグナル所有権を維持。SAST シグナルを誤検知/重複/スキップで一括トリアージ可能；
- **キャッシュと効率**：プロジェクト + ソース指紋 + ルール/イメージ/オプション単位のタスク横断ベースラインキャッシュ。ルールパック更新時に無効化し、不要な推論履歴再生を削減；
- **標準エンジン最適化**：Token 配分、予算保護、LSP/SAST 統合、ファイル除外、検出戦略を改善；
- **Java ルールパック**：MyBatis、Fastjson、Spring、Shiro、Log4j、XStream、Velocity など 19 件の Semgrep ルールを追加；
- **Joern / CodeQL 安定化**：Joern 4.0.721、結果マーカー間の非 JSON 診断無視、JNI 用実行可能 tmpfs。CodeQL のリソースと権限を修正。OSV アドバイザリの曖昧さを解消；
- **VulnGym 評価**：repo/commit 固定スナップショットに対し、`standard`・`deep_joern`・`deep_codeql` を評価するハーネスとテストを追加。

**解決する課題 / 改善点**：モデルの幻覚とソース行番号のずれを抑え、スライスカバレッジ、トリアージ効率、検出結果の信頼性を高め、無駄な Token 消費を減らします。

### 9. サンドボックスツールチェーンとデプロイ

実装：`docker/sandbox/`、`docker-compose.prod.yml`、`docker-compose.prod.cn.yml`、`docs/DEPLOYMENT.md`。

- ベースサンドボックスに OpenGrep、PHP/C/C++ 対応、更新版 Gitleaks/OSV-Scanner、Python Web/セキュリティ依存を追加；
- 言語とエンジンモードにより `base`、`jvm-go`、`native`、`deep` イメージをルーティング。Deep には任意で CodeQL を追加可能；
- Joern 4.0.721、プロキシ経由ダウンロード、マルチプラットフォームビルド、オフライン検証をサポート；
- Alibaba Cloud ACR に `linux/amd64` の backend、frontend、sandbox、jvm-go、native、deep イメージを公開；
- 本番 Compose にマイグレーション、Worker、ヘルスチェック、Docker ソケット、管理コンテナラベルを追加。

**解決する課題 / 改善点**：言語ツール不足、イメージ取得の手間、深層エンジンの環境差、分散したデプロイ手順を解消し、スキャンカバレッジとデプロイ成功率を高めます。

### 10. Web UI とワークベンチの再設計

- 折りたたみ可能な統一サイドバー、モバイルドロワー、中国語/英語切替、ライト/ダーク/システムテーマ；
- ダッシュボード、プロジェクトカード、複数タブのプロジェクト詳細、統合タスク一覧、ルール/プロンプト統合画面を再設計；
- タスク詳細ワークベンチを再設計し、リアルタイム/履歴トレース、実行ツリー、監査スライス、Finding 証拠チェーン、攻撃面/共有ブラックボード、SAST プール、Token/コスト統計を表示；
- 管理者向け実行監視、ログセンター、システム設定、個人設定を追加；
- レポート出力ダイアログ、状態カード、フィルター、モバイルレスポンシブ表示を追加。

**解決する課題 / 改善点**：タスク状態の比較しにくさ、監査過程の不透明さ、設定入口の分散、モバイル利用の不便を解消し、導入と日常操作の負担を下げます。

---

## 解決した問題

### タスクとキュー

- Worker インスタンス ID と実行 ID の 32 ビット保存リスクを修正し、64 ビット化；
- タスク削除後に `agent_task_runs` やコンテキスト artifact が残る問題を修正；
- queued/running の即時分析レコードが誤って削除される問題を修正；
- DB リフレッシュ中のキャンセル処理を修正；
- タスク可視性、プロジェクト作成者検索、タスク一覧検索、タスク所有権チェックを修正；
- 旧タスク API と新 `AgentTask` の状態分岐を解消。

### 認証、権限、プロジェクト

- ブラウザの自動入力フォームが送信できない問題を修正；
- パスワードリセット後に旧セッションが残る問題を Token バージョンで修正；
- 公開モデル設定を管理者のみに制限；
- 他ユーザーのプロジェクト/タスクへの不正アクセス、削除、即時分析履歴境界を修正；
- 空メール、ユーザー名ログイン、承認状態、初期管理者の境界条件を修正；
- GitHub API のレート制限時に Git transport へフォールバック。

### アーカイブ、アップロード、デプロイ

- ZIP 展開時にシンボリックリンク、デバイスファイル、特殊エントリを無視；
- ZIP のエントリ数、単一ファイルサイズ、展開後合計サイズ、圧縮率上限を追加；
- ZIP プレビュー、アップロードパス、シェルスクリプトの CRLF/LF、静的リソース権限を強化；
- 本番のマイグレーション順序、ヘルスチェック、Worker 起動、コンテナ権限を修正。

### モデルと API

- OpenAI 互換エンドポイントの `/v1` 欠落・重複を修正；
- Ollama を OpenAI 互換アダプター経由で正しく呼び出すよう修正；
- 構造化されたエンドポイント診断と公開モデル設定の権限を追加；
- API エラー、バックエンド到達不能、重複するエラー再読み込み操作を改善；
- 推論履歴の再生による Token 消費と Prompt キャッシュ無効化を削減。

### 監査エンジン、サンドボックス、深層エンジン

- モデル生成のソーススニペット行番号ずれを HardGate 前のアンカー処理で修正；
- 過大な Architect スライスを分割し、入口点所有権を維持；
- SAST 一括トリアージ、カスタムルール既定値、ルールスナップショット認可を修正；
- Java ルールパック更新時にベースラインキャッシュが無効化されない問題を修正；
- Joern の非 JSON 診断、JNI の実行可能 tmpfs 問題を修正；
- CodeQL のリソース不足とクエリパック権限を修正；
- OSV の複数アドバイザリ関連付けと回帰フィクスチャを修正。

### レポートと UI

- Finding 翻訳と出力前の一括翻訳を追加し、英語の脆弱性説明・証拠・修正提案を中国語チームが読みやすくし、重複翻訳の無駄を削減してレポート可読性を高めました；
- WeasyPrint のシステムライブラリ不足時に PDF 出力が失敗する問題を修正し、ヘッドレスブラウザへフォールバック；
- レポート形式、出力フィールド、言語、ファイル名、Finding 翻訳キャッシュを統一；
- 初回のタスク詳細、エラーページ、ログイン自動入力、モバイル表示、重複描画を修正；
- ライト/ダークのコントラスト、グラフ切れ、ログスクロール、大容量テキスト描画を修正。

---

## 主要コミット一覧

| 変更 | 主要コミット |
| --- | --- |
| キューモード Worker、ライフサイクル、ファイルスキャン | [`d073f08`](https://github.com/liukun03/DeepAudit-Max/commit/d073f08) |
| 即時分析のキューと永続化 | [`bf56da2`](https://github.com/liukun03/DeepAudit-Max/commit/bf56da2) |
| 複数 LLM 設定 Profile | [`d92c6d4`](https://github.com/liukun03/DeepAudit-Max/commit/d92c6d4) |
| 既定モデル、モデル検出、履歴範囲 | [`e1f4506`](https://github.com/liukun03/DeepAudit-Max/commit/e1f4506) |
| 登録承認と工号式ユーザー名 | [`b8e74c0`](https://github.com/liukun03/DeepAudit-Max/commit/b8e74c0) |
| 統合ログセンターと保持期間 | [`4c1c6ce`](https://github.com/liukun03/DeepAudit-Max/commit/4c1c6ce) |
| Runtime Monitor とコンテナ制御 | [`8ef4dcd`](https://github.com/liukun03/DeepAudit-Max/commit/8ef4dcd) |
| サーバー側レポートと非同期出力 | [`45f9455`](https://github.com/liukun03/DeepAudit-Max/commit/45f9455) [`3471b48`](https://github.com/liukun03/DeepAudit-Max/commit/3471b48) |
| 標準エンジンの Token/効率最適化とキャッシュ | [`1ee0e61`](https://github.com/liukun03/DeepAudit-Max/commit/1ee0e61) |
| Architect スライス分割とトリアージ診断 | [`7b7197b`](https://github.com/liukun03/DeepAudit-Max/commit/7b7197b) |
| HardGate ソーススニペットアンカー | [`8b02b1d`](https://github.com/liukun03/DeepAudit-Max/commit/8b02b1d) |
| Java セキュリティルールパック | [`6a10b22`](https://github.com/liukun03/DeepAudit-Max/commit/6a10b22) |
| VulnGym 評価ハーネス | [`cb8de22`](https://github.com/liukun03/DeepAudit-Max/commit/cb8de22) |
| ACR イメージ、ブランド統一、ライトモード UI 画像 | [`8bf5d20`](https://github.com/liukun03/DeepAudit-Max/commit/8bf5d20) [`fdb2cee`](https://github.com/liukun03/DeepAudit-Max/commit/fdb2cee) |

完全な履歴は [commits/master](https://github.com/liukun03/DeepAudit-Max/commits/master/) を参照してください。

---

## UI の違い（ライトモード）

> 以下のスクリーンショットは、ローカルのデモデータで現在のシステムを実行し、ライトモードで撮影したものです。

### 概要とプロジェクト

<table>
<tr>
<td width="50%" valign="top">
<img src="docs/assets/README-show/dashboard.png" alt="DeepAudit-Max ダッシュボード" width="100%"><br>
<b>スマートダッシュボード</b><br>
プロジェクト、タスク、リスク、品質スコア、推移、リスク分布、プロジェクト概要、クイック操作を一画面に表示。
</td>
<td width="50%" valign="top">
<img src="docs/assets/README-show/agent-tasks.png" alt="DeepAudit-Max 統合タスク一覧" width="100%"><br>
<b>統合タスク一覧</b><br>
Agent 監査とファイルスキャンを状態、品質スコア、重大度、作成日時で比較。
</td>
</tr>
<tr>
<td valign="top">
<img src="docs/assets/README-show/projects.png" alt="DeepAudit-Max プロジェクト管理" width="100%"><br>
<b>プロジェクトワークスペース</b><br>
件数概要、取得元フィルター、検索、カード/リスト表示、プロジェクト指標。
</td>
<td valign="top">
<img src="docs/assets/README-show/project-detail.png" alt="DeepAudit-Max プロジェクト詳細" width="100%"><br>
<b>プロジェクト詳細</b><br>
概要、監査タスク、問題管理、レポート、メンバー、アクティビティ、設定。
</td>
</tr>
<tr>
<td valign="top">
<img src="docs/assets/README-show/agent-audit.png" alt="DeepAudit-Max Agent 監査入口" width="100%"><br>
<b>Agent 監査エントリー</b><br>
ターミナル風エントリー、システム状態、対話コマンド、監査履歴。
</td>
<td valign="top">
<img src="docs/assets/README-show/instant-analysis.png" alt="DeepAudit-Max 即時分析" width="100%"><br>
<b>即時分析</b><br>
コード/ファイル入力、モデル設定、キュー状態、永続化された履歴。
</td>
</tr>
</table>

### タスク詳細ワークベンチ

<table>
<tr>
<td width="50%" valign="top">
<img src="docs/assets/README-show/audit-trace.png" alt="DeepAudit-Max リアルタイム監査ストリーム" width="100%"><br>
<b>リアルタイム実行ストリーム</b><br>
ライブ/履歴再生、Agent フィルター、実行ツリー、スライス、Token と時間統計。
</td>
<td width="50%" valign="top">
<img src="docs/assets/README-show/audit-findings.png" alt="DeepAudit-Max 検出事項と証拠チェーン" width="100%"><br>
<b>検出事項と証拠</b><br>
重大度、CWE、ファイル/行、PoC 状態、手動トリアージ、各 Finding の「中国語へ翻訳」操作。自然言語項目を翻訳しつつソース識別子を保持し、中国語レポートの可読性を高めます。
</td>
</tr>
<tr>
<td valign="top">
<img src="docs/assets/README-show/audit-surface.png" alt="DeepAudit-Max 攻撃面と共有ブラックボード" width="100%"><br>
<b>攻撃面とブラックボード</b><br>
入口点、防御策、解析警告、リポジトリ統計、関数サマリー。
</td>
<td valign="top">
<img src="docs/assets/README-show/audit-sast.png" alt="DeepAudit-Max SAST シグナルプール" width="100%"><br>
<b>SAST シグナルプール</b><br>
ツール別グループ、処置状態フィルター、重大度、元のルール位置。
</td>
</tr>
<tr>
<td valign="top">
<img src="docs/assets/README-show/audit-report.png" alt="DeepAudit-Max レポート出力" width="100%"><br>
<b>レポート出力</b><br>
Markdown、JSON、HTML、PDF、言語切替、プレビュー、非同期出力。
</td>
<td valign="top" align="center">
<img src="docs/assets/README-show/mobile-audit-trace.png" alt="DeepAudit-Max モバイル版タスク詳細" width="44%"><br>
<b>モバイル版タスク詳細</b><br>
ドロワー、操作ボタンの折り返し、メイン領域と実行ツリーの縦積み。
</td>
</tr>
</table>

### 管理と設定

<table>
<tr>
<td width="50%" valign="top">
<img src="docs/assets/README-show/audit-config.png" alt="DeepAudit-Max 監査ルールとプロンプト" width="100%"><br>
<b>監査ルールとプロンプト</b><br>
ルールセットとプロンプトテンプレートを 1 ページの 2 タブに統合。
</td>
<td width="50%" valign="top">
<img src="docs/assets/README-show/audit-prompts.png" alt="DeepAudit-Max プロンプトテンプレート" width="100%"><br>
<b>プロンプトテンプレート</b><br>
有効スイッチ、既定指定、表示、テスト、コピー、新規作成。
</td>
</tr>
<tr>
<td valign="top">
<img src="docs/assets/README-show/runtime-monitor.png" alt="DeepAudit-Max 実行監視" width="100%"><br>
<b>Runtime Monitor</b><br>
キュー、Worker、コンテナ、サービス、DB 健全性、リソース推移。
</td>
<td valign="top">
<img src="docs/assets/README-show/log-center.png" alt="DeepAudit-Max ログセンター" width="100%"><br>
<b>ログセンター</b><br>
認証、タスク、モデル、サンドボックス、システム、セキュリティログの検索と出力。
</td>
</tr>
<tr>
<td valign="top">
<img src="docs/assets/README-show/system-settings.png" alt="DeepAudit-Max システム設定" width="100%"><br>
<b>システム設定</b><br>
モデルと翻訳、分析とエンジン、実行とリソース、アクセス制御。
</td>
<td valign="top">
<img src="docs/assets/README-show/personal-settings.png" alt="DeepAudit-Max 個人設定" width="100%"><br>
<b>個人設定</b><br>
個人モデル、分析設定、Git 認証情報、SSH キー、個人データ。
</td>
</tr>
</table>

---

## クイックスタート

> 既定のデプロイには Docker と Docker Compose だけで十分です。最短手順は [デプロイガイド](docs/DEPLOYMENT.md)、ソースビルド、言語別サンドボックス、リバースプロキシ、バックアップ、アップグレードは [高度なデプロイと運用](docs/DEPLOYMENT_ADVANCED.md) を参照してください。

### 3 ステップで起動

```bash
curl -fsSL https://raw.githubusercontent.com/liukun03/DeepAudit-Max/master/docker-compose.prod.yml -o docker-compose.prod.yml
umask 077
printf 'SECRET_KEY=%s\n' "$(openssl rand -hex 32)" > .env
docker compose -f docker-compose.prod.yml up -d
```

`http://localhost:3000` を開き、既定の管理者 `admin / Admin@12345678` でログインします。初回ログイン後にすぐパスワードを変更してください。モデル設定はログイン後の画面から行えます。

```bash
# サービス状態とログを確認
docker compose -f docker-compose.prod.yml ps
docker compose -f docker-compose.prod.yml logs -f backend worker
```

本番では独自の管理者、固定の `SECRET_KEY`、公開登録の無効化を設定してください。詳細は [デプロイガイド](docs/DEPLOYMENT.md) を参照してください。

---

## コード構造と実装入口

<img src="docs/assets/README-show/architecture.svg" alt="DeepAudit-Max コア監査エンジン構成" width="100%">

*共通基盤：原プロジェクトの決定論的索引、6 段階監査、HardGate、SAST、サンドボックス構成。DeepAudit-Max はその外側に永続キュー、独立 Worker、監視、ガバナンスを追加します。*

| パス | 役割 |
| --- | --- |
| `backend/app/worker.py` | 独立 Worker、スロット、リース、ハートビート、清掃 |
| `backend/app/services/task_queue.py` | PostgreSQL キュー、優先度、リース、リソース枠 |
| `backend/app/services/task_execution.py` | Agent 監査、ファイルスキャン、即時分析の実行 |
| `backend/app/services/task_lifecycle.py` | 共通作成、状態、再試行、削除、再開 |
| `backend/app/services/audit_engine/fast_scan.py` | ファイル単位高速スキャン |
| `backend/app/services/instant_analysis.py` | 即時分析キューと履歴 |
| `backend/app/models/llm_config.py` | 複数 LLM 設定 Profile |
| `backend/app/services/runtime_monitor.py` | 実行監視、キュー、コンテナ制御 |
| `backend/app/services/log_center.py` | 統合ログ、マスク、出力 |
| `backend/app/services/report_jobs.py` | 非同期レポート生成と翻訳 |
| `backend/app/services/audit_engine/blackboard/hard_gate.py` | ソースアンカーと HardGate |
| `backend/eval/vulngym.py` | VulnGym エンジン評価 |
| `frontend/src/pages/AgentAudit/` | タスク詳細ワークベンチ |
| `frontend/src/pages/AgentTasks.tsx` | 統合タスク一覧 |
| `frontend/src/pages/RuntimeMonitor.tsx`、`frontend/src/pages/LogCenter.tsx` | 管理者向け監視画面 |
| `docs/ARCHITECTURE.md`、`docs/ANALYSIS_ENGINE_OVERVIEW.md` | 構成とエンジン説明 |

---

## テストと検証

```bash
# バックエンド
cd backend
uv run pytest tests/audit_engine/ tests/test_security_regressions.py -q

# フロントエンド
cd frontend
pnpm test
pnpm type-check
pnpm build
```

キュー、Worker、即時分析、レポート、翻訳、アーカイブ、LLM Profile、実行監視、ログセンター、ソースアンカー、Java ルールパックのバックエンドテストと、OpenAPI 型生成テストも含まれています。

---

## ライセンスと謝辞

DeepAudit-Max は [lintsinghua/DeepAudit](https://github.com/lintsinghua/DeepAudit) をベースに開発されています。原プロジェクトの構成、基本機能、コミュニティ貢献は原作者と貢献者に帰属します。本フォークの追加機能、修正、ドキュメントは [AGPL-3.0](LICENSE) ライセンスに従います。

本プロジェクトは合法的なセキュリティ研究、コード監査、許可されたテストにのみ使用し、原プロジェクトのライセンス、免責事項、セキュリティ開示方針を遵守してください。
