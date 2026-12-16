CREATE TABLE character_builds (
    profile_id TEXT NOT NULL REFERENCES profiles(profile_id),
    build_id TEXT NOT NULL,
    revision INTEGER NOT NULL CHECK (revision > 0),
    name TEXT NOT NULL,
    build_json TEXT NOT NULL,
    updated_ms INTEGER NOT NULL,
    PRIMARY KEY (profile_id, build_id)
);
