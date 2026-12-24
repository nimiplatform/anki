# Anki

Study spaced-repetition flashcards powered by the genuine upstream Anki Rust library (`rslib`, official `fsrs 6.6.2`, and authentic SQLite `collection.anki2`)—ready to study, import `.apkg` decks, and export full scheduling progress immediately with zero sign-in wall.

## What you can do today

- **Import and export authentic `.apkg` decks**: Open real Anki `.apkg` packages (modern zstd/protobuf and legacy formats) with scheduling, deck options, and media intact, and export round-trip `.apkg` files that open cleanly in upstream Anki Desktop and AnkiMobile.
- **Study with official upstream FSRS-6 scheduling**: Review Basic, Basic (and reversed card), and Cloze notes using Anki's real `rslib` scheduler (`fsrs 6.6.2`) with live `Again / Hard / Good / Easy` interval previews and persisted FSRS stability, difficulty, and SQLite `revlog` entries.
- **Organize hierarchical decks and browse cards**: Create nested decks (`Languages::Japanese::Vocab`), add or edit notes, search with real Anki query syntax (`deck:...`, `tag:...`, `is:due`), and inspect persisted review logs and pass rates.
- **Use Nimi AI on demand**: Open the **AI Tutor** drawer to convert study notes into atomic Basic/Cloze flashcards or explain difficult cards using the optional `flashcard_tutor` slot, saving generated notes into your real SQLite collection only when you confirm.

## Setup and sign-in

- No AnkiWeb account, remote server, or Nimi PC connection is required to create decks, import or export `.apkg` files, study with FSRS-6, or view review statistics.
- Connecting to Nimi PC is requested only on demand when you invoke the optional **AI Flashcard & Mnemonic Tutor** (`flashcard_tutor` text generation slot).

## Data and storage

- Your Anki collection (`collection.anki2` and `collection.media/`) is stored locally inside your Nimi Host profile directory on this device and is never deleted when signing out or disconnecting Nimi.
- No remote telemetry or cloud backend is contacted automatically.
- When you use the optional AI Flashcard & Mnemonic Tutor, only the notes or active card prompt you submit is sent to your selected Nimi Runtime model.

## Limits and help

- Licensed under **AGPL-3.0-or-later** matching upstream [Anki](https://github.com/ankitects/anki); full source code for both upstream `rslib` and the Nimi adaptation is preserved in this repository.
- Report Nimi adaptation issues on the [Nimi issue tracker](https://github.com/nimiplatform/nimi/issues).
