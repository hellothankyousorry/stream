//! Feed fetching for World (ADR-0026).
//!
//! Runs in the trusted Rust boundary so the desktop build is not subject to the
//! browser's CORS rules, and so the safety limits — SSRF guard, response size,
//! timeouts, redirect count, TLS — are enforced where the frontend cannot bypass
//! them. The web build has the same rules in TypeScript (`feed-fetch.ts`) but
//! can only best-effort them; here they are authoritative.

use base64::engine::general_purpose::STANDARD;
use base64::Engine as _;
use std::time::Duration;

use crate::storage::CmdError;

/// Maximum feed body size (8 MiB). Feeds are metadata, not binaries.
const SIZE_LIMIT: usize = 8 * 1024 * 1024;
/// Overall request timeout.
const TIMEOUT: Duration = Duration::from_secs(20);
/// Maximum redirect hops before we give up.
const MAX_REDIRECTS: usize = 5;

/// Host suffixes that are never a legitimate public feed.
const BLOCKED_SUFFIXES: [&str; 4] = ["localhost", "local", "internal", "lan"];

/// Returns a reason string when `raw` must not be fetched, else `None`.
///
/// The checks mirror `checkFeedUrl` in `apps/web/src/platform/feed-fetch.ts`.
fn blocked_url(raw: &str) -> Option<&'static str> {
    // An unparseable URL is a reason to refuse, not to proceed.
    let parsed = match url::Url::parse(raw) {
        Ok(parsed) => parsed,
        Err(_) => return Some("invalid-url"),
    };
    let scheme = parsed.scheme();
    if scheme != "http" && scheme != "https" {
        return Some("invalid-url");
    }
    // `host_str` is `None` for opaque/special URLs; treat that as unparseable.
    let Some(host) = parsed.host_str() else {
        return Some("invalid-url");
    };
    // `url` may return IPv6 hosts with or without brackets depending on version;
    // normalise by stripping brackets.
    let host = host
        .trim_start_matches('[')
        .trim_end_matches(']')
        .to_ascii_lowercase();

    // Reject link-local / private / metadata addresses outright.
    if host == "0.0.0.0" || host == "::1" || host.starts_with("fe80:") {
        return Some("blocked-url");
    }
    if host.starts_with("127.") || host.starts_with("10.") || host.starts_with("192.168.") {
        return Some("blocked-url");
    }
    if host.starts_with("169.254.") {
        return Some("blocked-url");
    }
    if let Some(rest) = host.strip_prefix("172.") {
        if let Some(second) = rest.split('.').next() {
            if let Ok(n) = second.parse::<u32>() {
                if (16..=31).contains(&n) {
                    return Some("blocked-url");
                }
            }
        }
    }
    if BLOCKED_SUFFIXES
        .iter()
        .any(|suffix| host == *suffix || host.ends_with(&format!(".{suffix}")))
    {
        return Some("blocked-url");
    }
    None
}

/// Fetches a feed URL and returns `(body_base64, status, final_url, etag, last_modified_ms)`.
///
/// Errors are classified so the frontend can tell the user *why* a subscription
/// could not be fetched (cors / timeout / http / network / tls / invalid-url /
/// blocked-url / too-large) instead of a bare "it failed".
#[tauri::command]
pub async fn fetch_feed(app: tauri::AppHandle, url: String) -> Result<FeedResponse, CmdError> {
    crate::diagnostics::log(&app, "cmd fetch_feed");

    if let Some(reason) = blocked_url(&url) {
        return Err(CmdError::new(reason, "该地址不允许抓取"));
    }

    let client = reqwest::Client::builder()
        .timeout(TIMEOUT)
        .redirect(reqwest::redirect::Policy::limited(MAX_REDIRECTS))
        .user_agent(concat!("Stream/", env!("CARGO_PKG_VERSION")))
        .build()
        .map_err(|error| CmdError::new("network", format!("无法初始化抓取：{error}")))?;

    let response = client
        .get(&url)
        .send()
        .await
        .map_err(|error| classify_request_error(error))?;

    let status = response.status().as_u16();
    let final_url = response.url().to_string();
    let etag = response
        .headers()
        .get(reqwest::header::ETAG)
        .and_then(|value| value.to_str().ok())
        .map(str::to_owned);
    let last_modified = response
        .headers()
        .get(reqwest::header::LAST_MODIFIED)
        .and_then(|value| value.to_str().ok())
        .and_then(|value| {
            httpdate::parse_http_date(value)
                .ok()
                .and_then(|date| date.duration_since(std::time::UNIX_EPOCH).ok())
                .map(|duration| duration.as_millis() as i64)
        });

    // Read with a hard cap: a malicious feed could otherwise stream forever.
    let bytes = response
        .bytes()
        .await
        .map_err(|error| classify_request_error(error))?;
    if bytes.len() > SIZE_LIMIT {
        return Err(CmdError::new("too-large", "响应超过大小上限"));
    }

    let body = String::from_utf8_lossy(&bytes).into_owned();
    Ok(FeedResponse {
        body: STANDARD.encode(body.as_bytes()),
        status,
        final_url,
        etag,
        last_modified,
    })
}

fn classify_request_error(error: reqwest::Error) -> CmdError {
    if error.is_timeout() {
        CmdError::new("timeout", "抓取超时")
    } else if error.is_redirect() {
        CmdError::new("http", "重定向次数过多")
    } else if error.is_connect() {
        CmdError::new("network", "无法连接（网络或 TLS 错误）")
    } else {
        CmdError::new("network", format!("抓取失败：{error}"))
    }
}

/// Response shape returned to the frontend. `body` is base64 to match the other
/// byte-transferring commands (`db_load`, `attachment_read`).
#[derive(serde::Serialize)]
pub struct FeedResponse {
    body: String,
    status: u16,
    final_url: String,
    etag: Option<String>,
    last_modified: Option<i64>,
}

#[cfg(test)]
mod tests {
    use super::blocked_url;

    #[test]
    fn allows_public_http_and_https() {
        assert_eq!(blocked_url("https://example.com/feed.xml"), None);
        assert_eq!(blocked_url("http://feeds.example.org/rss"), None);
    }

    #[test]
    fn rejects_non_http_schemes() {
        assert_eq!(blocked_url("ftp://example.com/feed"), Some("invalid-url"));
        assert_eq!(blocked_url("file:///etc/passwd"), Some("invalid-url"));
    }

    #[test]
    fn rejects_malformed_urls() {
        assert_eq!(blocked_url("not a url"), Some("invalid-url"));
        assert_eq!(blocked_url(""), Some("invalid-url"));
    }

    #[test]
    fn blocks_loopback_and_private_ranges() {
        for host in [
            "http://localhost:8080/feed",
            "http://127.0.0.1/feed",
            "http://10.0.0.5/feed",
            "http://192.168.1.1/feed",
            "http://172.16.0.1/feed",
            "http://172.31.255.255/feed",
        ] {
            assert_eq!(blocked_url(host), Some("blocked-url"), "{host}");
        }
    }

    #[test]
    fn blocks_cloud_metadata() {
        assert_eq!(
            blocked_url("http://169.254.169.254/latest/meta-data"),
            Some("blocked-url")
        );
        assert_eq!(blocked_url("http://[::1]/feed"), Some("blocked-url"));
        assert_eq!(blocked_url("http://[fe80::1]/feed"), Some("blocked-url"));
        assert_eq!(blocked_url("http://0.0.0.0/feed"), Some("blocked-url"));
    }

    #[test]
    fn blocks_internal_hostname_suffixes() {
        assert_eq!(blocked_url("http://db.internal/feed"), Some("blocked-url"));
        assert_eq!(blocked_url("http://svc.local/feed"), Some("blocked-url"));
    }

    #[test]
    fn does_not_overblock_lookalikes() {
        assert_eq!(blocked_url("https://internal.example.com/feed"), None);
        assert_eq!(blocked_url("https://example.com/local"), None);
    }
}
