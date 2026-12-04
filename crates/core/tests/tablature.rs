use mis_acordes_core::{model::*, store::Store, tablature::*};

fn ready(store: &Store) -> SongDocument {
    let song = store.create_song("Tablatura", "local").unwrap();
    store
        .save_analysis(
            &song.id,
            AnalysisResult {
                duration_ms: 5000,
                lyrics: vec![],
                chords: vec![],
                warnings: vec![],
                analysis: serde_json::json!({"source_sha256":"same"}),
            },
        )
        .unwrap()
}
fn content() -> TabContent {
    serde_json::from_value(serde_json::json!({"regions":[{"id":"solo-1","start_ms":0,"end_ms":5000,"score":0.8}],"notes":[{"id":"note-1","start_ms":1000,"end_ms":1500,"midi":64,"string":1,"fret":0,"amplitude":0.8}]})).unwrap()
}
fn document() -> TabDocument {
    TabDocument {
        original: content(),
        edits: None,
        source_sha256: "a".repeat(64),
        guitar_file: None,
        guitar_sha256: None,
        metadata: serde_json::json!({"input_source_sha256":"same"}),
    }
}

#[test]
fn old_documents_load_empty_tablatures_and_saves_are_independent_and_durable() {
    let root = tempfile::tempdir().unwrap();
    let store = Store::open(root.path()).unwrap();
    let song = ready(&store);
    let mut old = serde_json::to_value(&song).unwrap();
    old.as_object_mut().unwrap().remove("tablature");
    old.as_object_mut().unwrap().remove("tablature_revision");
    let decoded: SongDocument = serde_json::from_value(old).unwrap();
    assert!(decoded.tablature.is_none());
    assert_eq!(decoded.tablature_revision, 0);
    let generated = store
        .save_tablature_analysis(&song.id, 0, document())
        .unwrap();
    let mut edited = content();
    edited.notes[0].string = Some(2);
    edited.notes[0].fret = Some(5);
    let saved = store
        .save_tablature_edits(&song.id, generated.tablature_revision, edited.clone())
        .unwrap();
    assert_eq!(saved.revision, song.revision);
    assert_eq!(saved.tablature_revision, 2);
    assert_eq!(saved.chords, song.chords);
    assert_eq!(saved.tablature.as_ref().unwrap().original, content());
    assert_eq!(saved.tablature.as_ref().unwrap().effective(), &edited);
    drop(store);
    let reopened = Store::open(root.path())
        .unwrap()
        .load_song(&song.id)
        .unwrap();
    assert_eq!(reopened.tablature.unwrap().effective(), &edited);
}

#[test]
fn regeneration_and_chord_reanalysis_keep_manual_tablature_and_reject_stale_responses() {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path()).unwrap();
    let song = ready(&store);
    store
        .save_tablature_analysis(&song.id, 0, document())
        .unwrap();
    let mut edits = content();
    edits.notes[0].end_ms = 1700;
    store
        .save_tablature_edits(&song.id, 1, edits.clone())
        .unwrap();
    assert!(store
        .save_tablature_analysis(&song.id, 1, document())
        .is_err());
    let mut regenerated = document();
    regenerated.original.notes[0].midi = 65;
    regenerated.original.notes[0].fret = Some(1);
    let regenerated = store
        .save_tablature_analysis(&song.id, 2, regenerated)
        .unwrap();
    assert_eq!(regenerated.tablature.as_ref().unwrap().effective(), &edits);
    let reanalyzed = store
        .save_analysis(
            &song.id,
            AnalysisResult {
                duration_ms: 5000,
                lyrics: vec![],
                chords: vec![],
                warnings: vec![],
                analysis: serde_json::json!({"source_sha256":"same"}),
            },
        )
        .unwrap();
    assert_eq!(reanalyzed.tablature.as_ref().unwrap().effective(), &edits);
    let changed = store
        .save_analysis(
            &song.id,
            AnalysisResult {
                duration_ms: 4000,
                lyrics: vec![],
                chords: vec![],
                warnings: vec![],
                analysis: serde_json::json!({"source_sha256":"different"}),
            },
        )
        .unwrap();
    assert!(changed.tablature.is_none());
    assert!(changed.tablature_revision > regenerated.tablature_revision);
    let old = store.load_revision(&song.id, reanalyzed.revision).unwrap();
    assert_eq!(old.tablature.unwrap().effective(), &edits);
}

#[test]
fn invalid_notes_regions_and_digitations_cannot_replace_saved_corrections() {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path()).unwrap();
    let song = ready(&store);
    store
        .save_tablature_analysis(&song.id, 0, document())
        .unwrap();
    for case in 0..6 {
        let mut edits = content();
        match case {
            0 => edits.notes[0].end_ms = 6000,
            1 => edits.notes[0].fret = Some(3),
            2 => edits.notes[0].amplitude = f32::NAN,
            3 => edits.notes.push(edits.notes[0].clone()),
            4 => edits.regions[0].end_ms = 500,
            _ => edits.notes[0].string = Some(7),
        }
        assert!(
            store.save_tablature_edits(&song.id, 1, edits).is_err(),
            "case {case}"
        );
    }
    assert_eq!(store.load_song(&song.id).unwrap().tablature_revision, 1);
}

#[test]
fn missing_or_escaping_runtime_is_rejected_before_executing_anything() {
    let dir = tempfile::tempdir().unwrap();
    assert!(validate_runtime(dir.path()).is_err());
    std::fs::write(dir.path().join("manifest.json"),serde_json::to_vec(&serde_json::json!({"engine":"tablature-cpu-v1","python":"../python.exe","worker":"worker.py","assets":[]})).unwrap()).unwrap();
    assert!(validate_runtime(dir.path()).is_err());
}
#[test]
fn exports_use_saved_manual_pitch_and_keep_original_analysis_available() {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path()).unwrap();
    let song = ready(&store);
    store
        .save_tablature_analysis(&song.id, 0, document())
        .unwrap();
    let mut edits = content();
    edits.notes[0].midi = 65;
    edits.notes[0].fret = Some(1);
    let song = store.save_tablature_edits(&song.id, 1, edits).unwrap();
    let text = dir.path().join("tab.txt");
    export_document(&song, "txt", &text).unwrap();
    assert!(std::fs::read_to_string(text).unwrap().contains("----1----"));
    let midi = export_midi(song.tablature.as_ref().unwrap().effective());
    assert!(midi.windows(3).any(|bytes| bytes == [0x90, 65, 102]));
    assert_eq!(song.tablature.unwrap().original.notes[0].midi, 64);
}

#[test]
fn replacing_audio_with_the_same_duration_invalidates_tablature_but_keeps_history() {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path()).unwrap();
    let song = ready(&store);
    let saved = store
        .save_tablature_analysis(&song.id, 0, document())
        .unwrap();
    let changed = store
        .save_analysis(
            &song.id,
            AnalysisResult {
                duration_ms: 5000,
                lyrics: vec![],
                chords: vec![],
                warnings: vec![],
                analysis: serde_json::json!({"source_sha256":"other"}),
            },
        )
        .unwrap();
    assert!(changed.tablature.is_none());
    assert!(changed.tablature_revision > saved.tablature_revision);
    assert!(store
        .load_revision(&song.id, saved.revision)
        .unwrap()
        .tablature
        .is_some());
}

fn prepared_failure_fixture() -> (
    tempfile::TempDir,
    std::sync::Arc<mis_acordes_core::service::Service>,
    SongDocument,
) {
    use std::process::Command;
    let root = tempfile::tempdir().unwrap();
    let runtime = root.path().join("tab-runtime");
    std::fs::create_dir_all(&runtime).unwrap();
    let python = std::env::var("MIS_ACORDES_TABLATURE_PYTHON")
        .expect("Set local Python for explicit ignored tests");
    let mut command = Command::new(python);
    command
        .args(["-m", "venv", "--without-pip"])
        .arg(runtime.join("py"));
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000);
    }
    assert!(command.output().unwrap().status.success());
    let worker = r#"import argparse,hashlib,json,pathlib,shutil,time
p=argparse.ArgumentParser();p.add_argument('--input');p.add_argument('--output');p.add_argument('--duration-ms',type=int);p.add_argument('--threads');p.add_argument('--start');p.add_argument('--end');a=p.parse_args()
o=pathlib.Path(a.output);(o/'fake-started').write_text('started');time.sleep(0.5)
with open(a.input,'rb') as f:h=hashlib.file_digest(f,'sha256').hexdigest()
r={'original':{'regions':[{'id':'r','start_ms':0,'end_ms':a.duration_ms,'score':0.9}],'notes':[{'id':'n','start_ms':100,'end_ms':300,'midi':64,'string':1,'fret':0,'amplitude':0.8}]},'source_sha256':h,'metadata':{'offline':True,'duration_ms':a.duration_ms}}
shutil.copyfile(a.input,o/'guitar.wav');(o/'result.json').write_text(json.dumps(r))
"#;
    std::fs::write(runtime.join("worker.py"), worker).unwrap();
    let mut assets = vec![];
    for name in [
        "worker.py",
        "engine/prototype.py",
        "engine/core.py",
        "models/solo.safetensors",
        "models/guitar.safetensors",
        "models/mert-config.json",
        "models/basic-pitch.onnx",
    ] {
        let path = runtime.join(name);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        if name != "worker.py" {
            std::fs::write(&path, b"test double: model inference is not under test").unwrap();
        }
        assets.push(serde_json::json!({"path":name,"sha256":mis_acordes_core::separation::file_hash(&path).unwrap()}));
    }
    let python = if cfg!(windows) {
        "py/Scripts/python.exe"
    } else {
        "py/bin/python3"
    };
    std::fs::write(runtime.join("manifest.json"),serde_json::to_vec(&serde_json::json!({"engine":"tablature-cpu-v1","python":python,"worker":"worker.py","assets":assets})).unwrap()).unwrap();
    let service = std::sync::Arc::new(
        mis_acordes_core::service::Service::new(
            &root.path().join("library"),
            &root.path().join("tools"),
        )
        .unwrap(),
    );
    let initial = service
        .store
        .create_song("Publication test", "local")
        .unwrap();
    let path = service
        .store
        .song_dir(&initial.id)
        .unwrap()
        .join("playback.wav");
    let mut wav = hound::WavWriter::create(
        &path,
        hound::WavSpec {
            channels: 2,
            sample_rate: 44100,
            bits_per_sample: 16,
            sample_format: hound::SampleFormat::Int,
        },
    )
    .unwrap();
    for _ in 0..88200 {
        wav.write_sample(0i16).unwrap();
    }
    wav.finalize().unwrap();
    let song = service
        .store
        .save_analysis(
            &initial.id,
            AnalysisResult {
                duration_ms: 1000,
                lyrics: vec![],
                chords: vec![],
                warnings: vec![],
                analysis: serde_json::json!({"source_sha256":"same"}),
            },
        )
        .unwrap();
    let old_folder = format!("tablature-{}", uuid::Uuid::new_v4());
    let old = path.parent().unwrap().join(&old_folder);
    std::fs::create_dir(&old).unwrap();
    std::fs::copy(&path, old.join("guitar.wav")).unwrap();
    let mut doc = document();
    doc.original.regions[0].end_ms = 1000;
    doc.original.notes[0].start_ms = 100;
    doc.original.notes[0].end_ms = 300;
    doc.source_sha256 = mis_acordes_core::separation::file_hash(&path).unwrap();
    doc.guitar_sha256 = Some(doc.source_sha256.clone());
    doc.guitar_file = Some(format!("{old_folder}/guitar.wav"));
    let song = service
        .store
        .save_tablature_analysis(&song.id, 0, doc)
        .unwrap();
    let mut settings = service.store.settings().unwrap();
    settings.tablature_path = runtime.to_string_lossy().into_owned();
    service.store.save_settings(&settings).unwrap();
    (root, service, song)
}

#[test]
#[ignore = "requires an explicit local Python; uses real SQLite/process/publication with only inference doubled"]
fn commit_failure_after_guitar_publication_removes_new_folder_and_preserves_prior_data() {
    let (_root, service, song) = prepared_failure_fixture();
    let sql = rusqlite::Connection::open(service.store.root.join("library.sqlite3")).unwrap();
    sql.execute_batch("PRAGMA foreign_keys=ON; CREATE TABLE tab_parent(id INTEGER PRIMARY KEY); CREATE TABLE tab_commit_failure(id INTEGER REFERENCES tab_parent(id) DEFERRABLE INITIALLY DEFERRED); CREATE TRIGGER fail_tab_commit AFTER UPDATE ON songs BEGIN INSERT INTO tab_commit_failure VALUES(999); END;").unwrap();
    let queued = service.begin_job(&song.id).unwrap();
    assert!(service
        .run_tablature_job(&queued.job_id, 1, None, &|_| {})
        .is_err());
    let actual = service.store.load_song(&song.id).unwrap();
    assert_eq!(actual.tablature, song.tablature);
    let dir = service.store.song_dir(&song.id).unwrap();
    assert!(!dir.join(format!("tablature-{}", queued.job_id)).exists());
    assert!(dir
        .join(song.tablature.unwrap().guitar_file.unwrap())
        .is_file());
}

#[test]
#[ignore = "requires an explicit local Python; doubles inference only, exercises real concurrent store and publication"]
fn manual_save_during_generation_rejects_stale_result_and_keeps_edits() {
    let (_root, service, song) = prepared_failure_fixture();
    let queued = service.begin_job(&song.id).unwrap();
    let worker = service.clone();
    let job_id = queued.job_id.clone();
    let running = std::thread::spawn(move || worker.run_tablature_job(&job_id, 1, None, &|_| {}));
    let dir = service.store.song_dir(&song.id).unwrap();
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(15);
    loop {
        if std::fs::read_dir(&dir)
            .unwrap()
            .filter_map(|e| e.ok())
            .any(|e| {
                e.file_name()
                    .to_string_lossy()
                    .starts_with(".work-tablature-")
                    && e.path().join("fake-started").exists()
            })
        {
            break;
        }
        assert!(std::time::Instant::now() < deadline);
        std::thread::sleep(std::time::Duration::from_millis(10));
    }
    let mut edits = song.tablature.as_ref().unwrap().original.clone();
    edits.notes[0].midi = 65;
    edits.notes[0].fret = Some(1);
    let saved = service
        .store
        .save_tablature_edits(&song.id, 1, edits.clone())
        .unwrap();
    assert!(running.join().unwrap().is_err());
    assert_eq!(
        service.store.load_song(&song.id).unwrap().tablature,
        saved.tablature
    );
    assert_eq!(
        service
            .store
            .load_song(&song.id)
            .unwrap()
            .tablature
            .unwrap()
            .effective(),
        &edits
    );
    assert!(!dir.join(format!("tablature-{}", queued.job_id)).exists());
}
