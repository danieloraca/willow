use axum::{
    Json, Router,
    body::Bytes,
    extract::{ConnectInfo, DefaultBodyLimit, Multipart, Path, Query, Request, State},
    http::{HeaderMap, StatusCode, header::AUTHORIZATION},
    middleware::{self, Next},
    response::{Html, Response},
    routing::{get, post, put},
};
use base64::{Engine, engine::general_purpose::STANDARD as B64};
use serde::Serialize;
use std::{
    collections::VecDeque,
    net::{IpAddr, SocketAddr},
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};
use subtle::ConstantTimeEq;

use crate::store::{
    self, Changes, FILE_OVERHEAD, MAX_BYTES, MAX_FILES, MAX_UPLOAD, Store, random, sha256,
};

const IDLE: Duration = Duration::from_secs(600);
const LIFETIME: Duration = Duration::from_secs(8 * 3600);
const WINDOW: Duration = Duration::from_secs(60);
type App = Arc<Service>;
type ApiResult<T> = Result<T, StatusCode>;

struct Service {
    salt: [u8; 16],
    verifier: [u8; 32],
    access: Mutex<Access>,
    db: Mutex<Store>,
}

struct Session {
    login_id: i64,
    digest: [u8; 32],
    issued: Instant,
    last: Instant,
}

#[derive(Default)]
struct Access {
    failures: VecDeque<Instant>,
    sessions: VecDeque<Session>,
}

impl Access {
    fn admit(&mut self, valid: bool, now: Instant) -> ApiResult<()> {
        self.failures.retain(|t| now.duration_since(*t) < WINDOW);
        if self.failures.len() >= 30 {
            return Err(StatusCode::TOO_MANY_REQUESTS);
        }
        if !valid {
            self.failures.push_back(now);
            return Err(StatusCode::UNAUTHORIZED);
        }
        Ok(())
    }

    fn issue(&mut self, login_id: i64, now: Instant) -> String {
        let token = random::<32>();
        if self.sessions.len() >= 8 {
            self.sessions.pop_front();
        }
        self.sessions.push_back(Session {
            login_id,
            digest: sha256(&token),
            issued: now,
            last: now,
        });
        B64.encode(token)
    }

    fn check(&mut self, digest: &[u8; 32], logout: bool, now: Instant) -> ApiResult<i64> {
        self.sessions.retain(|s| {
            now.duration_since(s.last) < IDLE && now.duration_since(s.issued) < LIFETIME
        });
        let index = self
            .sessions
            .iter()
            .position(|s| bool::from(s.digest.ct_eq(digest)))
            .ok_or(StatusCode::UNAUTHORIZED)?;
        let login_id = self.sessions[index].login_id;
        if logout {
            self.sessions.remove(index);
        } else {
            self.sessions[index].last = now;
        }
        Ok(login_id)
    }
}

fn credential(headers: &HeaderMap) -> ApiResult<[u8; 32]> {
    let token = headers
        .get(AUTHORIZATION)
        .and_then(|h| h.to_str().ok())
        .and_then(|s| s.strip_prefix("Bearer "))
        .and_then(|s| B64.decode(s).ok())
        .filter(|b| b.len() == 32)
        .ok_or(StatusCode::UNAUTHORIZED)?;
    Ok(sha256(&token))
}

impl Service {
    async fn with_store<T: Send + 'static>(
        self: &Arc<Self>,
        operation: impl FnOnce(&mut Store) -> anyhow::Result<T> + Send + 'static,
    ) -> ApiResult<T> {
        let app = self.clone();
        tokio::task::spawn_blocking(move || operation(&mut app.db.lock().unwrap()))
            .await
            .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?
            .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)
    }

    fn authorize(&self, headers: &HeaderMap, logout: bool) -> ApiResult<i64> {
        let digest = credential(headers)?;
        self.access
            .lock()
            .unwrap()
            .check(&digest, logout, Instant::now())
    }
}

#[derive(Serialize)]
struct Config {
    salt: String,
    rounds: u32,
    idle: u64,
    lifetime: u64,
    max_bytes: usize,
    max_upload: usize,
    max_files: usize,
}

async fn config(State(app): State<App>) -> Json<Config> {
    Json(Config {
        salt: B64.encode(app.salt),
        rounds: store::ITERATIONS,
        idle: IDLE.as_secs(),
        lifetime: LIFETIME.as_secs(),
        max_bytes: MAX_BYTES,
        max_upload: MAX_UPLOAD,
        max_files: MAX_FILES,
    })
}

#[derive(Serialize)]
struct Snapshot {
    token: String,
    revision: i64,
    sealed: String,
}

fn client_ip(peer: IpAddr, headers: &HeaderMap) -> IpAddr {
    // Only the local reverse proxy is trusted. Use the hop it appended or replaced.
    if !peer.is_loopback() {
        return peer;
    }
    headers
        .get_all("x-forwarded-for")
        .iter()
        .next_back()
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.rsplit(',').next())
        .and_then(|ip| ip.trim().parse::<IpAddr>().ok())
        .map(|ip| ip.to_canonical())
        .unwrap_or(peer)
}

async fn search(
    State(app): State<App>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
) -> ApiResult<Json<Option<Snapshot>>> {
    let valid = credential(&headers)?.ct_eq(&app.verifier);
    let result = app
        .access
        .lock()
        .unwrap()
        .admit(valid.into(), Instant::now());
    match result {
        Err(StatusCode::UNAUTHORIZED) => return Ok(Json(None)),
        other => other?,
    };
    let ip = client_ip(peer.ip(), &headers);
    let (login_id, revision, data) = app.with_store(move |db| db.login(ip)).await?;
    let token = app.access.lock().unwrap().issue(login_id, Instant::now());
    Ok(Json(Some(Snapshot {
        token,
        revision,
        sealed: B64.encode(data),
    })))
}

fn valid_id(id: &str) -> bool {
    id.len() == 32
        && id
            .bytes()
            .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
}

async fn changes(mut form: Multipart) -> ApiResult<Changes> {
    let mut result = Changes::default();
    let mut ids = std::collections::HashSet::new();
    let mut total = 0;
    while let Some(field) = form.next_field().await.map_err(|e| e.status())? {
        let name = field.name().ok_or(StatusCode::BAD_REQUEST)?.to_owned();
        let data = field.bytes().await.map_err(|e| e.status())?;
        if name == "notebook" {
            if !result.notebook.is_empty() || data.len() < 30 {
                return Err(StatusCode::BAD_REQUEST);
            }
            if data.len() > MAX_BYTES {
                return Err(StatusCode::PAYLOAD_TOO_LARGE);
            }
            result.notebook = data.to_vec();
            continue;
        }
        let (action, id) = name.split_once(':').ok_or(StatusCode::BAD_REQUEST)?;
        if !valid_id(id) || !ids.insert(id.to_owned()) {
            return Err(StatusCode::BAD_REQUEST);
        }
        match action {
            "add" if data.len() >= FILE_OVERHEAD => {
                total += data.len() - FILE_OVERHEAD;
                if total > MAX_UPLOAD || result.added.len() >= MAX_FILES {
                    return Err(StatusCode::PAYLOAD_TOO_LARGE);
                }
                result.added.push((id.to_owned(), data.to_vec()));
            }
            "remove" if data.is_empty() && result.removed.len() < MAX_FILES => {
                result.removed.push(id.to_owned());
            }
            _ => return Err(StatusCode::BAD_REQUEST),
        }
    }
    if result.notebook.is_empty() {
        return Err(StatusCode::BAD_REQUEST);
    }
    Ok(result)
}

async fn save(
    State(app): State<App>,
    headers: HeaderMap,
    form: Multipart,
) -> ApiResult<StatusCode> {
    app.authorize(&headers, false)?;
    let revision = headers
        .get("x-revision")
        .and_then(|s| s.to_str().ok())
        .and_then(|s| s.parse::<i64>().ok())
        .ok_or(StatusCode::BAD_REQUEST)?;
    let changes = changes(form).await?;
    // A session may have been locked while a large upload was in flight.
    app.authorize(&headers, false)?;
    let saved = app.with_store(move |db| db.save(revision, changes)).await?;
    if !saved {
        return Err(StatusCode::CONFLICT);
    }
    Ok(StatusCode::NO_CONTENT)
}

async fn download(
    State(app): State<App>,
    headers: HeaderMap,
    Path(id): Path<String>,
) -> ApiResult<Bytes> {
    app.authorize(&headers, false)?;
    if !valid_id(&id) {
        return Err(StatusCode::BAD_REQUEST);
    }
    let data = app.with_store(move |db| db.attachment(&id)).await?;
    data.map(Bytes::from).ok_or(StatusCode::NOT_FOUND)
}

async fn touch(State(app): State<App>, headers: HeaderMap) -> ApiResult<StatusCode> {
    let login_id = app.authorize(&headers, false)?;
    if let Some(value) = headers.get("x-time-zone") {
        let zone = value.to_str().map_err(|_| StatusCode::BAD_REQUEST)?;
        if !(1..=64).contains(&zone.len())
            || !zone
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b"/_+-:".contains(&b))
        {
            return Err(StatusCode::BAD_REQUEST);
        }
        let zone = zone.to_owned();
        app.with_store(move |db| db.set_time_zone(login_id, &zone))
            .await?;
    }
    Ok(StatusCode::NO_CONTENT)
}

#[derive(serde::Deserialize)]
struct LoginQuery {
    before: Option<i64>,
}

async fn logins(
    State(app): State<App>,
    headers: HeaderMap,
    Query(query): Query<LoginQuery>,
) -> ApiResult<Json<store::LoginPage>> {
    let login_id = app.authorize(&headers, false)?;
    let ip = headers
        .get("x-login-ip")
        .map(|value| {
            value
                .to_str()
                .ok()
                .and_then(|s| s.parse().ok())
                .ok_or(StatusCode::BAD_REQUEST)
        })
        .transpose()?;
    app.with_store(move |db| db.logins(login_id, query.before, ip))
        .await
        .map(Json)
}

async fn lock(State(app): State<App>, headers: HeaderMap) -> ApiResult<StatusCode> {
    app.authorize(&headers, true)?;
    Ok(StatusCode::NO_CONTENT)
}

async fn secure(request: Request, next: Next) -> Response {
    let mut response = next.run(request).await;
    let h = response.headers_mut();
    h.insert("cache-control", "no-store".parse().unwrap());
    h.insert("referrer-policy", "no-referrer".parse().unwrap());
    h.insert("x-content-type-options", "nosniff".parse().unwrap());
    h.insert(
        "cross-origin-resource-policy",
        "same-origin".parse().unwrap(),
    );
    h.insert("content-security-policy",
        "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' blob: https:; media-src blob: https:; frame-src https:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'".parse().unwrap());
    response
}

pub fn router(store: Store) -> Router {
    let app = Arc::new(Service {
        salt: store.salt,
        verifier: store.verifier,
        db: Mutex::new(store),
        access: Mutex::default(),
    });
    let mut routes = Router::new()
        .route("/", get(async || Html(include_str!("../web/index.html"))))
        .route(
            "/titles.tsv",
            get(async || {
                (
                    [
                        ("content-type", "text/tab-separated-values; charset=utf-8"),
                        ("content-encoding", "gzip"),
                    ],
                    include_bytes!("../web/titles.tsv.gz").as_slice(),
                )
            }),
        )
        .route("/config", get(config))
        .route("/search", post(search))
        .route(
            "/data",
            put(save).layer(DefaultBodyLimit::max(MAX_BYTES + MAX_UPLOAD + 65536)),
        )
        .route("/files/{id}", get(download))
        .route("/session", get(logins).post(touch).delete(lock));
    for (url, mime, contents) in [
        ("/style.css", "text/css", include_str!("../web/style.css")),
        ("/app.js", "text/javascript", include_str!("../web/app.js")),
        (
            "/draft.js",
            "text/javascript",
            include_str!("../web/draft.js"),
        ),
        (
            "/editor.js",
            "text/javascript",
            include_str!("../web/editor.js"),
        ),
        (
            "/previews.js",
            "text/javascript",
            include_str!("../web/previews.js"),
        ),
        (
            "/vault.js",
            "text/javascript",
            include_str!("../web/vault.js"),
        ),
        (
            "/guide.js",
            "text/javascript",
            include_str!("../web/guide.js"),
        ),
        (
            "/landscape.js",
            "text/javascript",
            include_str!("../web/landscape.js"),
        ),
        (
            "/leaf.svg",
            "image/svg+xml",
            include_str!("../web/leaf.svg"),
        ),
    ] {
        routes = routes.route(
            url,
            get(move || async move { ([("content-type", mime)], contents) }),
        );
    }
    routes
        .layer(DefaultBodyLimit::max(MAX_BYTES))
        .layer(middleware::from_fn(secure))
        .with_state(app)
}

#[cfg(test)]
mod tests;
