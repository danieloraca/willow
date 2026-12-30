use super::*;
use axum::{
    body::{Body, to_bytes},
    http::Request,
};
use ring::aead;
use std::os::unix::fs::PermissionsExt;
use tower::ServiceExt;

const NAME: &str = "pine-forest";
const PASS: &str = "test phrase with spaces 🌿";

#[test]
fn provisioning_is_private_and_cannot_replace_existing_data() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("case.db");
    assert!(Store::open(&path).is_err());
    assert!(Store::init(&path, NAME, "short").is_err());
    assert!(!path.exists());
    Store::init(&path, NAME, PASS).unwrap();
    assert_eq!(path.metadata().unwrap().permissions().mode() & 0o777, 0o600);
    let data = std::fs::read(&path).unwrap();
    for phrase in [NAME, PASS] {
        assert!(!data.windows(phrase.len()).any(|w| w == phrase.as_bytes()));
    }
    assert!(Store::init(&path, NAME, PASS).is_err());
    assert_eq!(data, std::fs::read(path).unwrap());
}

#[test]
fn authenticated_encryption_checks_key_revision_and_bytes() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("case.db");
    Store::init(&path, NAME, PASS).unwrap();
    let store = Store::open(&path).unwrap();
    let (revision, mut data) = store.read().unwrap();
    assert_eq!(revision, 0);
    let open = |keys: &[u8], rev: u64, data: &[u8]| {
        let key = aead::UnboundKey::new(&aead::AES_256_GCM, &keys[..32]).unwrap();
        let nonce = aead::Nonce::try_assume_unique_for_key(&data[..12]).unwrap();
        let mut buf = data[12..].to_vec();
        aead::LessSafeKey::new(key)
            .open_in_place(
                nonce,
                aead::Aad::from(format!("willow:1:{rev}").as_bytes()),
                &mut buf,
            )
            .map(|v| v.to_vec())
    };
    let keys = store::derive(NAME, PASS, &store.salt);
    let wrong = store::derive("other", PASS, &store.salt);
    assert_eq!(open(&keys[..], 0, &data).unwrap(), b"[]");
    assert!(open(&wrong[..], 0, &data).is_err());
    assert!(open(&keys[..], 1, &data).is_err());
    data[13] ^= 1;
    assert!(open(&keys[..], 0, &data).is_err());
}

#[test]
fn idle_and_absolute_timeouts_disallow_reuse() {
    let start = Instant::now();
    for absolute in [false, true] {
        let mut access = Access::default();
        let token = access.issue(1, start);
        let hash = sha256(&B64.decode(token).unwrap());
        if absolute {
            for offset in (0..LIFETIME.as_secs()).step_by(300) {
                access
                    .check(&hash, false, start + Duration::from_secs(offset))
                    .unwrap();
            }
        }
        let timeout = if absolute { LIFETIME } else { IDLE };
        assert_eq!(
            access.check(&hash, false, start + timeout),
            Err(StatusCode::UNAUTHORIZED)
        );
    }
}

#[test]
fn burst_limit_recovers_after_one_minute() {
    let mut access = Access::default();
    let now = Instant::now();
    for _ in 0..30 {
        assert_eq!(access.admit(false, now), Err(StatusCode::UNAUTHORIZED));
    }
    assert_eq!(access.admit(true, now), Err(StatusCode::TOO_MANY_REQUESTS));
    assert!(access.admit(true, now + WINDOW).is_ok());
}

async fn call(
    app: &Router,
    method: &str,
    path: &str,
    token: &str,
    data: Vec<u8>,
) -> (StatusCode, Bytes) {
    let mut request = Request::builder()
        .method(method)
        .uri(path)
        .extension(ConnectInfo("127.0.0.1:8080".parse::<SocketAddr>().unwrap()))
        .header(AUTHORIZATION, format!("Bearer {token}"))
        .header("x-revision", "0");
    let data = if method == "PUT" {
        request = request.header("content-type", "multipart/form-data; boundary=willow-test");
        if data.starts_with(b"--willow-test") {
            data
        } else {
            multipart(&[("notebook", &data)])
        }
    } else {
        data
    };
    let request = request.body(Body::from(data)).unwrap();
    let response = app.clone().oneshot(request).await.unwrap();
    assert_eq!(response.headers()["cache-control"], "no-store");
    (
        response.status(),
        to_bytes(response.into_body(), 4096).await.unwrap(),
    )
}

#[tokio::test]
async fn search_session_save_conflict_lock_and_reopen() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("case.db");
    Store::init(&path, NAME, PASS).unwrap();
    let db = Store::open(&path).unwrap();
    let proof = B64.encode(&store::derive(NAME, PASS, &db.salt)[32..]);
    let wrong = B64.encode(&store::derive(NAME, "wrong", &db.salt)[32..]);
    let app = router(db);
    let (status, result) = call(&app, "POST", "/search", &wrong, vec![]).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(result, "null");
    let (_, result) = call(&app, "POST", "/search", &proof, vec![]).await;
    let snapshot: serde_json::Value = serde_json::from_slice(&result).unwrap();
    let token = snapshot["token"].as_str().unwrap();
    assert_eq!(snapshot["revision"], 0);
    let blob = random::<64>().to_vec();
    assert_eq!(
        call(&app, "PUT", "/data", &proof, blob.clone()).await.0,
        StatusCode::UNAUTHORIZED
    );
    assert_eq!(
        call(&app, "PUT", "/data", token, vec![]).await.0,
        StatusCode::BAD_REQUEST
    );
    assert_eq!(
        call(&app, "PUT", "/data", token, blob.clone()).await.0,
        StatusCode::NO_CONTENT
    );
    assert_eq!(
        call(&app, "PUT", "/data", token, vec![1; 30]).await.0,
        StatusCode::CONFLICT
    );
    assert_eq!(
        call(&app, "DELETE", "/session", token, vec![]).await.0,
        StatusCode::NO_CONTENT
    );
    assert_eq!(
        call(&app, "PUT", "/data", token, blob.clone()).await.0,
        StatusCode::UNAUTHORIZED
    );
    drop(app);
    assert_eq!(Store::open(&path).unwrap().read().unwrap(), (1, blob));
}

fn multipart(parts: &[(&str, &[u8])]) -> Vec<u8> {
    let mut data = Vec::new();
    for (name, bytes) in parts {
        data.extend(
            format!("--willow-test\r\nContent-Disposition: form-data; name=\"{name}\"\r\n\r\n")
                .as_bytes(),
        );
        data.extend_from_slice(bytes);
        data.extend_from_slice(b"\r\n");
    }
    data.extend_from_slice(b"--willow-test--\r\n");
    data
}

#[tokio::test]
async fn attachment_access_and_atomic_save() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("files.db");
    Store::init(&path, NAME, PASS).unwrap();
    let db = Store::open(&path).unwrap();
    let proof = B64.encode(&store::derive(NAME, PASS, &db.salt)[32..]);
    let app = router(db);
    let (_, result) = call(&app, "POST", "/search", &proof, vec![]).await;
    let snapshot: serde_json::Value = serde_json::from_slice(&result).unwrap();
    let token = snapshot["token"].as_str().unwrap();
    let id = "00000111222333445566778899aabbcc";
    let add = format!("add:{id}");
    let file = format!("/files/{id}");
    let notebook = random::<48>();
    let data = random::<128>();
    let upload = |name: &str, bytes: &[u8]| multipart(&[("notebook", &notebook), (name, bytes)]);
    for invalid in [
        upload("add:../bad", &data),
        upload(&add, &[0; 27]),
        multipart(&[("notebook", &notebook), (&add, &data), (&add, &data)]),
    ] {
        assert_eq!(
            call(&app, "PUT", "/data", token, invalid).await.0,
            StatusCode::BAD_REQUEST
        );
    }
    assert_eq!(
        call(
            &app,
            "PUT",
            "/data",
            token,
            upload(&add, &vec![0; MAX_UPLOAD + FILE_OVERHEAD + 1])
        )
        .await
        .0,
        StatusCode::PAYLOAD_TOO_LARGE
    );
    assert_eq!(
        call(&app, "GET", &file, token, vec![]).await.0,
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        call(&app, "PUT", "/data", token, upload(&add, &data))
            .await
            .0,
        StatusCode::NO_CONTENT
    );
    assert_eq!(
        call(
            &app,
            "PUT",
            "/data",
            token,
            upload(&format!("remove:{id}"), &[])
        )
        .await
        .0,
        StatusCode::CONFLICT
    );
    assert_eq!(
        call(&app, "GET", &file, token, vec![]).await,
        (StatusCode::OK, Bytes::copy_from_slice(&data))
    );
    assert_eq!(
        call(&app, "DELETE", "/session", token, vec![]).await.0,
        StatusCode::NO_CONTENT
    );
    assert_eq!(
        call(&app, "GET", &file, token, vec![]).await.0,
        StatusCode::UNAUTHORIZED
    );

    let mut store = Store::open(&path).unwrap();
    let delete = |removed| Changes {
        notebook: vec![2; 48],
        removed,
        ..Default::default()
    };
    assert!(
        store
            .save(1, delete(vec![id.into(), "missing".into()]))
            .is_err()
    );
    assert_eq!(store.read().unwrap(), (1, notebook.to_vec()));
    assert_eq!(store.attachment(id).unwrap(), Some(data.to_vec()));
    assert!(store.save(1, delete(vec![id.into()])).unwrap());
    assert_eq!(store.attachment(id).unwrap(), None);
}

#[test]
fn upgrade_keeps_existing_encrypted_notebook() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("old.db");
    Store::init(&path, NAME, PASS).unwrap();
    let old = Store::open(&path).unwrap();
    let expected = (old.read().unwrap(), old.salt, old.verifier);
    drop(old);
    rusqlite::Connection::open(&path)
        .unwrap()
        .execute_batch("DROP TABLE logins; DROP TABLE attachments; PRAGMA user_version=1;")
        .unwrap();
    for _ in 0..2 {
        let db = Store::open(&path).unwrap();
        assert_eq!((db.read().unwrap(), db.salt, db.verifier), expected);
        assert_eq!(db.attachment("missing").unwrap(), None);
    }
}

#[test]
fn forwarding_only_uses_the_local_proxys_last_hop() {
    let local = "127.0.0.1".parse().unwrap();
    let remote = "192.0.2.1".parse().unwrap();
    let mut headers = HeaderMap::new();
    assert_eq!(client_ip(local, &headers), local);
    headers.append("x-forwarded-for", "192.0.2.10".parse().unwrap());
    headers.append(
        "x-forwarded-for",
        "192.0.2.11, 2001:db8::1".parse().unwrap(),
    );
    assert_eq!(client_ip(local, &headers).to_string(), "2001:db8::1");
    assert_eq!(client_ip(remote, &headers), remote);
    headers.insert("x-forwarded-for", "192.0.2.10, invalid".parse().unwrap());
    assert_eq!(client_ip(local, &headers), local);
}

#[tokio::test]
async fn only_successful_sign_ins_are_logged_and_sessions_can_only_tag_their_own_login_once() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("case.db");
    Store::init(&path, NAME, PASS).unwrap();
    let db = Store::open(&path).unwrap();
    let proof = B64.encode(&store::derive(NAME, PASS, &db.salt)[32..]);
    let app = router(db);
    let wrong = B64.encode([0; 32]);
    assert_eq!(
        call(&app, "POST", "/search", &wrong, vec![]).await.1,
        "null"
    );
    let mut tokens = Vec::new();
    for ip in ["100.64.1.1", "2001:db8::2"] {
        let request = Request::post("/search")
            .extension(ConnectInfo("127.0.0.1:1234".parse::<SocketAddr>().unwrap()))
            .header(AUTHORIZATION, format!("Bearer {proof}"))
            .header("x-forwarded-for", ip)
            .body(Body::empty())
            .unwrap();
        let response = app.clone().oneshot(request).await.unwrap();
        let data = to_bytes(response.into_body(), 4096).await.unwrap();
        let snapshot: serde_json::Value = serde_json::from_slice(&data).unwrap();
        tokens.push(snapshot["token"].as_str().unwrap().to_owned());
    }
    for (zone, expected) in [
        ("bad zone", StatusCode::BAD_REQUEST),
        ("Europe/London", StatusCode::NO_CONTENT),
        ("UTC", StatusCode::NO_CONTENT),
    ] {
        let request = Request::post("/session")
            .header(AUTHORIZATION, format!("Bearer {}", tokens[0]))
            .header("x-time-zone", zone)
            .body(Body::empty())
            .unwrap();
        assert_eq!(
            app.clone().oneshot(request).await.unwrap().status(),
            expected
        );
    }
    let (status, bytes) = call(&app, "GET", "/session", &tokens[1], vec![]).await;
    assert_eq!(status, StatusCode::OK);
    let page: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
    let rows = page["rows"].as_array().unwrap();
    assert_eq!(rows.len(), 2);
    assert_eq!(rows[0]["ip"], "2001:db8::2");
    assert!(rows[0]["time_zone"].is_null());
    assert_eq!(rows[0]["current"], true);
    assert_eq!(rows[1]["ip"], "100.64.1.1");
    assert_eq!(rows[1]["time_zone"], "Europe/London");
    assert_eq!(rows[1]["current"], false);
    assert!(rows[1]["signed_in_at"].as_i64().unwrap() > 0);
    let request = Request::get("/session?before=2")
        .header(AUTHORIZATION, format!("Bearer {}", tokens[1]))
        .header("x-login-ip", "2001:db8::2")
        .body(Body::empty())
        .unwrap();
    let response = app.clone().oneshot(request).await.unwrap();
    let data = to_bytes(response.into_body(), 4096).await.unwrap();
    let filtered: serde_json::Value = serde_json::from_slice(&data).unwrap();
    assert_eq!(filtered["rows"], serde_json::json!([]));
    assert_eq!(
        call(&app, "DELETE", "/session", &tokens[1], vec![]).await.0,
        StatusCode::NO_CONTENT
    );
    for denied in [&tokens[1], &proof] {
        assert_eq!(
            call(&app, "GET", "/session", denied, vec![]).await.0,
            StatusCode::UNAUTHORIZED
        );
    }
    drop(app);
    let reopened = Store::open(&path).unwrap();
    let persisted = serde_json::to_value(reopened.logins(0, None, None).unwrap()).unwrap();
    assert_eq!(persisted["rows"][1]["time_zone"], "Europe/London");
    assert_eq!(persisted["rows"][0]["current"], false);
}

#[test]
fn upgrade_v2_preserves_all_sign_ins_and_pages_by_ip_without_duplicates() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("v2.db");
    Store::init(&path, NAME, PASS).unwrap();
    rusqlite::Connection::open(&path)
        .unwrap()
        .execute_batch(
            "DROP TABLE logins; PRAGMA user_version=2;
         INSERT INTO attachments VALUES ('sample', x'0102');",
        )
        .unwrap();
    let mut store = Store::open(&path).unwrap();
    let initial = store.read().unwrap();
    let ip = IpAddr::from([192, 0, 2, 1]);
    for i in 1..=125 {
        let address = if i % 2 == 1 {
            ip
        } else {
            IpAddr::from([192, 0, 2, 2])
        };
        let (id, _, _) = store.login(address).unwrap();
        store.set_time_zone(id, &format!("zone{i}")).unwrap();
    }
    drop(store);
    let mut store = Store::open(&path).unwrap();
    let mut before = None;
    let mut zones = vec![];
    loop {
        let page = serde_json::to_value(store.logins(1, before, None).unwrap()).unwrap();
        if before.is_none() {
            assert_eq!(
                page["addresses"],
                serde_json::json!([["192.0.2.1", 63], ["192.0.2.2", 62]])
            );
            store.login(ip).unwrap();
        }
        let rows = page["rows"].as_array().unwrap();
        assert_eq!(rows.len(), 25);
        zones.extend(
            rows.iter()
                .map(|row| row["time_zone"].as_str().unwrap().to_owned()),
        );
        before = page["next"].as_i64();
        if before.is_none() {
            break;
        }
    }
    assert_eq!(
        zones,
        (1..=125)
            .rev()
            .map(|i| format!("zone{i}"))
            .collect::<Vec<_>>()
    );
    let filtered = serde_json::to_value(store.logins(1, Some(50), Some(ip)).unwrap()).unwrap();
    assert_eq!(filtered["rows"].as_array().unwrap().len(), 25);
    assert_eq!(filtered["rows"][24]["current"], true);
    assert!(filtered["next"].is_null());
    assert_eq!(store.read().unwrap(), initial);
    assert_eq!(store.attachment("sample").unwrap(), Some(vec![1, 2]));
}
