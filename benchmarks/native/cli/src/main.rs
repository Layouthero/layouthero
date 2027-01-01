//! Local document CLI — M1-11 vertical slice (init, inspect, apply, render, undo, redo).
//! EXPERIMENTAL, NOT FOR PRODUCTION.
//!
//! Delegates to the canonical [`lh_commands`] service and renders through the native
//! [`lh_adapter`] headless adapter. All file operations are confined to an explicitly
//! indicated root (`--root`; no restriction when omitted, for backward compatibility).
//! Existing files are never overwritten unless `--overwrite` is passed. Errors are
//! emitted as machine-readable JSON on stderr.

use lh_adapter::{AdapterError, ProjectionProfile, ProjectionSession};
use lh_cli::{
    ApplyResult, Batch, CommandError, DocumentStore, Operation, read_document,
    write_document_atomic,
};
use lh_core::{
    Geometry, Id, Layout, MAX_DOCUMENT_BYTES, Node, NodeKind, Paint, SizeMode, ValidationError,
};
use lh_text::{PINNED_FONT_ID, TextDirection, bidi_levels, compose_for_cli};
use serde::Serialize;
use serde_json::{Value, json};
use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::ExitCode;

const EXIT_USAGE: i32 = 2;
const EXIT_ERROR: i32 = 1;

/// Machine-readable error envelope written to stderr on every failure.
#[derive(Serialize)]
struct ErrorEnvelope {
    ok: bool,
    error: ErrorInfo,
}

#[derive(Serialize)]
struct ErrorInfo {
    code: &'static str,
    message: String,
}

#[derive(Debug)]
struct CliError {
    code: &'static str,
    message: String,
}

impl CliError {
    fn new(code: &'static str, message: impl Into<String>) -> Self {
        Self {
            code,
            message: message.into(),
        }
    }

    fn io(message: impl Into<String>) -> Self {
        Self::new("IO_FAILURE", message.into())
    }

    fn invalid_input(message: impl Into<String>) -> Self {
        Self::new("INVALID_INPUT", message.into())
    }

    fn not_found(message: impl Into<String>) -> Self {
        Self::new("NOT_FOUND", message.into())
    }

    fn exit(self) -> ! {
        let envelope = ErrorEnvelope {
            ok: false,
            error: ErrorInfo {
                code: self.code,
                message: self.message,
            },
        };
        eprintln!(
            "{}",
            serde_json::to_string(&envelope).expect("error envelope serialization")
        );
        std::process::exit(EXIT_ERROR);
    }
}

fn command_error_code(err: &CommandError) -> &'static str {
    match err {
        CommandError::RevisionConflict { .. } => "REVISION_CONFLICT",
        CommandError::Validation(
            ValidationError::Oversized(_) | ValidationError::DepthExceeded(_),
        ) => "LIMIT_EXCEEDED",
        CommandError::Validation(_) => "INVALID_INPUT",
        CommandError::Io(_) => "IO_FAILURE",
        CommandError::NothingToUndo | CommandError::NothingToRedo => "INVALID_INPUT",
        CommandError::NodeNotFound(_)
        | CommandError::TokenNotFound(_)
        | CommandError::ComponentNotFound(_)
        | CommandError::MissingSource(_) => "NOT_FOUND",
        CommandError::InvalidVariant(_) | CommandError::InvalidOverride(_) => "INVALID_INPUT",
        CommandError::OverrideLocked(_) => "OVERRIDE_LOCKED",
        CommandError::PushConfirm(_) => "PUSH_CONFIRM",
        CommandError::IdempotencyMismatch => "INVALID_INPUT",
        CommandError::Forbidden(_) => "FORBIDDEN",
        CommandError::Locked(_) => "LOCKED",
        CommandError::FontInUse(_) => "FONT_IN_USE",
        CommandError::TokenOutOfScope(_) => "TOKEN_OUT_OF_SCOPE",
    }
}

fn adapter_error_code(err: &AdapterError) -> &'static str {
    match err {
        AdapterError::Layout(_) => "INVALID_INPUT",
        AdapterError::NoRootNodes => "NOT_FOUND",
        AdapterError::Io(_) => "IO_FAILURE",
        AdapterError::Disposed => "INVALID_INPUT",
        AdapterError::InvalidViewport(_) => "INVALID_INPUT",
        AdapterError::Document(message)
            if message.starts_with("document exceeds maximum size")
                || message.starts_with("node depth exceeds maximum") =>
        {
            "LIMIT_EXCEEDED"
        }
        AdapterError::Document(_) => "INVALID_INPUT",
    }
}

/// Resolve `path` (relative to cwd unless absolute) and, when `root` is set, require the
/// resolved location to live inside the canonical root. Non-existent targets are checked
/// through their parent directory.
fn resolve_in_root(path: &Path, root: &Option<PathBuf>) -> Result<PathBuf, CliError> {
    let candidate = if path.is_absolute() {
        path.to_path_buf()
    } else {
        std::env::current_dir()
            .map_err(|e| CliError::io(format!("current dir: {e}")))?
            .join(path)
    };
    let canonical_root = root
        .as_ref()
        .map(|root| {
            root.canonicalize().map_err(|error| {
                CliError::io(format!("cannot resolve root {}: {error}", root.display()))
            })
        })
        .transpose()?;
    let canon = if candidate.exists() {
        candidate
            .canonicalize()
            .map_err(|error| CliError::io(format!("cannot resolve {path:?}: {error}")))?
    } else {
        let parent = candidate.parent().unwrap_or(&candidate);
        let canonical_parent = parent
            .canonicalize()
            .map_err(|error| CliError::io(format!("cannot resolve parent of {path:?}: {error}")))?;
        canonical_parent.join(candidate.file_name().unwrap_or_default())
    };
    if canonical_root
        .as_ref()
        .is_some_and(|root| !canon.starts_with(root))
    {
        return Err(CliError::not_found(format!("path escapes root: {path:?}")));
    }
    Ok(canon)
}

fn read_json_file(path: &Path) -> Result<String, CliError> {
    let file = fs::File::open(path).map_err(|error| {
        if error.kind() == std::io::ErrorKind::NotFound {
            CliError::not_found(format!("file not found: {}", path.display()))
        } else {
            CliError::io(format!("cannot open {}: {error}", path.display()))
        }
    })?;
    if let Ok(meta) = file.metadata()
        && meta.len() > MAX_DOCUMENT_BYTES as u64
    {
        return Err(CliError::new(
            "LIMIT_EXCEEDED",
            "JSON input exceeds the document size limit",
        ));
    }
    let mut bytes = Vec::new();
    file.take(MAX_DOCUMENT_BYTES as u64 + 1)
        .read_to_end(&mut bytes)
        .map_err(|error| CliError::io(format!("cannot read {}: {error}", path.display())))?;
    if bytes.len() > MAX_DOCUMENT_BYTES {
        return Err(CliError::new(
            "LIMIT_EXCEEDED",
            "JSON input exceeds the document size limit",
        ));
    }
    String::from_utf8(bytes).map_err(|error| {
        CliError::io(format!(
            "cannot decode UTF-8 in {}: {error}",
            path.display()
        ))
    })
}

fn read_document_cli(path: &Path, context: &str) -> Result<lh_core::Document, CliError> {
    match read_document(path) {
        Ok(doc) => Ok(doc),
        Err(CommandError::Io(message))
            if matches!(
                fs::metadata(path),
                Err(ref meta_err) if meta_err.kind() == std::io::ErrorKind::NotFound
            ) =>
        {
            Err(CliError::not_found(format!(
                "{context}: document not found: {} ({message})",
                path.display()
            )))
        }
        Err(err) => Err(CliError::new(
            command_error_code(&err),
            format!("{context}: {err}"),
        )),
    }
}

/// Cooperative advisory lock over a stable sidecar lockfile (`<target>.lh.lock`).
///
/// Serializes cooperating `lh-cli` mutating commands (`init`, `apply`, `undo`, `redo`)
/// on the same canonical document path. The lockfile is intentionally never unlinked so
/// concurrent processes waiting on `File::lock()` never race across replaced inodes.
/// Does NOT protect against foreign/independent processes modifying the document directly.
struct DocumentLock {
    _file: fs::File,
}

fn lock_path_for(target: &Path) -> PathBuf {
    let mut os = target.as_os_str().to_os_string();
    os.push(".lh.lock");
    PathBuf::from(os)
}

fn acquire_document_lock(target: &Path) -> Result<DocumentLock, CliError> {
    let lock_path = lock_path_for(target);
    let file = fs::OpenOptions::new()
        .read(true)
        .write(true)
        .create(true)
        .truncate(false)
        .open(&lock_path)
        .map_err(|error| {
            CliError::io(format!(
                "cannot open lockfile {}: {error}",
                lock_path.display()
            ))
        })?;
    loop {
        match file.lock() {
            Ok(()) => return Ok(DocumentLock { _file: file }),
            Err(error) if error.kind() == std::io::ErrorKind::Interrupted => continue,
            Err(error) => {
                return Err(CliError::io(format!(
                    "cannot lock {}: {error}",
                    lock_path.display()
                )));
            }
        }
    }
}

fn path_occupied(path: &Path) -> bool {
    path.exists() || path.symlink_metadata().is_ok()
}

fn require_missing(path: &Path, overwrite: bool) -> Result<(), CliError> {
    if path_occupied(path) && !overwrite {
        return Err(CliError::io(format!(
            "file already exists, pass --overwrite to replace: {}",
            path.display()
        )));
    }
    Ok(())
}

struct StagedOutput {
    path: PathBuf,
    temp_path: PathBuf,
}

struct StagedOutputs {
    items: Vec<StagedOutput>,
}

impl StagedOutputs {
    fn new() -> Self {
        Self { items: Vec::new() }
    }

    fn stage(&mut self, target_path: &Path, bytes: &[u8]) -> Result<(), CliError> {
        let parent = match target_path.parent() {
            Some(p) if !p.as_os_str().is_empty() => p,
            _ => Path::new("."),
        };
        let temp_path = parent.join(format!(".lh-output-{}", uuid::Uuid::new_v4()));
        let mut file = fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&temp_path)
            .map_err(|error| {
                CliError::io(format!(
                    "cannot create output for {}: {error}",
                    target_path.display()
                ))
            })?;
        let write_res = (|| -> std::io::Result<()> {
            file.write_all(bytes)?;
            file.sync_all()
        })();
        drop(file);
        if let Err(error) = write_res {
            let _ = fs::remove_file(&temp_path);
            return Err(CliError::io(format!(
                "cannot write {}: {error}",
                target_path.display()
            )));
        }
        self.items.push(StagedOutput {
            path: target_path.to_path_buf(),
            temp_path,
        });
        Ok(())
    }

    /// Publish all staged temp files to their destination paths.
    ///
    /// All payloads have already been written and fsynced to temporary files before
    /// this point, so preflight or staging errors leave zero partial outputs.
    /// NOTE: Multi-file commit across distinct destination paths is NOT atomic once
    /// publishing begins (OS filesystems do not provide cross-file atomic rename).
    fn publish(self, overwrite: bool) -> Result<(), CliError> {
        for item in &self.items {
            let publish_res = if overwrite {
                fs::rename(&item.temp_path, &item.path)
            } else {
                fs::hard_link(&item.temp_path, &item.path)
            };
            publish_res.map_err(|error| {
                if error.kind() == std::io::ErrorKind::AlreadyExists && !overwrite {
                    CliError::io(format!(
                        "file already exists, pass --overwrite to replace: {}",
                        item.path.display()
                    ))
                } else {
                    CliError::io(format!("cannot write {}: {error}", item.path.display()))
                }
            })?;
        }
        Ok(())
    }
}

impl Drop for StagedOutputs {
    fn drop(&mut self) {
        for item in &self.items {
            let _ = fs::remove_file(&item.temp_path);
        }
    }
}

enum OutputBytes<'a> {
    Borrowed(&'a [u8]),
    Owned(Vec<u8>),
}

impl OutputBytes<'_> {
    fn as_slice(&self) -> &[u8] {
        match self {
            Self::Borrowed(bytes) => bytes,
            Self::Owned(bytes) => bytes,
        }
    }
}

fn write_output(path: &Path, bytes: &[u8], overwrite: bool) -> Result<(), CliError> {
    let mut staged = StagedOutputs::new();
    staged.stage(path, bytes)?;
    staged.publish(overwrite)
}

fn blank_document() -> lh_core::Document {
    let root = Id::new();
    lh_core::Document {
        styles: Default::default(),
        manifest: lh_core::Manifest {
            format_version: lh_core::FORMAT_VERSION,
            document_id: Id::new(),
            project_id: Id::new(),
            title: "Untitled".to_string(),
            created_at: "0".to_string(),
            updated_at: "0".to_string(),
            pages: vec![lh_core::Page {
                modes: Default::default(),
                id: Id::new(),
                name: "Page 1".to_string(),
                nodes: vec![Node {
                    own_size: None,
                    variant_tokens: std::collections::BTreeMap::new(),
                    effect_style: None,
                    style: None,
                    modes_in_force: None,
                    modes: Default::default(),
                    link: None,
                    id: root.clone(),
                    kind: NodeKind::Frame,
                    name: "Frame".to_string(),
                    parent_id: None,
                    children: vec![],
                    visible: true,
                    locked: false,
                    geometry: Geometry {
                        x: 0.0,
                        y: 0.0,
                        width: 800.0,
                        height: 600.0,
                        rotation: 0.0,
                    },
                    layout: Layout::None,
                    size_mode: (SizeMode::Fixed, SizeMode::Fixed),
                    min: (0.0, 0.0),
                    max: (10000.0, 10000.0),
                    paint: Paint::None,
                    asset_ref: None,
                    component_ref: None,
                    overrides: Default::default(),
                    semantic_role: None,
                    text: None,
                    token_bindings: None,
                    variant: None,
                    surface: None,
                    placement: None,
                    grid_span: None,
                    grid_cell: None,
                    stack_order: None,
                    align_self: None,
                    margin: None,
                    keeps_space: None,
                    size_rel: None,
                    width_overrides: Vec::new(),
                    opacity: None,
                    clip_content: None,
                    element: None,
                    accessibility: None,
                    icon: None,
                    baseline_grid: None,
                    layout_grids: Vec::new(),
                    fill_color_opacity: None,
                    slot: None,
                    guides: Vec::new(),
                    export_settings: None,
                    shape: None,
                }],
                export_areas: Vec::new(),
                prototype: None,
                canvas_color: None,
                language: None,
                web: None,
                ordered_root_ids: vec![root],
                sections: Vec::new(),
                guides: Vec::new(),
            }],
            active_branch: None,
            revision: 1,
            artwork_theme: None,
            breakpoints: Vec::new(),
            language: None,
            site: None,
        },
        tokens: vec![],
        components: vec![],
        library: None,
        quality_reviews: None,
        fonts: Vec::new(),
        token_collections: Vec::new(),
        component_sets: Vec::new(),
        script_fonts: None,
        animated_pictures: None,
        export_presets: None,
    }
}

/// The axes with states, as `{"set", "axis", "states"}` entries in document order.
fn set_states(doc: &lh_core::Document) -> Vec<Value> {
    doc.component_sets
        .iter()
        .flat_map(|set| {
            set.axes.iter().filter_map(move |axis| {
                let states = axis.states.as_ref()?;
                if states.is_empty() {
                    return None;
                }
                Some(json!({ "set": set.name, "axis": axis.name, "states": states }))
            })
        })
        .collect()
}

/// The sets that follow the width, as `{"set", "axis"}` entries in document order.
fn width_axes(doc: &lh_core::Document) -> Vec<Value> {
    doc.component_sets
        .iter()
        .filter_map(|set| {
            let axis = set.width_axis.as_ref()?;
            Some(json!({ "set": set.name, "axis": axis }))
        })
        .collect()
}

fn human_inspect(doc: &lh_core::Document, path: &Path) {
    println!("{} (revision {})", path.display(), doc.manifest.revision);
    println!(
        "  document_id={} project_id={} title={}",
        doc.manifest.document_id, doc.manifest.project_id, doc.manifest.title
    );
    for followed in width_axes(doc) {
        println!(
            "  set '{}' follows the width by axis '{}'",
            followed["set"], followed["axis"]
        );
    }
    for state in set_states(doc) {
        println!(
            "  set '{}' axis '{}' states: {}",
            state["set"], state["axis"], state["states"]
        );
    }
    for page in &doc.manifest.pages {
        println!(
            "  page {}: {} nodes, {} roots",
            page.id,
            page.nodes.len(),
            page.ordered_root_ids.len()
        );
    }
}

fn cmd_init(
    args: &[String],
    root: &Option<PathBuf>,
    json: bool,
    overwrite: bool,
) -> Result<(), CliError> {
    let path = positional(args, 0, "<path>")?;
    reject_extra_args(args, 1, "init")?;
    let target = resolve_in_root(Path::new(&path), root)?;
    let doc = blank_document();
    let encoded = lh_core::to_json(&doc)
        .map_err(|error| CliError::new("INVALID_INPUT", format!("init document: {error}")))?;
    {
        let _lock = acquire_document_lock(&target)?;
        require_missing(&target, overwrite)?;
        write_output(&target, encoded.as_bytes(), overwrite)?;
    }
    if json {
        let out = json!({
            "ok": true,
            "init": {
                "path": target.to_string_lossy(),
                "revision": doc.manifest.revision,
            }
        });
        println!("{}", serde_json::to_string(&out).expect("json"));
    } else {
        println!(
            "initialized {} (revision {})",
            target.display(),
            doc.manifest.revision
        );
    }
    Ok(())
}

fn cmd_inspect(args: &[String], root: &Option<PathBuf>, json: bool) -> Result<(), CliError> {
    let path = positional(args, 0, "<path>")?;
    reject_extra_args(args, 1, "inspect")?;
    let target = resolve_in_root(Path::new(&path), root)?;
    let doc = read_document_cli(&target, "inspect read")?;
    if json {
        let pages: Vec<Value> = doc.manifest.pages.iter().map(|page| {
            json!({"id": page.id.as_str(), "name": page.name, "nodes": page.nodes.len(), "roots": page.ordered_root_ids.len()})
        }).collect();
        let mut inspect = json!({
            "path": target.to_string_lossy(),
            "revision": doc.manifest.revision,
            "document_id": doc.manifest.document_id.as_str(),
            "project_id": doc.manifest.project_id.as_str(),
            "title": doc.manifest.title,
            "pages": pages,
        });
        let states = set_states(&doc);
        if !states.is_empty() {
            inspect["states"] = Value::Array(states);
        }
        let followed = width_axes(&doc);
        if !followed.is_empty() {
            inspect["width_axes"] = Value::Array(followed);
        }
        let out = json!({ "ok": true, "inspect": inspect });
        println!("{}", serde_json::to_string(&out).expect("json"));
    } else {
        human_inspect(&doc, &target);
    }
    Ok(())
}

fn build_legacy_batch(doc: &lh_core::Document, expected: u64) -> Batch {
    let root_id = doc
        .manifest
        .pages
        .first()
        .and_then(|p| p.ordered_root_ids.first())
        .cloned()
        .unwrap_or_else(Id::new);
    Batch {
        expected_revision: expected,
        idempotency_key: Some("cli-apply".to_string()),
        operations: vec![Operation::SetStyle {
            id: root_id,
            paint: Paint::Solid {
                r: 10,
                g: 20,
                b: 30,
                a: 255,
            },
        }],
    }
}

fn parse_u64_arg(value: &str, label: &str) -> Result<u64, CliError> {
    value.parse::<u64>().map_err(|_| {
        CliError::invalid_input(format!("{label} must be an unsigned integer: {value}"))
    })
}

fn cmd_apply(
    args: &[String],
    root: &Option<PathBuf>,
    json: bool,
    _overwrite: bool,
) -> Result<(), CliError> {
    let path = positional(args, 0, "<path>")?;
    let mut i = 1;
    let mut expected: Option<u64> = None;
    let mut batch_path: Option<String> = None;
    let mut dry_run = false;
    while i < args.len() {
        if !args[i].starts_with("--") {
            if expected.is_some() {
                return Err(CliError::invalid_input(format!(
                    "duplicate or unexpected apply argument: {}",
                    args[i]
                )));
            }
            expected = Some(parse_u64_arg(&args[i], "expected revision")?);
            i += 1;
            continue;
        }
        match args[i].as_str() {
            "--expected" => {
                if expected.is_some() {
                    return Err(CliError::invalid_input(
                        "duplicate expected revision argument",
                    ));
                }
                let v = next_val(args, &mut i, "--expected")?;
                expected = Some(parse_u64_arg(&v, "expected revision")?);
            }
            "--batch" => {
                batch_path = Some(next_val(args, &mut i, "--batch")?);
            }
            "--dry-run" => {
                dry_run = true;
                i += 1;
            }
            _ => {
                return Err(CliError::invalid_input(format!(
                    "unknown apply argument: {}",
                    args[i]
                )));
            }
        }
    }
    let target = resolve_in_root(Path::new(&path), root)?;
    let parsed_batch: Option<Batch> = if let Some(batch_path) = batch_path {
        let batch_file = resolve_in_root(Path::new(&batch_path), root)?;
        let json_text = read_json_file(&batch_file)?;
        let mut batch: Batch = serde_json::from_str(&json_text)
            .map_err(|e| CliError::invalid_input(format!("invalid batch JSON: {e}")))?;
        if let Some(exp) = expected {
            batch.expected_revision = exp;
        }
        Some(batch)
    } else {
        None
    };
    if dry_run {
        let doc = read_document_cli(&target, "apply read")?;
        let store = DocumentStore::new(doc)
            .map_err(|e| CliError::new(command_error_code(&e), format!("apply store: {e}")))?;
        let batch = match parsed_batch {
            Some(batch) => batch,
            None => {
                let exp = expected.unwrap_or(store.current.manifest.revision);
                build_legacy_batch(&store.current, exp)
            }
        };
        let preview = store
            .preview_batch(&batch)
            .map_err(|e| CliError::new(command_error_code(&e), format!("apply preview: {e}")))?;
        if json {
            let out = json!({
                "ok": true,
                "apply": {
                    "path": target.to_string_lossy(),
                    "dry_run": true,
                    "preview": {
                        "base_revision": preview.base_revision,
                        "revision": preview.revision,
                        "changed_ids": preview.changed_ids.iter().map(|id| id.as_str()).collect::<Vec<_>>(),
                        "valid": preview.valid,
                        "diff": {
                            "added_ids": preview.diff.added_ids.iter().map(|id| id.as_str()).collect::<Vec<_>>(),
                            "removed_ids": preview.diff.removed_ids.iter().map(|id| id.as_str()).collect::<Vec<_>>(),
                            "modified_ids": preview.diff.modified_ids.iter().map(|id| id.as_str()).collect::<Vec<_>>(),
                        }
                    }
                }
            });
            println!("{}", serde_json::to_string(&out).expect("json"));
        } else {
            println!(
                "dry-run preview revision={} changed={} valid={}",
                preview.revision,
                preview.changed_ids.len(),
                preview.valid
            );
        }
        return Ok(());
    }
    let result: ApplyResult = {
        let _lock = acquire_document_lock(&target)?;
        let doc = read_document_cli(&target, "apply read")?;
        let mut store = DocumentStore::new(doc)
            .map_err(|e| CliError::new(command_error_code(&e), format!("apply store: {e}")))?;
        let batch = match parsed_batch {
            Some(batch) => batch,
            None => {
                let exp = expected.unwrap_or(store.current.manifest.revision);
                build_legacy_batch(&store.current, exp)
            }
        };
        let result = store
            .apply_batch(&batch)
            .map_err(|e| CliError::new(command_error_code(&e), format!("apply: {e}")))?;
        write_document_atomic(&target, &store.current)
            .map_err(|e| CliError::io(format!("apply write: {e}")))?;
        result
    };
    if json {
        let out = json!({
            "ok": true,
            "apply": {
                "path": target.to_string_lossy(),
                "dry_run": false,
                "revision": result.revision,
                "changed_ids": result.changed_ids.iter().map(|id| id.as_str()).collect::<Vec<_>>(),
                "undo_ref": result.undo_ref.map(|r| r.to_string()),
            }
        });
        println!("{}", serde_json::to_string(&out).expect("json"));
    } else {
        println!(
            "applied revision={} changed={} undo_ref={:?}",
            result.revision,
            result.changed_ids.len(),
            result.undo_ref
        );
    }
    Ok(())
}

/// `compose <text-file>`: the paragraph composition the editor shows (ED35), through the same
/// `compose_for_cli` the UI path shares. The file is UTF-8 text kept in logical order.
fn cmd_compose(args: &[String], root: &Option<PathBuf>, json: bool) -> Result<(), CliError> {
    let path = positional(args, 0, "<path>")?;
    let mut font = PINNED_FONT_ID.to_string();
    let mut font_size = 18.0_f32;
    let mut max_width = 220.0_f32;
    let mut direction = TextDirection::Auto;
    let mut i = 1;
    while i < args.len() {
        match args[i].as_str() {
            "--font" => font = next_val(args, &mut i, "--font")?,
            "--font-size" => font_size = parse_css_px(next_val(args, &mut i, "--font-size")?)?,
            "--max-width" => max_width = parse_css_px(next_val(args, &mut i, "--max-width")?)?,
            "--direction" => {
                direction = match next_val(args, &mut i, "--direction")?.as_str() {
                    "auto" => TextDirection::Auto,
                    "ltr" => TextDirection::Ltr,
                    "rtl" => TextDirection::Rtl,
                    other => {
                        return Err(CliError::invalid_input(format!(
                            "unknown direction {other} (auto, ltr or rtl)"
                        )));
                    }
                };
            }
            other => {
                return Err(CliError::invalid_input(format!(
                    "unexpected argument for compose: {other}"
                )));
            }
        }
    }
    if !(font_size.is_finite() && font_size > 0.0 && max_width.is_finite() && max_width > 0.0) {
        return Err(CliError::invalid_input(
            "--font-size and --max-width must be positive",
        ));
    }
    let target = resolve_in_root(Path::new(&path), root)?;
    let text = read_json_file(&target)?;
    let text = text.strip_suffix('\n').unwrap_or(&text);
    let composed = compose_for_cli(&font, text, font_size, max_width, direction)
        .map_err(|error| CliError::invalid_input(format!("compose: {error}")))?;
    let bidi = bidi_levels(text, direction);
    let missing: Vec<Value> = composed
        .missing
        .iter()
        .map(|(start, end, codepoint)| json!({"start": start, "end": end, "codepoint": codepoint}))
        .collect();
    if json {
        let out = json!({
            "ok": true,
            "compose": {
                "path": target.to_string_lossy(),
                "logical": composed.logical,
                "contours": composed.contours.len(),
                "fallback_ids": composed.fallback_ids,
                "missing": missing,
                "bidi": {"base_level": bidi.base_level, "levels": bidi.levels},
            }
        });
        println!("{}", serde_json::to_string(&out).expect("json"));
    } else {
        println!(
            "composed {} ({} contours, base level {})",
            target.display(),
            composed.contours.len(),
            bidi.base_level
        );
        println!("  logical: {:?}", composed.logical);
        println!("  fallbacks: {}", composed.fallback_ids.join(", "));
        println!("  missing glyphs: {}", composed.missing.len());
    }
    Ok(())
}

fn cmd_undo_redo(
    args: &[String],
    root: &Option<PathBuf>,
    json: bool,
    _overwrite: bool,
    undo: bool,
) -> Result<(), CliError> {
    let op = undo_redo_name(undo);
    let path = positional(args, 0, "<path>")?;
    reject_extra_args(args, 1, op)?;
    let target = resolve_in_root(Path::new(&path), root)?;
    let result = {
        let _lock = acquire_document_lock(&target)?;
        let doc = read_document_cli(&target, &format!("{op} read"))?;
        let mut store = DocumentStore::new(doc)
            .map_err(|e| CliError::new(command_error_code(&e), format!("{op} store: {e}")))?;
        let result = if undo {
            store
                .undo()
                .map_err(|e| CliError::new(command_error_code(&e), format!("undo: {e}")))?
        } else {
            store
                .redo()
                .map_err(|e| CliError::new(command_error_code(&e), format!("redo: {e}")))?
        };
        write_document_atomic(&target, &store.current)
            .map_err(|e| CliError::io(format!("{op} write: {e}")))?;
        result
    };
    if json {
        let out = json!({
            "ok": true,
            if undo { "undo" } else { "redo" }: {
                "path": target.to_string_lossy(),
                "revision": result.revision,
                "undo_ref": result.undo_ref.map(|r| r.to_string()),
            }
        });
        println!("{}", serde_json::to_string(&out).expect("json"));
    } else {
        println!(
            "{} revision={}",
            if undo { "undone" } else { "redone" },
            result.revision
        );
    }
    Ok(())
}

fn undo_redo_name(undo: bool) -> &'static str {
    if undo { "undo" } else { "redo" }
}

fn cmd_render(
    args: &[String],
    root: &Option<PathBuf>,
    json: bool,
    overwrite: bool,
) -> Result<(), CliError> {
    let path = positional(args, 0, "<path>")?;
    let mut i = 1;
    let mut width: Option<f32> = None;
    let mut height: Option<f32> = None;
    let mut png: Option<String> = None;
    let mut rgba: Option<String> = None;
    let mut scene: Option<String> = None;
    let mut page: Option<String> = None;
    let mut profile = ProjectionProfile::Rectangles;
    while i < args.len() {
        match args[i].as_str() {
            "--width" => width = Some(parse_css_px(next_val(args, &mut i, "--width")?)?),
            "--height" => height = Some(parse_css_px(next_val(args, &mut i, "--height")?)?),
            "--png" => png = Some(next_val(args, &mut i, "--png")?),
            "--rgba" => rgba = Some(next_val(args, &mut i, "--rgba")?),
            "--scene" => scene = Some(next_val(args, &mut i, "--scene")?),
            "--profile" => {
                profile = match next_val(args, &mut i, "--profile")?.as_str() {
                    "rectangles" => ProjectionProfile::Rectangles,
                    "shapes" => ProjectionProfile::Shapes,
                    other => {
                        return Err(CliError::invalid_input(format!(
                            "unknown render profile: {other}"
                        )));
                    }
                };
            }
            "--page" | "--page-id" => {
                if page.is_some() {
                    return Err(CliError::invalid_input("duplicate --page argument"));
                }
                page = Some(next_val(args, &mut i, "--page")?);
            }
            _ => {
                return Err(CliError::invalid_input(format!(
                    "unknown render argument: {}",
                    args[i]
                )));
            }
        }
    }
    let width = width.ok_or_else(|| CliError::invalid_input("missing --width"))?;
    let height = height.ok_or_else(|| CliError::invalid_input("missing --height"))?;
    let target = resolve_in_root(Path::new(&path), root)?;
    let json_text = read_json_file(&target)?;
    let session = if let Some(page_id) = page.as_deref() {
        let document = lh_core::parse_and_validate_json(&json_text)
            .map_err(|e| CliError::new(validation_error_code(&e), format!("render: {e}")))?;
        let view = single_page_view(&document, page_id)?;
        let view_json =
            lh_core::to_json(&view).map_err(|e| CliError::invalid_input(format!("render: {e}")))?;
        ProjectionSession::open_profile(&view_json, width, height, profile)
            .map_err(|e| CliError::new(adapter_error_code(&e), format!("render: {e}")))?
    } else {
        ProjectionSession::open_profile(&json_text, width, height, profile)
            .map_err(|e| CliError::new(adapter_error_code(&e), format!("render: {e}")))?
    };
    let scene_now = session
        .scene()
        .map_err(|e| CliError::new(adapter_error_code(&e), format!("render scene: {e}")))?;
    let scene_rev = scene_now.revision;
    // A document JSON carries no image files: say which layers lack theirs in the picture.
    let images_not_drawn: Vec<(Option<String>, String)> = scene_now
        .diagnostics
        .iter()
        .filter(|d| {
            matches!(
                d.code.as_str(),
                "ASSET_MISSING" | "ASSET_UNDECODABLE" | "UNSUPPORTED_ASSET"
            )
        })
        .map(|d| (d.node_id.clone(), d.message.clone()))
        .collect();
    // Nor the files of project fonts: their texts are left out, never drawn with another face.
    let texts_not_drawn: Vec<(Option<String>, String)> = scene_now
        .diagnostics
        .iter()
        .filter(|d| d.code == "FONT_FILE_MISSING")
        .map(|d| (d.node_id.clone(), d.message.clone()))
        .collect();
    // Whatever else the engine did not draw at all.
    let layers_not_drawn = layers_left_out(&json_text, scene_now);
    let mut outputs = Vec::new();
    for (kind, path) in [("png", &png), ("rgba", &rgba), ("scene", &scene)] {
        if let Some(path) = path {
            let output = resolve_in_root(Path::new(path), root)?;
            if output == target || outputs.iter().any(|(_, existing)| existing == &output) {
                return Err(CliError::invalid_input(
                    "render output paths must be distinct from each other and the input document",
                ));
            }
            if output.is_dir() {
                return Err(CliError::invalid_input(format!(
                    "render output path is a directory: {}",
                    output.display()
                )));
            }
            require_missing(&output, overwrite)?;
            outputs.push((kind, output));
        }
    }
    let mut prepared: Vec<(PathBuf, OutputBytes<'_>)> = Vec::with_capacity(outputs.len());
    for (kind, output) in outputs {
        let bytes = match kind {
            "png" => OutputBytes::Borrowed(
                session
                    .png()
                    .map_err(|e| CliError::new(adapter_error_code(&e), e.to_string()))?,
            ),
            "rgba" => OutputBytes::Borrowed(
                session
                    .rgba()
                    .map_err(|e| CliError::new(adapter_error_code(&e), e.to_string()))?,
            ),
            _ => OutputBytes::Owned(
                session
                    .scene_json()
                    .map_err(|e| CliError::new(adapter_error_code(&e), e.to_string()))?
                    .into_bytes(),
            ),
        };
        prepared.push((output, bytes));
    }
    let mut staged = StagedOutputs::new();
    for (output, bytes) in &prepared {
        staged.stage(output, bytes.as_slice())?;
    }
    staged.publish(overwrite)?;
    if json {
        let mut render = json!({
            "path": target.to_string_lossy(),
            "width": width as u32,
            "height": height as u32,
            "revision": scene_rev,
            "png": png.as_ref().map(|p| p.to_string()),
            "rgba": rgba.as_ref().map(|p| p.to_string()),
            "scene": scene.as_ref().map(|p| p.to_string()),
        });
        if let Some(page_id) = page.as_deref() {
            render["page"] = json!(page_id);
        }
        if !images_not_drawn.is_empty() {
            render["images_not_drawn"] = images_not_drawn
                .iter()
                .map(|(node_id, message)| json!({"node_id": node_id, "message": message}))
                .collect();
        }
        if !texts_not_drawn.is_empty() {
            render["texts_not_drawn"] = texts_not_drawn
                .iter()
                .map(|(node_id, message)| json!({"node_id": node_id, "message": message}))
                .collect();
        }
        if !layers_not_drawn.is_empty() {
            render["layers_not_drawn"] = layers_not_drawn
                .iter()
                .map(|(node_id, name)| json!({"node_id": node_id, "name": name}))
                .collect();
        }
        let out = json!({"ok": true, "render": render});
        println!("{}", serde_json::to_string(&out).expect("json"));
    } else {
        let mut parts = vec![format!(
            "rendered {} {}x{} revision={}",
            target.display(),
            width as u32,
            height as u32,
            scene_rev
        )];
        if let Some(page_id) = page.as_deref() {
            parts.push(format!("page={page_id}"));
        }
        if let Some(p) = png {
            parts.push(format!("png={p}"));
        }
        if let Some(p) = rgba {
            parts.push(format!("rgba={p}"));
        }
        if let Some(p) = scene {
            parts.push(format!("scene={p}"));
        }
        println!("{}", parts.join(" "));
        for (_, message) in &images_not_drawn {
            eprintln!("image not in the picture: {message}");
        }
        for (_, message) in &texts_not_drawn {
            eprintln!("text not in the picture: {message}");
        }
        for (node_id, name) in &layers_not_drawn {
            eprintln!("layer not in the picture: {name} ({node_id})");
        }
    }
    Ok(())
}

/// Ids and names of the layers the engine left out for another reason than a missing image or
/// font file. For a part of a component instance the instance is named. Hidden layers are no news.
fn layers_left_out(json_text: &str, scene: &lh_adapter::Scene) -> Vec<(String, String)> {
    let base = |id: &str| id.split('/').next().unwrap_or(id).to_string();
    let hidden: Vec<&str> = scene
        .diagnostics
        .iter()
        .filter(|d| d.code == "NOT_PAINTED_HIDDEN")
        .filter_map(|d| d.node_id.as_deref())
        .collect();
    let mut ids: Vec<String> = Vec::new();
    for d in &scene.diagnostics {
        let leaves = matches!(
            d.code.as_str(),
            "UNSUPPORTED_FIELD"
                | "UNSUPPORTED_NODE_KIND"
                | "UNSUPPORTED_COMPONENT_REF"
                | "UNSUPPORTED_OVERRIDES"
                | "MISSING_TEXT_CONTENT"
                | "TEXT_SHAPE_FAILED"
                | "MISSING_SOURCE"
                | "COMPONENT_CYCLE"
        );
        let Some(node_id) = d.node_id.as_deref().filter(|_| leaves) else {
            continue;
        };
        let id = base(node_id);
        // A text may be drawn without a field it cannot read: the scene says it is painted.
        let drawn = !node_id.contains('/') && scene.nodes.iter().any(|n| n.id == id && n.painted);
        if !drawn
            && !hidden.contains(&node_id)
            && !hidden.contains(&id.as_str())
            && !ids.contains(&id)
        {
            ids.push(id);
        }
    }
    let document: Value = serde_json::from_str(json_text).unwrap_or_default();
    let nodes: Vec<&Value> = document["manifest"]["pages"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|page| page["nodes"].as_array())
        .flatten()
        .collect();
    ids.into_iter()
        .map(|id| {
            let name = nodes
                .iter()
                .find(|node| node["id"] == id.as_str())
                .and_then(|node| node["name"].as_str())
                .unwrap_or(&id)
                .to_string();
            (id, name)
        })
        .collect()
}

fn single_page_view(
    document: &lh_core::Document,
    page_id: &str,
) -> Result<lh_core::Document, CliError> {
    let id = Id::parse(page_id)
        .map_err(|e| CliError::invalid_input(format!("invalid page id {page_id:?}: {e}")))?;
    let page = document
        .manifest
        .pages
        .iter()
        .find(|page| page.id == id)
        .cloned()
        .ok_or_else(|| CliError::not_found(format!("page not found: {page_id}")))?;
    let mut view = document.clone();
    view.manifest.pages = vec![page];
    Ok(view)
}

fn validation_error_code(error: &ValidationError) -> &'static str {
    match error {
        ValidationError::Oversized(_) | ValidationError::DepthExceeded(_) => "LIMIT_EXCEEDED",
        _ => "INVALID_INPUT",
    }
}

fn parse_css_px(value: String) -> Result<f32, CliError> {
    value
        .parse::<f32>()
        .map_err(|e| CliError::invalid_input(format!("invalid CSS px {value}: {e}")))
}

fn positional(args: &[String], index: usize, name: &str) -> Result<String, CliError> {
    args.get(index)
        .cloned()
        .ok_or_else(|| CliError::invalid_input(format!("missing {name}")))
}

fn reject_extra_args(args: &[String], used: usize, command: &str) -> Result<(), CliError> {
    if let Some(extra) = args.get(used) {
        return Err(CliError::invalid_input(format!(
            "unexpected argument for {command}: {extra}"
        )));
    }
    Ok(())
}

fn next_val(args: &[String], i: &mut usize, flag: &str) -> Result<String, CliError> {
    let value = args
        .get(*i + 1)
        .cloned()
        .ok_or_else(|| CliError::invalid_input(format!("missing value for {flag}")))?;
    *i += 2;
    Ok(value)
}

fn usage() {
    eprintln!(
        "usage: lh-cli [--root DIR] [--json] [--overwrite] <init|inspect|apply|render|compose|undo|redo> ...\n\
         \ninit   <path>\ninspect <path>\napply  <path> [--expected N] [--batch FILE] [--dry-run]\nrender <path> --width N --height M [--profile rectangles|shapes] [--page ID] [--png FILE] [--rgba FILE] [--scene FILE]\ncompose <text-file> [--font ID] [--font-size N] [--max-width N] [--direction auto|ltr|rtl]\nundo   <path>\nredo   <path>"
    );
}

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().collect();
    let mut i = 1;
    let mut root: Option<PathBuf> = None;
    let mut json = false;
    let mut overwrite = false;
    while i < args.len() {
        match args[i].as_str() {
            "--root" => match next_val(&args, &mut i, "--root") {
                Ok(v) => root = Some(PathBuf::from(v)),
                Err(e) => e.exit(),
            },
            "--json" => {
                json = true;
                i += 1;
            }
            "--overwrite" => {
                overwrite = true;
                i += 1;
            }
            "--help" | "-h" => {
                usage();
                return ExitCode::SUCCESS;
            }
            _ => break,
        }
    }
    let subcommand = args.get(i).cloned();
    let subargs = args.get(i + 1..).unwrap_or_default();
    let result = match subcommand.as_deref() {
        Some("init") => cmd_init(subargs, &root, json, overwrite),
        Some("inspect") => cmd_inspect(subargs, &root, json),
        Some("apply") => cmd_apply(subargs, &root, json, overwrite),
        Some("render") => cmd_render(subargs, &root, json, overwrite),
        Some("compose") => cmd_compose(subargs, &root, json),
        Some("undo") => cmd_undo_redo(subargs, &root, json, overwrite, true),
        Some("redo") => cmd_undo_redo(subargs, &root, json, overwrite, false),
        _ if json => Err(CliError::invalid_input("missing or unknown command")),
        _ => {
            usage();
            std::process::exit(EXIT_USAGE);
        }
    };
    match result {
        Ok(()) => ExitCode::SUCCESS,
        Err(err) => err.exit(),
    }
}
