CREATE TABLE `assistant_responses` (
	`message_uuid` text NOT NULL,
	`tool_use_id` text DEFAULT '' NOT NULL,
	`timestamp` text NOT NULL,
	`session_id` text NOT NULL,
	`prompt_id` text,
	`agent_id` text,
	`request_id` text,
	`model` text NOT NULL,
	`query_source` text,
	`response` text NOT NULL,
	`response_original_length` integer NOT NULL,
	PRIMARY KEY(`message_uuid`, `tool_use_id`),
	FOREIGN KEY (`session_id`) REFERENCES `sessions`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`agent_id`) REFERENCES `agents`(`agent_id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `assistant_responses_timestamp_idx` ON `assistant_responses` (`timestamp`);--> statement-breakpoint
CREATE INDEX `assistant_responses_session_time_idx` ON `assistant_responses` (`session_id`,`timestamp`);--> statement-breakpoint
CREATE INDEX `assistant_responses_request_id_idx` ON `assistant_responses` (`request_id`);--> statement-breakpoint
-- raw_logs に残っている assistant_response のうち、本文が伏せ字でないものを移す
CREATE VIEW `__assistant_response_backfill` AS
SELECT * FROM (
SELECT
	l.`time_unix_nano`,
	MAX(CASE WHEN a.`key` = 'message.uuid' THEN a.`value` END) AS `message_uuid`,
	MAX(CASE WHEN a.`key` = 'tool_use_id' THEN a.`value` END) AS `tool_use_id`,
	MAX(CASE WHEN a.`key` = 'session.id' THEN a.`value` END) AS `session_id`,
	MAX(CASE WHEN a.`key` = 'prompt.id' THEN a.`value` END) AS `prompt_id`,
	MAX(CASE WHEN a.`key` = 'agent_id' THEN a.`value` END) AS `agent_id`,
	MAX(CASE WHEN a.`key` = 'request_id' THEN a.`value` END) AS `request_id`,
	MAX(CASE WHEN a.`key` = 'model' THEN a.`value` END) AS `model`,
	MAX(CASE WHEN a.`key` = 'query_source' THEN a.`value` END) AS `query_source`,
	MAX(CASE WHEN a.`key` = 'response' THEN a.`value` END) AS `response`,
	MAX(CASE WHEN a.`key` = 'response_length' THEN a.`value` END) AS `response_length`
FROM `raw_logs` l
JOIN `raw_log_attributes` a ON a.`raw_log_id` = l.`id` AND a.`idx` = 0
WHERE l.`id` IN (
	SELECT `raw_log_id` FROM `raw_log_attributes`
	WHERE `key` = 'event.name' AND `value` = 'assistant_response'
)
GROUP BY l.`id`
)
WHERE `message_uuid` IS NOT NULL
	AND `response` IS NOT NULL
	AND `response` <> '<REDACTED>'
	AND `session_id` IN (SELECT `id` FROM `sessions`);--> statement-breakpoint
INSERT OR IGNORE INTO `agents` (`agent_id`)
SELECT DISTINCT `agent_id` FROM `__assistant_response_backfill` WHERE `agent_id` IS NOT NULL;--> statement-breakpoint
INSERT OR IGNORE INTO `assistant_responses` (
	`message_uuid`, `tool_use_id`, `timestamp`, `session_id`, `prompt_id`, `agent_id`,
	`request_id`, `model`, `query_source`, `response`, `response_original_length`
)
SELECT
	`message_uuid`,
	COALESCE(`tool_use_id`, ''),
	-- nanoToIso と同じ YYYY-MM-DDTHH:MM:SS.sssZ にそろえる
	strftime('%Y-%m-%dT%H:%M:%S', CAST(`time_unix_nano` AS INTEGER) / 1000000000, 'unixepoch')
		|| printf('.%03dZ', CAST(`time_unix_nano` AS INTEGER) / 1000000 % 1000),
	`session_id`,
	`prompt_id`,
	`agent_id`,
	`request_id`,
	COALESCE(`model`, ''),
	`query_source`,
	`response`,
	COALESCE(CAST(`response_length` AS INTEGER), length(`response`))
FROM `__assistant_response_backfill`;--> statement-breakpoint
DROP VIEW `__assistant_response_backfill`;