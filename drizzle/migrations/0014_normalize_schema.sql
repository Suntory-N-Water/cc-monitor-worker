-- Issue #2: 正規形違反の解消。既存データを新しい構造へ移してから旧列・旧テーブルを削除する。
PRAGMA defer_foreign_keys = on;--> statement-breakpoint

-- tool_spans.tool_name_safe を tool_names へ分離する
CREATE TABLE `tool_names` (
	`tool_name` text PRIMARY KEY NOT NULL,
	`tool_name_safe` text
);
--> statement-breakpoint
INSERT INTO `tool_names` (`tool_name`, `tool_name_safe`)
SELECT `tool_name`, MAX(`tool_name_safe`) FROM `tool_spans` GROUP BY `tool_name`;--> statement-breakpoint

-- parent_agent_id・workflow_run_id・workflow_name を agents・workflow_runs へ分離する
CREATE TABLE `workflow_runs` (
	`workflow_run_id` text PRIMARY KEY NOT NULL,
	`workflow_name` text
);
--> statement-breakpoint
INSERT INTO `workflow_runs` (`workflow_run_id`, `workflow_name`)
SELECT `workflow_run_id`, MAX(`workflow_name`)
FROM (
	SELECT `workflow_run_id`, `workflow_name` FROM `llm_request_spans`
	UNION ALL
	SELECT `workflow_run_id`, `workflow_name` FROM `tool_spans`
)
WHERE `workflow_run_id` IS NOT NULL
GROUP BY `workflow_run_id`;--> statement-breakpoint
CREATE TABLE `agents` (
	`agent_id` text PRIMARY KEY NOT NULL,
	`parent_agent_id` text,
	`workflow_run_id` text,
	FOREIGN KEY (`parent_agent_id`) REFERENCES `agents`(`agent_id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`workflow_run_id`) REFERENCES `workflow_runs`(`workflow_run_id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
INSERT INTO `agents` (`agent_id`)
SELECT DISTINCT `parent_agent_id`
FROM (
	SELECT `parent_agent_id` FROM `llm_request_spans`
	UNION ALL
	SELECT `parent_agent_id` FROM `tool_spans`
)
WHERE `parent_agent_id` IS NOT NULL;--> statement-breakpoint
INSERT INTO `agents` (`agent_id`, `parent_agent_id`, `workflow_run_id`)
SELECT `agent_id`, MAX(`parent_agent_id`), MAX(`workflow_run_id`)
FROM (
	SELECT `agent_id`, `parent_agent_id`, `workflow_run_id` FROM `llm_request_spans`
	UNION ALL
	SELECT `agent_id`, `parent_agent_id`, `workflow_run_id` FROM `tool_spans`
)
WHERE `agent_id` IS NOT NULL
GROUP BY `agent_id`
ON CONFLICT (`agent_id`) DO UPDATE SET
	`parent_agent_id` = excluded.`parent_agent_id`,
	`workflow_run_id` = excluded.`workflow_run_id`;--> statement-breakpoint

CREATE TABLE `__new_tool_spans` (
	`trace_id` text NOT NULL,
	`span_id` text NOT NULL,
	`tool_name` text NOT NULL,
	`tool_use_id` text NOT NULL,
	`duration_ms` integer NOT NULL,
	`result_tokens` integer,
	`bash_command_class` text,
	`bash_argv0` text,
	`agent_id` text,
	`file_path` text,
	`full_command` text,
	`skill_name` text,
	`subagent_type` text,
	PRIMARY KEY(`trace_id`, `span_id`),
	FOREIGN KEY (`tool_name`) REFERENCES `tool_names`(`tool_name`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`agent_id`) REFERENCES `agents`(`agent_id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`trace_id`,`span_id`) REFERENCES `spans`(`trace_id`,`span_id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
INSERT INTO `__new_tool_spans`
	(`trace_id`, `span_id`, `tool_name`, `tool_use_id`, `duration_ms`, `result_tokens`, `bash_command_class`,
	 `bash_argv0`, `agent_id`, `file_path`, `full_command`, `skill_name`, `subagent_type`)
SELECT `trace_id`, `span_id`, `tool_name`, `tool_use_id`, `duration_ms`, `result_tokens`, `bash_command_class`,
	`bash_argv0`, `agent_id`, `file_path`, `full_command`, `skill_name`, `subagent_type`
FROM `tool_spans`;--> statement-breakpoint
DROP TABLE `tool_spans`;--> statement-breakpoint
ALTER TABLE `__new_tool_spans` RENAME TO `tool_spans`;--> statement-breakpoint
CREATE INDEX `tool_spans_tool_name_idx` ON `tool_spans` (`tool_name`);--> statement-breakpoint
CREATE INDEX `tool_spans_tool_use_id_idx` ON `tool_spans` (`tool_use_id`);--> statement-breakpoint

-- llm_request_spans から query_source とエージェントの属性を削除する
CREATE TABLE `__new_llm_request_spans` (
	`trace_id` text NOT NULL,
	`span_id` text NOT NULL,
	`model` text NOT NULL,
	`query_source_safe` text,
	`agent_id` text,
	`speed` text,
	`effort` text,
	`llm_request_context` text,
	`duration_ms` integer NOT NULL,
	`ttft_ms` integer,
	`first_content_ms` integer,
	`input_tokens` integer NOT NULL,
	`output_tokens` integer NOT NULL,
	`cache_read_tokens` integer NOT NULL,
	`cache_creation_tokens` integer NOT NULL,
	`request_id` text,
	`client_request_id` text,
	`attempt` integer NOT NULL,
	`success` integer NOT NULL,
	`status_code` integer,
	`error` text,
	`error_class` text,
	`has_tool_call` integer,
	`stop_reason` text,
	PRIMARY KEY(`trace_id`, `span_id`),
	FOREIGN KEY (`agent_id`) REFERENCES `agents`(`agent_id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`trace_id`,`span_id`) REFERENCES `spans`(`trace_id`,`span_id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
INSERT INTO `__new_llm_request_spans`
	(`trace_id`, `span_id`, `model`, `query_source_safe`, `agent_id`, `speed`, `effort`, `llm_request_context`,
	 `duration_ms`, `ttft_ms`, `first_content_ms`, `input_tokens`, `output_tokens`, `cache_read_tokens`,
	 `cache_creation_tokens`, `request_id`, `client_request_id`, `attempt`, `success`, `status_code`, `error`,
	 `error_class`, `has_tool_call`, `stop_reason`)
SELECT `trace_id`, `span_id`, `model`, `query_source_safe`, `agent_id`, `speed`, `effort`, `llm_request_context`,
	`duration_ms`, `ttft_ms`, `first_content_ms`, `input_tokens`, `output_tokens`, `cache_read_tokens`,
	`cache_creation_tokens`, `request_id`, `client_request_id`, `attempt`, `success`, `status_code`, `error`,
	`error_class`, `has_tool_call`, `stop_reason`
FROM `llm_request_spans`;--> statement-breakpoint
DROP TABLE `llm_request_spans`;--> statement-breakpoint
ALTER TABLE `__new_llm_request_spans` RENAME TO `llm_request_spans`;--> statement-breakpoint
CREATE INDEX `llm_request_spans_request_id_idx` ON `llm_request_spans` (`request_id`);--> statement-breakpoint
CREATE INDEX `llm_request_spans_model_idx` ON `llm_request_spans` (`model`);--> statement-breakpoint

ALTER TABLE `api_requests` DROP COLUMN `cost_usd_micros`;--> statement-breakpoint
ALTER TABLE `tool_outputs` DROP COLUMN `content_truncated`;--> statement-breakpoint
ALTER TABLE `tool_outputs` DROP COLUMN `output_truncated`;--> statement-breakpoint
ALTER TABLE `tool_outputs` DROP COLUMN `diff_truncated`;--> statement-breakpoint

-- raw_* の JSON を固定フィールドの列と、属性・イベント・リンクの行に分解する。
-- 属性は1キー1行（配列値は1要素1行）とし、値は文字列ならそのまま、それ以外は JSON 表記で持つ。
-- timeUnixNano を持たない旧行は timestamp（ミリ秒精度の ISO 8601）から復元する。
DROP INDEX `raw_logs_timestamp_idx`;--> statement-breakpoint
DROP INDEX `raw_logs_event_name_idx`;--> statement-breakpoint
ALTER TABLE `raw_logs` RENAME TO `__old_raw_logs`;--> statement-breakpoint
CREATE TABLE `raw_logs` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`time_unix_nano` text NOT NULL,
	`observed_time_unix_nano` text,
	`trace_id` text,
	`span_id` text,
	`flags` integer,
	`body` text,
	`dropped_attributes_count` integer
);
--> statement-breakpoint
CREATE INDEX `raw_logs_time_unix_nano_idx` ON `raw_logs` (`time_unix_nano`);--> statement-breakpoint
CREATE TABLE `raw_log_attributes` (
	`raw_log_id` integer NOT NULL,
	`key` text NOT NULL,
	`idx` integer NOT NULL,
	`value_type` text,
	`value` text,
	PRIMARY KEY(`raw_log_id`, `key`, `idx`),
	FOREIGN KEY (`raw_log_id`) REFERENCES `raw_logs`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
INSERT INTO `raw_logs`
	(`id`, `time_unix_nano`, `observed_time_unix_nano`, `trace_id`, `span_id`, `flags`, `body`, `dropped_attributes_count`)
SELECT
	`id`,
	COALESCE(
		json_extract(`raw`, '$.timeUnixNano'),
		CAST(CAST(strftime('%s', `timestamp`) AS INTEGER) * 1000000000
			+ CAST(substr(`timestamp`, 21, 3) AS INTEGER) * 1000000 AS TEXT)
	),
	json_extract(`raw`, '$.observedTimeUnixNano'),
	json_extract(`raw`, '$.traceId'),
	json_extract(`raw`, '$.spanId'),
	json_extract(`raw`, '$.flags'),
	json_extract(`raw`, '$.body.stringValue'),
	json_extract(`raw`, '$.droppedAttributesCount')
FROM `__old_raw_logs`;--> statement-breakpoint
-- raw_log_attributes は約100万行になり、D1 の1クエリあたりの実行制限を超えるため 0015〜0020 で分けて移す

DROP INDEX `raw_metrics_timestamp_idx`;--> statement-breakpoint
DROP INDEX `raw_metrics_metric_name_idx`;--> statement-breakpoint
ALTER TABLE `raw_metrics` RENAME TO `__old_raw_metrics`;--> statement-breakpoint
CREATE TABLE `raw_metrics` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`metric_name` text,
	`time_unix_nano` text NOT NULL,
	`start_time_unix_nano` text,
	`as_double` real
);
--> statement-breakpoint
CREATE INDEX `raw_metrics_time_unix_nano_idx` ON `raw_metrics` (`time_unix_nano`);--> statement-breakpoint
CREATE INDEX `raw_metrics_metric_name_idx` ON `raw_metrics` (`metric_name`);--> statement-breakpoint
CREATE TABLE `raw_metric_attributes` (
	`raw_metric_id` integer NOT NULL,
	`key` text NOT NULL,
	`idx` integer NOT NULL,
	`value_type` text,
	`value` text,
	PRIMARY KEY(`raw_metric_id`, `key`, `idx`),
	FOREIGN KEY (`raw_metric_id`) REFERENCES `raw_metrics`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
INSERT INTO `raw_metrics` (`id`, `metric_name`, `time_unix_nano`, `start_time_unix_nano`, `as_double`)
SELECT
	`id`,
	`metric_name`,
	COALESCE(
		json_extract(`raw`, '$.timeUnixNano'),
		CAST(CAST(strftime('%s', `timestamp`) AS INTEGER) * 1000000000
			+ CAST(substr(`timestamp`, 21, 3) AS INTEGER) * 1000000 AS TEXT)
	),
	json_extract(`raw`, '$.startTimeUnixNano'),
	COALESCE(json_extract(`raw`, '$.asDouble'), CAST(json_extract(`raw`, '$.asInt') AS REAL))
FROM `__old_raw_metrics`;--> statement-breakpoint
INSERT INTO `raw_metric_attributes` (`raw_metric_id`, `key`, `idx`, `value_type`, `value`)
SELECT
	o.`id`,
	json_extract(a.value, '$.key'),
	COALESCE(e.key, 0),
	v.key,
	CASE
		WHEN v.key = 'arrayValue' THEN CASE WHEN ev.type = 'text' THEN ev.value ELSE e.value -> ev.fullkey END
		WHEN v.type = 'text' THEN v.value
		ELSE a.value -> v.fullkey
	END
FROM `__old_raw_metrics` o
JOIN json_each(o.`raw`, '$.attributes') a
LEFT JOIN json_each(a.value, '$.value') v
LEFT JOIN json_each(a.value, '$.value.arrayValue.values') e
LEFT JOIN json_each(e.value) ev;--> statement-breakpoint
DROP TABLE `__old_raw_metrics`;--> statement-breakpoint

DROP INDEX `raw_spans_timestamp_idx`;--> statement-breakpoint
DROP INDEX `raw_spans_span_name_idx`;--> statement-breakpoint
ALTER TABLE `raw_spans` RENAME TO `__old_raw_spans`;--> statement-breakpoint
CREATE TABLE `raw_spans` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`span_name` text NOT NULL,
	`trace_id` text NOT NULL,
	`span_id` text NOT NULL,
	`parent_span_id` text,
	`kind` integer,
	`flags` integer,
	`time_unix_nano` text NOT NULL,
	`end_time_unix_nano` text,
	`status_code` integer,
	`status_message` text,
	`dropped_attributes_count` integer,
	`dropped_events_count` integer,
	`dropped_links_count` integer
);
--> statement-breakpoint
CREATE INDEX `raw_spans_time_unix_nano_idx` ON `raw_spans` (`time_unix_nano`);--> statement-breakpoint
CREATE INDEX `raw_spans_span_name_idx` ON `raw_spans` (`span_name`);--> statement-breakpoint
CREATE TABLE `raw_span_attributes` (
	`raw_span_id` integer NOT NULL,
	`key` text NOT NULL,
	`idx` integer NOT NULL,
	`value_type` text,
	`value` text,
	PRIMARY KEY(`raw_span_id`, `key`, `idx`),
	FOREIGN KEY (`raw_span_id`) REFERENCES `raw_spans`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `raw_span_events` (
	`raw_span_id` integer NOT NULL,
	`seq` integer NOT NULL,
	`name` text NOT NULL,
	`time_unix_nano` text,
	`dropped_attributes_count` integer,
	PRIMARY KEY(`raw_span_id`, `seq`),
	FOREIGN KEY (`raw_span_id`) REFERENCES `raw_spans`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `raw_span_event_attributes` (
	`raw_span_id` integer NOT NULL,
	`seq` integer NOT NULL,
	`key` text NOT NULL,
	`idx` integer NOT NULL,
	`value_type` text,
	`value` text,
	PRIMARY KEY(`raw_span_id`, `seq`, `key`, `idx`),
	FOREIGN KEY (`raw_span_id`,`seq`) REFERENCES `raw_span_events`(`raw_span_id`,`seq`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `raw_span_links` (
	`raw_span_id` integer NOT NULL,
	`seq` integer NOT NULL,
	`trace_id` text,
	`span_id` text,
	`flags` integer,
	`dropped_attributes_count` integer,
	PRIMARY KEY(`raw_span_id`, `seq`),
	FOREIGN KEY (`raw_span_id`) REFERENCES `raw_spans`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `raw_span_link_attributes` (
	`raw_span_id` integer NOT NULL,
	`seq` integer NOT NULL,
	`key` text NOT NULL,
	`idx` integer NOT NULL,
	`value_type` text,
	`value` text,
	PRIMARY KEY(`raw_span_id`, `seq`, `key`, `idx`),
	FOREIGN KEY (`raw_span_id`,`seq`) REFERENCES `raw_span_links`(`raw_span_id`,`seq`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
INSERT INTO `raw_spans`
	(`id`, `span_name`, `trace_id`, `span_id`, `parent_span_id`, `kind`, `flags`, `time_unix_nano`,
	 `end_time_unix_nano`, `status_code`, `status_message`, `dropped_attributes_count`, `dropped_events_count`,
	 `dropped_links_count`)
SELECT
	`id`,
	`span_name`,
	json_extract(`raw`, '$.traceId'),
	json_extract(`raw`, '$.spanId'),
	json_extract(`raw`, '$.parentSpanId'),
	json_extract(`raw`, '$.kind'),
	json_extract(`raw`, '$.flags'),
	COALESCE(
		json_extract(`raw`, '$.startTimeUnixNano'),
		CAST(CAST(strftime('%s', `timestamp`) AS INTEGER) * 1000000000
			+ CAST(substr(`timestamp`, 21, 3) AS INTEGER) * 1000000 AS TEXT)
	),
	json_extract(`raw`, '$.endTimeUnixNano'),
	json_extract(`raw`, '$.status.code'),
	json_extract(`raw`, '$.status.message'),
	json_extract(`raw`, '$.droppedAttributesCount'),
	json_extract(`raw`, '$.droppedEventsCount'),
	json_extract(`raw`, '$.droppedLinksCount')
FROM `__old_raw_spans`;--> statement-breakpoint
INSERT INTO `raw_span_attributes` (`raw_span_id`, `key`, `idx`, `value_type`, `value`)
SELECT
	o.`id`,
	json_extract(a.value, '$.key'),
	COALESCE(e.key, 0),
	v.key,
	CASE
		WHEN v.key = 'arrayValue' THEN CASE WHEN ev.type = 'text' THEN ev.value ELSE e.value -> ev.fullkey END
		WHEN v.type = 'text' THEN v.value
		ELSE a.value -> v.fullkey
	END
FROM `__old_raw_spans` o
JOIN json_each(o.`raw`, '$.attributes') a
LEFT JOIN json_each(a.value, '$.value') v
LEFT JOIN json_each(a.value, '$.value.arrayValue.values') e
LEFT JOIN json_each(e.value) ev;--> statement-breakpoint
INSERT INTO `raw_span_events` (`raw_span_id`, `seq`, `name`, `time_unix_nano`, `dropped_attributes_count`)
SELECT
	o.`id`,
	s.key,
	json_extract(s.value, '$.name'),
	json_extract(s.value, '$.timeUnixNano'),
	json_extract(s.value, '$.droppedAttributesCount')
FROM `__old_raw_spans` o
JOIN json_each(o.`raw`, '$.events') s;--> statement-breakpoint
INSERT INTO `raw_span_event_attributes` (`raw_span_id`, `seq`, `key`, `idx`, `value_type`, `value`)
SELECT
	o.`id`,
	s.key,
	json_extract(a.value, '$.key'),
	COALESCE(e.key, 0),
	v.key,
	CASE
		WHEN v.key = 'arrayValue' THEN CASE WHEN ev.type = 'text' THEN ev.value ELSE e.value -> ev.fullkey END
		WHEN v.type = 'text' THEN v.value
		ELSE a.value -> v.fullkey
	END
FROM `__old_raw_spans` o
JOIN json_each(o.`raw`, '$.events') s
JOIN json_each(s.value, '$.attributes') a
LEFT JOIN json_each(a.value, '$.value') v
LEFT JOIN json_each(a.value, '$.value.arrayValue.values') e
LEFT JOIN json_each(e.value) ev;--> statement-breakpoint
INSERT INTO `raw_span_links` (`raw_span_id`, `seq`, `trace_id`, `span_id`, `flags`, `dropped_attributes_count`)
SELECT
	o.`id`,
	s.key,
	json_extract(s.value, '$.traceId'),
	json_extract(s.value, '$.spanId'),
	json_extract(s.value, '$.flags'),
	json_extract(s.value, '$.droppedAttributesCount')
FROM `__old_raw_spans` o
JOIN json_each(o.`raw`, '$.links') s;--> statement-breakpoint
INSERT INTO `raw_span_link_attributes` (`raw_span_id`, `seq`, `key`, `idx`, `value_type`, `value`)
SELECT
	o.`id`,
	s.key,
	json_extract(a.value, '$.key'),
	COALESCE(e.key, 0),
	v.key,
	CASE
		WHEN v.key = 'arrayValue' THEN CASE WHEN ev.type = 'text' THEN ev.value ELSE e.value -> ev.fullkey END
		WHEN v.type = 'text' THEN v.value
		ELSE a.value -> v.fullkey
	END
FROM `__old_raw_spans` o
JOIN json_each(o.`raw`, '$.links') s
JOIN json_each(s.value, '$.attributes') a
LEFT JOIN json_each(a.value, '$.value') v
LEFT JOIN json_each(a.value, '$.value.arrayValue.values') e
LEFT JOIN json_each(e.value) ev;--> statement-breakpoint
DROP TABLE `__old_raw_spans`;
