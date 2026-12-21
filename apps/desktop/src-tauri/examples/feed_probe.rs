//! Manual diagnostic for public feeds using the exact desktop HTTP path.
fn main() {
    for (index, url) in std::env::args().skip(1).enumerate() {
        let started = std::time::Instant::now();
        let result = tauri::async_runtime::block_on(stream_desktop::probe_public_feed(&url));
        match result {
            Ok((status, kind, size)) => println!(
                "probe {}: HTTP {status}, type={kind:?}, encoded_bytes={size}, elapsed_ms={}",
                index + 1, started.elapsed().as_millis()
            ),
            Err((code, message)) => println!(
                "probe {}: {code}, {message}, elapsed_ms={}",
                index + 1, started.elapsed().as_millis()
            ),
        }
    }
}
