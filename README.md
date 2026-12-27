# cc-monitor-worker

手元の Claude Code が出力する OTLP（OpenTelemetry Protocol）形式のイベントとメトリクスを受信し、Cloudflare D1（SQLite）に蓄積する Cloudflare Worker である。Skill の起動履歴、API リクエスト、コスト、トークン消費、ツール実行、サブエージェントの完了状況などを自動で収集できる。

Worker をデプロイし、`~/.claude/settings.json` に送信先とトークンを追記するだけで収集が始まる。

## 仕組み

1. 手元の Claude Code が `POST /v1/logs`、`POST /v1/metrics`、`POST /v1/traces` に OTLP（`http/json`）を送信する。
2. Cloudflare Worker が Bearer 認証と Valibot によるペイロード検証を行う。
3. 受信データを Cloudflare D1 に書き込む（生データ、受信カタログ、種別ごとの構造化テーブル）。
4. 毎日 UTC 0:00 の Cron Trigger で、7日間を過ぎた生データ（`raw_logs`、`raw_metrics`、`raw_spans`）を自動削除する。

<details>
<summary>シーケンス図</summary>

```mermaid
sequenceDiagram
    participant CC as Claude Code<br/>(手元)
    participant W as Cloudflare Worker
    participant D1 as Cloudflare D1<br/>(SQLite)

    Note over CC: ~/.claude/settings.json から<br/>OTLP エンドポイントと Bearer トークンを読み込む

    loop セッション中・定期送信
        CC->>W: POST /v1/logs<br/>Authorization: Bearer <token><br/>(OTLP http/json)
        W->>W: Bearer 認証
        W->>W: Valibot でペイロード検証
        W->>D1: INSERT raw_logs (全レコード)
        W->>D1: UPSERT event_catalog (event_name 単位)
        W->>D1: UPSERT sessions (session_id 単位)
        alt skill_activated
            W->>D1: INSERT skill_events
        else plugin_loaded / plugin_installed
            W->>D1: UPSERT plugins<br/>INSERT plugin_events
        else api_request
            W->>D1: INSERT api_requests
        else api_error
            W->>D1: INSERT api_errors
        else tool_result
            W->>D1: INSERT tool_results
        else hook_execution_complete
            W->>D1: INSERT hook_executions
        else tool_decision
            W->>D1: INSERT tool_decisions
        else user_prompt
            W->>D1: INSERT user_prompt
        else compaction
            W->>D1: INSERT compaction
        else subagent_completed
            W->>D1: INSERT subagent_completions
        end
        W-->>CC: 200 { partialSuccess: {} }

        CC->>W: POST /v1/metrics<br/>Authorization: Bearer <token><br/>(OTLP http/json)
        W->>W: Bearer 認証
        W->>W: Valibot でペイロード検証
        W->>D1: INSERT raw_metrics (全 dataPoint)
        W->>D1: UPSERT metric_catalog (metric_name 単位)
        W->>D1: UPSERT sessions (session_id 単位)
        alt claude_code.cost.usage
            W->>D1: UPSERT usage_events<br/>INSERT cost_amounts
        else claude_code.token.usage
            W->>D1: UPSERT usage_events<br/>INSERT token_amounts
        else claude_code.session.count
            W->>D1: INSERT session_counts
        else claude_code.active_time.total
            W->>D1: INSERT active_time
        end
        W-->>CC: 200 { partialSuccess: {} }

        CC->>W: POST /v1/traces<br/>Authorization: Bearer <token><br/>(OTLP http/json)
        W->>W: Bearer 認証
        W->>W: Valibot でペイロード検証
        W->>D1: UPSERT sessions (session_id 単位)
        W->>D1: INSERT raw_spans (全スパン)
        W->>D1: INSERT spans (重複は無視)
        alt claude_code.interaction
            W->>D1: INSERT interaction_spans
        else claude_code.llm_request
            W->>D1: INSERT llm_request_spans
        else claude_code.tool
            W->>D1: INSERT tool_spans<br/>INSERT tool_outputs (tool.output イベント)
        else claude_code.tool.execution
            W->>D1: INSERT tool_execution_spans
        else claude_code.tool.blocked_on_user
            W->>D1: INSERT tool_blocked_on_user_spans
        end
        W-->>CC: 200 { partialSuccess: {} }
    end
```

</details>

## セットアップ

### 1. 依存関係のインストール

```bash
bun install
```

### 2. Bearer トークンの生成と登録

トークンを生成し、Cloudflare のシークレットに登録する。シークレットはデプロイ後も保持される。

```bash
openssl rand -base64 32
bunx cf auth login
bunx cf workers secrets update OTEL_BEARER_TOKEN --worker cc-monitor-worker --type secret_text
```

### 3. ローカル開発用の設定

Git 管理外の `.dev.vars` を作成し、ローカル開発用のトークンを設定する。

```text
OTEL_BEARER_TOKEN=任意の値
```

### 4. DB マイグレーションの適用

```bash
# ローカル環境
bun run db:migrate:local

# 本番環境
bun run db:migrate:remote
```

### 5. デプロイ

```bash
bun run deploy
```

## Claude Code の設定

`~/.claude/settings.json` に以下を追記する。すでに `env` キーがある場合はマージする。次回の Claude Code 起動時から自動送信が始まる。

```json
{
  "env": {
    "CLAUDE_CODE_ENABLE_TELEMETRY": "1",
    "CLAUDE_CODE_ENHANCED_TELEMETRY_BETA": "1",
    "CLAUDE_CODE_OTEL_DIAG_STDERR": "1",
    "OTEL_LOG_TOOL_DETAILS": "1",
    "OTEL_LOG_TOOL_CONTENT": "1",
    "OTEL_LOG_USER_PROMPTS": "1",
    "OTEL_LOGS_EXPORTER": "otlp",
    "OTEL_METRICS_EXPORTER": "otlp",
    "OTEL_TRACES_EXPORTER": "otlp",
    "OTEL_METRICS_INCLUDE_VERSION": "true",
    "OTEL_EXPORTER_OTLP_PROTOCOL": "http/json",
    "OTEL_METRICS_INCLUDE_ENTRYPOINT": "true",
    "OTEL_EXPORTER_OTLP_ENDPOINT": "https://cc-monitor-worker.<account>.workers.dev",
    "OTEL_EXPORTER_OTLP_HEADERS": "Authorization=Bearer <登録したトークン>"
  }
}
```

## 収集するデータ

データは用途に応じて3種類のテーブルに分けて保存する。

- 生データ（キャッチオールテーブル）: すべてのイベントを `raw_logs` に、すべてのメトリクス dataPoint を `raw_metrics` に、すべてのスパンを `raw_spans` にそのまま保存する。未知の種別や新属性を確認する用途のため、保持期間は7日間としている。
- 受信カタログ: 受信したすべての `event_name` と `metric_name` について、初回・直近の受信時刻とアプリバージョンを `event_catalog`・`metric_catalog` に記録する。こちらは保持期間を設けず残し続ける。
- 構造化テーブル: 既知のイベントとメトリクスを分析しやすい形に展開して長期保持する。`user_email`、`app_version`、`entrypoint`、`terminal_type` といったセッション共通の情報は `sessions` に集約し、各テーブルから `session_id` で参照する。プラグイン情報は `plugins` マスタに集約する。

補足事項:

- `user_prompt` イベントの構造化テーブルには文字数（`prompt_length`）のみを保存する。`OTEL_LOG_USER_PROMPTS=1` のときの本文は `raw_logs` に7日間残る。プロンプト本文は `interaction_spans.user_prompt` に期限なしで残る。
- `assistant_response` の本文は `assistant_responses` に期限なしで残る。本文が `<REDACTED>` で届いたイベントは保存しない。`OTEL_LOG_ASSISTANT_RESPONSES`（未設定なら `OTEL_LOG_USER_PROMPTS`）が `1` のときだけ本文が届く。
- `assistant_responses` の主キーは `(message_uuid, tool_use_id)` で、再送されたイベントは重複として無視する。テキストの返答の `tool_use_id` は空文字である。同じ応答のテキストと `SendUserMessage` などで送ったメッセージは、`message_uuid` が同じでも別の行になる。`response_original_length` は切り詰める前の文字数である。
- 属性の文字列は 262144 字まで受け付ける。Claude Code は本文を `CLAUDE_CODE_OTEL_CONTENT_MAX_LENGTH`（既定 61440）で切り詰めて送る。
- スパンは子が親より先に別のリクエストで届くことがあるため、`spans.parent_span_id` には外部キーを張らない。ルートスパンの `parent_span_id` は空文字である。再送されたスパンは主キー `(trace_id, span_id)` の重複として無視する。
- `tool_outputs` は、集計で走査する `tool_spans` から大きな本文を分けたテーブルで、保持期間を設けない。
- `app.entrypoint` と `terminal.type` は `/v1/metrics` の dataPoint に含まれないため、メトリクス受信時の `sessions` 更新では既存の値を維持する。

### イベント（`/v1/logs`）

| イベント名 | 保存先テーブル | 内容 |
| --- | --- | --- |
| 全レコード | `raw_logs` / `event_catalog` | 生データ（7日間保持）と種別ごとの受信履歴 |
| `skill_activated` | `skill_events` | Skill の起動履歴 |
| `plugin_loaded` / `plugin_installed` | `plugin_events` / `plugins` | プラグインのロード・インストール履歴 |
| `api_request` | `api_requests` | API リクエストの詳細（モデル、トークン、コストなど） |
| `api_error` | `api_errors` | API エラー（レート制限を含む） |
| `tool_result` | `tool_results` | ツールの実行結果と所要時間 |
| `hook_execution_complete` | `hook_executions` | フックの実行結果 |
| `tool_decision` | `tool_decisions` | ツール実行の許可・拒否の判断履歴 |
| `user_prompt` | `user_prompt` | ユーザー入力のメタデータ（本文は含まない） |
| `compaction` | `compaction` | `/compact` の実行結果とトークン変化 |
| `subagent_completed` | `subagent_completions` | サブエージェントの完了情報 |
| `assistant_response` | `assistant_responses` | Claude の返答本文とツールで送ったメッセージ（`<REDACTED>` は除く） |

### メトリクス（`/v1/metrics`）

| メトリクス名 | 保存先テーブル | 内容 |
| --- | --- | --- |
| 全 dataPoint | `raw_metrics` / `metric_catalog` | 生データ（7日間保持）と種別ごとの受信履歴 |
| `claude_code.cost.usage` | `usage_events` / `cost_amounts` | 使用イベントごとのコスト（USD） |
| `claude_code.token.usage` | `usage_events` / `token_amounts` | 使用イベントごとのトークン消費量 |
| `claude_code.session.count` | `session_counts` | セッション数 |
| `claude_code.active_time.total` | `active_time` | アクティブ時間 |

### トレース（`/v1/traces`）

| スパン名 | 保存先テーブル | 内容 |
| --- | --- | --- |
| 全スパン | `raw_spans` / `spans` | 生データ（7日間保持）と、親子をたどるための共通項目 |
| `claude_code.interaction` | `interaction_spans` | ユーザー入力1回分の処理（プロンプト本文を含む） |
| `claude_code.llm_request` | `llm_request_spans` | API リクエスト1回分（モデル、トークン、TTFT など） |
| `claude_code.tool` | `tool_spans` / `tool_outputs` | ツール呼び出しと、`tool.output` イベントの出力本文 |
| `claude_code.tool.execution` | `tool_execution_spans` | ツール本体の実行時間と成否 |
| `claude_code.tool.blocked_on_user` | `tool_blocked_on_user_spans` | 許可待ちの時間と判断 |

<details>
<summary>ER 図</summary>

```mermaid
erDiagram
    raw_logs {
        int id PK
        text time_unix_nano
        text observed_time_unix_nano
        text trace_id
        text span_id
        int flags
        text body
        int dropped_attributes_count
    }

    raw_log_attributes {
        int raw_log_id PK,FK
        text key PK
        int idx PK
        text value_type
        text value
    }

    raw_metrics {
        int id PK
        text metric_name
        text time_unix_nano
        text start_time_unix_nano
        real as_double
    }

    raw_metric_attributes {
        int raw_metric_id PK,FK
        text key PK
        int idx PK
        text value_type
        text value
    }

    plugins {
        int id PK
        text plugin_name UK
        text marketplace_name
    }

    sessions {
        text id PK
        text user_email
        text app_version
        text first_seen_at
        text last_seen_at
        text entrypoint
        text terminal_type
    }

    skill_events {
        int id PK
        text timestamp
        text session_id
        text skill_name
        text invocation_trigger
        text skill_source
        int plugin_id FK
    }

    plugin_events {
        int id PK
        text timestamp
        text event_name
        text session_id
        int plugin_id FK
    }

    api_requests {
        int id PK
        text timestamp
        text session_id
        text model
        real cost_usd
        int duration_ms
        int input_tokens
        int output_tokens
        int cache_read_tokens
        int cache_creation_tokens
        text query_source
        text prompt_id
        text speed
        text effort
        int event_sequence
        text request_id
    }

    api_errors {
        int id PK
        text timestamp
        text session_id
        text model
        text error
        int status_code
        int duration_ms
        int attempt
        text request_id
        text prompt_id
    }

    user_prompt {
        int id PK
        text timestamp
        text session_id
        text prompt_id
        int prompt_length
        text command_name
        text command_source
    }

    compaction {
        int id PK
        text timestamp
        text session_id
        text trigger
        int success
        int pre_tokens
        int post_tokens
        int duration_ms
        text precompute_reuse
        text prompt_id
    }

    subagent_completions {
        int id PK
        text timestamp
        text session_id
        text agent_type
        text agent_source
        int is_built_in
        int is_async
        int total_tokens
        int total_tool_uses
        int duration_ms
        text model
        text final_model
        int model_swapped
        text prompt_id
    }

    tool_results {
        int id PK
        text timestamp
        text session_id
        text tool_name
        int success
        int duration_ms
        text prompt_id
        text tool_use_id
    }

    hook_executions {
        int id PK
        text timestamp
        text session_id
        text hook_event
        text hook_name
        int num_hooks
        int num_success
        int num_blocking
        int num_non_blocking_error
        int total_duration_ms
        text prompt_id
    }

    tool_decisions {
        int id PK
        text timestamp
        text session_id
        text tool_name
        text decision
        text source
        text prompt_id
        text tool_use_id
    }

    usage_events {
        int id PK
        text session_id
        text start_time_ns
        text end_time_ns
        text model
        text query_source
        text agent_name
        text speed
        text effort
        text skill_name
        int plugin_id FK
    }

    cost_amounts {
        int usage_event_id PK
        real cost_usd
    }

    token_amounts {
        int usage_event_id PK
        text token_type
        int token_count
    }

    session_counts {
        int id PK
        text timestamp
        text session_id
        int count
    }

    active_time {
        int id PK
        text timestamp
        text session_id
        text type
        real duration_sec
    }

    event_catalog {
        text name PK
        text first_seen_at
        text last_seen_at
        text first_seen_version
        text last_seen_version
    }

    metric_catalog {
        text name PK
        text first_seen_at
        text last_seen_at
        text first_seen_version
        text last_seen_version
    }

    raw_spans {
        int id PK
        text span_name
        text trace_id
        text span_id
        text parent_span_id
        int kind
        int flags
        text time_unix_nano
        text end_time_unix_nano
        int status_code
        text status_message
        int dropped_attributes_count
        int dropped_events_count
        int dropped_links_count
    }

    raw_span_attributes {
        int raw_span_id PK,FK
        text key PK
        int idx PK
        text value_type
        text value
    }

    raw_span_events {
        int raw_span_id PK,FK
        int seq PK
        text name
        text time_unix_nano
        int dropped_attributes_count
    }

    raw_span_event_attributes {
        int raw_span_id PK,FK
        int seq PK,FK
        text key PK
        int idx PK
        text value_type
        text value
    }

    raw_span_links {
        int raw_span_id PK,FK
        int seq PK
        text trace_id
        text span_id
        int flags
        int dropped_attributes_count
    }

    raw_span_link_attributes {
        int raw_span_id PK,FK
        int seq PK,FK
        text key PK
        int idx PK
        text value_type
        text value
    }

    tool_names {
        text tool_name PK
        text tool_name_safe
    }

    agents {
        text agent_id PK
        text parent_agent_id FK
        text workflow_run_id FK
    }

    workflow_runs {
        text workflow_run_id PK
        text workflow_name
    }

    spans {
        text trace_id PK
        text span_id PK
        text parent_span_id
        text name
        text session_id FK
        text start_time
        text end_time
        int status_code
        text status_message
    }

    interaction_spans {
        text trace_id PK
        text span_id PK
        text user_prompt
        int user_prompt_length
        int interaction_sequence
        text parent_source
        int duration_ms
    }

    llm_request_spans {
        text trace_id PK
        text span_id PK
        text model
        text query_source_safe
        text agent_id FK
        int duration_ms
        int ttft_ms
        int input_tokens
        int output_tokens
        int cache_read_tokens
        int cache_creation_tokens
        text request_id
        int success
        text stop_reason
    }

    tool_spans {
        text trace_id PK
        text span_id PK
        text tool_name FK
        text tool_use_id
        int duration_ms
        int result_tokens
        text agent_id FK
        text file_path
        text full_command
        text skill_name
        text subagent_type
    }

    tool_execution_spans {
        text trace_id PK
        text span_id PK
        text tool_use_id
        int duration_ms
        int success
        text error
    }

    tool_blocked_on_user_spans {
        text trace_id PK
        text span_id PK
        int duration_ms
        text decision
        text source
    }

    tool_outputs {
        text trace_id PK
        text span_id PK
        text timestamp
        text content
        text output
        text diff
        text file_path
        text bash_command
    }

    sessions ||--o{ spans : "session_id"
    spans ||--o| interaction_spans : "trace_id, span_id"
    spans ||--o| llm_request_spans : "trace_id, span_id"
    spans ||--o| tool_spans : "trace_id, span_id"
    spans ||--o| tool_execution_spans : "trace_id, span_id"
    spans ||--o| tool_blocked_on_user_spans : "trace_id, span_id"
    spans ||--o| tool_outputs : "trace_id, span_id"
    tool_names ||--o{ tool_spans : "tool_name"
    agents |o--o{ llm_request_spans : "agent_id"
    agents |o--o{ tool_spans : "agent_id"
    agents |o--o{ agents : "parent_agent_id"
    workflow_runs |o--o{ agents : "workflow_run_id"
    raw_logs ||--o{ raw_log_attributes : "raw_log_id"
    raw_metrics ||--o{ raw_metric_attributes : "raw_metric_id"
    raw_spans ||--o{ raw_span_attributes : "raw_span_id"
    raw_spans ||--o{ raw_span_events : "raw_span_id"
    raw_span_events ||--o{ raw_span_event_attributes : "raw_span_id, seq"
    raw_spans ||--o{ raw_span_links : "raw_span_id"
    raw_span_links ||--o{ raw_span_link_attributes : "raw_span_id, seq"
    sessions ||--o{ skill_events : "session_id"
    sessions ||--o{ plugin_events : "session_id"
    sessions ||--o{ api_requests : "session_id"
    sessions ||--o{ api_errors : "session_id"
    sessions ||--o{ user_prompt : "session_id"
    sessions ||--o{ compaction : "session_id"
    sessions ||--o{ subagent_completions : "session_id"
    sessions ||--o{ tool_results : "session_id"
    sessions ||--o{ hook_executions : "session_id"
    sessions ||--o{ tool_decisions : "session_id"
    sessions ||--o{ session_counts : "session_id"
    sessions ||--o{ active_time : "session_id"
    sessions ||--o{ usage_events : "session_id"
    plugins ||--o{ skill_events : "plugin_id"
    plugins ||--o{ plugin_events : "plugin_id"
    plugins ||--o{ usage_events : "plugin_id"
    usage_events ||--o| cost_amounts : "usage_event_id"
    usage_events ||--o{ token_amounts : "usage_event_id"
```

</details>

## D1 クエリ例

```sql
-- Skill 別の使用回数
SELECT skill_name, COUNT(*) AS cnt FROM skill_events
GROUP BY skill_name ORDER BY cnt DESC;

-- 日別・Skill 別の使用回数
SELECT date(timestamp) AS day, skill_name, COUNT(*) AS cnt
FROM skill_events
GROUP BY day, skill_name ORDER BY day DESC, cnt DESC;

-- Plugin 別のコスト合計
SELECT p.plugin_name, SUM(ca.cost_usd) AS total_usd
FROM usage_events ue
JOIN cost_amounts ca ON ca.usage_event_id = ue.id
JOIN plugins p ON ue.plugin_id = p.id
GROUP BY p.plugin_name ORDER BY total_usd DESC;

-- Subagent 種別ごとのトークン内訳
SELECT
  ue.agent_name,
  ue.model,
  SUM(CASE WHEN ta.token_type = 'input' THEN ta.token_count ELSE 0 END) AS input_tokens,
  SUM(CASE WHEN ta.token_type = 'output' THEN ta.token_count ELSE 0 END) AS output_tokens,
  SUM(CASE WHEN ta.token_type = 'cacheCreation' THEN ta.token_count ELSE 0 END) AS cache_creation_input_tokens,
  SUM(CASE WHEN ta.token_type = 'cacheRead' THEN ta.token_count ELSE 0 END) AS cache_read_input_tokens
FROM usage_events ue
JOIN token_amounts ta ON ta.usage_event_id = ue.id
WHERE ue.query_source = 'subagent'
GROUP BY ue.agent_name, ue.model
ORDER BY output_tokens DESC;

-- Subagent 種別ごとのコスト合計
SELECT
  ue.agent_name,
  ue.model,
  ue.speed,
  ue.effort,
  COUNT(*) AS requests,
  SUM(ca.cost_usd) AS total_usd
FROM usage_events ue
JOIN cost_amounts ca ON ca.usage_event_id = ue.id
WHERE ue.query_source = 'subagent'
GROUP BY ue.agent_name, ue.model, ue.speed, ue.effort
ORDER BY total_usd DESC;

-- 直近のセッション一覧
SELECT id, user_email, app_version, first_seen_at, last_seen_at
FROM sessions
ORDER BY last_seen_at DESC
LIMIT 10;
```

## 開発と運用

### 開発コマンド

| コマンド | 内容 |
| --- | --- |
| `bun run dev` | ローカルサーバーを起動する |
| `bun run dev --test-scheduled` | Cron ハンドラーのローカルテストを有効にして起動する |
| `bun run ai-check` | フォーマット、Lint、型チェックを一括実行する |
| `bun run test` | テストを実行する |
| `bun run db:generate` | スキーマ変更からマイグレーションを生成する |
| `bun run db:migrate:local` | ローカル D1 にマイグレーションを適用する |
| `bun run db:migrate:remote` | 本番 D1 にマイグレーションを適用する |
| `bun run deploy` | 本番環境にデプロイする |

### 新しいイベント・メトリクスの追加

未収集のイベントやメトリクスを構造化テーブルに追加する場合、既存ロジックの変更は不要で追加のみで対応できる。

イベント（`/v1/logs`）を追加する場合:

1. `src/db/schema.ts` にテーブル定義と Insert 型を追加する。
2. `src/lib/otlp.ts` の `EVENT` 定数にイベント名を追加する。
3. `src/routes/logs.ts` に `eventName === EVENT.XXX` の分岐を追加する。
4. マイグレーションを生成して適用する。

メトリクス（`/v1/metrics`）を追加する場合:

1. `src/db/schema.ts` にテーブル定義と Insert 型を追加する。
2. `src/lib/otlp.ts` の `METRIC` 定数にメトリクス名を追加する。
3. `src/routes/metrics.ts` に `metricName === METRIC.XXX` の分岐を追加する。
4. マイグレーションを生成して適用する。

```bash
bun run db:generate
bun run db:migrate:local   # ローカルで動作確認
bun run db:migrate:remote  # 本番に反映
```

### トークンのローテーション

トークンが漏洩した場合は、以下の手順で入れ替える。

1. `bunx cf workers secrets update OTEL_BEARER_TOKEN --worker cc-monitor-worker --type secret_text` で新しいトークンを登録する。
2. `~/.claude/settings.json` の `OTEL_EXPORTER_OTLP_HEADERS` を新しいトークンに書き換える。
