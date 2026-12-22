CREATE TABLE IF NOT EXISTS notices (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  submission_url TEXT NOT NULL,
  published_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS notice_recipients (
  notice_id TEXT NOT NULL REFERENCES notices(id),
  club TEXT NOT NULL,
  PRIMARY KEY (notice_id, club)
);
CREATE INDEX IF NOT EXISTS notice_recipients_club ON notice_recipients(club, notice_id);

