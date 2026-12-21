import type { DatabaseSync } from 'node:sqlite';

export function cityPresentationSchema(db: DatabaseSync) {
  db.exec(`ALTER TABLE world_cities DROP COLUMN time_zone;
    ALTER TABLE world_settings DROP COLUMN time_zone;
    ALTER TABLE world_cities ADD COLUMN new_host_override TEXT CHECK(new_host_override IN ('topLevel','lowerLevel','moonLevel','hometownOnly'));
    UPDATE world_cities SET new_host_override=host_override;
    ALTER TABLE world_cities DROP COLUMN host_override;
    ALTER TABLE world_cities RENAME COLUMN new_host_override TO host_override;
    UPDATE world_settings SET name='First World',revision=revision+1 WHERE name='The Baseball';`);
}
