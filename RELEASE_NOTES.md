# Release Notes — Anki 25.9.0

- Delivered Anki Native Desktop Studio (`native`, AGPL-3.0-or-later) backed by genuine upstream Anki `rslib` Rust sidecar, SQLite `collection.anki2`, official FSRS-6 (`fsrs 6.6.2`) scheduler, authentic `.apkg` deck import/export, Basic and Cloze card rendering, hierarchical decks, Anki search syntax, and persisted SQLite `revlog` analytics.
- Adopted Nimi App Shell 0.28.0, SDK 0.27.1, and App Tools 0.18.1 with canonical session snapshot lifecycle (`snapshot.revoked` / `snapshot.view`), app-owned OS storage (`anki-collection/`), and an optional on-demand AI Flashcard & Mnemonic Tutor (`flashcard_tutor`).
- Cleaned up stale web release workflow artifacts and ensured the Rust sidecar is provisioned automatically before running `test:app`.
