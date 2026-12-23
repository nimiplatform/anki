// Copyright: Anki Software, LLC and contributors; Nimi adaptation contributors
// License: GNU AGPL, version 3 or later; http://www.gnu.org/licenses/agpl.html

use std::collections::HashMap;
use std::net::SocketAddr;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};

use anki::card::CardId;
use anki::collection::{Collection, CollectionBuilder};
use anki::config::BoolKey;
use anki::decks::DeckId;
use anki::import_export::package::{ExportAnkiPackageOptions, ImportAnkiPackageOptions};
use anki::notes::{Note, NoteId};
use anki::scheduler::answering::{CardAnswer, Rating};
use anki::search::{SearchNode, SortMode};
use anki::services::{CardsService, NotesService, StatsService};
use anki::timestamp::TimestampMillis;
use anki_proto::decks::DeckTreeNode;
use axum::body::Bytes;
use axum::extract::{Path, Query, State};
use axum::http::{header, HeaderMap, HeaderValue, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::{delete, get, post, put};
use axum::{Json, Router};
use clap::Parser;
use serde::{Deserialize, Serialize};
use tempfile::TempDir;

#[derive(Parser, Debug)]
#[command(name = "nimi-anki-server")]
struct CliArgs {
    #[arg(long, default_value_t = 0)]
    port: u16,
    #[arg(long)]
    data_dir: PathBuf,
    #[arg(long)]
    token: String,
}

struct AppState {
    col: Mutex<Collection>,
    col_path: PathBuf,
    token: String,
}

#[derive(Debug, Serialize)]
struct ApiErrorBody {
    ok: bool,
    error: String,
}

fn api_error(status: StatusCode, message: impl Into<String>) -> Response {
    (
        status,
        Json(ApiErrorBody {
            ok: false,
            error: message.into(),
        }),
    )
        .into_response()
}

fn check_auth(headers: &HeaderMap, expected: &str) -> Result<(), Response> {
    let provided = headers
        .get("x-nimi-anki-token")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("");
    if provided != expected {
        return Err(api_error(StatusCode::FORBIDDEN, "Unauthorized Anki sidecar request."));
    }
    Ok(())
}

fn open_or_init_collection(data_dir: &PathBuf) -> anyhow::Result<(Collection, PathBuf)> {
    std::fs::create_dir_all(data_dir)?;
    let col_path = data_dir.join("collection.anki2");
    let is_fresh = !col_path.exists();
    let mut builder = CollectionBuilder::new(&col_path);
    builder.with_desktop_media_paths();
    let mut col = builder.build()?;
    if is_fresh {
        // Enable upstream FSRS-6 by default on newly created collections.
        let _ = col.set_config_bool(BoolKey::Fsrs, true, false);
    }
    Ok((col, col_path))
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct HealthResponse {
    ok: bool,
    engine: &'static str,
    fsrs_version: &'static str,
    collection_path: String,
    fsrs_enabled: bool,
}

async fn handle_health(State(state): State<Arc<AppState>>) -> Response {
    let col = match state.col.lock() {
        Ok(guard) => guard,
        Err(e) => return api_error(StatusCode::INTERNAL_SERVER_ERROR, format!("Lock error: {e}")),
    };
    let fsrs_enabled = col.get_config_bool(BoolKey::Fsrs);
    Json(HealthResponse {
        ok: true,
        engine: "anki-rslib",
        fsrs_version: "6.6.2",
        collection_path: state.col_path.display().to_string(),
        fsrs_enabled,
    })
    .into_response()
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct DeckNodeDto {
    id: i64,
    name: String,
    full_name: String,
    level: u32,
    new_count: u32,
    learn_count: u32,
    review_count: u32,
    total_in_deck: u32,
    total_including_children: u32,
}

fn flatten_deck_tree(node: &DeckTreeNode, prefix: &str, out: &mut Vec<DeckNodeDto>) {
    for child in &node.children {
        let full_name = if prefix.is_empty() {
            child.name.clone()
        } else {
            format!("{prefix}::{}", child.name)
        };
        out.push(DeckNodeDto {
            id: child.deck_id,
            name: child.name.clone(),
            full_name: full_name.clone(),
            level: child.level,
            new_count: child.new_count,
            learn_count: child.learn_count,
            review_count: child.review_count,
            total_in_deck: child.total_in_deck,
            total_including_children: child.total_including_children,
        });
        flatten_deck_tree(child, &full_name, out);
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct NotetypeDto {
    id: i64,
    name: String,
    kind: String,
    fields: Vec<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct OverviewResponse {
    ok: bool,
    engine: &'static str,
    fsrs_version: &'static str,
    fsrs_enabled: bool,
    collection_path: String,
    decks: Vec<DeckNodeDto>,
    notetypes: Vec<NotetypeDto>,
    total_notes: i64,
    total_cards: i64,
    total_revlogs: i64,
    reviews_today: i64,
}

fn collect_revlog_rows(col: &mut Collection, limit: usize) -> Vec<RevlogRowDto> {
    let Ok(cids) = col.search_cards("", SortMode::NoOrder) else {
        return Vec::new();
    };
    let mut rows = Vec::new();
    for cid in cids {
        let Ok(logs) = StatsService::get_review_logs(col, anki_proto::cards::CardId { cid: cid.0 }) else {
            continue;
        };
        for entry in logs.entries {
            rows.push(RevlogRowDto {
                id: entry.time,
                card_id: cid.0,
                ease: entry.button_chosen as i32,
                ivl: entry.interval as i64,
                last_ivl: entry.last_interval as i64,
                factor: entry.ease as i32,
                time_ms: (entry.taken_secs * 1000.0).round() as i32,
                rev_type: entry.review_kind,
                memory_state: entry.memory_state.map(|ms| MemoryStateDto {
                    stability: ms.stability,
                    difficulty: ms.difficulty,
                }),
            });
        }
    }
    rows.sort_by(|a, b| b.id.cmp(&a.id));
    rows.truncate(limit);
    rows
}

fn query_collection_counts(col: &mut Collection) -> (i64, i64, i64, i64) {
    let notes = col.search_notes("", SortMode::NoOrder).map(|v| v.len() as i64).unwrap_or(0);
    let cards = col
        .search_cards("", SortMode::NoOrder)
        .map(|v| v.len() as i64)
        .unwrap_or(0);
    let all_revlogs = collect_revlog_rows(col, 50_000);
    let revlogs = all_revlogs.len() as i64;
    let cutoff_secs = (TimestampMillis::now().0 / 1000) - 86_400;
    let reviews_today = all_revlogs.iter().filter(|r| r.id >= cutoff_secs).count() as i64;
    (notes, cards, revlogs, reviews_today)
}

fn build_overview(col: &mut Collection, col_path: &PathBuf) -> anyhow::Result<OverviewResponse> {
    let tree = col.deck_tree(None)?;
    let mut decks = Vec::new();
    flatten_deck_tree(&tree, "", &mut decks);

    let notetypes = col
        .get_all_notetypes()?
        .into_iter()
        .map(|nt| NotetypeDto {
            id: nt.id.0,
            name: nt.name.clone(),
            kind: format!("{:?}", nt.config.kind),
            fields: nt.fields.iter().map(|f| f.name.clone()).collect(),
        })
        .collect();

    let (total_notes, total_cards, total_revlogs, reviews_today) = query_collection_counts(col);
    Ok(OverviewResponse {
        ok: true,
        engine: "anki-rslib",
        fsrs_version: "6.6.2",
        fsrs_enabled: col.get_config_bool(BoolKey::Fsrs),
        collection_path: col_path.display().to_string(),
        decks,
        notetypes,
        total_notes,
        total_cards,
        total_revlogs,
        reviews_today,
    })
}

async fn handle_overview(headers: HeaderMap, State(state): State<Arc<AppState>>) -> Response {
    if let Err(resp) = check_auth(&headers, &state.token) {
        return resp;
    }
    let mut col = match state.col.lock() {
        Ok(g) => g,
        Err(e) => return api_error(StatusCode::INTERNAL_SERVER_ERROR, format!("Lock error: {e}")),
    };
    match build_overview(&mut col, &state.col_path) {
        Ok(overview) => Json(overview).into_response(),
        Err(e) => api_error(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()),
    }
}

#[derive(Debug, Deserialize)]
struct SetFsrsRequest {
    enabled: bool,
}

async fn handle_set_fsrs(
    headers: HeaderMap,
    State(state): State<Arc<AppState>>,
    Json(body): Json<SetFsrsRequest>,
) -> Response {
    if let Err(resp) = check_auth(&headers, &state.token) {
        return resp;
    }
    let mut col = match state.col.lock() {
        Ok(g) => g,
        Err(e) => return api_error(StatusCode::INTERNAL_SERVER_ERROR, format!("Lock error: {e}")),
    };
    if let Err(e) = col.set_config_bool(BoolKey::Fsrs, body.enabled, false) {
        return api_error(StatusCode::BAD_REQUEST, e.to_string());
    }
    Json(serde_json::json!({ "ok": true, "fsrsEnabled": col.get_config_bool(BoolKey::Fsrs) })).into_response()
}

#[derive(Debug, Deserialize)]
struct CreateDeckRequest {
    name: String,
}

async fn handle_create_deck(
    headers: HeaderMap,
    State(state): State<Arc<AppState>>,
    Json(body): Json<CreateDeckRequest>,
) -> Response {
    if let Err(resp) = check_auth(&headers, &state.token) {
        return resp;
    }
    let trimmed = body.name.trim();
    if trimmed.is_empty() {
        return api_error(StatusCode::BAD_REQUEST, "Deck name is required.");
    }
    let mut col = match state.col.lock() {
        Ok(g) => g,
        Err(e) => return api_error(StatusCode::INTERNAL_SERVER_ERROR, format!("Lock error: {e}")),
    };
    match col.get_or_create_normal_deck(trimmed) {
        Ok(deck) => Json(serde_json::json!({
            "ok": true,
            "deck": { "id": deck.id.0, "name": deck.human_name() }
        }))
        .into_response(),
        Err(e) => api_error(StatusCode::BAD_REQUEST, e.to_string()),
    }
}

async fn handle_delete_deck(
    headers: HeaderMap,
    State(state): State<Arc<AppState>>,
    Path(deck_id): Path<i64>,
) -> Response {
    if let Err(resp) = check_auth(&headers, &state.token) {
        return resp;
    }
    if deck_id == 1 {
        return api_error(StatusCode::BAD_REQUEST, "Default deck cannot be deleted.");
    }
    let mut col = match state.col.lock() {
        Ok(g) => g,
        Err(e) => return api_error(StatusCode::INTERNAL_SERVER_ERROR, format!("Lock error: {e}")),
    };
    match col.remove_decks_and_child_decks(&[DeckId(deck_id)]) {
        Ok(out) => Json(serde_json::json!({ "ok": true, "removedCards": out.output })).into_response(),
        Err(e) => api_error(StatusCode::BAD_REQUEST, e.to_string()),
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct CreateNoteRequest {
    deck_id: i64,
    notetype_name: Option<String>,
    fields: Vec<String>,
    tags: Option<Vec<String>>,
}

async fn handle_create_note(
    headers: HeaderMap,
    State(state): State<Arc<AppState>>,
    Json(body): Json<CreateNoteRequest>,
) -> Response {
    if let Err(resp) = check_auth(&headers, &state.token) {
        return resp;
    }
    let mut col = match state.col.lock() {
        Ok(g) => g,
        Err(e) => return api_error(StatusCode::INTERNAL_SERVER_ERROR, format!("Lock error: {e}")),
    };
    let nt_name = body.notetype_name.as_deref().unwrap_or("Basic");
    let notetype = match col.get_notetype_by_name(nt_name) {
        Ok(Some(nt)) => nt,
        Ok(None) => return api_error(StatusCode::BAD_REQUEST, format!("Notetype '{nt_name}' not found.")),
        Err(e) => return api_error(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()),
    };
    let mut note = Note::new(&notetype);
    for (idx, val) in body.fields.iter().enumerate() {
        if idx < note.fields().len() {
            if let Err(e) = note.set_field(idx, val.as_str()) {
                return api_error(StatusCode::BAD_REQUEST, e.to_string());
            }
        }
    }
    if let Some(tags) = body.tags {
        note.tags = tags.into_iter().map(|t| t.trim().to_string()).filter(|t| !t.is_empty()).collect();
    }
    match col.add_note(&mut note, DeckId(body.deck_id)) {
        Ok(out) => Json(serde_json::json!({
            "ok": true,
            "noteId": note.id.0,
            "cardsCreated": out.output,
        }))
        .into_response(),
        Err(e) => api_error(StatusCode::BAD_REQUEST, e.to_string()),
    }
}

#[derive(Debug, Deserialize)]
struct UpdateNoteRequest {
    fields: Vec<String>,
    tags: Option<Vec<String>>,
}

async fn handle_update_note(
    headers: HeaderMap,
    State(state): State<Arc<AppState>>,
    Path(note_id): Path<i64>,
    Json(body): Json<UpdateNoteRequest>,
) -> Response {
    if let Err(resp) = check_auth(&headers, &state.token) {
        return resp;
    }
    let mut col = match state.col.lock() {
        Ok(g) => g,
        Err(e) => return api_error(StatusCode::INTERNAL_SERVER_ERROR, format!("Lock error: {e}")),
    };
    let proto_note = match NotesService::get_note(&mut *col, anki_proto::notes::NoteId { nid: note_id }) {
        Ok(n) => n,
        Err(e) => return api_error(StatusCode::NOT_FOUND, e.to_string()),
    };
    let mut note: Note = proto_note.into();
    for (idx, val) in body.fields.iter().enumerate() {
        if idx < note.fields().len() {
            let _ = note.set_field(idx, val.as_str());
        }
    }
    if let Some(tags) = body.tags {
        note.tags = tags.into_iter().map(|t| t.trim().to_string()).filter(|t| !t.is_empty()).collect();
    }
    match col.update_note(&mut note) {
        Ok(_) => Json(serde_json::json!({ "ok": true, "noteId": note_id })).into_response(),
        Err(e) => api_error(StatusCode::BAD_REQUEST, e.to_string()),
    }
}

async fn handle_delete_note(
    headers: HeaderMap,
    State(state): State<Arc<AppState>>,
    Path(note_id): Path<i64>,
) -> Response {
    if let Err(resp) = check_auth(&headers, &state.token) {
        return resp;
    }
    let mut col = match state.col.lock() {
        Ok(g) => g,
        Err(e) => return api_error(StatusCode::INTERNAL_SERVER_ERROR, format!("Lock error: {e}")),
    };
    match col.remove_notes(&[NoteId(note_id)]) {
        Ok(out) => Json(serde_json::json!({ "ok": true, "removedCards": out.output })).into_response(),
        Err(e) => api_error(StatusCode::BAD_REQUEST, e.to_string()),
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct MemoryStateDto {
    stability: f32,
    difficulty: f32,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct CardSummaryDto {
    card_id: i64,
    note_id: i64,
    deck_id: i64,
    deck_name: String,
    notetype_name: String,
    fields: Vec<String>,
    tags: Vec<String>,
    ctype: u32,
    queue: i32,
    due: i32,
    interval: u32,
    reps: u32,
    lapses: u32,
    ease_factor: u32,
    memory_state: Option<MemoryStateDto>,
    question_html: String,
    answer_html: String,
}

#[derive(Debug, Deserialize)]
struct CardsQuery {
    query: Option<String>,
    limit: Option<usize>,
}

async fn handle_list_cards(
    headers: HeaderMap,
    State(state): State<Arc<AppState>>,
    Query(params): Query<CardsQuery>,
) -> Response {
    if let Err(resp) = check_auth(&headers, &state.token) {
        return resp;
    }
    let mut col = match state.col.lock() {
        Ok(g) => g,
        Err(e) => return api_error(StatusCode::INTERNAL_SERVER_ERROR, format!("Lock error: {e}")),
    };
    let q = params.query.unwrap_or_default();
    let limit = params.limit.unwrap_or(200).min(500);
    let card_ids = match col.search_cards(q.as_str(), SortMode::NoOrder) {
        Ok(ids) => ids,
        Err(e) => return api_error(StatusCode::BAD_REQUEST, e.to_string()),
    };

    let mut deck_names: HashMap<i64, String> = HashMap::new();
    let mut nt_names: HashMap<i64, String> = HashMap::new();
    if let Ok(nts) = col.get_all_notetypes() {
        for nt in nts {
            nt_names.insert(nt.id.0, nt.name.clone());
        }
    }

    let mut items = Vec::with_capacity(card_ids.len().min(limit));
    for cid in card_ids.into_iter().take(limit) {
        let Ok(card) = CardsService::get_card(&mut *col, anki_proto::cards::CardId { cid: cid.0 }) else {
            continue;
        };
        let Ok(note) = NotesService::get_note(&mut *col, anki_proto::notes::NoteId { nid: card.note_id }) else {
            continue;
        };
        let deck_name = if let Some(cached) = deck_names.get(&card.deck_id) {
            cached.clone()
        } else {
            let resolved = col
                .get_deck(DeckId(card.deck_id))
                .ok()
                .flatten()
                .map(|d| d.human_name())
                .unwrap_or_else(|| "Default".to_string());
            deck_names.insert(card.deck_id, resolved.clone());
            resolved
        };
        let rendered = col.render_existing_card(cid, true, false).ok();
        let (question_html, answer_html) = rendered
            .as_ref()
            .map(|r| (r.question().into_owned(), r.answer().into_owned()))
            .unwrap_or_else(|| {
                (
                    note.fields.first().cloned().unwrap_or_default(),
                    note.fields.get(1).cloned().unwrap_or_default(),
                )
            });

        items.push(CardSummaryDto {
            card_id: card.id,
            note_id: card.note_id,
            deck_id: card.deck_id,
            deck_name,
            notetype_name: nt_names
                .get(&note.notetype_id)
                .cloned()
                .unwrap_or_else(|| "Basic".to_string()),
            fields: note.fields,
            tags: note.tags,
            ctype: card.ctype,
            queue: card.queue,
            due: card.due,
            interval: card.interval,
            reps: card.reps,
            lapses: card.lapses,
            ease_factor: card.ease_factor,
            memory_state: card.memory_state.map(|ms| MemoryStateDto {
                stability: ms.stability,
                difficulty: ms.difficulty,
            }),
            question_html,
            answer_html,
        });
    }

    Json(serde_json::json!({ "ok": true, "cards": items })).into_response()
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct StudyNextQuery {
    deck_id: Option<i64>,
}

async fn handle_study_next(
    headers: HeaderMap,
    State(state): State<Arc<AppState>>,
    Query(params): Query<StudyNextQuery>,
) -> Response {
    if let Err(resp) = check_auth(&headers, &state.token) {
        return resp;
    }
    let mut col = match state.col.lock() {
        Ok(g) => g,
        Err(e) => return api_error(StatusCode::INTERNAL_SERVER_ERROR, format!("Lock error: {e}")),
    };
    if let Some(did) = params.deck_id {
        if let Err(e) = col.set_current_deck(DeckId(did)) {
            return api_error(StatusCode::BAD_REQUEST, e.to_string());
        }
    }

    let queued = match col.get_queued_cards(1, false) {
        Ok(q) => q,
        Err(e) => return api_error(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()),
    };

    let Some(first) = queued.cards.into_iter().next() else {
        return Json(serde_json::json!({
            "ok": true,
            "card": null,
            "counts": {
                "newCount": queued.new_count,
                "learningCount": queued.learning_count,
                "reviewCount": queued.review_count
            }
        }))
        .into_response();
    };

    let cid = first.card.id();
    let intervals = col
        .describe_next_states(&first.states)
        .unwrap_or_else(|_| vec!["1m".into(), "6m".into(), "10m".into(), "4d".into()]);
    let rendered = match col.render_existing_card(cid, false, false) {
        Ok(r) => r,
        Err(e) => return api_error(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()),
    };
    let card_proto = match CardsService::get_card(&mut *col, anki_proto::cards::CardId { cid: cid.0 }) {
        Ok(c) => c,
        Err(e) => return api_error(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()),
    };
    let note_proto = match NotesService::get_note(&mut *col, anki_proto::notes::NoteId { nid: card_proto.note_id }) {
        Ok(n) => n,
        Err(e) => return api_error(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()),
    };
    let deck_name = col
        .get_deck(DeckId(card_proto.deck_id))
        .ok()
        .flatten()
        .map(|d| d.human_name())
        .unwrap_or_else(|| "Default".to_string());

    Json(serde_json::json!({
        "ok": true,
        "counts": {
            "newCount": queued.new_count,
            "learningCount": queued.learning_count,
            "reviewCount": queued.review_count
        },
        "card": {
            "cardId": card_proto.id,
            "noteId": card_proto.note_id,
            "deckId": card_proto.deck_id,
            "deckName": deck_name,
            "fields": note_proto.fields,
            "tags": note_proto.tags,
            "questionHtml": rendered.question(),
            "answerHtml": rendered.answer(),
            "css": rendered.css,
            "ctype": card_proto.ctype,
            "queue": card_proto.queue,
            "due": card_proto.due,
            "interval": card_proto.interval,
            "reps": card_proto.reps,
            "lapses": card_proto.lapses,
            "memoryState": card_proto.memory_state.map(|ms| MemoryStateDto {
                stability: ms.stability,
                difficulty: ms.difficulty,
            }),
            "buttonLabels": {
                "again": intervals.first().cloned().unwrap_or_default(),
                "hard": intervals.get(1).cloned().unwrap_or_default(),
                "good": intervals.get(2).cloned().unwrap_or_default(),
                "easy": intervals.get(3).cloned().unwrap_or_default(),
            }
        }
    }))
    .into_response()
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct AnswerCardRequest {
    card_id: i64,
    rating: u8,
    elapsed_ms: Option<u32>,
}

fn answer_card_with_rslib(
    col: &mut Collection,
    card_id: CardId,
    rating_num: u8,
    elapsed_ms: u32,
) -> anyhow::Result<anki_proto::cards::Card> {
    let states = col.get_scheduling_states(card_id)?;
    let (rating, new_state) = match rating_num {
        1 => (Rating::Again, states.again),
        2 => (Rating::Hard, states.hard),
        3 => (Rating::Good, states.good),
        4 => (Rating::Easy, states.easy),
        _ => anyhow::bail!("Rating must be 1 (Again), 2 (Hard), 3 (Good), or 4 (Easy)."),
    };
    let mut answer = CardAnswer {
        card_id,
        current_state: states.current,
        new_state,
        rating,
        answered_at: TimestampMillis::now(),
        milliseconds_taken: elapsed_ms.clamp(100, 60_000),
        custom_data: None,
        from_queue: true,
    };
    col.answer_card(&mut answer)?;
    let updated = CardsService::get_card(col, anki_proto::cards::CardId { cid: card_id.0 })?;
    Ok(updated)
}

async fn handle_study_answer(
    headers: HeaderMap,
    State(state): State<Arc<AppState>>,
    Json(body): Json<AnswerCardRequest>,
) -> Response {
    if let Err(resp) = check_auth(&headers, &state.token) {
        return resp;
    }
    let mut col = match state.col.lock() {
        Ok(g) => g,
        Err(e) => return api_error(StatusCode::INTERNAL_SERVER_ERROR, format!("Lock error: {e}")),
    };
    match answer_card_with_rslib(&mut col, CardId(body.card_id), body.rating, body.elapsed_ms.unwrap_or(4000)) {
        Ok(card) => {
            let (_, _, total_revlogs, reviews_today) = query_collection_counts(&mut col);
            Json(serde_json::json!({
                "ok": true,
                "card": {
                    "cardId": card.id,
                    "due": card.due,
                    "interval": card.interval,
                    "reps": card.reps,
                    "lapses": card.lapses,
                    "queue": card.queue,
                    "ctype": card.ctype,
                    "memoryState": card.memory_state.map(|ms| MemoryStateDto {
                        stability: ms.stability,
                        difficulty: ms.difficulty,
                    }),
                },
                "totalRevlogs": total_revlogs,
                "reviewsToday": reviews_today,
            }))
            .into_response()
        }
        Err(e) => api_error(StatusCode::BAD_REQUEST, e.to_string()),
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct RevlogRowDto {
    id: i64,
    card_id: i64,
    ease: i32,
    ivl: i64,
    last_ivl: i64,
    factor: i32,
    time_ms: i32,
    rev_type: i32,
    memory_state: Option<MemoryStateDto>,
}

#[derive(Debug, Deserialize)]
struct RevlogQuery {
    limit: Option<usize>,
}

async fn handle_revlog(
    headers: HeaderMap,
    State(state): State<Arc<AppState>>,
    Query(params): Query<RevlogQuery>,
) -> Response {
    if let Err(resp) = check_auth(&headers, &state.token) {
        return resp;
    }
    let limit = params.limit.unwrap_or(200).min(1000);
    let mut col = match state.col.lock() {
        Ok(g) => g,
        Err(e) => return api_error(StatusCode::INTERNAL_SERVER_ERROR, format!("Lock error: {e}")),
    };
    let rows = collect_revlog_rows(&mut col, limit);

    let total = rows.len();
    let passed = rows.iter().filter(|r| r.ease >= 2).count();
    let pass_rate = if total == 0 {
        0.0
    } else {
        (passed as f64 / total as f64) * 100.0
    };

    Json(serde_json::json!({
        "ok": true,
        "rows": rows,
        "passRatePct": (pass_rate * 10.0).round() / 10.0,
    }))
    .into_response()
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ImportApkgQuery {
    with_scheduling: Option<bool>,
    merge_notetypes: Option<bool>,
}

async fn handle_import_apkg(
    headers: HeaderMap,
    State(state): State<Arc<AppState>>,
    Query(params): Query<ImportApkgQuery>,
    body: Bytes,
) -> Response {
    if let Err(resp) = check_auth(&headers, &state.token) {
        return resp;
    }
    if body.is_empty() {
        return api_error(StatusCode::BAD_REQUEST, "Uploaded .apkg body is empty.");
    }
    let tmp_dir = match TempDir::new() {
        Ok(d) => d,
        Err(e) => return api_error(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()),
    };
    let apkg_path = tmp_dir.path().join("upload.apkg");
    if let Err(e) = std::fs::write(&apkg_path, &body) {
        return api_error(StatusCode::INTERNAL_SERVER_ERROR, e.to_string());
    }

    let mut col = match state.col.lock() {
        Ok(g) => g,
        Err(e) => return api_error(StatusCode::INTERNAL_SERVER_ERROR, format!("Lock error: {e}")),
    };
    let mut opts = ImportAnkiPackageOptions::default();
    opts.with_scheduling = params.with_scheduling.unwrap_or(true);
    opts.with_deck_configs = true;
    opts.merge_notetypes = params.merge_notetypes.unwrap_or(true);

    match col.import_apkg(&apkg_path, opts) {
        Ok(res) => {
            let log = res.output;
            let overview = build_overview(&mut col, &state.col_path).ok();
            Json(serde_json::json!({
                "ok": true,
                "importLog": {
                    "foundNotes": log.found_notes,
                    "addedNotes": log.new.len(),
                    "updatedNotes": log.updated.len(),
                    "duplicateNotes": log.duplicate.len(),
                },
                "overview": overview,
            }))
            .into_response()
        }
        Err(e) => api_error(StatusCode::BAD_REQUEST, format!("Anki .apkg import failed: {e}")),
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ExportApkgQuery {
    deck_name: Option<String>,
    with_scheduling: Option<bool>,
    legacy: Option<bool>,
}

async fn handle_export_apkg(
    headers: HeaderMap,
    State(state): State<Arc<AppState>>,
    Query(params): Query<ExportApkgQuery>,
) -> Response {
    if let Err(resp) = check_auth(&headers, &state.token) {
        return resp;
    }
    let tmp_dir = match TempDir::new() {
        Ok(d) => d,
        Err(e) => return api_error(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()),
    };
    let out_path = tmp_dir.path().join("export.apkg");

    let mut col = match state.col.lock() {
        Ok(g) => g,
        Err(e) => return api_error(StatusCode::INTERNAL_SERVER_ERROR, format!("Lock error: {e}")),
    };
    let opts = ExportAnkiPackageOptions {
        with_scheduling: params.with_scheduling.unwrap_or(true),
        with_deck_configs: true,
        with_media: true,
        legacy: params.legacy.unwrap_or(false),
    };

    let export_res = if let Some(deck_name) = params
        .deck_name
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        col.export_apkg(&out_path, opts, SearchNode::from_deck_name(deck_name), None)
    } else {
        col.export_apkg(&out_path, opts, "", None)
    };

    if let Err(e) = export_res {
        return api_error(StatusCode::BAD_REQUEST, format!("Anki .apkg export failed: {e}"));
    }

    let bytes = match std::fs::read(&out_path) {
        Ok(b) => b,
        Err(e) => return api_error(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()),
    };

    let mut response = (StatusCode::OK, bytes).into_response();
    response.headers_mut().insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static("application/octet-stream"),
    );
    response.headers_mut().insert(
        header::CONTENT_DISPOSITION,
        HeaderValue::from_static("attachment; filename=\"anki-deck.apkg\""),
    );
    response
}

fn build_router(state: Arc<AppState>) -> Router {
    Router::new()
        .route("/health", get(handle_health))
        .route("/api/overview", get(handle_overview))
        .route("/api/config/fsrs", post(handle_set_fsrs))
        .route("/api/decks", post(handle_create_deck))
        .route("/api/decks/{deck_id}", delete(handle_delete_deck))
        .route("/api/notes", post(handle_create_note))
        .route("/api/notes/{note_id}", put(handle_update_note).delete(handle_delete_note))
        .route("/api/cards", get(handle_list_cards))
        .route("/api/study/next", get(handle_study_next))
        .route("/api/study/answer", post(handle_study_answer))
        .route("/api/revlog", get(handle_revlog))
        .route("/api/apkg/import", post(handle_import_apkg))
        .route("/api/apkg/export", get(handle_export_apkg))
        .with_state(state)
}

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    let args = CliArgs::parse();
    let (col, col_path) = open_or_init_collection(&args.data_dir)?;
    let state = Arc::new(AppState {
        col: Mutex::new(col),
        col_path,
        token: args.token,
    });

    let app = build_router(state);
    let addr = SocketAddr::from(([127, 0, 0, 1], args.port));
    let listener = tokio::net::TcpListener::bind(addr).await?;
    let bound = listener.local_addr()?;
    println!("NIMI_ANKI_READY port={}", bound.port());

    axum::serve(listener, app)
        .with_graceful_shutdown(async {
            let _ = tokio::signal::ctrl_c().await;
        })
        .await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn real_rslib_fsrs_study_revlog_and_apkg_roundtrip() {
        let src_dir = TempDir::new().unwrap();
        let (mut src_col, _src_path) = open_or_init_collection(&src_dir.path().to_path_buf()).unwrap();
        assert!(src_col.get_config_bool(BoolKey::Fsrs));

        let deck = src_col.get_or_create_normal_deck("Nimi::FSRS Verification").unwrap();
        let basic_nt = src_col.get_notetype_by_name("Basic").unwrap().unwrap();
        let cloze_nt = src_col.get_notetype_by_name("Cloze").unwrap().unwrap();

        let mut note1 = Note::new(&basic_nt);
        note1.set_field(0, "What is the powerhouse of the cell?").unwrap();
        note1.set_field(1, "Mitochondria").unwrap();
        note1.tags = vec!["biology".to_string(), "nimi-test".to_string()];
        src_col.add_note(&mut note1, deck.id).unwrap();

        let mut note2 = Note::new(&cloze_nt);
        note2.set_field(0, "FSRS models {{c1::stability}} and {{c2::difficulty}}.").unwrap();
        note2.set_field(1, "Official fsrs-rs 6.6.2").unwrap();
        src_col.add_note(&mut note2, deck.id).unwrap();

        // Study & answer card 1 with Rating::Easy (4) using real upstream FSRS-6 scheduler!
        src_col.set_current_deck(deck.id).unwrap();
        let queued = src_col.get_queued_cards(5, false).unwrap();
        assert_eq!(queued.cards.len(), 3); // 1 Basic + 2 Cloze cards

        let first_cid = queued.cards[0].card.id();
        let labels = src_col.describe_next_states(&queued.cards[0].states).unwrap();
        assert_eq!(labels.len(), 4);

        let answered = answer_card_with_rslib(&mut src_col, first_cid, 4, 3200).unwrap();
        assert_eq!(answered.reps, 1);
        assert!(answered.interval >= 1, "Expected FSRS Easy interval >= 1 day, got {}", answered.interval);
        let ms = answered.memory_state.expect("FSRS memory_state must be persisted after review");
        assert!(ms.stability > 0.0);
        assert!(ms.difficulty > 0.0);

        // Verify revlog row persisted in SQLite collection.anki2
        let (notes_n, cards_n, revlogs_n, _) = query_collection_counts(&mut src_col);
        assert_eq!(notes_n, 2);
        assert_eq!(cards_n, 3);
        assert_eq!(revlogs_n, 1);

        // Export real .apkg with scheduling & FSRS state preserved
        let apkg_path = src_dir.path().join("roundtrip.apkg");
        src_col
            .export_apkg(
                &apkg_path,
                ExportAnkiPackageOptions {
                    with_scheduling: true,
                    with_deck_configs: true,
                    with_media: true,
                    legacy: false,
                },
                SearchNode::from_deck_name("Nimi::FSRS Verification"),
                None,
            )
            .unwrap();
        let apkg_bytes = std::fs::read(&apkg_path).unwrap();
        assert_eq!(&apkg_bytes[0..4], b"PK\x03\x04");

        // Import exported .apkg into a completely clean fresh Anki SQLite collection!
        let dst_dir = TempDir::new().unwrap();
        let (mut dst_col, _dst_path) = open_or_init_collection(&dst_dir.path().to_path_buf()).unwrap();
        let mut import_opts = ImportAnkiPackageOptions::default();
        import_opts.with_scheduling = true;
        import_opts.with_deck_configs = true;
        import_opts.merge_notetypes = true;
        let import_out = dst_col.import_apkg(&apkg_path, import_opts).unwrap();
        assert_eq!(import_out.output.new.len(), 2);

        let (dst_notes, dst_cards, _, _) = query_collection_counts(&mut dst_col);
        assert_eq!(dst_notes, 2);
        assert_eq!(dst_cards, 3);

        // Confirm reviewed card kept its exact FSRS reps, interval, stability & difficulty!
        let imported_cids = dst_col
            .search_cards("deck:\"Nimi::FSRS Verification\"", SortMode::NoOrder)
            .unwrap();
        assert_eq!(imported_cids.len(), 3);
        let reviewed_card = imported_cids
            .iter()
            .filter_map(|cid| CardsService::get_card(&mut dst_col, anki_proto::cards::CardId { cid: cid.0 }).ok())
            .find(|c| c.reps == 1)
            .expect("Reviewed card study progress must survive .apkg round-trip");
        assert_eq!(reviewed_card.interval, answered.interval);
        let dst_ms = reviewed_card.memory_state.expect("FSRS memory_state must survive .apkg round-trip");
        assert!((dst_ms.stability - ms.stability).abs() < 0.01);
        assert!((dst_ms.difficulty - ms.difficulty).abs() < 0.01);
    }
}
