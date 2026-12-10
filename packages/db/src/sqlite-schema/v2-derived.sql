CREATE TRIGGER revoke_telegram_channel_history AFTER UPDATE OF channel_ids,user_ids,deleted_at ON bot_channel_routes
WHEN NOT canopy_array_subset(OLD.channel_ids, NEW.channel_ids)
  OR NOT canopy_array_subset(OLD.user_ids, NEW.user_ids)
  OR (OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL)
BEGIN
  DELETE FROM telegram_channel_history
  WHERE route_id = NEW.id AND (
    NEW.deleted_at IS NOT NULL
    OR channel_id NOT IN (SELECT atom FROM json_tree(NEW.channel_ids) WHERE type IN ('text','null'))
    OR author_id NOT IN (SELECT atom FROM json_tree(NEW.user_ids) WHERE type IN ('text','null'))
  );
END;
