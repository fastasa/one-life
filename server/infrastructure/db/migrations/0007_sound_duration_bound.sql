ALTER TABLE "simulation_sound_events" DROP CONSTRAINT "simulation_sound_events_duration_world_seconds_check";
ALTER TABLE "simulation_sound_events" ADD CONSTRAINT "simulation_sound_events_duration_check" CHECK ("duration_world_seconds" > 0 AND "duration_world_seconds" <= 300);
