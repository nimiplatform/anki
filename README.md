> **Independent Nimi adaptation** of [ankitects/anki](https://github.com/ankitects/anki)
>
> Nimi maintains this unofficial fork. No upstream endorsement is implied. [Report issues with this version to Nimi](https://github.com/nimiplatform/nimi/issues).
>
> Upstream maintainers are welcome to take over the integration. We honor requests to remove it even when the license allows continued use. [Adaptation policy](https://github.com/nimiplatform/nimi/blob/main/OPEN_SOURCE_ADAPTATIONS.md) · [ecosystem@nimi.ai](mailto:ecosystem@nimi.ai)

# Anki (Nimi Local-First Edition)

Local-first spaced repetition flashcard studio adapted from AGPL-3.0 [Anki](https://apps.ankiweb.net) (upstream [ankitects/anki](https://github.com/ankitects/anki), baseline commit `fd8bcb4`) for Nimi v2 (`managed-web` + `web`).

## Architecture

- **Core FSRS Engine (`src/core/fsrs.ts`)**: Real Free Spaced Repetition Scheduler computing stability ($S$), difficulty ($D$), retrievability ($R = (1 + F \cdot t / S)^C$), and next-interval previews for `1 Again`, `2 Hard`, `3 Good`, and `4 Easy`.
- **Card Templates (`src/core/cloze.ts`)**: Basic, Reversed, and authentic Anki Cloze Deletion (`{{c1::answer::hint}}`).
- **Portability & Analytics (`src/core/portability.ts`, `src/core/analytics.ts`)**: Anki TSV / CSV / JSON deck export & import persisted in `localStorage`, plus SVG Review Heatmap, Future Due Forecast, True Retention %, and Interval Distribution.
- **Nimi v2 Non-Intrusive Integration (`src/nimi/`)**:
  - Sibling `<nimi-shell app-id="io.github.nimiplatform.anki"></nimi-shell>` mounted next to `#root`.
  - On-demand `flashcard_tutor` text slot (`src/nimi/tutor.ts`) with `<nimi-model-pill slot-id="flashcard_tutor">` mounted strictly inside the AI Flashcard & Mnemonic Tutor drawer.
  - Cross-app provider `io.github.nimiplatform.anki.decks.v1` (`src/nimi/decks-provider.ts`) exposing `decks.list` and `decks.add_cards`.

## Development

```bash
pnpm install
pnpm exec nimi-app sync
pnpm run dev:web
pnpm exec tsc --noEmit
pnpm test
pnpm run build
pnpm run build:web
pnpm exec nimi-app check --json
pnpm exec nimi-app pack --target desktop-universal --json
```

## License

Licensed under the GNU Affero General Public License v3.0 or later ([LICENSE](./LICENSE)). See [CONTRIBUTORS](./CONTRIBUTORS) for upstream Anki contributors.
