-- __old_raw_logs に残った全行の属性を raw_log_attributes へ移し、__old_raw_logs を削除する
INSERT INTO `raw_log_attributes` (`raw_log_id`, `key`, `idx`, `value_type`, `value`)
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
FROM `__old_raw_logs` o
JOIN json_each(o.`raw`, '$.attributes') a
LEFT JOIN json_each(a.value, '$.value') v
LEFT JOIN json_each(a.value, '$.value.arrayValue.values') e
LEFT JOIN json_each(e.value) ev;--> statement-breakpoint
DROP TABLE `__old_raw_logs`;
