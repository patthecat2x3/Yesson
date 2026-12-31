//! Content-addressed local-only media blob store + `yesson-blob://` custom URI scheme protocol.
//!
//! Ensures files dropped or uploaded in Local-Only Desktop mode are written persistently to
//! `<appLocalDataDir>/local-blobs/<sha256>` (with `<sha256>.meta.json`) instead of ephemeral
//! `blob:` Object URLs that break on reload or tab switches.
//!
//! Supports full HTTP `Range` (`206 Partial Content`) byte-range streaming so large `<video>` and
//! `<audio>` attachments seek instantaneously without loading the full file into RAM.

use serde::{Deserialize, Serialize};
use std::fs::{self, File};
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use tauri::http::{header, Method, Request, Response, StatusCode};
use tauri::ipc::InvokeBody;
use tauri::{AppHandle, Manager, UriSchemeContext, UriSchemeResponder};

/// Maximum single chunk returned for an open-ended `Range: bytes=START-` request (4 MiB).
const MAX_OPEN_RANGE_CHUNK_BYTES: u64 = 4 * 1024 * 1024;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct LocalBlobMeta {
    pub mime_type: String,
    pub filename: String,
    pub byte_size: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct LocalBlobPutResult {
    pub id: String,
    pub uri: String,
    pub sha256: String,
    pub mime_type: String,
    pub byte_size: u64,
    pub filename: String,
}

/// Pure-Rust FIPS-180-4 SHA-256 (zero external crates -> 100% R1 OSI-compliant & `--locked` safe).
pub fn sha256_hex(data: &[u8]) -> String {
    const K: [u32; 64] = [
        0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4,
        0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe,
        0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f,
        0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7,
        0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc,
        0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b,
        0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116,
        0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
        0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7,
        0xc67178f2,
    ];

    let mut h: [u32; 8] = [
        0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab,
        0x5be0cd19,
    ];

    let bit_len = (data.len() as u64).wrapping_mul(8);
    let mut padded = Vec::with_capacity(data.len() + 72);
    padded.extend_from_slice(data);
    padded.push(0x80);
    while (padded.len() % 64) != 56 {
        padded.push(0);
    }
    padded.extend_from_slice(&bit_len.to_be_bytes());

    let mut w = [0u32; 64];
    for chunk in padded.chunks_exact(64) {
        for (i, word) in chunk.chunks_exact(4).enumerate() {
            w[i] = u32::from_be_bytes([word[0], word[1], word[2], word[3]]);
        }
        for i in 16..64 {
            let s0 = w[i - 15].rotate_right(7) ^ w[i - 15].rotate_right(18) ^ (w[i - 15] >> 3);
            let s1 = w[i - 2].rotate_right(17) ^ w[i - 2].rotate_right(19) ^ (w[i - 2] >> 10);
            w[i] = w[i - 16]
                .wrapping_add(s0)
                .wrapping_add(w[i - 7])
                .wrapping_add(s1);
        }

        let [mut a, mut b, mut c, mut d, mut e, mut f, mut g, mut hh] = h;
        for i in 0..64 {
            let s1 = e.rotate_right(6) ^ e.rotate_right(11) ^ e.rotate_right(25);
            let ch = (e & f) ^ ((!e) & g);
            let temp1 = hh
                .wrapping_add(s1)
                .wrapping_add(ch)
                .wrapping_add(K[i])
                .wrapping_add(w[i]);
            let s0 = a.rotate_right(2) ^ a.rotate_right(13) ^ a.rotate_right(22);
            let maj = (a & b) ^ (a & c) ^ (b & c);
            let temp2 = s0.wrapping_add(maj);

            hh = g;
            g = f;
            f = e;
            e = d.wrapping_add(temp1);
            d = c;
            c = b;
            b = a;
            a = temp1.wrapping_add(temp2);
        }

        h[0] = h[0].wrapping_add(a);
        h[1] = h[1].wrapping_add(b);
        h[2] = h[2].wrapping_add(c);
        h[3] = h[3].wrapping_add(d);
        h[4] = h[4].wrapping_add(e);
        h[5] = h[5].wrapping_add(f);
        h[6] = h[6].wrapping_add(g);
        h[7] = h[7].wrapping_add(hh);
    }

    let mut out = String::with_capacity(64);
    for word in h {
        use std::fmt::Write;
        let _ = write!(&mut out, "{word:08x}");
    }
    out
}

pub fn is_valid_sha256(candidate: &str) -> bool {
    candidate.len() == 64
        && candidate
            .bytes()
            .all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
}

pub fn build_local_blob_uri(sha256: &str) -> String {
    #[cfg(target_os = "windows")]
    {
        format!("http://yesson-blob.localhost/{sha256}")
    }
    #[cfg(not(target_os = "windows"))]
    {
        format!("yesson-blob://localhost/{sha256}")
    }
}

pub fn local_blobs_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let base = app
        .path()
        .app_local_data_dir()
        .map_err(|e| format!("Failed to resolve local data dir: {e}"))?;
    let dir = base.join("local-blobs");
    fs::create_dir_all(&dir).map_err(|e| format!("Failed to create local-blobs dir: {e}"))?;
    Ok(dir)
}

pub fn put_blob_in_dir(
    dir: &Path,
    bytes: &[u8],
    mime_type: &str,
    filename: &str,
) -> Result<LocalBlobPutResult, String> {
    fs::create_dir_all(dir).map_err(|e| format!("Failed to create blob dir: {e}"))?;
    let sha256 = sha256_hex(bytes);
    let data_path = dir.join(&sha256);
    let meta_path = dir.join(format!("{sha256}.meta.json"));

    let clean_mime = if mime_type.trim().is_empty() {
        "application/octet-stream".to_string()
    } else {
        mime_type.trim().to_string()
    };
    let clean_name = if filename.trim().is_empty() {
        "upload.bin".to_string()
    } else {
        filename.trim().to_string()
    };

    if !data_path.exists() {
        let tmp_path = dir.join(format!("{sha256}.tmp.{}", std::process::id()));
        fs::write(&tmp_path, bytes).map_err(|e| format!("Failed to write blob temp file: {e}"))?;
        if let Err(rename_err) = fs::rename(&tmp_path, &data_path) {
            // Concurrent writer may have already persisted the same content-addressed blob.
            let _ = fs::remove_file(&tmp_path);
            if !data_path.exists() {
                return Err(format!("Failed to commit local blob: {rename_err}"));
            }
        }
    }

    let meta = LocalBlobMeta {
        mime_type: clean_mime.clone(),
        filename: clean_name.clone(),
        byte_size: bytes.len() as u64,
    };
    if let Ok(serialized) = serde_json::to_string(&meta) {
        let _ = fs::write(&meta_path, serialized);
    }

    Ok(LocalBlobPutResult {
        id: format!("local-blob-{sha256}"),
        uri: build_local_blob_uri(&sha256),
        sha256,
        mime_type: clean_mime,
        byte_size: bytes.len() as u64,
        filename: clean_name,
    })
}

pub fn delete_blob_in_dir(dir: &Path, sha256: &str) -> Result<bool, String> {
    if !is_valid_sha256(sha256) {
        return Err("Invalid blob digest".to_string());
    }
    let data_path = dir.join(sha256);
    let meta_path = dir.join(format!("{sha256}.meta.json"));
    let existed = data_path.exists();
    if existed {
        fs::remove_file(&data_path).map_err(|e| format!("Failed to remove blob: {e}"))?;
    }
    let _ = fs::remove_file(&meta_path);
    Ok(existed)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ParsedByteRange {
    Satisfiable { start: u64, end: u64 },
    Unsatisfiable,
}

/// Parses an HTTP `Range: bytes=...` header into an inclusive `(start, end)` byte range.
pub fn parse_byte_range(header_val: &str, total_len: u64) -> Option<ParsedByteRange> {
    let trimmed = header_val.trim();
    let spec = trimmed.strip_prefix("bytes=")?;
    let first_range = spec.split(',').next()?.trim();
    let (start_s, end_s) = first_range.split_once('-')?;

    if total_len == 0 {
        return Some(ParsedByteRange::Unsatisfiable);
    }

    if start_s.is_empty() {
        // Suffix range: bytes=-N
        let suffix: u64 = end_s.trim().parse().ok()?;
        if suffix == 0 {
            return Some(ParsedByteRange::Unsatisfiable);
        }
        let len = suffix.min(total_len);
        return Some(ParsedByteRange::Satisfiable {
            start: total_len - len,
            end: total_len - 1,
        });
    }

    let start: u64 = start_s.trim().parse().ok()?;
    if start >= total_len {
        return Some(ParsedByteRange::Unsatisfiable);
    }

    let end = if end_s.trim().is_empty() {
        (start.saturating_add(MAX_OPEN_RANGE_CHUNK_BYTES - 1)).min(total_len - 1)
    } else {
        let parsed_end: u64 = end_s.trim().parse().ok()?;
        if parsed_end < start {
            return Some(ParsedByteRange::Unsatisfiable);
        }
        parsed_end.min(total_len - 1)
    };

    Some(ParsedByteRange::Satisfiable { start, end })
}

pub fn build_blob_http_response(dir: &Path, request: &Request<Vec<u8>>) -> Response<Vec<u8>> {
    if request.method() == Method::OPTIONS {
        return Response::builder()
            .status(StatusCode::NO_CONTENT)
            .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
            .header(header::ACCESS_CONTROL_ALLOW_METHODS, "GET, HEAD, OPTIONS")
            .header(header::ACCESS_CONTROL_ALLOW_HEADERS, "Range, Content-Type")
            .body(Vec::new())
            .unwrap();
    }

    let raw_path = request.uri().path().trim_start_matches('/');
    let sha256 = raw_path.split('/').next().unwrap_or("");
    if !is_valid_sha256(sha256) {
        return Response::builder()
            .status(StatusCode::BAD_REQUEST)
            .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
            .body(b"Invalid blob identifier".to_vec())
            .unwrap();
    }

    let data_path = dir.join(sha256);
    let Ok(metadata) = fs::metadata(&data_path) else {
        return Response::builder()
            .status(StatusCode::NOT_FOUND)
            .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
            .body(b"Blob not found".to_vec())
            .unwrap();
    };
    let total_len = metadata.len();

    let meta_path = dir.join(format!("{sha256}.meta.json"));
    let content_type = fs::read_to_string(&meta_path)
        .ok()
        .and_then(|s| serde_json::from_str::<LocalBlobMeta>(&s).ok())
        .map(|m| m.mime_type)
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "application/octet-stream".to_string());

    let is_head = request.method() == Method::HEAD;

    if let Some(range_header) = request
        .headers()
        .get(header::RANGE)
        .and_then(|v| v.to_str().ok())
    {
        if let Some(parsed) = parse_byte_range(range_header, total_len) {
            match parsed {
                ParsedByteRange::Unsatisfiable => {
                    return Response::builder()
                        .status(StatusCode::RANGE_NOT_SATISFIABLE)
                        .header(header::CONTENT_RANGE, format!("bytes */{total_len}"))
                        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
                        .body(Vec::new())
                        .unwrap();
                }
                ParsedByteRange::Satisfiable { start, end } => {
                    let chunk_len = end - start + 1;
                    let body = if is_head {
                        Vec::new()
                    } else {
                        let Ok(mut file) = File::open(&data_path) else {
                            return Response::builder()
                                .status(StatusCode::INTERNAL_SERVER_ERROR)
                                .body(Vec::new())
                                .unwrap();
                        };
                        if file.seek(SeekFrom::Start(start)).is_err() {
                            return Response::builder()
                                .status(StatusCode::INTERNAL_SERVER_ERROR)
                                .body(Vec::new())
                                .unwrap();
                        }
                        let mut buf = Vec::with_capacity(chunk_len as usize);
                        if file.take(chunk_len).read_to_end(&mut buf).is_err() {
                            return Response::builder()
                                .status(StatusCode::INTERNAL_SERVER_ERROR)
                                .body(Vec::new())
                                .unwrap();
                        }
                        buf
                    };

                    return Response::builder()
                        .status(StatusCode::PARTIAL_CONTENT)
                        .header(header::CONTENT_TYPE, &content_type)
                        .header(header::ACCEPT_RANGES, "bytes")
                        .header(
                            header::CONTENT_RANGE,
                            format!("bytes {start}-{end}/{total_len}"),
                        )
                        .header(header::CONTENT_LENGTH, chunk_len.to_string())
                        .header(header::CACHE_CONTROL, "public, max-age=31536000, immutable")
                        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
                        .body(body)
                        .unwrap();
                }
            }
        }
    }

    let body = if is_head {
        Vec::new()
    } else {
        match fs::read(&data_path) {
            Ok(b) => b,
            Err(_) => {
                return Response::builder()
                    .status(StatusCode::INTERNAL_SERVER_ERROR)
                    .body(Vec::new())
                    .unwrap();
            }
        }
    };

    Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, &content_type)
        .header(header::ACCEPT_RANGES, "bytes")
        .header(header::CONTENT_LENGTH, total_len.to_string())
        .header(header::CACHE_CONTROL, "public, max-age=31536000, immutable")
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
        .body(body)
        .unwrap()
}

pub fn handle_uri_scheme_protocol<R: tauri::Runtime>(
    ctx: UriSchemeContext<'_, R>,
    request: Request<Vec<u8>>,
    responder: UriSchemeResponder,
) {
    let dir = ctx
        .app_handle()
        .path()
        .app_local_data_dir()
        .map(|base| base.join("local-blobs"));

    std::thread::spawn(move || {
        let response = match dir {
            Ok(blob_dir) => build_blob_http_response(&blob_dir, &request),
            Err(_) => Response::builder()
                .status(StatusCode::INTERNAL_SERVER_ERROR)
                .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
                .body(Vec::new())
                .unwrap(),
        };
        responder.respond(response);
    });
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct JsonPutPayload {
    bytes: Vec<u8>,
    mime_type: Option<String>,
    filename: Option<String>,
}

/// Persists a media attachment to `<appLocalDataDir>/local-blobs/<sha256>`.
/// Accepts either raw binary IPC body (`ArrayBuffer`/`Uint8Array` with `x-mime-type` &
/// `x-filename` headers) or a JSON `{ bytes, mimeType, filename }` payload.
#[tauri::command]
pub fn local_blob_put(
    app: AppHandle,
    request: tauri::ipc::Request<'_>,
) -> Result<LocalBlobPutResult, String> {
    let dir = local_blobs_dir(&app)?;
    match request.body() {
        InvokeBody::Raw(bytes) => {
            let mime_type = request
                .headers()
                .get("x-mime-type")
                .and_then(|v| v.to_str().ok())
                .unwrap_or("application/octet-stream");
            let raw_filename = request
                .headers()
                .get("x-filename")
                .and_then(|v| v.to_str().ok())
                .unwrap_or("upload.bin");
            let decoded_filename = url::form_urlencoded::parse(
                format!("f={raw_filename}").as_bytes(),
            )
            .find(|(k, _)| k == "f")
            .map(|(_, v)| v.into_owned())
            .unwrap_or_else(|| raw_filename.to_string());
            put_blob_in_dir(&dir, bytes, mime_type, &decoded_filename)
        }
        InvokeBody::Json(val) => {
            let payload: JsonPutPayload = serde_json::from_value(val.clone())
                .map_err(|e| format!("Invalid local_blob_put JSON payload: {e}"))?;
            put_blob_in_dir(
                &dir,
                &payload.bytes,
                payload.mime_type.as_deref().unwrap_or("application/octet-stream"),
                payload.filename.as_deref().unwrap_or("upload.bin"),
            )
        }
    }
}

#[tauri::command]
pub fn local_blob_delete(app: AppHandle, sha256: String) -> Result<bool, String> {
    let dir = local_blobs_dir(&app)?;
    delete_blob_in_dir(&dir, &sha256)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sha256_matches_nist_vectors() {
        assert_eq!(
            sha256_hex(b""),
            "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
        );
        assert_eq!(
            sha256_hex(b"abc"),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
        assert_eq!(
            sha256_hex(b"abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq"),
            "248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1"
        );
    }

    #[test]
    fn rejects_path_traversal_and_invalid_hashes() {
        assert!(!is_valid_sha256("../secret"));
        assert!(!is_valid_sha256(""));
        assert!(!is_valid_sha256("ZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZ"));
        assert!(is_valid_sha256(
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        ));
    }

    #[test]
    fn put_read_range_and_delete_lifecycle() {
        let tmp_dir = std::env::temp_dir().join(format!(
            "yesson-local-blobs-test-{}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&tmp_dir);

        let payload = b"0123456789abcdefghijklmnopqrstuvwxyz";
        let put = put_blob_in_dir(&tmp_dir, payload, "video/mp4", "demo.mp4").unwrap();
        assert_eq!(put.byte_size, payload.len() as u64);
        assert!(put.uri.contains(&put.sha256));

        // Full 200 GET
        let full_req = Request::builder()
            .method(Method::GET)
            .uri(format!("yesson-blob://localhost/{}", put.sha256))
            .body(Vec::new())
            .unwrap();
        let full_res = build_blob_http_response(&tmp_dir, &full_req);
        assert_eq!(full_res.status(), StatusCode::OK);
        assert_eq!(
            full_res.headers().get(header::CONTENT_TYPE).unwrap(),
            "video/mp4"
        );
        assert_eq!(full_res.body(), payload);

        // Partial 206 Range GET
        let range_req = Request::builder()
            .method(Method::GET)
            .uri(format!("yesson-blob://localhost/{}", put.sha256))
            .header(header::RANGE, "bytes=10-19")
            .body(Vec::new())
            .unwrap();
        let range_res = build_blob_http_response(&tmp_dir, &range_req);
        assert_eq!(range_res.status(), StatusCode::PARTIAL_CONTENT);
        assert_eq!(
            range_res.headers().get(header::CONTENT_RANGE).unwrap(),
            "bytes 10-19/36"
        );
        assert_eq!(range_res.body(), b"abcdefghij");

        // Unsatisfiable 416 Range GET
        let oob_req = Request::builder()
            .method(Method::GET)
            .uri(format!("yesson-blob://localhost/{}", put.sha256))
            .header(header::RANGE, "bytes=999-1000")
            .body(Vec::new())
            .unwrap();
        let oob_res = build_blob_http_response(&tmp_dir, &oob_req);
        assert_eq!(oob_res.status(), StatusCode::RANGE_NOT_SATISFIABLE);

        // Path traversal rejected with 400
        let bad_req = Request::builder()
            .method(Method::GET)
            .uri("yesson-blob://localhost/..%2Fetc%2Fpasswd")
            .body(Vec::new())
            .unwrap();
        assert_eq!(
            build_blob_http_response(&tmp_dir, &bad_req).status(),
            StatusCode::BAD_REQUEST
        );

        // Delete & confirm 404
        assert!(delete_blob_in_dir(&tmp_dir, &put.sha256).unwrap());
        let missing_res = build_blob_http_response(&tmp_dir, &full_req);
        assert_eq!(missing_res.status(), StatusCode::NOT_FOUND);

        let _ = fs::remove_dir_all(&tmp_dir);
    }
}
