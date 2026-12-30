use std::fs::OpenOptions;
use std::num::NonZeroU32;
use std::os::unix::fs::OpenOptionsExt;
use std::path::Path;

use anyhow::{Context, Result, ensure};
use ring::{
    aead, digest, pbkdf2,
    rand::{SecureRandom, SystemRandom},
};
use rusqlite::{Connection, OpenFlags, OptionalExtension, params};
use zeroize::Zeroizing;

pub const ITERATIONS: u32 = 600_000;
pub const MAX_BYTES: usize = 8 * 1024 * 1024;
pub const MAX_UPLOAD: usize = 25 * 1024 * 1024;
pub const MAX_FILES: usize = 10;
pub const FILE_OVERHEAD: usize = 12 + 16; // nonce and GCM tag

#[derive(Default)]
pub struct Changes {
    pub notebook: Vec<u8>,
    pub added: Vec<(String, Vec<u8>)>,
    pub removed: Vec<String>,
}

const ADD_FILES: &str = "CREATE TABLE attachments (
    id TEXT PRIMARY KEY, sealed BLOB NOT NULL
) STRICT;
PRAGMA user_version=2;";

pub fn random<const N: usize>() -> [u8; N] {
    let mut value = [0u8; N];
    SystemRandom::new()
        .fill(&mut value)
        .expect("OS randomness unavailable");
    value
}

pub fn sha256(input: &[u8]) -> [u8; 32] {
    digest::digest(&digest::SHA256, input)
        .as_ref()
        .try_into()
        .unwrap()
}

// v1 wire format shared with web/vault.js. There is no username verifier.
pub fn derive(username: &str, password: &str, salt: &[u8; 16]) -> Zeroizing<[u8; 64]> {
    let mut material = Zeroizing::new([0; 64]);
    let mut full_salt = [0; 48];
    full_salt[..16].copy_from_slice(salt);
    full_salt[16..].copy_from_slice(&sha256(username.as_bytes()));
    pbkdf2::derive(
        pbkdf2::PBKDF2_HMAC_SHA256,
        NonZeroU32::new(ITERATIONS).unwrap(),
        &full_salt,
        password.as_bytes(),
        material.as_mut(),
    );
    material
}

pub struct Store {
    db: Connection,
    pub salt: [u8; 16],
    pub verifier: [u8; 32],
}

impl Store {
    pub fn init(path: &Path, username: &str, password: &str) -> Result<()> {
        ensure!(
            !username.trim().is_empty() && username.len() <= 1024,
            "Choose a nonempty username up to 1024 bytes"
        );
        ensure!(
            password.trim().chars().count() >= 16 && password.len() <= 1024,
            "Use a long passphrase of at least 16 characters and at most 1024 bytes"
        );
        let salt = random::<16>();
        let keys = derive(username, password, &salt);
        let verifier = sha256(&keys[32..]);
        let key = aead::UnboundKey::new(&aead::AES_256_GCM, &keys[..32]).unwrap();
        let nonce = random::<12>();
        let mut data = b"[]".to_vec();
        aead::LessSafeKey::new(key)
            .seal_in_place_append_tag(
                aead::Nonce::assume_unique_for_key(nonce),
                aead::Aad::from(b"willow:1:0"),
                &mut data,
            )
            .map_err(|_| anyhow::anyhow!("Could not encrypt notebook"))?;
        let sealed = [nonce.as_slice(), &data].concat();

        OpenOptions::new()
            .write(true)
            .create_new(true)
            .mode(0o600)
            .open(path)
            .context("Cannot create a fresh database. Existing files are never overwritten")?;
        let mut db = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_WRITE)?;
        let tx = db.transaction()?;
        tx.execute_batch(
            "CREATE TABLE notebook (
                id INTEGER PRIMARY KEY CHECK (id=1),
                salt BLOB NOT NULL, verifier BLOB NOT NULL,
                revision INTEGER NOT NULL, sealed BLOB NOT NULL
            ) STRICT;",
        )?;
        tx.execute_batch(ADD_FILES)?;
        tx.execute(
            "INSERT INTO notebook VALUES (1, ?1, ?2, 0, ?3)",
            params![salt, verifier, sealed],
        )?;
        tx.commit()?;
        Ok(())
    }

    pub fn open(path: &Path) -> Result<Self> {
        let mut db = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_WRITE)
            .context("Cannot open database. For a new notebook, run willow init first")?;
        let version: i64 = db.query_row("PRAGMA user_version", [], |row| row.get(0))?;
        ensure!(matches!(version, 1 | 2), "Unknown database version");
        let (salt, verifier) = db.query_row(
            "SELECT salt, verifier FROM notebook WHERE id=1",
            [],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )?;
        if version == 1 {
            let tx = db.transaction()?;
            tx.execute_batch(ADD_FILES)?;
            tx.commit()?;
        }
        Ok(Self { db, salt, verifier })
    }

    pub fn read(&self) -> Result<(i64, Vec<u8>)> {
        Ok(self.db.query_row(
            "SELECT revision, sealed FROM notebook WHERE id=1",
            [],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )?)
    }

    pub fn attachment(&self, id: &str) -> Result<Option<Vec<u8>>> {
        Ok(self
            .db
            .query_row("SELECT sealed FROM attachments WHERE id=?1", [id], |row| {
                row.get(0)
            })
            .optional()?)
    }

    pub fn save(&mut self, revision: i64, changes: Changes) -> Result<bool> {
        ensure!(
            (30..=MAX_BYTES).contains(&changes.notebook.len()),
            "Invalid ciphertext size"
        );
        let tx = self.db.transaction()?;
        if tx.execute(
            "UPDATE notebook SET revision=revision+1, sealed=?1
            WHERE id=1 AND revision=?2",
            params![changes.notebook, revision],
        )? != 1
        {
            return Ok(false);
        }
        for (id, bytes) in changes.added {
            tx.execute(
                "INSERT INTO attachments (id, sealed) VALUES (?1, ?2)",
                params![id, bytes],
            )?;
        }
        for id in changes.removed {
            ensure!(
                tx.execute("DELETE FROM attachments WHERE id=?1", [id])? == 1,
                "Missing attachment"
            );
        }
        tx.commit()?;
        Ok(true)
    }
}
