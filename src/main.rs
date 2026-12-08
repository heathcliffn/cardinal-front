//! Cardinal front end: serves the panel (plain HTML, CSS and JS compiled into
//! the binary). Uses about 2 MB of RAM. Sozu sends every path except /api,
//! /webhooks and /healthz here.
//!
//! Environment:
//!   FRONT_BIND     address to listen on (default 127.0.0.1:8081)
//!   SUPABASE_URL   allowed in the Content-Security-Policy for sign-in calls

use axum::{
    http::{header, HeaderName, HeaderValue, StatusCode},
    response::{IntoResponse, Response},
    routing::get,
    Router,
};

const INDEX: &str = include_str!("../web/index.html");
const APP_JS: &str = include_str!("../web/app.js");
const STYLE: &str = include_str!("../web/style.css");
const SUPABASE_JS: &str = include_str!("../web/vendor/supabase.js");

fn csp() -> String {
    let supabase = std::env::var("SUPABASE_URL").unwrap_or_default();
    format!(
        "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; \
         connect-src 'self' {supabase}; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"
    )
}

fn file(body: &'static str, kind: &'static str, csp: &str) -> Response {
    let mut r = (StatusCode::OK, body).into_response();
    let h = r.headers_mut();
    h.insert(header::CONTENT_TYPE, HeaderValue::from_static(kind));
    h.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-cache"));
    h.insert(header::X_CONTENT_TYPE_OPTIONS, HeaderValue::from_static("nosniff"));
    h.insert(header::REFERRER_POLICY, HeaderValue::from_static("strict-origin-when-cross-origin"));
    if let Ok(v) = HeaderValue::from_str(csp) {
        h.insert(HeaderName::from_static("content-security-policy"), v);
    }
    r
}

fn app() -> Router {
    let csp: &'static str = Box::leak(csp().into_boxed_str());
    Router::new()
        .route("/", get(move || async move { file(INDEX, "text/html; charset=utf-8", csp) }))
        .route("/app.js", get(move || async move { file(APP_JS, "text/javascript; charset=utf-8", csp) }))
        .route("/style.css", get(move || async move { file(STYLE, "text/css; charset=utf-8", csp) }))
        .route("/vendor/supabase.js", get(move || async move { file(SUPABASE_JS, "text/javascript; charset=utf-8", csp) }))
        .route("/favicon.ico", get(|| async { StatusCode::NO_CONTENT }))
}

#[tokio::main(flavor = "current_thread")]
async fn main() -> std::io::Result<()> {
    let bind = std::env::var("FRONT_BIND").unwrap_or_else(|_| "127.0.0.1:8081".into());
    let listener = tokio::net::TcpListener::bind(&bind).await?;
    println!("cardinal-front listening on {bind}");
    axum::serve(listener, app())
        .with_graceful_shutdown(async {
            let mut term = tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate()).expect("signal");
            tokio::select! { _ = tokio::signal::ctrl_c() => {}, _ = term.recv() => {} }
        })
        .await
}
