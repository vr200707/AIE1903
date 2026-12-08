CREATE TABLE IF NOT EXISTS manager_smtp (
    manager TEXT PRIMARY KEY REFERENCES accounts(id), smtp_host TEXT NOT NULL,
    smtp_port INTEGER NOT NULL, username TEXT NOT NULL, password TEXT NOT NULL, tls INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS faculty_profiles (
    reviewer TEXT PRIMARY KEY REFERENCES accounts(id), url TEXT NOT NULL, status TEXT NOT NULL,
    title TEXT NOT NULL, summary TEXT NOT NULL, keywords TEXT NOT NULL, updated TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS seminar_rounds (
    id TEXT PRIMARY KEY, manager TEXT NOT NULL REFERENCES accounts(id), name TEXT NOT NULL,
    window_start INTEGER NOT NULL, window_end INTEGER NOT NULL, minutes INTEGER NOT NULL,
    capacity INTEGER NOT NULL, retries INTEGER NOT NULL, created TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS seminar_generation (
    round_id TEXT PRIMARY KEY REFERENCES seminar_rounds(id), status TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS seminar_requests (
    id TEXT PRIMARY KEY, round_id TEXT NOT NULL REFERENCES seminar_rounds(id),
    candidate TEXT NOT NULL REFERENCES accounts(id), reviewer TEXT REFERENCES accounts(id),
    package TEXT REFERENCES packages(id), reason TEXT NOT NULL, confidence TEXT NOT NULL,
    status TEXT NOT NULL, attempt INTEGER NOT NULL, scheduled INTEGER, seminar_id TEXT UNIQUE,
    UNIQUE(round_id,candidate,attempt)
);
CREATE INDEX IF NOT EXISTS idx_coord_round ON seminar_requests(round_id,status);
CREATE TABLE IF NOT EXISTS seminar_request_windows (
    request_id TEXT PRIMARY KEY REFERENCES seminar_requests(id), window_start INTEGER NOT NULL,
    window_end INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS seminar_responses (
    request_id TEXT NOT NULL REFERENCES seminar_requests(id), account TEXT NOT NULL REFERENCES accounts(id),
    decision TEXT NOT NULL, PRIMARY KEY(request_id,account)
);
CREATE TABLE IF NOT EXISTS seminar_availability (
    request_id TEXT NOT NULL, account TEXT NOT NULL, slot INTEGER NOT NULL,
    PRIMARY KEY(request_id,account,slot),
    FOREIGN KEY(request_id,account) REFERENCES seminar_responses(request_id,account)
);
CREATE TABLE IF NOT EXISTS portal_notices (
    id TEXT PRIMARY KEY, account TEXT NOT NULL REFERENCES accounts(id), subject TEXT NOT NULL,
    body TEXT NOT NULL, path TEXT NOT NULL, seen INTEGER NOT NULL DEFAULT 0, created TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_notices_account ON portal_notices(account,seen);
CREATE TABLE IF NOT EXISTS message_reads (
    account TEXT NOT NULL REFERENCES accounts(id), peer TEXT NOT NULL REFERENCES accounts(id),
    last_id INTEGER NOT NULL, PRIMARY KEY(account,peer)
);
CREATE TABLE IF NOT EXISTS profile_notes (
    id TEXT PRIMARY KEY, package TEXT NOT NULL REFERENCES packages(id), target TEXT NOT NULL,
    body TEXT NOT NULL, url TEXT NOT NULL, media TEXT, attachment BLOB,
    created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_profile_notes_package ON profile_notes(package);
CREATE TABLE IF NOT EXISTS faculty_cards (
    reviewer TEXT PRIMARY KEY REFERENCES accounts(id), institution TEXT NOT NULL, position TEXT NOT NULL,
    directions TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS faculty_errors (
    reviewer TEXT PRIMARY KEY REFERENCES accounts(id), error TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS auto_rounds (
    round_id TEXT PRIMARY KEY REFERENCES seminar_rounds(id), manager TEXT NOT NULL REFERENCES accounts(id),
    nonce TEXT NOT NULL, UNIQUE(manager,nonce)
);
CREATE TABLE IF NOT EXISTS auto_candidates (
    round_id TEXT NOT NULL REFERENCES auto_rounds(round_id), candidate TEXT NOT NULL REFERENCES accounts(id),
    package TEXT NOT NULL REFERENCES packages(id), ranking TEXT, PRIMARY KEY(round_id,candidate)
);
CREATE TABLE IF NOT EXISTS auto_reviewers (
    round_id TEXT NOT NULL REFERENCES auto_rounds(round_id), reviewer TEXT NOT NULL REFERENCES accounts(id),
    PRIMARY KEY(round_id,reviewer)
);
CREATE TABLE IF NOT EXISTS auto_deadlines (
    request_id TEXT PRIMARY KEY REFERENCES seminar_requests(id), due INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS auto_closures (
    request_id TEXT PRIMARY KEY REFERENCES seminar_requests(id), explanation TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS manager_outbox (
    id TEXT PRIMARY KEY, manager TEXT NOT NULL REFERENCES accounts(id), recipient TEXT NOT NULL,
    subject TEXT NOT NULL, body TEXT NOT NULL, request_id TEXT REFERENCES seminar_requests(id),
    kind TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'queued', error TEXT, attempts INTEGER NOT NULL DEFAULT 0,
    created TEXT DEFAULT CURRENT_TIMESTAMP, UNIQUE(request_id,kind,recipient)
);
CREATE TABLE IF NOT EXISTS manager_mail_links (
    outbox TEXT PRIMARY KEY REFERENCES manager_outbox(id), body TEXT NOT NULL, path TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS manager_sender (
    manager TEXT PRIMARY KEY REFERENCES accounts(id), address TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS ended_rounds (
    round_id TEXT PRIMARY KEY REFERENCES seminar_rounds(id), ended TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS seminar_publications (
    session_id TEXT PRIMARY KEY, revision INTEGER NOT NULL, digest TEXT NOT NULL, report TEXT NOT NULL
);
