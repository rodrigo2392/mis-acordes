use mis_acordes_core::{
    exports::{chordpro, pdf},
    model::{SongDocument, SongMarker},
    notation::{display_song, transpose_label},
    store::Store,
};

fn song() -> SongDocument {
    let dir = tempfile::tempdir().unwrap();
    let mut song = Store::open(dir.path())
        .unwrap()
        .create_song("Canción de otoño", "local")
        .unwrap();
    let fixture: serde_json::Value =
        serde_json::from_str(include_str!("../../../fixtures/complete-phrase.json")).unwrap();
    song.duration_ms = 7000;
    song.lyrics = serde_json::from_value(fixture["lyrics"].clone()).unwrap();
    song.chords = serde_json::from_value(fixture["chords"].clone()).unwrap();
    song.practice.transpose = 4;
    song.practice.capo = 2;
    song.practice.bpm = Some(92.5);
    song.practice.beats_per_bar = 3;
    song.practice.markers.push(SongMarker {
        id: "intro".into(),
        start_ms: 0,
        title: "Introducción".into(),
    });
    song
}

#[test]
fn piano_exports_ignore_capo_without_changing_saved_practice_or_json() {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path()).unwrap();
    let original = store.create_song("Piano", "local").unwrap();
    let fixture = song();
    let original = store.save_analysis(&original.id, mis_acordes_core::model::AnalysisResult {
        duration_ms: fixture.duration_ms,
        lyrics: fixture.lyrics.clone(),
        chords: fixture.chords.clone(),
        warnings: vec![],
        analysis: serde_json::json!({}),
    }).unwrap();
    let mut edits = original.edits.clone();
    edits.lyrics = Some(fixture.lyrics.clone());
    edits.chords = Some(fixture.chords.clone());
    store.save_edits(&original.id, original.revision, edits).unwrap();
    let current = store.load_song(&original.id).unwrap();
    let mut practice = current.practice.clone();
    practice.transpose = 4;
    practice.capo = 2;
    store.save_practice(&original.id, current.revision, practice).unwrap();
    let before = serde_json::to_value(store.load_song(&original.id).unwrap()).unwrap();
    let piano = dir.path().join("piano.txt");
    let guitar = dir.path().join("guitar.txt");
    let chordpro = dir.path().join("piano.cho");
    let json = dir.path().join("piano.json");
    store.export_for_instrument(&original.id, "txt", &piano, true).unwrap();
    store.export(&original.id, "txt", &guitar).unwrap();
    store.export_for_instrument(&original.id, "chordpro", &chordpro, true).unwrap();
    store.export_for_instrument(&original.id, "json", &json, true).unwrap();
    let piano_text = std::fs::read_to_string(piano).unwrap();
    let guitar_text = std::fs::read_to_string(guitar).unwrap();
    assert!(piano_text.contains("G#m"), "{piano_text}");
    assert!(guitar_text.contains("F#m"), "{guitar_text}");
    assert!(!std::fs::read_to_string(chordpro).unwrap().contains("{capo: 2}"));
    assert_eq!(serde_json::from_slice::<serde_json::Value>(&std::fs::read(json).unwrap()).unwrap(), before);
    assert_eq!(serde_json::to_value(store.load_song(&original.id).unwrap()).unwrap(), before);
}

#[test]
fn shared_transposition_examples() {
    let cases: Vec<(String, i32, bool, String)> =
        serde_json::from_str(include_str!("../../../fixtures/practice-transpose.json")).unwrap();
    for (label, shift, flats, expected) in cases {
        assert_eq!(
            transpose_label(&label, shift, flats),
            expected,
            "{label}, {shift}"
        );
    }
}

#[test]
fn practice_changes_the_display_copy_and_edited_labels() {
    let mut song = song();
    let mut edits = song.chords.clone();
    edits[0].label = "C/E".into();
    song.edits.chords = Some(edits);
    let snapshot = serde_json::to_value(&song).unwrap();
    let display = display_song(&song);
    assert_eq!(display.chords[0].label, "F#m");
    assert_eq!(display.effective_chords()[0].label, "D/F#");
    assert_eq!(serde_json::to_value(song).unwrap(), snapshot);
}

#[test]
fn chordpro_uses_stored_practice_once_and_preserves_placements() {
    let text = chordpro(&song());
    for part in [
        "{title: Canción de otoño}",
        "{capo: 2}",
        "{tempo: 92.5}",
        "{time: 3/4}",
        "Introducción",
        "[F#m][G]California en [Gm]tu [D]piel",
    ] {
        assert!(text.contains(part), "{part} in {text}");
    }
    assert!(!text.contains("{transpose"));
}

#[test]
fn chords_confirmed_across_an_ambiguous_interval_only_appear_once() {
    let mut song = song();
    let fixture: serde_json::Value =
        serde_json::from_str(include_str!("../../../fixtures/repeated-fm.json")).unwrap();
    song.lyrics = serde_json::from_value(fixture["lyrics"].clone()).unwrap();
    song.chords = serde_json::from_value(fixture["chords"].clone()).unwrap();
    assert_eq!(chordpro(&song).matches("[Gm]").count(), 1);
}

#[test]
fn chordpro_preserves_the_distinction_between_uppercase_major_and_lowercase_minor() {
    let mut song = song();
    song.practice = Default::default();
    for (chord, label) in song.chords.iter_mut().zip(["DM", "DM7", "Dm", "Dm7"]) {
        chord.label = label.into();
    }
    let text = chordpro(&song);
    assert!(
        text.contains("[D][Dmaj7]California en [Dm]tu [Dm7]piel"),
        "{text}"
    );
    if let Some(destination) = std::env::var_os("MIS_ACORDES_SAMPLE_CHORDPRO") {
        let path = std::path::Path::new(&destination).with_extension("major-minor.cho");
        std::fs::write(path, &text).unwrap();
    }
    for (chord, label) in song
        .chords
        .iter_mut()
        .zip(["  DMaj7 ", "DMin7", "DMAJ", "DMIN7"])
    {
        chord.label = label.into();
    }
    assert!(chordpro(&song).contains("[Dmaj7][Dm7]California en [D]tu [Dm7]piel"));
}

#[test]
fn chordpro_spells_solfege_in_common_notation_and_marks_an_unknown_label_as_text() {
    let mut song = song();
    song.practice = Default::default();
    song.chords[0].label = "Sib menor/Fa".into();
    song.chords[1].label = "Rasgueo [doble]".into();
    let text = chordpro(&song);
    assert!(
        text.contains("[Bbm/F][*Rasgueo ［doble］]California"),
        "{text}"
    );
    assert_eq!(display_song(&song).chords[0].label, "Sib menor/Fa");
}

#[test]
fn chordpro_quotes_lyric_syntax_and_keeps_whitespace_and_literal_backslashes() {
    let mut song = song();
    song.lyrics[0].text =
        "Yo  [canto]\n{new_song}\n##include: prueba\nAl fin\\\n<vuelve> %{title}".into();
    song.lyrics[0].words.clear();
    song.chords.clear();
    song.practice.markers[0].title = "Solo [dos]".into();
    let text = chordpro(&song);
    assert!(text.contains("\"altbrackets\":\"［］\""));
    assert!(
        text.contains("{comment: []00:00.000 · Solo ［dos］}"),
        "{text}"
    );
    assert!(text.contains("Yo  ［canto］\n[]{new_song}\n[]##include: prueba\nAl fin\\u{5c}\n<\u{2060}vuelve> %\u{2060}{title}"));
    if let Some(destination) = std::env::var_os("MIS_ACORDES_SAMPLE_CHORDPRO") {
        std::fs::write(destination, text).unwrap();
    }
}

#[test]
fn pdf_has_embedded_unicode_font_and_multiple_pages_for_a_long_song() {
    let mut song = song();
    for n in 1..70 {
        let mut line = song.lyrics[0].clone();
        line.start_ms = n * 7000;
        line.end_ms = line.start_ms + 7000;
        line.text = match n {
            1 => "La cigu\u{308}en\u{303}a volvió a mí. 月と風 · ♬ 🎵".into(),
            2 => "La misma estrofa se prolonga hasta la otra orilla y conserva cada palabra y acento de su melodía.".into(),
            3 => "sol".repeat(50),
            _ => format!("Estrofa número {n} · la cigüeña volvió a mí."),
        };
        line.words.clear();
        song.lyrics.push(line);
    }
    song.duration_ms = 70 * 7000;
    let bytes = pdf(&song).unwrap();
    assert!(bytes.starts_with(b"%PDF-"));
    let document = printpdf::lopdf::Document::load_mem(&bytes).unwrap();
    assert!(document.get_pages().len() > 1);
    assert!(document
        .objects
        .values()
        .filter_map(|obj| obj.as_dict().ok())
        .any(|dict| dict.has(b"FontFile2")));
    assert!(document
        .objects
        .values()
        .filter_map(|obj| obj.as_dict().ok())
        .any(|dict| dict.has(b"ToUnicode")));
    if let Some(destination) = std::env::var_os("MIS_ACORDES_SAMPLE_PDF") {
        std::fs::write(destination, bytes).unwrap();
    }
}
