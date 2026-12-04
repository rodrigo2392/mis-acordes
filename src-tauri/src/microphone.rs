pub(super) fn allow_microphone(label: &str, url: &tauri::Url, microphone: bool, dev: bool) -> bool {
    let local = (url.scheme() == "tauri" && url.host_str() == Some("localhost"))
        || (url.scheme() == "http"
            && url.host_str() == Some("tauri.localhost")
            && url.port().is_none())
        || (dev
            && url.scheme() == "http"
            && url.host_str() == Some("127.0.0.1")
            && url.port() == Some(1420));
    label == "main" && microphone && local
}

#[cfg(test)]
mod tests {
    use super::*;
    fn allowed(label: &str, url: &str, mic: bool, dev: bool) -> bool {
        allow_microphone(label, &tauri::Url::parse(url).unwrap(), mic, dev)
    }
    #[test]
    fn local_main_view_can_capture_only_audio() {
        assert!(allowed("main", "tauri://localhost/", true, false));
        assert!(allowed("main", "http://tauri.localhost/", true, false));
        assert!(!allowed("main", "http://tauri.localhost/", false, false));
        assert!(!allowed("other", "http://tauri.localhost/", true, false));
    }
    #[test]
    fn development_origin_is_allowed_only_in_development() {
        assert!(allowed("main", "http://127.0.0.1:1420/", true, true));
        assert!(!allowed("main", "http://127.0.0.1:1420/", true, false));
        assert!(!allowed("main", "http://127.0.0.1:1421/", true, true));
    }
    #[test]
    fn remote_origins_and_lookalikes_cannot_capture() {
        for url in [
            "https://example.com/",
            "http://tauri.localhost.evil/",
            "http://tauri.localhost:8080/",
            "http://localhost/",
        ] {
            assert!(!allowed("main", url, true, true), "{url}");
        }
    }
}
