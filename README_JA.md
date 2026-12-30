# DeepAudit（二次開発・機能強化版）

[简体中文](README.md) | [English](README_EN.md) | **日本語**

[![Version](https://img.shields.io/badge/version-5.0.0-blue.svg)](https://github.com/liukun03/DeepAudit/releases)
[![License](https://img.shields.io/badge/License-AGPL--3.0-blue.svg)](LICENSE)
[![Python](https://img.shields.io/badge/Python-3.11%2B-3776ab.svg)](https://www.python.org/)
[![FastAPI](https://img.shields.io/badge/FastAPI-0.100%2B-009688.svg)](https://fastapi.tiangolo.com/)
[![React](https://img.shields.io/badge/React-18-61dafb.svg)](https://reactjs.org/)

本リポジトリは [lintsinghua/DeepAudit](https://github.com/lintsinghua/DeepAudit) の二次開発版であり、現在は [liukun03/DeepAudit](https://github.com/liukun03/DeepAudit) で管理されています。原プロジェクトの決定論的コード解析、6 段階マルチエージェント監査、HardGate 検証、Docker サンドボックスによる検証を維持しつつ、タスクスケジューリング、ファイル単位スキャン、モデル管理、マルチユーザー権限、実行監視、監査ログ、レポート出力、監査エンジンの信頼性を重点的に強化しています。現在のバージョンは **5.0.0** です。

> 原プロジェクトのアーキテクチャ、基本機能、コミュニティへの貢献は原作者および貢献者に帰属します。本リポジトリは **AGPL-3.0** を継続して採用しています。本 README では、本フォークで追加・強化・修正した内容のみを説明します。

---

## 目次

- [プロジェクトの位置付け](#プロジェクトの位置付け)
- [Web UI とタスク詳細の改善](#web-ui-とタスク詳細の改善)
- [本フォークで追加した機能](#本フォークで追加した機能)
- [強化した機能](#強化した機能)
- [修正した不具合](#修正した不具合)
- [システム構成](#システム構成)
- [クイックスタート](#クイックスタート)
- [主要な設定](#主要な設定)
- [テストと検証](#テストと検証)
- [アップグレード時の注意](#アップグレード時の注意)
- [ドキュメント](#ドキュメント)
- [ライセンスと謝辞](#ライセンスと謝辞)

---

## プロジェクトの位置付け

DeepAudit は Git リポジトリおよび ZIP プロジェクト向けの AI セキュリティ監査プラットフォームです。

- Tree-sitter、SQLite FTS5、コールグラフ、オンデマンド LSP、オフライン SAST による決定論的コード索引を構築します。
- `Baseline → Architect → Parallel Hunt → Critic → Verifier → Report` の 6 段階マルチエージェント監査を実行します。
- `standard`、`deep_joern`、`deep_codeql` の 3 種類の監査エンジンをサポートします。
- 隔離された Docker サンドボックスで SAST や検証スクリプトを実行します。
- エージェントによる詳細監査、ファイル単位の軽量スキャン、即時コード分析を提供します。
- Markdown、JSON、HTML、PDF 形式のレポートをサーバー側で生成します。

本フォークは、本番運用で必要となる信頼性の高いタスクキューと復旧、複数ユーザー向けのモデル・権限分離、実行監視とトラブルシューティング、レポートとログの保存、深層エンジンの安定化、そしてモデルが生成した根拠の行番号ずれを自動補正する機能を追加しています。

---

## Web UI とタスク詳細の改善

> 以下のスクリーンショットはすべて、本リポジトリの **DEEPAUDIT v5.0.0** の実際の画面を **ライトモード** で撮影したものです（ローカルのデモデータ）。デザインモックではありません。UI は中国語/英語切替、ライト/ダーク/システムテーマ、デスクトップの折りたたみサイドバー、モバイル用ドロワーに対応しています。

### 全体概要、プロジェクト、タスク入口

<table>
<tr>
<td width="50%" valign="top">
<img src="docs/assets/README-show/dashboard.png" alt="DEEPAUDIT ダッシュボード" width="100%"><br>
<b>スマートダッシュボード</b><br>
プロジェクト数、監査タスク、未処理リスク、平均品質スコアを上部に集約し、コード品質推移、リスク重大度分布、プロジェクトリスク概要、クイック操作、システム状態を一画面で確認できます。
</td>
<td width="50%" valign="top">
<img src="docs/assets/README-show/agent-tasks.png" alt="DEEPAUDIT 統合タスク一覧" width="100%"><br>
<b>統合タスク一覧</b><br>
Agent 詳細監査とファイル単位の高速スキャンを 1 つの一覧に統合しました。タスク/プロジェクト検索と「すべて/実行中/完了/失敗」フィルタを備え、作成者、タスク種別、状態、品質/進捗、重大度別件数、作成日時を横断比較できます。
</td>
</tr>
<tr>
<td valign="top">
<img src="docs/assets/README-show/projects.png" alt="DEEPAUDIT プロジェクト管理" width="100%"><br>
<b>プロジェクトワークスペース</b><br>
リポジトリと ZIP プロジェクトの件数を上部に表示し、すべて/自分のプロジェクト、取得元フィルタ、検索、カード/リスト表示切替に対応します。カードには所有者、言語/状態タグ、タスク数、検出事項数、平均品質スコア、作成日時、取得元、監査開始ボタンを表示します。
</td>
<td valign="top">
<img src="docs/assets/README-show/project-detail.png" alt="DEEPAUDIT プロジェクト詳細" width="100%"><br>
<b>タブ式プロジェクト詳細</b><br>
監査タスク数、完了数、検出事項数、平均品質スコアを上部に集約し、概要、監査タスク、問題管理、レポート管理の 4 タブを提供します。最近のアクティビティ、メンバー、プロジェクト設定、ZIP/Git 情報、監査開始操作も同じ画面にまとめています。
</td>
</tr>
<tr>
<td valign="top">
<img src="docs/assets/README-show/agent-audit.png" alt="DEEPAUDIT Agent 監査入口" width="100%"><br>
<b>Agent 監査エントリー</b><br>
v5.0.0 のターミナル風ホーム画面です。システムバージョン、6 段階エンジン状態、対話型コマンドを表示しつつ、Agent 監査の新規作成と過去の監査一覧への入口を明確に提供します。
</td>
<td valign="top">
<img src="docs/assets/README-show/instant-analysis.png" alt="DEEPAUDIT 即時分析" width="100%"><br>
<b>即時分析ワークベンチ</b><br>
左右 2 ペイン構成です。左側で言語、プロンプトテンプレート、モデル設定を選び、コード貼り付けまたはファイルアップロードを実行します。右側で全体/自分の履歴、キュー状態、実行状態、分析結果、レポート、終了済みレコードの保護された削除を確認できます。
</td>
</tr>
</table>

### タスク詳細ワークベンチ

<table>
<tr>
<td width="50%" valign="top">
<img src="docs/assets/README-show/audit-trace.png" alt="DEEPAUDIT タスク詳細のリアルタイム実行ストリーム" width="100%"><br>
<b>リアルタイム実行ストリームと履歴再生</b><br>
思考、ツール呼び出し、Agent 出力、検証、情報などの種別ごとに色分けし、タイムスタンプを表示します。履歴再生、イベント総数、Agent フィルタ、自動スクロール、実行ログ出力を備え、右側では実行ツリーと監査スライスを切り替えられます。
</td>
<td width="50%" valign="top">
<img src="docs/assets/README-show/audit-findings.png" alt="DEEPAUDIT 検出事項と証拠チェーン" width="100%"><br>
<b>検出事項と証拠チェーン</b><br>
検証済み、静的確認済み、保留、Critic による却下件数を上部に表示し、重大度、脆弱性種別、処置状態、キーワードで絞り込めます。各 Finding は CWE、ファイル/行、PoC 復現状態、証拠チェーン、修正提案、最小修正 diff、翻訳、手動トリアージを展開できます。
</td>
</tr>
<tr>
<td valign="top">
<img src="docs/assets/README-show/audit-surface.png" alt="DEEPAUDIT 攻撃面と共有ブラックボード" width="100%"><br>
<b>攻撃面と共有ブラックボード</b><br>
言語分布、エントリーポイント数、防御策数、解析警告、リポジトリ統計、グローバル防御策、関数サマリーを表示し、Architect とマルチエージェント共有コンテキストの内容をレビュー担当者へ可視化します。
</td>
<td valign="top">
<img src="docs/assets/README-show/audit-sast.png" alt="DEEPAUDIT SAST シグナルプール" width="100%"><br>
<b>SAST シグナルプール</b><br>
OpenGrep/Semgrep、OSV-Scanner、Bandit などのツール別に静的解析アラートをグループ化し、ツールと処置状態で絞り込めます。重大度、ルール ID、説明、ファイル/行、手動確認/重複/誤検知の状態を表示します。
</td>
</tr>
<tr>
<td valign="top">
<img src="docs/assets/README-show/audit-report.png" alt="DEEPAUDIT レポート出力" width="100%"><br>
<b>複数形式のレポート出力</b><br>
検出事項総数、高リスク件数、検証済み件数、品質スコアを集約し、Markdown、JSON、HTML、PDF の切替、中国語/英語レポート言語、出力オプション、プレビュー、検索、コピー、ダウンロードに対応します。
</td>
<td valign="top" align="center">
<img src="docs/assets/README-show/mobile-audit-trace.png" alt="DEEPAUDIT モバイル版タスク詳細" width="44%"><br>
<b>モバイルレスポンシブ対応</b><br>
狭い画面ではサイドバーがドロワーに変わり、状態と操作ボタンが折り返されます。右側の実行ツリーはメインワークベンチの下へ移動し、ログ、フィルタ、証拠ビューをスマートフォン幅でも操作できます。
</td>
</tr>
</table>

### 設定、監視、運用 UI

<table>
<tr>
<td width="50%" valign="top">
<img src="docs/assets/README-show/audit-config.png" alt="DEEPAUDIT 監査ルールとプロンプト" width="100%"><br>
<b>監査ルールとプロンプトの統合画面</b><br>
監査ルールセットとプロンプトテンプレートを 1 ページの 2 タブに統合しました。ルールセットはシステム/カスタム区分、言語、ルール種別、有効件数、デフォルト指定、インポート、新規作成、エクスポートを表示します。
</td>
<td width="50%" valign="top">
<img src="docs/assets/README-show/audit-prompts.png" alt="DEEPAUDIT プロンプトテンプレート管理" width="100%"><br>
<b>プロンプトテンプレート管理</b><br>
カード上で用途説明、システム/カスタムラベル、有効スイッチ、プロンプト概要を確認し、表示、テスト、コピー、デフォルト設定、新規作成、無効化を直接実行できます。
</td>
</tr>
<tr>
<td valign="top">
<img src="docs/assets/README-show/runtime-monitor.png" alt="DEEPAUDIT 実行監視" width="100%"><br>
<b>実行監視</b><br>
管理者専用画面で 15 秒ごとに自動更新します。エンジンバージョンと対応モード、Docker/コンテナ/サービス状態、キュー深度、Worker リース、実行中タスク、データベース健全性、リソース推移を確認できます。
</td>
<td valign="top">
<img src="docs/assets/README-show/log-center.png" alt="DEEPAUDIT ログセンター" width="100%"><br>
<b>統合ログセンター</b><br>
操作、認証、タスク、モデル呼び出し、サンドボックス、システム、セキュリティログを集約し、総数、24 時間以内、異常件数、アクティブユーザー数、カテゴリ/レベル、検索/時間/モジュール、ページネーション、エクスポートを提供します。
</td>
</tr>
<tr>
<td valign="top">
<img src="docs/assets/README-show/system-settings.png" alt="DEEPAUDIT システム設定" width="100%"><br>
<b>管理者向けシステム設定</b><br>
モデルと翻訳、分析とエンジン、実行とリソース、アクセス制御をまとめました。公開/非公開プロファイル、モデル検出、接続テスト、推論強度、カスタムヘッダー、マスクされたシークレットに対応します。
</td>
<td valign="top">
<img src="docs/assets/README-show/personal-settings.png" alt="DEEPAUDIT 個人設定" width="100%"><br>
<b>個人設定</b><br>
個人設定をシステム設定から明確に分離しました。ユーザーはモデル、分析設定、GitHub/GitLab/Gitea/Bitbucket/Gitblit 認証情報、SSH キー、個人データを他ユーザーへ影響させることなく管理できます。
</td>
</tr>
</table>

### Web UI の機能レイアウト改善

- **統合された折りたたみ可能なサイドバー**：Agent 監査、ダッシュボード、プロジェクト、タスク一覧、即時分析、監査ルールとプロンプト、個人設定、システム設定、ログセンター、実行監視、ユーザー管理、ごみ箱を同じサイドバーへ統合しました。管理者専用ルートは一般ユーザーに表示せず、現在ページを強調し、デスクトップではアイコン幅へ折りたたみ、モバイルではドロワーになります。
- **サイドバー下部の常設コントロール**：ライト/ダーク/システムテーマ、中国語/EN 切替、アカウント管理、現在のバージョン、オンライン状態をサイドバー下部に固定し、メイン領域を占有しないようにしました。
- **共通ページヘッダー**：各ページを「アイコン + タイトル + 説明 + 右側の主要操作」に統一し、プロジェクト作成、タスク作成、監査開始、ログ出力、更新などの位置を揃えました。
- **ダッシュボードの情報階層**：主要件数と平均品質スコアを最優先し、その下に品質推移とリスク分布、次にプロジェクトリスク概要、クイック操作、システム状態を配置しました。
- **プロジェクトワークスペースの強化**：プロジェクト一覧に件数概要、検索/取得元フィルタ、カード/リスト切替を追加しました。詳細画面は概要、タスク、問題、レポートの 4 タブに整理し、メンバー、最近の活動、設定、取得元情報を統合しました。
- **タスク一覧の統一**：Agent 詳細監査とファイル単位スキャンを同じ画面へ統合し、タスク種別、プロジェクト、作成者、状態/進捗、品質スコア、重大度別件数、作成日時を比較して詳細へ遷移できます。
- **監査ルールとプロンプトの統合**：従来分かれていたルールとプロンプトテンプレートを 1 ページの 2 タブに集約しました。有効化、インポート/エクスポート、新規作成、テストを同じ導線から実行できます。
- **個人設定とシステム設定の分離**：個人用モデル、分析設定、Git 認証情報、データ管理と、管理者専用の公開プロファイル、エンジン方針、実行リソース、アクセス制御、ユーザー管理、実行監視、ログを明確に分けました。
- **運用・監査の可視化**：Runtime Monitor とログセンターで、キュー、Worker、コンテナ、DB 健全性、リソース推移、サンドボックス、モデル呼び出し、監査操作を確認でき、コンテナへ入らずに障害調査できます。

### タスク詳細ワークベンチの改善

- **操作中心のヘッダー**：タスク名、実行中/完了/失敗状態、監査モード、エンジン種別、スキャン範囲を表示し、戻る、レポート出力、新規監査を配置します。状態に応じて再開、再スキャン、停止を表示し、エラーは専用バナーで通知します。
- **4 つのメインタブ**：Agent 監査ではリアルタイム実行ストリーム、検出事項と証拠チェーン、攻撃面と共有ブラックボード、SAST シグナルプールを提供します。ファイル単位スキャンではファイル進捗とファイル別結果へ自動切替し、不要な Agent/SAST パネルを隠します。
- **リアルタイムログと履歴再生**：SSE 更新、履歴再生、Agent フィルタ、自動スクロール切替、ログフィルタ、ソース/JSON ハイライト、ツール入出力の展開、証拠リンク、JSON/Markdown のアクティビティログ出力に対応します。
- **実行ツリーと監査スライス**：右側レールで Agent 実行ツリーと監査スライスを切替できます。ツリーは階層、イベント数、検出数を表示し、スライスは状態とカバレッジを表示して選択時にメイン領域と連動します。
- **統計パネル**：フェーズ完了率、セキュリティスコア、スライスカバレッジ、SAST トリアージ率、Token 使用量、アクティブ時間、Prompt キャッシュヒット率、検出数、重大度分布をバックエンドイベントと同期して表示します。
- **検出事項と証拠**：重大度、脆弱性種別、処置状態、キーワードで絞り込めます。CWE、ファイル/行、PoC 復現、手動トリアージ、証拠チェーン、攻撃前提条件、修正提案、最小修正 diff、任意翻訳を展開できます。
- **攻撃面と共有ブラックボード**：言語構成、エントリーポイント、防御策、解析警告、リポジトリ統計、グローバル防御策、関数サマリーを可視化します。
- **SAST シグナルプール**：ツール別に静的解析シグナルをまとめ、ツール/処置状態で絞り込み、重大度、ルール ID、説明、ファイル/行、手動確認/重複/誤検知状態を表示します。
- **デスクトップとモバイルのレスポンシブ対応**：デスクトップではメイン領域と右側監査レールを固定ビューポート内で並べ、ログとコードを独立スクロールさせます。モバイルではヘッダーを折り返し、実行ツリーを下へ移動し、ペインを縦積みにして横溢れとレイアウト揺れを防ぎます。

---

## 本フォークで追加した機能

### 1. PostgreSQL 永続タスクキューと独立 Worker

`backend/app/worker.py`、`backend/app/services/task_queue.py`、`task_jobs` モデルを追加しました。

- PostgreSQL を保留中タスク、リース、復旧の唯一の信頼できる情報源として使用します。
- API とタスク実行を独立した Worker プロセスに分離します。
- 開発・テスト用の `embedded` モードと本番用の `queue` モードをサポートします。
- タスク優先度、リース更新、期限切れ復旧、再試行バックオフ、最大試行回数を管理します。
- 長時間の Agent 監査で即時分析が枯渇しないよう、対話型処理用の容量を予約します。
- モデルプロファイル別の同時実行スロットを提供します。
- 終了済みタスク、イベント、チェックポイント、ログの保持期間クリーンアップを実行します。
- 管理者向けにキュー深度、リース保持者、実行中タスク統計を表示します。

主要な環境変数：

```dotenv
TASK_EXECUTION_MODE=queue
WORKER_CONCURRENCY=2
WORKER_INTERACTIVE_CONCURRENCY=1
WORKER_LEASE_SECONDS=120
WORKER_MAX_ATTEMPTS=2
WORKER_RETRY_BACKOFF_SECONDS=5
```

### 2. ファイル単位の高速スキャンモード

`analysis_mode=file_scan`（`backend/app/services/audit_engine/fast_scan.py`）を追加しました。

- 深層 Agent 監査と同じ `AgentTask` モデルを使用します。
- 完全なマルチエージェント編成を使わず、ファイル単位で有界な LLM 分析を実行します。
- 監査ルールセットとプロンプトテンプレートを指定できます。
- 検出事項を共通の `AgentFinding`、イベントストリーム、レポートに記録します。
- 失敗からの復旧、再スキャン、状態照会に対応します。
- このモードに適用されない深層エンジン設定は自動的に無効化します。

### 3. 即時分析の永続化とキュー処理

`backend/app/services/instant_analysis.py` を追加しました。

- 即時分析を単発リクエストではなくキューで処理します。
- タスク状態と結果を永続化し、履歴から検索できます。
- ページネーション、キャンセル、中断タスクの復旧に対応します。
- 削除できるのは終了済みレコードのみです。
- サーバー側で即時分析レポートを生成します。
- 状態、進捗、失敗理由を追跡できます。

### 4. 複数 LLM プロファイル、モデル検出、エンドポイント管理

`backend/app/services/llm/config_profiles.py`、`model_discovery.py`、`reasoning_policy.py` を追加しました。

- 複数の LLM 設定プロファイルを管理できます。
- プロファイルは非公開設定と管理者管理の公開設定に分かれます。
- ユーザーごとに既定プロファイルを設定できます。
- 設定済みプロバイダーから利用可能なモデルを自動検出します。
- 編集可能なエンドポイント許可リストを提供します。
- OpenAI 互換 URL の `/v1` 有無や末尾スラッシュを正規化します。
- 推論強度と履歴上の推論内容の再生ポリシーに対応します。
- Ollama を OpenAI 互換 API 経由で利用できます。
- タスクごとに LLM アダプターを分離し、構造化されたエンドポイント診断を返します。

### 5. 管理者向け Runtime Monitor

`backend/app/services/runtime_monitor.py`、`backend/app/api/v1/endpoints/runtime.py`、Runtime Monitor 画面を追加しました。

- キュー深度、待機時間、Worker リース、実行中タスクを表示します。
- 管理対象サンドボックスとサービスコンテナの状態、リソース使用量、推移を表示します。
- PostgreSQL の健全性を確認します。
- DEEPAUDIT が管理するコンテナとそれ以外を区別します。
- 管理者は管理対象コンテナを操作できます。
- スナップショット、概要、推移、自動更新を提供します。

### 6. 統合ログセンターと監査ログ

`backend/app/services/log_center.py`、`log_retention.py`、`backend/app/api/v1/endpoints/logs.py`、ログセンター画面を追加しました。

- API、モデル呼び出し、サンドボックス、タスク、認証、管理操作のログを記録します。
- レベル、モジュール、ユーザー、タスク、時間範囲で絞り込めます。
- シークレットやトークンをマスクします。
- 設定変更の前後差分を記録します。
- エクスポートと保持期間に基づく削除に対応します。
- リクエスト ID、送信元 IP、User-Agent などのコンテキストを記録します。

### 7. サーバー側レポート、非同期レポートジョブ、Finding 翻訳

`reports.py`、`report_html.py`、`report_jobs.py`、`finding_translation.py`、`report_options.py` を追加しました。

- Markdown、JSON、HTML、PDF レポートをサーバー側で生成します。
- コード断片、修正提案、メタデータ、コンパクト表示などの共通エクスポート設定を提供します。
- 非同期レポートジョブにより監査実行をブロックしません。
- レポートファイル名とブラウザダウンロードを統一します。
- Finding の翻訳結果をキャッシュします。
- レポート言語を現在の UI 言語に合わせます。
- 人民元換算コストとトークン使用量を表示します。

### 8. アカウント、登録承認、RBAC の強化

- ユーザー名／社員番号によるログイン。
- メールアドレスを任意化。
- 公開登録の有効／無効と登録承認状態。
- 管理者が存在しない場合の既定管理者ブートストラップ。
- 初回ログイン後のパスワード変更強制。
- 管理者によるパスワードリセットコマンドとコンテナ内コマンド。
- アカウント無効化・権限降格後のセッション無効化。
- プロジェクトメンバーの一意性、メンバー検索、候補検索。
- タスク作成者、所属プロジェクト、システム管理者に基づく可視性制御。

### 9. VulnGym 評価ハーネス

`backend/eval/vulngym.py` とテストを追加しました。

- Tencent VulnGym で各 DeepAudit エンジンモードを評価します。
- `standard`、`deep_joern`、`deep_codeql` に対応します。
- advisory、スナップショット、エンジンでフィルタできます。
- 大規模評価のコストを抑えるため最大スライス数を指定できます。
- DeepAudit の Finding を VulnGym のエンドポイント指向スキーマへ変換します。
- 公式 evaluator で advisory recall と entry recall を算出します。
- JSON と Markdown の評価レポートを出力します。

### 10. Java 向け厳選セキュリティルールパック

`docker/sandbox/rules/semgrep/java/deepaudit/` に以下を検出する Java ルールを追加しました。

- Fastjson による信頼できない入力のパース
- Freemarker / Velocity の信頼できないテンプレート
- JDBC のハードコード認証情報
- Log4j へのユーザー入力出力
- Multipart の元ファイル名パス処理
- MyBatis XML・アノテーションの `${}` インジェクション
- OXM Unmarshaller の信頼できない入力
- 機密ヘッダーの出力
- Session 属性名・属性値のインジェクション
- Shiro のハードコード鍵
- Spring Controller / ModelAndView のビューインジェクション
- `System.setProperty` への信頼できない値
- 信頼できないファイル削除
- 弱い RSA 鍵長
- XStream `fromXML` の安全でないデシリアライズ

---

## 強化した機能

### 1. タスクモデルの統一

- すべての監査ワークフローを `AgentTask` に統一しました。
- 旧 `audit_tasks`、`audit_issues`、旧 API、旧画面を削除しました。
- `analysis_mode`、`engine_mode`、`audit_profile`、`target_files`、`exclude_patterns`、`token_budget`、`timeout_seconds` を共通化しました。
- タスク実行ごとに明示的な `outcome` を記録します。
- コンテキスト成果物を内容ハッシュ参照で外部保存します。
- イベント、チェックポイント、Blackboard 更新を増分永続化します。

### 2. ソーススニペットアンカーと HardGate の強化

`backend/app/services/audit_engine/blackboard/hard_gate.py` に決定論的ソースアンカーを追加しました。

- 現在のファイルに対する正規化行の完全一致。
- インデント、空白、コメントを無視し、文字列や演算子は保持する字句トークン部分列の完全一致。
- 重複スニペットを `symbol_name` で曖昧性解消。
- 現在のファイルで見つからない場合、スライス対象ファイル内で一意なクロスファイル再配置。
- 既存の `±3` 行ローカル補正を維持。
- 候補が複数ある場合は自動推測せず `ambiguous` とする。
- アンカー後に HardGate の厳密検証を再実行。
- 元位置とアンカー位置を別々に保存し、診断と統計に利用。
- 失敗時は候補位置を Hunter に返す。
- モデルがサーバー側のアンカーメタデータを偽造できないようにする。

### 3. 実行時・コンテキスト・復旧性

- 内容アドレス指定のコンテキスト成果物。
- 増分イベント Journal。
- 同じ索引・分析を繰り返さないタスクキャッシュ。
- 実行時 SSE アダプター。
- 安定したプロンプト接頭辞、ツール出力の上限、成果物のページ読み込み、履歴圧縮。
- トークン予算、フェーズ予算、チェックポイント復旧の連携強化。
- 再開後の Critic / Verifier 状態の整合性向上。
- Hunter / Critic / Verifier の中断・タイムアウト・エラー分類の改善。

### 4. Joern / CodeQL 深層エンジン

- Joern を v4.0.721 のプラットフォームアーカイブへ更新。
- ビルド時ダウンロード用の `DOWNLOAD_PROXY` に対応。
- 明示的な Joern 結果 sentinel により、非 JSON の診断出力を無視。
- Joern JNI のための実行可能 tmpfs を許可。
- CodeQL のリソース配分とクエリパック権限を修正。
- 深層エンジンの失敗箇所と理由を診断しやすく改善。
- サンドボックスのメモリ、CPU、プロセス数を管理者画面から設定可能に。

### 5. モデルサービスの安全性

- 公開モデルプロファイルは管理者のみ編集可能。
- 非公開・公開プロファイルを分離。
- デプロイ単位および管理者編集可能なエンドポイント許可リスト。
- OpenAI 互換 URL の安全な正規化。
- Ollama の OpenAI 互換 API 対応。
- タスクごとの LLM アダプター分離。
- 構造化されたエンドポイントポリシーエラーとモデルテスト診断。
- リクエスト、エクスポート、設定ログでのシークレットマスク。

### 6. プロジェクト、タスク、フロントエンド

- ダッシュボード、プロジェクト管理、タスク一覧、Agent ワークベンチ、設定、ルール、プロンプト管理画面を再設計。
- プロジェクトカードにタスク数、Finding 数、平均品質スコアを表示。
- タスク・プロジェクトの検索とページネーション。
- プロジェクト詳細にタスク、Findings、レポート、メンバーなどのタブを追加。
- 既定テーマをシステム設定にし、Inter と JetBrains Mono を採用。
- OpenAPI から TypeScript API 型を生成。
- エラーページ、バックエンドオフライン検出、ログイン自動入力、ダーク／ライトコントラストを改善。
- 履歴、ログ、レポート出力、設定画面のレイアウトを統一。

### 7. リソースと同時実行の制御

- Worker の総同時実行数と対話型処理用の予約容量。
- 即時分析、ファイルスキャン、Agent 監査を独立してキュー処理。
- リソースごとの同時実行スロット。
- モデルプロファイルごとの同時実行制限。
- タスク、イベント、チェックポイント、ログの保持期間クリーンアップ。
- DB 接続プール、ヘルスチェック、Worker リース、終了タイムアウトを設定可能に。

---

## 修正した不具合

### タスクと Worker

- タスク削除時に実行記録、イベント、チェックポイント、コンテキスト成果物が残る問題を修正。
- 実行中キューに属するタスク削除で Worker リースが壊れる問題を修正。
- Worker インスタンス ID を 64 ビット化。
- 期限切れリースや Worker クラッシュ後の復旧に対応。
- キャンセルしたタスクがバックグラウンドで継続する問題を修正。
- データベース更新中のスキャナーのキャンセル処理を修正。
- 即時分析の削除を終了済みレコードに限定。
- 自動再試行と手動再開の状態競合を修正。

### ZIP、アーカイブ、デプロイ

- ZIP 展開時にシンボリックリンクを追跡する問題を修正。
- FIFO、デバイス、ソケットなどの特殊エントリを除外。
- ファイル単位、総展開サイズ、エントリ数、圧縮率の上限を追加。
- パス検証、重複パス、暗号化、ファイル種別の検査をスキップ処理より先に実行。
- 展開後に空になる ZIP ワークスペースを正しく拒否。
- Windows の CRLF で Docker entrypoint が起動しない問題を修正。
- バックエンドおよび依存サービスのヘルスチェックを追加。

### LLM と API

- OpenAI 互換 Base URL の末尾スラッシュ、`/v1` の不足・重複を修正。
- Ollama のプロトコル互換性を修正。
- モデルテストのエラー診断を改善。
- 一般管理者が公開モデルプロファイルを変更できる問題を修正。
- 汎用 API キーとプロバイダー固有キーの優先順位を明確化。
- バックエンドオフライン検出と API エラー表示を改善。

### 認証、RBAC、プロジェクト

- プロジェクトメンバーの重複登録を防止。
- メンバー検索、候補表示、ロール表示の不整合を修正。
- タスク可視性をプロジェクトメンバー権限に合わせて修正。
- ユーザー無効化・権限降格後のセッションを無効化。
- 管理者によるパスワードリセット後の旧セッションを無効化。
- 初期管理者、パスワード期限、初回パスワード変更の状態処理を修正。
- 公開登録、ユーザー名／社員番号ログイン、任意メールの互換性を修正。

### 監査エンジン

- モデルの行番号ずれにより正しい Finding が破棄される問題を修正。
- 重複スニペットやクロスファイルの根拠が誤ったファイルに紐づく問題を修正。
- Architect が生成した過大なスライスを信号数・ファイル数制限に従って分割。
- 信号トリアージの診断情報を改善。
- カスタムルールの既定値が無視される問題を修正。
- ルール・プロンプトスナップショットの認可を追加。
- OSV アドバイザリの正規化時の曖昧性を解消。
- Joern の JSON 出力間に診断行が混入する問題を修正。
- 厳密な tmpfs 権限下で Joern JNI がロードできない問題を修正。
- CodeQL のメモリ・リソースおよびクエリパック権限の問題を修正。
- 再開、チェックポイント、コンテキスト圧縮の状態不整合を修正。

### レポート、ログ、UI

- WeasyPrint のシステムライブラリがない場合に Headless Browser へフォールバック。
- レポート設定、ファイル名、出力形式をクライアント間で統一。
- レポート言語を UI 言語に一致させるよう修正。
- クライアント側の再レンダリングによるレポート内容のずれを解消。
- 監査、モデル、サンドボックスのログを統合ログセンターに集約。
- ダーク／ライトのコントラスト、グラフの切れ、トースト位置、エラー画面の重複リロードを修正。
- ログインフォームの自動入力後の送信信頼性を改善。

---

## システム構成

<img src="docs/assets/README-show/architecture.svg" alt="DEEPAUDIT v5.0.0 コア監査エンジン構成" width="100%">

*コア監査エンジンの構成です。本番向け PostgreSQL タスクキュー、独立 Worker、Runtime Monitor、ログセンターは下記のデプロイ構成を参照してください。*


```text
React + TypeScript フロントエンド
        │
        ▼
FastAPI API（認証 / プロジェクト / タスク / SSE / レポート / ログ / ランタイム監視）
        │
        ├──────────────► Redis（イベント / キャンセル / 実行時通知）
        │
        ├──────────────► PostgreSQL（ユーザー / プロジェクト / Finding / タスクキュー / リース / イベント / チェックポイント）
        │
        ▼
Worker プロセス（キュー消費 / リース更新 / 再試行 / 保持期間清掃 / サンドボックス清掃）
        │
        ▼
Audit Engine v2
  ├─ Layer A：Tree-sitter / FTS5 / コールグラフ / LSP / オフライン SAST
  ├─ Layer B：Joern CPG / CodeQL（任意）
  ├─ Multi-Agent：Baseline → Architect → Hunt → Critic → Verifier → Report
  ├─ HardGate：ソースアンカー + 字句/token 検証 + 根拠チェーン検証
  └─ Sandbox：Docker 分離 / ネットワーク遮断 / 非 root / リソース制限
        │
        ▼
レポート（Markdown / JSON / HTML / PDF）、Runtime Monitor、ログセンター
```

主要モジュール：

| パス | 役割 |
| --- | --- |
| `backend/app/worker.py` | Worker エントリ、同時実行スロット、リース更新、清掃ループ |
| `backend/app/services/task_queue.py` | PostgreSQL キュー、リース、優先度、リソーススロット |
| `backend/app/services/instant_analysis.py` | 即時分析のキューと永続化 |
| `backend/app/services/audit_engine/` | 監査エンジン、Agent、ツール、サンドボックス、Blackboard、永続化 |
| `backend/app/services/audit_engine/fast_scan.py` | ファイル単位高速スキャン |
| `backend/app/services/llm/` | プロファイル、アダプター、モデル検出、キャッシュ、推論ポリシー |
| `backend/app/services/runtime_monitor.py` | 実行監視、コンテナとサービスの状態 |
| `backend/app/services/log_center.py` | 統合ログセンターと監査ログ |
| `backend/app/services/report_jobs.py` | 非同期レポート生成 |
| `backend/eval/vulngym.py` | VulnGym 評価ハーネス |
| `frontend/src/` | React フロントエンド、ワークベンチ、管理画面、監視、レポート UI |

---

## クイックスタート

### 必要条件

- Python 3.11+
- [uv](https://docs.astral.sh/uv/)
- Node.js 20+ と pnpm
- Docker と Docker Compose
- PostgreSQL 15（Compose に含まれる）
- Redis 7（Compose に含まれる）

### 方法 1：Alibaba Cloud ACR のビルド済みイメージ（推奨）

ビルド済みイメージを使う場合、Docker と Docker Compose のみが必要です。以下のイメージは **linux/amd64** で、ACR のリポジトリは公開読み取り可能です。

```bash
docker pull registry.cn-hangzhou.aliyuncs.com/liukun03/deepaudit-backend:5.0.0
docker pull registry.cn-hangzhou.aliyuncs.com/liukun03/deepaudit-frontend:5.0.0
docker pull registry.cn-hangzhou.aliyuncs.com/liukun03/deepaudit-sandbox:5.0.0
```

必要に応じて言語拡張イメージを取得します。

```bash
docker pull registry.cn-hangzhou.aliyuncs.com/liukun03/deepaudit-sandbox:jvm-go-5.0.0
docker pull registry.cn-hangzhou.aliyuncs.com/liukun03/deepaudit-sandbox:native-5.0.0
docker pull registry.cn-hangzhou.aliyuncs.com/liukun03/deepaudit-sandbox:deep-5.0.0
```

`deep-5.0.0` は Joern のみを含みます。CodeQL はライセンスに従ってローカルで `--with-codeql` を付けてビルドしてください。

本番用マニフェストで起動します。

```bash
curl -fsSL https://raw.githubusercontent.com/liukun03/DeepAudit/master/docker-compose.prod.yml -o docker-compose.prod.yml
# 先に SECRET_KEY、管理者初期化変数、LLM 設定を構成します
docker compose -f docker-compose.prod.yml up -d
```

`docker-compose.prod.yml` と `docker-compose.prod.cn.yml` は上記の ACR `5.0.0` イメージを参照します。

### 方法 2：ソースをクローンして Docker Compose でビルド

```bash
git clone https://github.com/liukun03/DeepAudit.git
cd DeepAudit
cp backend/env.example backend/.env
```

`backend/.env` に少なくとも以下を設定します。

```dotenv
SECRET_KEY=<openssl rand -hex 32 で生成した永続キー>
LLM_PROVIDER=openai
LLM_MODEL=<モデル ID>
LLM_API_KEY=<モデル API キー>
```

起動：

```bash
docker compose up -d --build
docker compose ps -a
```

- フロントエンド：`http://localhost:3000`
- バックエンド API：`http://localhost:8000`

ヘルスチェック：

```bash
curl http://localhost:8000/health
curl http://localhost:8000/health/ready
```

`BOOTSTRAP_ADMIN_EMAIL` と `BOOTSTRAP_ADMIN_PASSWORD` が未設定で、有効な管理者が存在しない場合、初回起動時に次の管理者が作成されます。

- ユーザー名：`admin`
- 初期パスワード：`Admin@12345678`

初回ログイン後は速やかに変更してください。本番環境では両方のブートストラップ変数を設定し、`PUBLIC_REGISTRATION_ENABLED=false` で公開登録を無効にすることを推奨します。

### 方法 3：ローカルソース開発

1. インフラを起動：

```bash
docker compose up -d db redis
```

2. 基本サンドボックスイメージを構築：

```bash
bash docker/sandbox/build.sh base
```

3. バックエンドを起動：

```bash
cd backend
uv sync
uv run alembic upgrade head
uv run uvicorn app.main:app --reload
```

4. 別ターミナルでフロントエンドを起動：

```bash
cd frontend
pnpm install
pnpm dev
```

### 本番デプロイ

本番用 Compose は Alibaba Cloud ACR の `deepaudit-backend:5.0.0`、`deepaudit-frontend:5.0.0`、`deepaudit-sandbox:5.0.0`（linux/amd64）を使用し、`db-migrate`、`backend`、`worker`、`frontend` の各サービスを実行します。`backend` は `RUN_MIGRATIONS=false` で起動し、マイグレーションは `db-migrate` が実行します。詳細は [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) を参照してください。

---

## 主要な設定

テンプレートは `backend/env.example`、完全な説明は [docs/CONFIGURATION.md](docs/CONFIGURATION.md) にあります。

### タスク実行

```dotenv
TASK_EXECUTION_MODE=queue
WORKER_CONCURRENCY=2
WORKER_INTERACTIVE_CONCURRENCY=1
WORKER_MAX_ATTEMPTS=2
WORKER_LEASE_SECONDS=120
WORKER_SHUTDOWN_TIMEOUT_SECONDS=45
```

### モデル

```dotenv
LLM_PROVIDER=openrouter
LLM_MODEL=deepseek/deepseek-v4.1-flash-1017
LLM_API_KEY=
OPENROUTER_API_KEY=
LLM_BASE_URL=https://openrouter.ai/api/v1
MODEL_ALLOWED_ENDPOINTS=
LLM_REASONING_EFFORT=high
```

### コストと保持期間

```dotenv
USD_TO_CNY_RATE=7.2
TASK_EVENT_RETENTION_DAYS=0
TASK_CHECKPOINT_RETENTION_DAYS=0
TASK_RETENTION_INTERVAL_SECONDS=3600
```

### サンドボックスリソース

サンドボックスはネットワーク遮断、非 root 実行、Linux capability の全削除、権限昇格禁止に固定されています。メモリ、CPU、プロセス数の上限は管理者画面の「システム設定 → 実行とリソース → サンドボックスリソース制限」で設定し、新しく開始するタスクに反映されます。

---

## テストと検証

### バックエンド

```bash
cd backend
uv sync
uv run pytest tests/audit_engine/ tests/test_security_regressions.py -q
```

### フロントエンド

```bash
cd frontend
pnpm install
pnpm test
pnpm build
```

### Lint とフォーマット

```bash
cd backend
uv run ruff check app tests
uv run ruff format --check app tests

cd ../frontend
pnpm lint
pnpm type-check
```

---

## アップグレード時の注意

1. **v5 へアップグレードする前に PostgreSQL とアップロードファイルを必ずバックアップしてください。**
2. マイグレーション `026_drop_legacy_audit_tables` は旧 `audit_tasks` と `audit_issues` を削除します。旧タスク API と画面は廃止されるため、必要な履歴は事前にエクスポートしてください。
3. 本番環境では独立した `worker` サービスと一度だけ実行する `db-migrate` ジョブを使用してください。
4. 既存環境では同じ `SECRET_KEY` を維持してください。変更するとセッションおよび保存済み暗号化認証情報が無効になります。
5. API、Worker、マイグレーションコンテナは同じデータベース、Redis パスワード、`SECRET_KEY` を使用する必要があります。
6. サンドボックスイメージ名は `deepaudit/sandbox-*` に統一されました。基礎イメージと言語別拡張イメージを再準備してください。
7. 旧 v3 Agent タスクは読み取り専用として互換維持されますが、新機能は v2 エンジンのタスクに適用されます。

---

## ドキュメント

- [システム構成](docs/ARCHITECTURE.md)
- [Agent 監査アーキテクチャ](docs/AGENT_AUDIT_ARCHITECTURE.md)
- [Agent 監査ガイド](docs/AGENT_AUDIT.md)
- [分析エンジン概要](docs/ANALYSIS_ENGINE_OVERVIEW.md)
- [デプロイガイド](docs/DEPLOYMENT.md)
- [設定](docs/CONFIGURATION.md)
- [LLM プロバイダー](docs/LLM_PROVIDERS.md)
- [セキュリティツールとサンドボックス](docs/SECURITY_TOOLS_SETUP.md)
- [FAQ](docs/FAQ.md)

---

## ライセンスと謝辞

本プロジェクトは [lintsinghua/DeepAudit](https://github.com/lintsinghua/DeepAudit) をベースに継続開発されています。原プロジェクトの著作権および貢献者の権利は保持されます。本リポジトリの追加機能、強化内容、修正、ドキュメントは [AGPL-3.0](LICENSE) の下で公開されています。

DeepAudit は、合法的なセキュリティ研究、コードレビュー、許可されたテストの目的にのみ使用し、原プロジェクトのライセンスと免責事項を遵守してください。
