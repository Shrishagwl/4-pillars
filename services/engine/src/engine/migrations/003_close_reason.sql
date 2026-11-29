-- Why the engine closed an incident, so the dashboard can say so instead of it just vanishing.
ALTER TABLE engine.incidents ADD COLUMN close_reason text;
