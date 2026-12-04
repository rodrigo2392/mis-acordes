use crate::model::SongDocument;
use regex::Regex;
use std::sync::LazyLock;

// Match the entire symbol so a lyric such as "Coro" is never treated as a C chord.
// Keep this grammar in sync with src/lib/transpose.ts and the shared fixtures.
static CHORD: LazyLock<Regex> = LazyLock::new(|| {
    let note = r"((?-u:sol|do|re|mi|fa|la|si|[a-g]))((?:[#b♯♭]|[ \t]+(?-u:sostenido|bemol))?)";
    let suffix = concat!(
        "major|mayor|minor|menor|dom7|",
        r"(?:maj|min|dim|aug|sus|m|Δ|ø|°|\+|-)?(?:6/9|13|11|[245679])?",
        r"(?:(?:add|omit|no|[#b♯♭])(?:13|11|[245679])|sus[24]?|alt|\([#b♯♭0-9,+-]+\))*"
    );
    Regex::new(&format!(
        r"(?i)^{note}[ \t]*:?[ \t]*({suffix})(?:[ \t]*/[ \t]*{note})?$"
    ))
    .unwrap()
});

const SHARPS: [&str; 12] = [
    "C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B",
];
const FLATS: [&str; 12] = [
    "C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B",
];

fn alteration(accidental: &str) -> i32 {
    match accidental.trim().to_ascii_lowercase().as_str() {
        "#" | "♯" | "sostenido" => 1,
        "b" | "♭" | "bemol" => -1,
        _ => 0,
    }
}

fn pitch(letter: &str, accidental: &str, shift: i32) -> usize {
    let natural = match letter.to_ascii_lowercase().as_str() {
        "c" | "do" => 0,
        "d" | "re" => 2,
        "e" | "mi" => 4,
        "f" | "fa" => 5,
        "g" | "sol" => 7,
        "a" | "la" => 9,
        "b" | "si" => 11,
        _ => unreachable!("letter validated by chord grammar"),
    };
    (natural + alteration(accidental) + shift.rem_euclid(12)).rem_euclid(12) as usize
}

// None keeps the root and bass accidental spellings when converting solfège to ChordPro.
fn symbol(label: &str, semitones: i32, prefer_flats: Option<bool>) -> Option<String> {
    let parts = CHORD.captures(label.trim())?;
    let note = |letter: &str, accidental: &str| {
        let flats = prefer_flats.unwrap_or_else(|| alteration(accidental) < 0);
        (if flats { FLATS } else { SHARPS })[pitch(letter, accidental, semitones)]
    };
    let suffix = match (&parts[3], parts[3].to_ascii_lowercase().as_str()) {
        ("M", _) | (_, "major" | "mayor" | "maj") => "",
        ("M7", _) | (_, "maj7") => "maj7",
        (_, "minor" | "menor" | "min" | "-") => "m",
        (_, "min7") => "m7",
        (_, "dom7") => "7",
        _ => &parts[3],
    };
    let mut output = format!("{}{}", note(&parts[1], &parts[2]), suffix);
    if let Some(bass) = parts.get(4) {
        output.push('/');
        output.push_str(note(bass.as_str(), &parts[5]));
    }
    Some(output)
}

pub(crate) fn chordpro_symbol(label: &str) -> String {
    // Unknown manual labels become printable annotations in the reference renderer.
    symbol(label, 0, None).unwrap_or_else(|| format!("*{label}"))
}

pub fn transpose_label(label: &str, semitones: i32, prefer_flats: bool) -> String {
    if semitones == 0 && !prefer_flats {
        return label.to_owned();
    }
    symbol(label, semitones, Some(prefer_flats)).unwrap_or_else(|| label.to_owned())
}

pub fn display_song(song: &SongDocument) -> SongDocument {
    let mut view = song.clone();
    let shift = i32::from(song.practice.transpose) - i32::from(song.practice.capo);
    for chord in view
        .chords
        .iter_mut()
        .chain(view.edits.chords.iter_mut().flatten())
    {
        chord.label = transpose_label(&chord.label, shift, song.practice.prefer_flats);
        if chord.root.is_some() {
            if let Some(parts) = CHORD.captures(chord.label.trim()) {
                chord.root = Some(pitch(&parts[1], &parts[2], 0) as u8);
            }
        }
    }
    view
}
