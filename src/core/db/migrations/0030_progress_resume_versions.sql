ALTER TABLE `watch_progress` ADD `resume_state` text;
--> statement-breakpoint
-- Put together as text: the SQLite of older Android versions may have no JSON functions. The device id is plain hex.
UPDATE `watch_progress`
SET `resume_state` = (
  SELECT '{"versions":[["' || `value` || '",1]],"positions":[{"device":"' || `value` || '","revision":1,"positionMs":'
    || `position_ms` || ',"durationMs":' || `duration_ms` || '}]}'
  FROM `sync_state` WHERE `key` = 'device_id'
)
WHERE `imported` = 0 AND `position_ms` > 0 AND `duration_ms` >= 0;
