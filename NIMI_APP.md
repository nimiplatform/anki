# Anki

Study smarter with a distraction-free, local-first spaced repetition studio powered by the Free Spaced Repetition Scheduler (FSRS)—ready immediately in your browser with no account wall or sync server required.

## What you can do today

- **Review Immediately with Real FSRS Scheduling**: Open directly into pre-loaded hierarchical decks (`Languages::Japanese N3`, `Systems::Distributed Consensus`, `Medicine::Neuroanatomy`, and `Music::Jazz Harmony`) and start studying right away. Press `Space` to reveal the answer and `1` (Again), `2` (Hard), `3` (Good), or `4` (Easy) to grade each card with live FSRS stability, difficulty, retrievability, and next-interval previews directly on every button.
- **Create Basic, Reversed, and Cloze Deletion Notes**: Author atomic flashcards using **Basic**, **Reversed** (generates forward and reverse cards automatically), or authentic Anki **Cloze Deletion** syntax (`{{c1::answer::hint}}`) with multi-cloze support (`c1`, `c2`, `c3`).
- **Organize Decks & Search Everything in the Card Browser**: Build nested decks using `::` paths, track per-deck New, Learning, and Due counts, filter cards by state (`New`, `Learning`, `Review`, `Suspended`), tags, or card type, edit notes inline, suspend or reset cards, and adjust FSRS target retention.
- **Track Memory Retention & Export Portably**: Inspect your 16-week Review Heatmap, 14-day Future Due Forecast, True Retention %, and Interval Distribution charts under **Stats**. Export or import decks anytime in Anki-compatible **TSV**, **CSV**, or full-fidelity **JSON** format.
- **Use Nimi AI on Demand (`AI Flashcard & Mnemonic Tutor`)**:
  - **Notes/Topic to Atomic FSRS Cards**: Paste lecture notes, documentation, or a topic to generate structured Basic and Cloze flashcards with tags and mnemonics, then add them to any deck in one click.
  - **Explain & Create Mnemonic for Hard Cards**: Generate a concise conceptual explanation and memorable hook for a difficult or leech card and save the mnemonic straight onto the note.
- **Share & Add Cards Across Nimi Apps (`io.github.nimiplatform.anki.decks.v1`)**: When enabled in Nimi Home Integrations, authorized local Nimi apps can list your decks (`decks.list`) and add new flashcards (`decks.add_cards`).

## Setup and sign-in

- No sign-in or Nimi PC connection is required to study decks, run FSRS reviews, author Basic/Reversed/Cloze notes, browse or edit cards, view retention statistics, or import and export TSV/CSV/JSON files.
- Connecting to Nimi PC is requested only on demand when you invoke the **AI Flashcard & Mnemonic Tutor** (`flashcard_tutor` text slot). Model selection is managed in Nimi Center, and cross-app integration permissions are managed under Nimi Home Integrations.

## Data and storage

- All decks, flashcards, mnemonics, FSRS scheduling states, review logs, and desired-retention settings are stored locally in your browser's `localStorage` and stay private on your device.
- This app does not connect to AnkiWeb or send telemetry to external publishers.
- When you use the **AI Flashcard & Mnemonic Tutor**, only the notes or specific card text you submit is sent through your selected Nimi Runtime model.

## Limits and help

- This local-first web adaptation implements FSRS scheduling and Anki TSV/CSV/JSON import/export directly in-browser; binary `.apkg`/SQLite AnkiWeb cloud sync and Python desktop add-ons are not included.
- AI-generated flashcards and mnemonics are created by your configured Nimi model—review facts, cloze blanks, and definitions before relying on them for exams or clinical study.
- Adapted under the GNU Affero General Public License v3.0 (AGPL-3.0) from [Anki](https://apps.ankiweb.net) by Damien Elmes and contributors. Report Nimi adaptation issues at [nimiplatform/anki](https://github.com/nimiplatform/anki/issues).
