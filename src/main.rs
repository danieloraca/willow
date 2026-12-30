mod api;
mod store;

use anyhow::{Result, ensure};
use std::{env, net::SocketAddr, path::PathBuf};
use store::Store;
use zeroize::Zeroizing;

#[tokio::main]
async fn main() -> Result<()> {
    let path = env::var_os("WILLOW_DB")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from("willow.db"));
    match env::args().nth(1).as_deref() {
        Some("init") => {
            ensure!(
                !path.try_exists()?,
                "Database already exists. Refusing to overwrite it"
            );
            let username = Zeroizing::new(rpassword::prompt_password("Username (hidden): ")?);
            let repeat = Zeroizing::new(rpassword::prompt_password("Confirm username: ")?);
            ensure!(username == repeat, "Usernames did not match");
            let pass = Zeroizing::new(rpassword::prompt_password(
                "Long passphrase (16+ characters): ",
            )?);
            let confirm = Zeroizing::new(rpassword::prompt_password("Confirm passphrase: ")?);
            ensure!(pass == confirm, "Passphrases did not match");
            Store::init(&path, &username, &pass)?;
            println!(
                "Created {}. Keep both credentials safe. There is no reset.",
                path.display()
            );
        }
        None | Some("serve") => {
            let port: u16 = env::var("WILLOW_PORT")
                .unwrap_or_else(|_| "3477".into())
                .parse()?;
            let store = Store::open(&path)?;
            let listener = tokio::net::TcpListener::bind(("127.0.0.1", port)).await?;
            println!("Listening on http://{}", listener.local_addr()?);
            axum::serve(
                listener,
                api::router(store).into_make_service_with_connect_info::<SocketAddr>(),
            )
            .await?;
        }
        _ => anyhow::bail!("Usage: willow [init|serve]"),
    }
    Ok(())
}
