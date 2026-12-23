CREATE TABLE "app_meta" ("key" TEXT NOT NULL, "value" TEXT NOT NULL, PRIMARY KEY ("key"));
CREATE TABLE "body_metric_entries" ("id" TEXT NOT NULL, "local_date" TEXT NOT NULL, "metric" TEXT NOT NULL, "value" REAL NOT NULL, "source" TEXT NOT NULL DEFAULT 'manual', "health_uuid" TEXT NULL, "created_at" TEXT NOT NULL, PRIMARY KEY ("id"));
CREATE TABLE "engine_state_table" ("id" TEXT NOT NULL, "payload" TEXT NOT NULL, "updated_at" TEXT NOT NULL, PRIMARY KEY ("id"));
CREATE TABLE "food_servings" ("id" TEXT NOT NULL, "food_id" TEXT NOT NULL, "label" TEXT NOT NULL, "base_amount" REAL NOT NULL, "sort_order" INTEGER NOT NULL DEFAULT 0, PRIMARY KEY ("id"));
CREATE TABLE "foods" ("id" TEXT NOT NULL, "name" TEXT NOT NULL, "brand" TEXT NULL, "barcode" TEXT NULL, "serving_qty" REAL NOT NULL, "serving_unit" TEXT NOT NULL, "kcal_per_serving" REAL NOT NULL, "protein_g" REAL NOT NULL, "carb_g" REAL NOT NULL, "fat_g" REAL NOT NULL, "fiber_g" REAL NULL, "saturated_fat_g" REAL NULL, "trans_fat_g" REAL NULL, "cholesterol_mg" REAL NULL, "sodium_mg" REAL NULL, "sugar_g" REAL NULL, "source" TEXT NOT NULL, "is_favorite" INTEGER NOT NULL DEFAULT 0, PRIMARY KEY ("id"));
CREATE TABLE "goals" ("id" TEXT NOT NULL, "goal_type" TEXT NOT NULL, "start_date" TEXT NOT NULL, "start_weight_kg" REAL NULL, "target_weight_kg" REAL NULL, "rate_value" REAL NOT NULL, "rate_unit" TEXT NOT NULL DEFAULT 'mass_per_week', "status" TEXT NOT NULL DEFAULT 'active', "created_at" TEXT NOT NULL, "ended_at" TEXT NULL, PRIMARY KEY ("id"));
CREATE TABLE "log_entries" ("id" TEXT NOT NULL, "local_date" TEXT NOT NULL, "meal" TEXT NOT NULL, "food_id" TEXT NULL, "recipe_id" TEXT NULL, "quantity" REAL NOT NULL, "kcal" REAL NOT NULL, "protein_g" REAL NOT NULL, "carb_g" REAL NOT NULL, "fat_g" REAL NOT NULL, "health_uuid" TEXT NULL, "created_at" TEXT NOT NULL, "logged_time" TEXT NULL, "serving_label" TEXT NULL, "serving_amount" REAL NULL, PRIMARY KEY ("id"));
CREATE TABLE "programs" ("id" TEXT NOT NULL, "goal_type" TEXT NOT NULL, "rate_value" REAL NOT NULL, "rate_unit" TEXT NOT NULL, "diet_style" TEXT NOT NULL, "protein_policy" TEXT NOT NULL, "custom_protein_pct" INTEGER NULL, "custom_carb_pct" INTEGER NULL, "custom_fat_pct" INTEGER NULL, "program_style" TEXT NOT NULL DEFAULT 'coached', "macro_style" TEXT NULL, "protein_level" TEXT NOT NULL DEFAULT 'moderate', "day_plan" TEXT NULL, "calorie_floor" TEXT NOT NULL DEFAULT 'standard', "training" TEXT NOT NULL DEFAULT 'none', "goal_id" TEXT NULL, "started_at" TEXT NOT NULL, "active" INTEGER NOT NULL DEFAULT 0, PRIMARY KEY ("id"));
CREATE TABLE "progress_photos" ("id" TEXT NOT NULL, "local_date" TEXT NOT NULL, "view" TEXT NOT NULL, "file_name" TEXT NOT NULL, "width" INTEGER NOT NULL, "height" INTEGER NOT NULL, "created_at" TEXT NOT NULL, PRIMARY KEY ("id"));
CREATE TABLE "recipe_items" ("id" TEXT NOT NULL, "recipe_id" TEXT NOT NULL REFERENCES recipes (id), "food_id" TEXT NOT NULL REFERENCES foods (id), "quantity" REAL NOT NULL, PRIMARY KEY ("id"));
CREATE TABLE "recipes" ("id" TEXT NOT NULL, "name" TEXT NOT NULL, "total_kcal" REAL NOT NULL, "total_protein_g" REAL NOT NULL, "total_carb_g" REAL NOT NULL, "total_fat_g" REAL NOT NULL, "created_at" TEXT NOT NULL, "servings" REAL NOT NULL DEFAULT 1.0, "total_weight_g" REAL NULL, PRIMARY KEY ("id"));
CREATE TABLE "sync_control" ("id" INTEGER NOT NULL, "recording" INTEGER NOT NULL DEFAULT 0, "applying" INTEGER NOT NULL DEFAULT 0, "phase" TEXT NOT NULL DEFAULT 'off', "server_url" TEXT NULL, "account_id" TEXT NULL, "server_id" TEXT NULL, "email" TEXT NULL, "device_id" TEXT NULL, "cursor" INTEGER NOT NULL DEFAULT 0, "last_sync_at" TEXT NULL, "last_error" TEXT NULL, "rejected" INTEGER NOT NULL DEFAULT 0, PRIMARY KEY ("id"));
CREATE TABLE "sync_outbox" ("seq" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT, "tbl" TEXT NOT NULL, "row_id" TEXT NOT NULL, "op" TEXT NOT NULL, "changed_at" TEXT NOT NULL, "change_id" TEXT NOT NULL);
CREATE TABLE "targets" ("id" TEXT NOT NULL, "effective_date" TEXT NOT NULL, "kcal" REAL NOT NULL, "protein_g" REAL NOT NULL, "carb_g" REAL NOT NULL, "fat_g" REAL NOT NULL, "expenditure_estimate" REAL NOT NULL, "generated_at" TEXT NOT NULL, "reason" TEXT NOT NULL, "weekday" INTEGER NULL, PRIMARY KEY ("id"));
CREATE TABLE "user_profile" ("id" TEXT NOT NULL, "sex" TEXT NOT NULL, "birth_date" TEXT NOT NULL, "height_cm" REAL NOT NULL, "activity_seed" TEXT NOT NULL, "unit_mass" TEXT NOT NULL DEFAULT 'kg', "unit_energy" TEXT NOT NULL DEFAULT 'kcal', "created_at" TEXT NOT NULL, PRIMARY KEY ("id"));
CREATE TABLE "weight_entries" ("id" TEXT NOT NULL, "local_date" TEXT NOT NULL, "weight_kg" REAL NOT NULL, "source" TEXT NOT NULL DEFAULT 'manual', "health_uuid" TEXT NULL, "created_at" TEXT NOT NULL, PRIMARY KEY ("id"));
CREATE TRIGGER sync_app_meta_delete AFTER DELETE ON app_meta WHEN (SELECT recording = 1 AND applying = 0 FROM sync_control WHERE id = 1) AND OLD.key IN ('body_metrics_pinned', 'body_metrics_visible', 'food_regions', 'insights_range', 'partial_days', 'targets_update_dow')
BEGIN
INSERT INTO sync_outbox (tbl, row_id, op, changed_at, change_id) SELECT 'app_meta', OLD.key, 'delete', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))), 2) || '-' || substr('89ab', 1 + (abs(random()) % 4), 1) || substr(lower(hex(randomblob(2))), 2) || '-' || lower(hex(randomblob(6)));
END;
CREATE TRIGGER sync_app_meta_insert AFTER INSERT ON app_meta WHEN (SELECT recording = 1 AND applying = 0 FROM sync_control WHERE id = 1) AND NEW.key IN ('body_metrics_pinned', 'body_metrics_visible', 'food_regions', 'insights_range', 'partial_days', 'targets_update_dow')
BEGIN
INSERT INTO sync_outbox (tbl, row_id, op, changed_at, change_id) SELECT 'app_meta', NEW.key, 'insert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))), 2) || '-' || substr('89ab', 1 + (abs(random()) % 4), 1) || substr(lower(hex(randomblob(2))), 2) || '-' || lower(hex(randomblob(6)));
END;
CREATE TRIGGER sync_app_meta_update AFTER UPDATE ON app_meta WHEN (SELECT recording = 1 AND applying = 0 FROM sync_control WHERE id = 1) AND (NEW.key IN ('body_metrics_pinned', 'body_metrics_visible', 'food_regions', 'insights_range', 'partial_days', 'targets_update_dow') OR OLD.key IN ('body_metrics_pinned', 'body_metrics_visible', 'food_regions', 'insights_range', 'partial_days', 'targets_update_dow'))
BEGIN
INSERT INTO sync_outbox (tbl, row_id, op, changed_at, change_id) SELECT 'app_meta', NEW.key, CASE WHEN OLD.key IS NEW.key THEN 'update' ELSE 'insert' END, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))), 2) || '-' || substr('89ab', 1 + (abs(random()) % 4), 1) || substr(lower(hex(randomblob(2))), 2) || '-' || lower(hex(randomblob(6)));
INSERT INTO sync_outbox (tbl, row_id, op, changed_at, change_id) SELECT 'app_meta', OLD.key, 'delete', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))), 2) || '-' || substr('89ab', 1 + (abs(random()) % 4), 1) || substr(lower(hex(randomblob(2))), 2) || '-' || lower(hex(randomblob(6))) WHERE OLD.key IS NOT NEW.key;
END;
CREATE TRIGGER sync_body_metric_entries_delete AFTER DELETE ON body_metric_entries WHEN (SELECT recording = 1 AND applying = 0 FROM sync_control WHERE id = 1)
BEGIN
INSERT INTO sync_outbox (tbl, row_id, op, changed_at, change_id) SELECT 'body_metric_entries', OLD.id, 'delete', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))), 2) || '-' || substr('89ab', 1 + (abs(random()) % 4), 1) || substr(lower(hex(randomblob(2))), 2) || '-' || lower(hex(randomblob(6)));
END;
CREATE TRIGGER sync_body_metric_entries_insert AFTER INSERT ON body_metric_entries WHEN (SELECT recording = 1 AND applying = 0 FROM sync_control WHERE id = 1)
BEGIN
INSERT INTO sync_outbox (tbl, row_id, op, changed_at, change_id) SELECT 'body_metric_entries', NEW.id, 'insert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))), 2) || '-' || substr('89ab', 1 + (abs(random()) % 4), 1) || substr(lower(hex(randomblob(2))), 2) || '-' || lower(hex(randomblob(6)));
END;
CREATE TRIGGER sync_body_metric_entries_update AFTER UPDATE ON body_metric_entries WHEN (SELECT recording = 1 AND applying = 0 FROM sync_control WHERE id = 1)
BEGIN
INSERT INTO sync_outbox (tbl, row_id, op, changed_at, change_id) SELECT 'body_metric_entries', NEW.id, CASE WHEN OLD.id IS NEW.id THEN 'update' ELSE 'insert' END, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))), 2) || '-' || substr('89ab', 1 + (abs(random()) % 4), 1) || substr(lower(hex(randomblob(2))), 2) || '-' || lower(hex(randomblob(6)));
INSERT INTO sync_outbox (tbl, row_id, op, changed_at, change_id) SELECT 'body_metric_entries', OLD.id, 'delete', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))), 2) || '-' || substr('89ab', 1 + (abs(random()) % 4), 1) || substr(lower(hex(randomblob(2))), 2) || '-' || lower(hex(randomblob(6))) WHERE OLD.id IS NOT NEW.id;
END;
CREATE TRIGGER sync_food_servings_delete AFTER DELETE ON food_servings WHEN (SELECT recording = 1 AND applying = 0 FROM sync_control WHERE id = 1)
BEGIN
INSERT INTO sync_outbox (tbl, row_id, op, changed_at, change_id) SELECT 'food_servings', OLD.id, 'delete', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))), 2) || '-' || substr('89ab', 1 + (abs(random()) % 4), 1) || substr(lower(hex(randomblob(2))), 2) || '-' || lower(hex(randomblob(6)));
END;
CREATE TRIGGER sync_food_servings_insert AFTER INSERT ON food_servings WHEN (SELECT recording = 1 AND applying = 0 FROM sync_control WHERE id = 1)
BEGIN
INSERT INTO sync_outbox (tbl, row_id, op, changed_at, change_id) SELECT 'food_servings', NEW.id, 'insert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))), 2) || '-' || substr('89ab', 1 + (abs(random()) % 4), 1) || substr(lower(hex(randomblob(2))), 2) || '-' || lower(hex(randomblob(6)));
END;
CREATE TRIGGER sync_food_servings_update AFTER UPDATE ON food_servings WHEN (SELECT recording = 1 AND applying = 0 FROM sync_control WHERE id = 1)
BEGIN
INSERT INTO sync_outbox (tbl, row_id, op, changed_at, change_id) SELECT 'food_servings', NEW.id, CASE WHEN OLD.id IS NEW.id THEN 'update' ELSE 'insert' END, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))), 2) || '-' || substr('89ab', 1 + (abs(random()) % 4), 1) || substr(lower(hex(randomblob(2))), 2) || '-' || lower(hex(randomblob(6)));
INSERT INTO sync_outbox (tbl, row_id, op, changed_at, change_id) SELECT 'food_servings', OLD.id, 'delete', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))), 2) || '-' || substr('89ab', 1 + (abs(random()) % 4), 1) || substr(lower(hex(randomblob(2))), 2) || '-' || lower(hex(randomblob(6))) WHERE OLD.id IS NOT NEW.id;
END;
CREATE TRIGGER sync_foods_delete AFTER DELETE ON foods WHEN (SELECT recording = 1 AND applying = 0 FROM sync_control WHERE id = 1) AND OLD.source IN ('custom', 'import', 'off')
BEGIN
INSERT INTO sync_outbox (tbl, row_id, op, changed_at, change_id) SELECT 'foods', OLD.id, 'delete', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))), 2) || '-' || substr('89ab', 1 + (abs(random()) % 4), 1) || substr(lower(hex(randomblob(2))), 2) || '-' || lower(hex(randomblob(6)));
END;
CREATE TRIGGER sync_foods_insert AFTER INSERT ON foods WHEN (SELECT recording = 1 AND applying = 0 FROM sync_control WHERE id = 1) AND NEW.source IN ('custom', 'import', 'off')
BEGIN
INSERT INTO sync_outbox (tbl, row_id, op, changed_at, change_id) SELECT 'foods', NEW.id, 'insert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))), 2) || '-' || substr('89ab', 1 + (abs(random()) % 4), 1) || substr(lower(hex(randomblob(2))), 2) || '-' || lower(hex(randomblob(6)));
END;
CREATE TRIGGER sync_foods_update AFTER UPDATE ON foods WHEN (SELECT recording = 1 AND applying = 0 FROM sync_control WHERE id = 1) AND (NEW.source IN ('custom', 'import', 'off') OR OLD.source IN ('custom', 'import', 'off'))
BEGIN
INSERT INTO sync_outbox (tbl, row_id, op, changed_at, change_id) SELECT 'foods', NEW.id, CASE WHEN OLD.id IS NEW.id THEN 'update' ELSE 'insert' END, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))), 2) || '-' || substr('89ab', 1 + (abs(random()) % 4), 1) || substr(lower(hex(randomblob(2))), 2) || '-' || lower(hex(randomblob(6)));
INSERT INTO sync_outbox (tbl, row_id, op, changed_at, change_id) SELECT 'foods', OLD.id, 'delete', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))), 2) || '-' || substr('89ab', 1 + (abs(random()) % 4), 1) || substr(lower(hex(randomblob(2))), 2) || '-' || lower(hex(randomblob(6))) WHERE OLD.id IS NOT NEW.id;
END;
CREATE TRIGGER sync_goals_delete AFTER DELETE ON goals WHEN (SELECT recording = 1 AND applying = 0 FROM sync_control WHERE id = 1)
BEGIN
INSERT INTO sync_outbox (tbl, row_id, op, changed_at, change_id) SELECT 'goals', OLD.id, 'delete', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))), 2) || '-' || substr('89ab', 1 + (abs(random()) % 4), 1) || substr(lower(hex(randomblob(2))), 2) || '-' || lower(hex(randomblob(6)));
END;
CREATE TRIGGER sync_goals_insert AFTER INSERT ON goals WHEN (SELECT recording = 1 AND applying = 0 FROM sync_control WHERE id = 1)
BEGIN
INSERT INTO sync_outbox (tbl, row_id, op, changed_at, change_id) SELECT 'goals', NEW.id, 'insert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))), 2) || '-' || substr('89ab', 1 + (abs(random()) % 4), 1) || substr(lower(hex(randomblob(2))), 2) || '-' || lower(hex(randomblob(6)));
END;
CREATE TRIGGER sync_goals_update AFTER UPDATE ON goals WHEN (SELECT recording = 1 AND applying = 0 FROM sync_control WHERE id = 1)
BEGIN
INSERT INTO sync_outbox (tbl, row_id, op, changed_at, change_id) SELECT 'goals', NEW.id, CASE WHEN OLD.id IS NEW.id THEN 'update' ELSE 'insert' END, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))), 2) || '-' || substr('89ab', 1 + (abs(random()) % 4), 1) || substr(lower(hex(randomblob(2))), 2) || '-' || lower(hex(randomblob(6)));
INSERT INTO sync_outbox (tbl, row_id, op, changed_at, change_id) SELECT 'goals', OLD.id, 'delete', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))), 2) || '-' || substr('89ab', 1 + (abs(random()) % 4), 1) || substr(lower(hex(randomblob(2))), 2) || '-' || lower(hex(randomblob(6))) WHERE OLD.id IS NOT NEW.id;
END;
CREATE TRIGGER sync_log_entries_delete AFTER DELETE ON log_entries WHEN (SELECT recording = 1 AND applying = 0 FROM sync_control WHERE id = 1)
BEGIN
INSERT INTO sync_outbox (tbl, row_id, op, changed_at, change_id) SELECT 'log_entries', OLD.id, 'delete', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))), 2) || '-' || substr('89ab', 1 + (abs(random()) % 4), 1) || substr(lower(hex(randomblob(2))), 2) || '-' || lower(hex(randomblob(6)));
END;
CREATE TRIGGER sync_log_entries_insert AFTER INSERT ON log_entries WHEN (SELECT recording = 1 AND applying = 0 FROM sync_control WHERE id = 1)
BEGIN
INSERT INTO sync_outbox (tbl, row_id, op, changed_at, change_id) SELECT 'log_entries', NEW.id, 'insert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))), 2) || '-' || substr('89ab', 1 + (abs(random()) % 4), 1) || substr(lower(hex(randomblob(2))), 2) || '-' || lower(hex(randomblob(6)));
END;
CREATE TRIGGER sync_log_entries_update AFTER UPDATE ON log_entries WHEN (SELECT recording = 1 AND applying = 0 FROM sync_control WHERE id = 1)
BEGIN
INSERT INTO sync_outbox (tbl, row_id, op, changed_at, change_id) SELECT 'log_entries', NEW.id, CASE WHEN OLD.id IS NEW.id THEN 'update' ELSE 'insert' END, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))), 2) || '-' || substr('89ab', 1 + (abs(random()) % 4), 1) || substr(lower(hex(randomblob(2))), 2) || '-' || lower(hex(randomblob(6)));
INSERT INTO sync_outbox (tbl, row_id, op, changed_at, change_id) SELECT 'log_entries', OLD.id, 'delete', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))), 2) || '-' || substr('89ab', 1 + (abs(random()) % 4), 1) || substr(lower(hex(randomblob(2))), 2) || '-' || lower(hex(randomblob(6))) WHERE OLD.id IS NOT NEW.id;
END;
CREATE TRIGGER sync_programs_delete AFTER DELETE ON programs WHEN (SELECT recording = 1 AND applying = 0 FROM sync_control WHERE id = 1)
BEGIN
INSERT INTO sync_outbox (tbl, row_id, op, changed_at, change_id) SELECT 'programs', OLD.id, 'delete', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))), 2) || '-' || substr('89ab', 1 + (abs(random()) % 4), 1) || substr(lower(hex(randomblob(2))), 2) || '-' || lower(hex(randomblob(6)));
END;
CREATE TRIGGER sync_programs_insert AFTER INSERT ON programs WHEN (SELECT recording = 1 AND applying = 0 FROM sync_control WHERE id = 1)
BEGIN
INSERT INTO sync_outbox (tbl, row_id, op, changed_at, change_id) SELECT 'programs', NEW.id, 'insert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))), 2) || '-' || substr('89ab', 1 + (abs(random()) % 4), 1) || substr(lower(hex(randomblob(2))), 2) || '-' || lower(hex(randomblob(6)));
END;
CREATE TRIGGER sync_programs_update AFTER UPDATE ON programs WHEN (SELECT recording = 1 AND applying = 0 FROM sync_control WHERE id = 1)
BEGIN
INSERT INTO sync_outbox (tbl, row_id, op, changed_at, change_id) SELECT 'programs', NEW.id, CASE WHEN OLD.id IS NEW.id THEN 'update' ELSE 'insert' END, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))), 2) || '-' || substr('89ab', 1 + (abs(random()) % 4), 1) || substr(lower(hex(randomblob(2))), 2) || '-' || lower(hex(randomblob(6)));
INSERT INTO sync_outbox (tbl, row_id, op, changed_at, change_id) SELECT 'programs', OLD.id, 'delete', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))), 2) || '-' || substr('89ab', 1 + (abs(random()) % 4), 1) || substr(lower(hex(randomblob(2))), 2) || '-' || lower(hex(randomblob(6))) WHERE OLD.id IS NOT NEW.id;
END;
CREATE TRIGGER sync_recipe_items_delete AFTER DELETE ON recipe_items WHEN (SELECT recording = 1 AND applying = 0 FROM sync_control WHERE id = 1)
BEGIN
INSERT INTO sync_outbox (tbl, row_id, op, changed_at, change_id) SELECT 'recipe_items', OLD.id, 'delete', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))), 2) || '-' || substr('89ab', 1 + (abs(random()) % 4), 1) || substr(lower(hex(randomblob(2))), 2) || '-' || lower(hex(randomblob(6)));
END;
CREATE TRIGGER sync_recipe_items_insert AFTER INSERT ON recipe_items WHEN (SELECT recording = 1 AND applying = 0 FROM sync_control WHERE id = 1)
BEGIN
INSERT INTO sync_outbox (tbl, row_id, op, changed_at, change_id) SELECT 'recipe_items', NEW.id, 'insert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))), 2) || '-' || substr('89ab', 1 + (abs(random()) % 4), 1) || substr(lower(hex(randomblob(2))), 2) || '-' || lower(hex(randomblob(6)));
END;
CREATE TRIGGER sync_recipe_items_update AFTER UPDATE ON recipe_items WHEN (SELECT recording = 1 AND applying = 0 FROM sync_control WHERE id = 1)
BEGIN
INSERT INTO sync_outbox (tbl, row_id, op, changed_at, change_id) SELECT 'recipe_items', NEW.id, CASE WHEN OLD.id IS NEW.id THEN 'update' ELSE 'insert' END, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))), 2) || '-' || substr('89ab', 1 + (abs(random()) % 4), 1) || substr(lower(hex(randomblob(2))), 2) || '-' || lower(hex(randomblob(6)));
INSERT INTO sync_outbox (tbl, row_id, op, changed_at, change_id) SELECT 'recipe_items', OLD.id, 'delete', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))), 2) || '-' || substr('89ab', 1 + (abs(random()) % 4), 1) || substr(lower(hex(randomblob(2))), 2) || '-' || lower(hex(randomblob(6))) WHERE OLD.id IS NOT NEW.id;
END;
CREATE TRIGGER sync_recipes_delete AFTER DELETE ON recipes WHEN (SELECT recording = 1 AND applying = 0 FROM sync_control WHERE id = 1)
BEGIN
INSERT INTO sync_outbox (tbl, row_id, op, changed_at, change_id) SELECT 'recipes', OLD.id, 'delete', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))), 2) || '-' || substr('89ab', 1 + (abs(random()) % 4), 1) || substr(lower(hex(randomblob(2))), 2) || '-' || lower(hex(randomblob(6)));
END;
CREATE TRIGGER sync_recipes_insert AFTER INSERT ON recipes WHEN (SELECT recording = 1 AND applying = 0 FROM sync_control WHERE id = 1)
BEGIN
INSERT INTO sync_outbox (tbl, row_id, op, changed_at, change_id) SELECT 'recipes', NEW.id, 'insert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))), 2) || '-' || substr('89ab', 1 + (abs(random()) % 4), 1) || substr(lower(hex(randomblob(2))), 2) || '-' || lower(hex(randomblob(6)));
END;
CREATE TRIGGER sync_recipes_update AFTER UPDATE ON recipes WHEN (SELECT recording = 1 AND applying = 0 FROM sync_control WHERE id = 1)
BEGIN
INSERT INTO sync_outbox (tbl, row_id, op, changed_at, change_id) SELECT 'recipes', NEW.id, CASE WHEN OLD.id IS NEW.id THEN 'update' ELSE 'insert' END, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))), 2) || '-' || substr('89ab', 1 + (abs(random()) % 4), 1) || substr(lower(hex(randomblob(2))), 2) || '-' || lower(hex(randomblob(6)));
INSERT INTO sync_outbox (tbl, row_id, op, changed_at, change_id) SELECT 'recipes', OLD.id, 'delete', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))), 2) || '-' || substr('89ab', 1 + (abs(random()) % 4), 1) || substr(lower(hex(randomblob(2))), 2) || '-' || lower(hex(randomblob(6))) WHERE OLD.id IS NOT NEW.id;
END;
CREATE TRIGGER sync_targets_delete AFTER DELETE ON targets WHEN (SELECT recording = 1 AND applying = 0 FROM sync_control WHERE id = 1)
BEGIN
INSERT INTO sync_outbox (tbl, row_id, op, changed_at, change_id) SELECT 'targets', OLD.id, 'delete', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))), 2) || '-' || substr('89ab', 1 + (abs(random()) % 4), 1) || substr(lower(hex(randomblob(2))), 2) || '-' || lower(hex(randomblob(6)));
END;
CREATE TRIGGER sync_targets_insert AFTER INSERT ON targets WHEN (SELECT recording = 1 AND applying = 0 FROM sync_control WHERE id = 1)
BEGIN
INSERT INTO sync_outbox (tbl, row_id, op, changed_at, change_id) SELECT 'targets', NEW.id, 'insert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))), 2) || '-' || substr('89ab', 1 + (abs(random()) % 4), 1) || substr(lower(hex(randomblob(2))), 2) || '-' || lower(hex(randomblob(6)));
END;
CREATE TRIGGER sync_targets_update AFTER UPDATE ON targets WHEN (SELECT recording = 1 AND applying = 0 FROM sync_control WHERE id = 1)
BEGIN
INSERT INTO sync_outbox (tbl, row_id, op, changed_at, change_id) SELECT 'targets', NEW.id, CASE WHEN OLD.id IS NEW.id THEN 'update' ELSE 'insert' END, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))), 2) || '-' || substr('89ab', 1 + (abs(random()) % 4), 1) || substr(lower(hex(randomblob(2))), 2) || '-' || lower(hex(randomblob(6)));
INSERT INTO sync_outbox (tbl, row_id, op, changed_at, change_id) SELECT 'targets', OLD.id, 'delete', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))), 2) || '-' || substr('89ab', 1 + (abs(random()) % 4), 1) || substr(lower(hex(randomblob(2))), 2) || '-' || lower(hex(randomblob(6))) WHERE OLD.id IS NOT NEW.id;
END;
CREATE TRIGGER sync_user_profile_delete AFTER DELETE ON user_profile WHEN (SELECT recording = 1 AND applying = 0 FROM sync_control WHERE id = 1)
BEGIN
INSERT INTO sync_outbox (tbl, row_id, op, changed_at, change_id) SELECT 'user_profile', OLD.id, 'delete', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))), 2) || '-' || substr('89ab', 1 + (abs(random()) % 4), 1) || substr(lower(hex(randomblob(2))), 2) || '-' || lower(hex(randomblob(6)));
END;
CREATE TRIGGER sync_user_profile_insert AFTER INSERT ON user_profile WHEN (SELECT recording = 1 AND applying = 0 FROM sync_control WHERE id = 1)
BEGIN
INSERT INTO sync_outbox (tbl, row_id, op, changed_at, change_id) SELECT 'user_profile', NEW.id, 'insert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))), 2) || '-' || substr('89ab', 1 + (abs(random()) % 4), 1) || substr(lower(hex(randomblob(2))), 2) || '-' || lower(hex(randomblob(6)));
END;
CREATE TRIGGER sync_user_profile_update AFTER UPDATE ON user_profile WHEN (SELECT recording = 1 AND applying = 0 FROM sync_control WHERE id = 1)
BEGIN
INSERT INTO sync_outbox (tbl, row_id, op, changed_at, change_id) SELECT 'user_profile', NEW.id, CASE WHEN OLD.id IS NEW.id THEN 'update' ELSE 'insert' END, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))), 2) || '-' || substr('89ab', 1 + (abs(random()) % 4), 1) || substr(lower(hex(randomblob(2))), 2) || '-' || lower(hex(randomblob(6)));
INSERT INTO sync_outbox (tbl, row_id, op, changed_at, change_id) SELECT 'user_profile', OLD.id, 'delete', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))), 2) || '-' || substr('89ab', 1 + (abs(random()) % 4), 1) || substr(lower(hex(randomblob(2))), 2) || '-' || lower(hex(randomblob(6))) WHERE OLD.id IS NOT NEW.id;
END;
CREATE TRIGGER sync_weight_entries_delete AFTER DELETE ON weight_entries WHEN (SELECT recording = 1 AND applying = 0 FROM sync_control WHERE id = 1)
BEGIN
INSERT INTO sync_outbox (tbl, row_id, op, changed_at, change_id) SELECT 'weight_entries', OLD.id, 'delete', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))), 2) || '-' || substr('89ab', 1 + (abs(random()) % 4), 1) || substr(lower(hex(randomblob(2))), 2) || '-' || lower(hex(randomblob(6)));
END;
CREATE TRIGGER sync_weight_entries_insert AFTER INSERT ON weight_entries WHEN (SELECT recording = 1 AND applying = 0 FROM sync_control WHERE id = 1)
BEGIN
INSERT INTO sync_outbox (tbl, row_id, op, changed_at, change_id) SELECT 'weight_entries', NEW.id, 'insert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))), 2) || '-' || substr('89ab', 1 + (abs(random()) % 4), 1) || substr(lower(hex(randomblob(2))), 2) || '-' || lower(hex(randomblob(6)));
END;
CREATE TRIGGER sync_weight_entries_update AFTER UPDATE ON weight_entries WHEN (SELECT recording = 1 AND applying = 0 FROM sync_control WHERE id = 1)
BEGIN
INSERT INTO sync_outbox (tbl, row_id, op, changed_at, change_id) SELECT 'weight_entries', NEW.id, CASE WHEN OLD.id IS NEW.id THEN 'update' ELSE 'insert' END, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))), 2) || '-' || substr('89ab', 1 + (abs(random()) % 4), 1) || substr(lower(hex(randomblob(2))), 2) || '-' || lower(hex(randomblob(6)));
INSERT INTO sync_outbox (tbl, row_id, op, changed_at, change_id) SELECT 'weight_entries', OLD.id, 'delete', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))), 2) || '-' || substr('89ab', 1 + (abs(random()) % 4), 1) || substr(lower(hex(randomblob(2))), 2) || '-' || lower(hex(randomblob(6))) WHERE OLD.id IS NOT NEW.id;
END;
INSERT INTO sync_control (id) VALUES (1);
PRAGMA user_version = 11;
