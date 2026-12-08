CREATE TABLE `interaction_spans` (
	`trace_id` text NOT NULL,
	`span_id` text NOT NULL,
	`user_prompt` text NOT NULL,
	`user_prompt_length` integer NOT NULL,
	`interaction_sequence` integer NOT NULL,
	`parent_source` text,
	`duration_ms` integer NOT NULL,
	PRIMARY KEY(`trace_id`, `span_id`),
	FOREIGN KEY (`trace_id`,`span_id`) REFERENCES `spans`(`trace_id`,`span_id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `llm_request_spans` (
	`trace_id` text NOT NULL,
	`span_id` text NOT NULL,
	`model` text NOT NULL,
	`query_source` text,
	`query_source_safe` text,
	`agent_id` text,
	`parent_agent_id` text,
	`workflow_run_id` text,
	`workflow_name` text,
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
	FOREIGN KEY (`trace_id`,`span_id`) REFERENCES `spans`(`trace_id`,`span_id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `llm_request_spans_request_id_idx` ON `llm_request_spans` (`request_id`);--> statement-breakpoint
CREATE INDEX `llm_request_spans_model_idx` ON `llm_request_spans` (`model`);--> statement-breakpoint
CREATE TABLE `raw_spans` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`timestamp` text NOT NULL,
	`span_name` text NOT NULL,
	`raw` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `raw_spans_timestamp_idx` ON `raw_spans` (`timestamp`);--> statement-breakpoint
CREATE INDEX `raw_spans_span_name_idx` ON `raw_spans` (`span_name`);--> statement-breakpoint
CREATE TABLE `spans` (
	`trace_id` text NOT NULL,
	`span_id` text NOT NULL,
	`parent_span_id` text DEFAULT '' NOT NULL,
	`name` text NOT NULL,
	`session_id` text NOT NULL,
	`start_time` text NOT NULL,
	`end_time` text NOT NULL,
	`status_code` integer DEFAULT 0 NOT NULL,
	`status_message` text DEFAULT '' NOT NULL,
	PRIMARY KEY(`trace_id`, `span_id`),
	FOREIGN KEY (`session_id`) REFERENCES `sessions`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `spans_start_time_idx` ON `spans` (`start_time`);--> statement-breakpoint
CREATE INDEX `spans_session_time_idx` ON `spans` (`session_id`,`start_time`);--> statement-breakpoint
CREATE INDEX `spans_name_time_idx` ON `spans` (`name`,`start_time`);--> statement-breakpoint
CREATE TABLE `tool_blocked_on_user_spans` (
	`trace_id` text NOT NULL,
	`span_id` text NOT NULL,
	`duration_ms` integer NOT NULL,
	`decision` text NOT NULL,
	`source` text,
	PRIMARY KEY(`trace_id`, `span_id`),
	FOREIGN KEY (`trace_id`,`span_id`) REFERENCES `spans`(`trace_id`,`span_id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `tool_execution_spans` (
	`trace_id` text NOT NULL,
	`span_id` text NOT NULL,
	`tool_use_id` text NOT NULL,
	`duration_ms` integer NOT NULL,
	`success` integer NOT NULL,
	`error` text,
	`error_class` text,
	PRIMARY KEY(`trace_id`, `span_id`),
	FOREIGN KEY (`trace_id`,`span_id`) REFERENCES `spans`(`trace_id`,`span_id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `tool_execution_spans_tool_use_id_idx` ON `tool_execution_spans` (`tool_use_id`);--> statement-breakpoint
CREATE TABLE `tool_outputs` (
	`trace_id` text NOT NULL,
	`span_id` text NOT NULL,
	`timestamp` text NOT NULL,
	`content` text,
	`content_truncated` integer,
	`content_original_length` integer,
	`output` text,
	`output_truncated` integer,
	`output_original_length` integer,
	`diff` text,
	`diff_truncated` integer,
	`diff_original_length` integer,
	`file_path` text,
	`bash_command` text,
	PRIMARY KEY(`trace_id`, `span_id`),
	FOREIGN KEY (`trace_id`,`span_id`) REFERENCES `spans`(`trace_id`,`span_id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `tool_spans` (
	`trace_id` text NOT NULL,
	`span_id` text NOT NULL,
	`tool_name` text NOT NULL,
	`tool_name_safe` text,
	`tool_use_id` text NOT NULL,
	`duration_ms` integer NOT NULL,
	`result_tokens` integer,
	`bash_command_class` text,
	`bash_argv0` text,
	`agent_id` text,
	`parent_agent_id` text,
	`workflow_run_id` text,
	`workflow_name` text,
	`file_path` text,
	`full_command` text,
	`skill_name` text,
	`subagent_type` text,
	PRIMARY KEY(`trace_id`, `span_id`),
	FOREIGN KEY (`trace_id`,`span_id`) REFERENCES `spans`(`trace_id`,`span_id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `tool_spans_tool_name_idx` ON `tool_spans` (`tool_name`);--> statement-breakpoint
CREATE INDEX `tool_spans_tool_use_id_idx` ON `tool_spans` (`tool_use_id`);