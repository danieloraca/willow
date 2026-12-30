//! Optional LAN shortcut. This process has no access to Willow's store or API.
use anyhow::{Result, ensure};
use axum::{
    Router,
    http::{HeaderValue, Uri, header},
    response::Redirect,
    routing::get,
};
use std::{env, net::SocketAddrV4};

fn shortcut(target: &str) -> Result<Router> {
    let url: Uri = target.parse()?;
    ensure!(
        url.scheme_str() == Some("https")
            && url.host().is_some()
            && !target.contains(['@', '#', '\\'])
            && url.path() == "/"
            && url.query().is_none(),
        "Expected the HTTPS root URL"
    );
    HeaderValue::from_str(target)?;
    let redirect = Redirect::to(target);
    Ok(Router::new().route(
        "/",
        get(move || async move {
            (
                [
                    (header::CACHE_CONTROL, "no-store"),
                    (header::REFERRER_POLICY, "no-referrer"),
                ],
                redirect,
            )
        }),
    ))
}

#[tokio::main(flavor = "current_thread")]
async fn main() -> Result<()> {
    let bind: SocketAddrV4 = env::var("WILLOW_LAN_BIND")?.parse()?;
    ensure!(bind.ip().is_private(), "Expected a private LAN address");
    let app = shortcut(&env::var("WILLOW_HTTPS_URL")?)?;
    axum::serve(tokio::net::TcpListener::bind(bind).await?, app).await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::{body::Body, http::Request};
    use tower::ServiceExt;

    #[tokio::test]
    async fn only_redirects_navigation_to_the_configured_origin() {
        let target = "https://pi.example:9898/";
        let app = shortcut(target).unwrap();
        for (method, path, status) in [
            ("GET", "/?q=test", 303),
            ("HEAD", "/", 303),
            ("POST", "/", 405),
            ("GET", "/config", 404),
            ("POST", "/search", 404),
            ("PUT", "/data", 404),
        ] {
            let request = Request::builder()
                .method(method)
                .uri(path)
                .header(header::HOST, "other.example")
                .body(Body::empty())
                .unwrap();
            let response = app.clone().oneshot(request).await.unwrap();
            assert_eq!(response.status(), status);
            if status == 303 {
                assert_eq!(response.headers()[header::LOCATION], target);
                assert_eq!(response.headers()[header::REFERRER_POLICY], "no-referrer");
                assert_eq!(response.headers()[header::CACHE_CONTROL], "no-store");
            } else {
                assert!(!response.headers().contains_key(header::LOCATION));
            }
        }
    }

    #[test]
    fn requires_an_https_root() {
        for target in [
            "http://pi/",
            "/relative",
            "https://pi/path",
            "https://pi/?x",
        ] {
            assert!(shortcut(target).is_err());
        }
    }
}
